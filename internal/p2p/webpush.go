package p2p

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	json "encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/server"
)

const (
	webPushRecordSize      = 4096
	webPushSaltBytes       = 16
	webPushAuthSecretBytes = 16
	webPushMaxPlaintext    = 3072
	webPushRequestTimeout  = 10 * time.Second
	webPushMaxConcurrency  = 4
	webPushVAPIDExpiry     = 12 * time.Hour
	webPushDefaultSubject  = "mailto:jokateko@localhost"
	webPushMaxTitleRunes   = 160
	webPushMaxProjectRunes = 80
)

var blockedPushPrefixes = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),     // RFC 1122 "this network"
	netip.MustParsePrefix("100.64.0.0/10"), // RFC 6598 Shared Address Space (CGNAT)
	netip.MustParsePrefix("192.0.0.0/24"),  // RFC 6890 IETF Protocol Assignments
	netip.MustParsePrefix("198.18.0.0/15"), // RFC 2544 Benchmarking
	netip.MustParsePrefix("240.0.0.0/4"),   // RFC 1112 Reserved / Limited Broadcast
}

// PushNotificationPayload is the E2E-encrypted JSON payload delivered via RFC 8291 Web Push.
type PushNotificationPayload struct {
	Type    string `json:"type"`
	ID      string `json:"id"`
	Title   string `json:"title"`
	Project string `json:"project"`
}

// WebPushDispatcher sends pure-Go RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256)
// Web Push notifications when new pending Decisions are created.
type WebPushDispatcher struct {
	auth                 *AuthStore
	enabled              bool
	subject              string
	projectName          string
	allowLoopbackForTest bool
	client               *http.Client
	logf                 func(format string, args ...any)
	now                  func() time.Time

	sem    chan struct{}
	cancel context.CancelFunc
	wg     sync.WaitGroup
}

// NewWebPushDispatcher constructs a WebPushDispatcher with strict SSRF protection.
func NewWebPushDispatcher(
	auth *AuthStore,
	enabled bool,
	subject string,
	projectName string,
	logf func(format string, args ...any),
) *WebPushDispatcher {
	return newWebPushDispatcher(auth, enabled, subject, projectName, false, logf)
}

func newWebPushDispatcher(
	auth *AuthStore,
	enabled bool,
	subject string,
	projectName string,
	allowLoopbackForTest bool,
	logf func(format string, args ...any),
) *WebPushDispatcher {
	subj := strings.TrimSpace(subject)
	if subj == "" {
		subj = webPushDefaultSubject
	}
	if logf == nil {
		logf = func(string, ...any) {}
	}
	dialer := &net.Dialer{
		Timeout:   5 * time.Second,
		KeepAlive: 30 * time.Second,
		Control:   ssrfDialControl(allowLoopbackForTest),
	}
	transport := &http.Transport{
		DialContext:           dialer.DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          16,
		IdleConnTimeout:       30 * time.Second,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 8 * time.Second,
	}
	client := &http.Client{
		Transport: transport,
		Timeout:   webPushRequestTimeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return errors.New("p2p: web push redirects are blocked")
		},
	}
	return &WebPushDispatcher{
		auth:                 auth,
		enabled:              enabled,
		subject:              subj,
		projectName:          truncateRunes(strings.TrimSpace(projectName), webPushMaxProjectRunes),
		allowLoopbackForTest: allowLoopbackForTest,
		client:               client,
		logf:                 logf,
		now:                  time.Now,
		sem:                  make(chan struct{}, webPushMaxConcurrency),
	}
}

// Start subscribes to sseHub and dispatches encrypted Web Push notifications
// whenever a new pending Decision is created.
func (d *WebPushDispatcher) Start(parent context.Context, sseHub *server.SSEHub) {
	if d == nil || !d.enabled || sseHub == nil {
		return
	}
	ctx, cancel := context.WithCancel(parent)
	d.cancel = cancel

	events, unsubscribe := sseHub.Subscribe()
	d.wg.Go(func() {
		defer unsubscribe()
		for {
			select {
			case <-ctx.Done():
				return
			case ev, ok := <-events:
				if !ok {
					return
				}
				if ev.Type != "decision.created" {
					continue
				}
				id, title, isPending := extractPendingDecision(ev.Payload)
				if !isPending || id == "" {
					continue
				}
				d.DispatchDecisionPending(ctx, id, title)
			}
		}
	})
}

// Stop cancels pending notifications and waits for background workers to exit.
func (d *WebPushDispatcher) Stop() {
	if d == nil {
		return
	}
	if d.cancel != nil {
		d.cancel()
	}
	d.wg.Wait()
	if tr, ok := d.client.Transport.(*http.Transport); ok {
		tr.CloseIdleConnections()
	}
}

// DispatchDecisionPending sends an E2E-encrypted pending Decision notification
// to every stored subscription with bounded concurrency.
func (d *WebPushDispatcher) DispatchDecisionPending(ctx context.Context, decisionID, title string) {
	if d == nil || !d.enabled || d.auth == nil {
		return
	}
	subs := d.auth.ListPushSubscriptions()
	if len(subs) == 0 {
		return
	}

	payload := PushNotificationPayload{
		Type:    "decision.pending",
		ID:      decisionID,
		Title:   truncateRunes(strings.TrimSpace(title), webPushMaxTitleRunes),
		Project: d.projectName,
	}
	plaintext, err := json.Marshal(payload)
	if err != nil {
		return
	}

	for _, sub := range subs {
		d.wg.Go(func() {
			select {
			case d.sem <- struct{}{}:
				defer func() { <-d.sem }()
			case <-ctx.Done():
				return
			}
			sendCtx, cancel := context.WithTimeout(ctx, webPushRequestTimeout)
			defer cancel()

			status, sendErr := d.SendNotification(sendCtx, sub, plaintext)
			if status == http.StatusNotFound || status == http.StatusGone {
				_ = d.auth.RemovePushSubscription(sub.Endpoint)
				return
			}
			if sendErr != nil {
				d.logf("p2p webpush delivery failed: %v", sendErr)
			}
		})
	}
}

// SendNotification encrypts plaintext per RFC 8291 (aes128gcm), signs a VAPID
// ES256 JWT per RFC 8292, and delivers it to sub.Endpoint with SSRF enforcement.
func (d *WebPushDispatcher) SendNotification(ctx context.Context, sub PushSubscription, plaintext []byte) (int, error) {
	if err := validatePushSubscription(sub, d.allowLoopbackForTest); err != nil {
		return 0, err
	}
	uaPub, err := decodeBase64URL(sub.P256DH)
	if err != nil {
		return 0, fmt.Errorf("p2p: decode p256dh: %w", err)
	}
	authSecret, err := decodeBase64URL(sub.Auth)
	if err != nil {
		return 0, fmt.Errorf("p2p: decode auth secret: %w", err)
	}

	vapidPub, vapidPriv, err := d.auth.VAPIDKeyPair()
	if err != nil {
		return 0, err
	}

	body, err := EncryptWebPush(plaintext, uaPub, authSecret)
	if err != nil {
		return 0, err
	}

	authHeader, err := BuildVAPIDHeader(sub.Endpoint, d.subject, vapidPub, vapidPriv, d.now())
	if err != nil {
		return 0, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, sub.Endpoint, bytes.NewReader(body))
	if err != nil {
		return 0, fmt.Errorf("p2p: build push request: %w", err)
	}
	req.Header.Set("Authorization", authHeader)
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("TTL", "3600")
	req.Header.Set("Urgency", "high")

	resp, err := d.client.Do(req)
	if err != nil {
		return 0, fmt.Errorf("p2p: send push request: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return resp.StatusCode, fmt.Errorf("p2p: push service returned HTTP %d", resp.StatusCode)
	}
	return resp.StatusCode, nil
}

// ValidatePushSubscription validates a client-supplied Web Push subscription
// against strict URL scheme/host SSRF rules and P-256 key/secret lengths.
func ValidatePushSubscription(sub PushSubscription) error {
	return validatePushSubscription(sub, false)
}

func validatePushSubscription(sub PushSubscription, allowLoopback bool) error {
	if _, err := validatePushEndpoint(sub.Endpoint, allowLoopback); err != nil {
		return err
	}
	pubBytes, err := decodeBase64URL(sub.P256DH)
	if err != nil || len(pubBytes) != p256PublicKeyBytes {
		return errors.New("p2p: invalid push subscription p256dh key")
	}
	if _, err := ecdh.P256().NewPublicKey(pubBytes); err != nil {
		return errors.New("p2p: push subscription p256dh is not a valid P-256 point")
	}
	authBytes, err := decodeBase64URL(sub.Auth)
	if err != nil || len(authBytes) != webPushAuthSecretBytes {
		return errors.New("p2p: push subscription auth secret must be 16 bytes")
	}
	return nil
}

// EncryptWebPush encrypts plaintext using RFC 8291 / RFC 8188 aes128gcm content encoding.
func EncryptWebPush(plaintext, uaPublicBytes, authSecret []byte) ([]byte, error) {
	if len(plaintext) > webPushMaxPlaintext {
		return nil, fmt.Errorf("p2p: push plaintext exceeds %d bytes", webPushMaxPlaintext)
	}
	if len(uaPublicBytes) != p256PublicKeyBytes {
		return nil, errors.New("p2p: invalid recipient P-256 public key length")
	}
	if len(authSecret) != webPushAuthSecretBytes {
		return nil, errors.New("p2p: invalid recipient auth secret length")
	}

	uaPub, err := ecdh.P256().NewPublicKey(uaPublicBytes)
	if err != nil {
		return nil, fmt.Errorf("p2p: parse recipient public key: %w", err)
	}
	asPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, fmt.Errorf("p2p: generate ephemeral P-256 key: %w", err)
	}
	var salt [webPushSaltBytes]byte
	if _, err := rand.Read(salt[:]); err != nil {
		return nil, fmt.Errorf("p2p: generate push salt: %w", err)
	}
	return encryptWebPushWithEphemeral(plaintext, uaPub, authSecret, asPriv, salt[:])
}

func encryptWebPushWithEphemeral(
	plaintext []byte,
	uaPub *ecdh.PublicKey,
	authSecret []byte,
	asPriv *ecdh.PrivateKey,
	salt []byte,
) ([]byte, error) {
	ecdhSecret, err := asPriv.ECDH(uaPub)
	if err != nil {
		return nil, fmt.Errorf("p2p: webpush ECDH: %w", err)
	}
	uaPubBytes := uaPub.Bytes()
	asPubBytes := asPriv.PublicKey().Bytes()

	// RFC 8291 Section 3.3:
	// IKM = HKDF-Expand(HKDF-Extract(auth_secret, ecdh_secret), "WebPush: info\x00" || ua_public || as_public, 32)
	keyInfo := make([]byte, 0, len("WebPush: info\x00")+len(uaPubBytes)+len(asPubBytes))
	keyInfo = append(keyInfo, "WebPush: info\x00"...)
	keyInfo = append(keyInfo, uaPubBytes...)
	keyInfo = append(keyInfo, asPubBytes...)

	ikm, err := hkdf.Key(sha256.New, ecdhSecret, authSecret, string(keyInfo), 32)
	if err != nil {
		return nil, fmt.Errorf("p2p: derive webpush IKM: %w", err)
	}

	// RFC 8188 Section 2.2 / 2.3:
	// PRK = HKDF-Extract(salt, IKM)
	// CEK = HKDF-Expand(PRK, "Content-Encoding: aes128gcm\x00", 16)
	// NONCE = HKDF-Expand(PRK, "Content-Encoding: nonce\x00", 12)
	prk, err := hkdf.Extract(sha256.New, ikm, salt)
	if err != nil {
		return nil, fmt.Errorf("p2p: extract webpush PRK: %w", err)
	}
	cek, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, fmt.Errorf("p2p: derive webpush CEK: %w", err)
	}
	nonce, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, fmt.Errorf("p2p: derive webpush nonce: %w", err)
	}

	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, fmt.Errorf("p2p: init webpush AES: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("p2p: init webpush GCM: %w", err)
	}

	// Single final record: plaintext || 0x02 delimiter.
	recordPlain := make([]byte, len(plaintext)+1)
	copy(recordPlain, plaintext)
	recordPlain[len(plaintext)] = 0x02

	ciphertext := gcm.Seal(nil, nonce, recordPlain, nil)

	// RFC 8188 Coding Header: salt(16) || rs(4) || idlen(1) || keyid(65).
	headerLen := webPushSaltBytes + 4 + 1 + len(asPubBytes)
	out := make([]byte, 0, headerLen+len(ciphertext))
	out = append(out, salt...)
	out = binary.BigEndian.AppendUint32(out, webPushRecordSize)
	out = append(out, byte(len(asPubBytes)))
	out = append(out, asPubBytes...)
	out = append(out, ciphertext...)
	return out, nil
}

// BuildVAPIDHeader builds an RFC 8292 Authorization header ("vapid t=<jwt>, k=<pub>")
// signed with ES256 using the workspace P-256 VAPID keypair.
func BuildVAPIDHeader(endpoint, subject string, vapidPubBytes, vapidPrivBytes []byte, now time.Time) (string, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "", errors.New("p2p: invalid push endpoint URL for VAPID")
	}
	aud := strings.ToLower(u.Scheme) + "://" + u.Host

	privKey, err := ecdsa.ParseRawPrivateKey(elliptic.P256(), vapidPrivBytes)
	if err != nil {
		return "", fmt.Errorf("p2p: parse VAPID private key: %w", err)
	}

	headerJSON, err := json.Marshal(struct {
		Typ string `json:"typ"`
		Alg string `json:"alg"`
	}{Typ: "JWT", Alg: "ES256"})
	if err != nil {
		return "", err
	}
	claimsJSON, err := json.Marshal(struct {
		Aud string `json:"aud"`
		Exp int64  `json:"exp"`
		Sub string `json:"sub"`
	}{
		Aud: aud,
		Exp: now.Add(webPushVAPIDExpiry).Unix(),
		Sub: subject,
	})
	if err != nil {
		return "", err
	}

	signingInput := base64.RawURLEncoding.EncodeToString(headerJSON) + "." +
		base64.RawURLEncoding.EncodeToString(claimsJSON)

	digest := sha256.Sum256([]byte(signingInput))
	r, s, err := ecdsa.Sign(rand.Reader, privKey, digest[:])
	if err != nil {
		return "", fmt.Errorf("p2p: sign VAPID JWT: %w", err)
	}

	var sig [64]byte
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])

	token := signingInput + "." + base64.RawURLEncoding.EncodeToString(sig[:])
	pubB64 := base64.RawURLEncoding.EncodeToString(vapidPubBytes)
	return "vapid t=" + token + ", k=" + pubB64, nil
}

func validatePushEndpoint(rawURL string, allowLoopbackForTest bool) (*url.URL, error) {
	trimmed := strings.TrimSpace(rawURL)
	u, err := url.Parse(trimmed)
	if err != nil || u.Hostname() == "" || u.User != nil {
		return nil, errors.New("p2p: invalid push endpoint URL")
	}
	scheme := strings.ToLower(u.Scheme)
	host := u.Hostname()

	isLoopbackHost := strings.EqualFold(host, "localhost") || strings.HasSuffix(strings.ToLower(host), ".localhost")
	if addr, parseErr := netip.ParseAddr(host); parseErr == nil {
		addr = addr.Unmap()
		if addr.IsLoopback() {
			isLoopbackHost = true
		} else if isBlockedPushAddr(addr, allowLoopbackForTest) {
			return nil, errors.New("p2p: push endpoint IP address is not permitted")
		}
	}

	switch scheme {
	case "https":
		if isLoopbackHost && !allowLoopbackForTest {
			return nil, errors.New("p2p: push endpoint must not target loopback host")
		}
		return u, nil
	case "http":
		if allowLoopbackForTest && isLoopbackHost {
			return u, nil
		}
		return nil, errors.New("p2p: push endpoint must use https")
	default:
		return nil, errors.New("p2p: push endpoint must use https")
	}
}

func ssrfDialControl(allowLoopbackForTest bool) func(network, address string, c syscall.RawConn) error {
	return func(_ string, address string, _ syscall.RawConn) error {
		ap, err := netip.ParseAddrPort(address)
		if err != nil {
			return fmt.Errorf("p2p: reject unparseable dial address %q", address)
		}
		addr := ap.Addr().Unmap()
		if isBlockedPushAddr(addr, allowLoopbackForTest) {
			return fmt.Errorf("p2p: blocked webpush dial to non-public IP %s", addr)
		}
		return nil
	}
}

func isBlockedPushAddr(addr netip.Addr, allowLoopbackForTest bool) bool {
	if !addr.IsValid() {
		return true
	}
	addr = addr.Unmap()
	if addr.IsLoopback() {
		return !allowLoopbackForTest
	}
	if addr.IsPrivate() ||
		addr.IsLinkLocalUnicast() ||
		addr.IsLinkLocalMulticast() ||
		addr.IsMulticast() ||
		addr.IsUnspecified() {
		return true
	}
	for _, prefix := range blockedPushPrefixes {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

func extractPendingDecision(payload any) (id, title string, ok bool) {
	switch d := payload.(type) {
	case model.Decision:
		return d.ID, d.Title, d.Status == model.DecisionStatusPending
	case *model.Decision:
		if d == nil {
			return "", "", false
		}
		return d.ID, d.Title, d.Status == model.DecisionStatusPending
	default:
		return "", "", false
	}
}

func decodeBase64URL(s string) ([]byte, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(s), "=")
	return base64.RawURLEncoding.DecodeString(trimmed)
}

func truncateRunes(s string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	count := 0
	for i := range s {
		if count == maxRunes {
			return s[:i]
		}
		count++
	}
	return s
}
