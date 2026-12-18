package p2p

import (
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
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/server"
)

// decryptRFC8291 decrypts an aes128gcm Web Push body using the recipient's private key and auth secret.
func decryptRFC8291(t *testing.T, body []byte, uaPriv *ecdh.PrivateKey, authSecret []byte) []byte {
	t.Helper()
	if len(body) < 16+4+1 {
		t.Fatalf("aes128gcm body too short: %d", len(body))
	}
	salt := body[:16]
	rs := binary.BigEndian.Uint32(body[16:20])
	if rs != webPushRecordSize {
		t.Fatalf("unexpected record size %d", rs)
	}
	idLen := int(body[20])
	if idLen != 65 || len(body) < 21+idLen+17 {
		t.Fatalf("invalid keyid length %d or truncated body", idLen)
	}
	asPubBytes := body[21 : 21+idLen]
	ciphertext := body[21+idLen:]

	asPub, err := ecdh.P256().NewPublicKey(asPubBytes)
	if err != nil {
		t.Fatalf("parse sender ephemeral key: %v", err)
	}
	ecdhSecret, err := uaPriv.ECDH(asPub)
	if err != nil {
		t.Fatalf("ECDH: %v", err)
	}
	uaPubBytes := uaPriv.PublicKey().Bytes()

	keyInfo := make([]byte, 0, len("WebPush: info\x00")+len(uaPubBytes)+len(asPubBytes))
	keyInfo = append(keyInfo, "WebPush: info\x00"...)
	keyInfo = append(keyInfo, uaPubBytes...)
	keyInfo = append(keyInfo, asPubBytes...)

	ikm, err := hkdf.Key(sha256.New, ecdhSecret, authSecret, string(keyInfo), 32)
	if err != nil {
		t.Fatalf("hkdf IKM: %v", err)
	}
	prk, err := hkdf.Extract(sha256.New, ikm, salt)
	if err != nil {
		t.Fatalf("hkdf PRK: %v", err)
	}
	cek, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		t.Fatalf("hkdf CEK: %v", err)
	}
	nonce, err := hkdf.Expand(sha256.New, prk, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		t.Fatalf("hkdf nonce: %v", err)
	}

	block, err := aes.NewCipher(cek)
	if err != nil {
		t.Fatal(err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		t.Fatal(err)
	}
	recordPlain, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		t.Fatalf("GCM open: %v", err)
	}
	// Trim trailing 0x00 padding and verify final-record 0x02 delimiter.
	end := len(recordPlain)
	for end > 0 && recordPlain[end-1] == 0x00 {
		end--
	}
	if end == 0 || recordPlain[end-1] != 0x02 {
		t.Fatalf("missing 0x02 final record delimiter in %x", recordPlain)
	}
	return recordPlain[:end-1]
}

func verifyVAPIDHeader(t *testing.T, authHeader string, expectedPub []byte, expectedAud, expectedSub string) {
	t.Helper()
	rest, ok := strings.CutPrefix(authHeader, "vapid t=")
	if !ok {
		t.Fatalf("unexpected VAPID Authorization header: %q", authHeader)
	}
	jwtStr, kPart, ok := strings.Cut(rest, ", k=")
	if !ok {
		t.Fatalf("missing k= in VAPID header: %q", authHeader)
	}
	pubDecoded, err := base64.RawURLEncoding.DecodeString(kPart)
	if err != nil {
		t.Fatalf("decode k: %v", err)
	}
	if string(pubDecoded) != string(expectedPub) {
		t.Fatal("VAPID k parameter does not match public key")
	}

	parts := strings.Split(jwtStr, ".")
	if len(parts) != 3 {
		t.Fatalf("expected 3 JWT segments, got %d", len(parts))
	}

	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		t.Fatalf("decode JWT header: %v", err)
	}
	var hdr struct {
		Typ string `json:"typ"`
		Alg string `json:"alg"`
	}
	if err := json.Unmarshal(headerBytes, &hdr); err != nil {
		t.Fatal(err)
	}
	if hdr.Typ != "JWT" || hdr.Alg != "ES256" {
		t.Fatalf("unexpected JWT header: %+v", hdr)
	}

	claimsBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatalf("decode JWT claims: %v", err)
	}
	var claims struct {
		Aud string `json:"aud"`
		Exp int64  `json:"exp"`
		Sub string `json:"sub"`
	}
	if err := json.Unmarshal(claimsBytes, &claims); err != nil {
		t.Fatal(err)
	}
	if claims.Aud != expectedAud || claims.Sub != expectedSub || claims.Exp <= time.Now().Unix() {
		t.Fatalf("unexpected VAPID claims: %+v (want aud=%q sub=%q)", claims, expectedAud, expectedSub)
	}

	sigBytes, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(sigBytes) != 64 {
		t.Fatalf("invalid ES256 signature length: len=%d err=%v", len(sigBytes), err)
	}
	pubKey, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), expectedPub)
	if err != nil {
		t.Fatalf("parse VAPID ECDSA public key: %v", err)
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	r := new(big.Int).SetBytes(sigBytes[:32])
	s := new(big.Int).SetBytes(sigBytes[32:])
	if !ecdsa.Verify(pubKey, digest[:], r, s) {
		t.Fatal("VAPID ES256 signature verification failed")
	}
}

func makeTestPushSubscription(t *testing.T, endpoint string) (PushSubscription, *ecdh.PrivateKey, []byte) {
	t.Helper()
	uaPriv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	authSecret := make([]byte, 16)
	if _, err := rand.Read(authSecret); err != nil {
		t.Fatal(err)
	}
	return PushSubscription{
		Endpoint: endpoint,
		P256DH:   base64.RawURLEncoding.EncodeToString(uaPriv.PublicKey().Bytes()),
		Auth:     base64.RawURLEncoding.EncodeToString(authSecret),
	}, uaPriv, authSecret
}

func TestWebPushSSRFProtection(t *testing.T) {
	t.Setenv(EnvStateDir, t.TempDir())
	authStore, err := OpenAuthStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}

	// Production dispatcher MUST block loopback, private, link-local, CGNAT, and non-https URLs.
	prod := NewWebPushDispatcher(authStore, true, "mailto:test@example.com", "Demo", nil)
	defer prod.Stop()

	blockedEndpoints := []string{
		"http://fcm.googleapis.com/fcm/send/abc",
		"http://127.0.0.1:8080/push",
		"https://127.0.0.1/push",
		"https://localhost/push",
		"https://sub.localhost/push",
		"https://0.0.0.0/push",
		"https://0.1.2.3/push",
		"https://10.0.0.1/push",
		"https://172.16.0.1/push",
		"https://192.0.0.1/push",
		"https://192.168.1.10/push",
		"https://198.18.0.1/push",
		"https://198.19.255.1/push",
		"https://169.254.169.254/latest/meta-data/",
		"https://100.64.0.1/push",
		"https://240.0.0.1/push",
		"https://255.255.255.255/push",
		"https://[::1]/push",
		"https://[fc00::1]/push",
		"https://[fe80::1]/push",
		"https://user:pass@fcm.googleapis.com/push",
	}
	for _, ep := range blockedEndpoints {
		sub, _, _ := makeTestPushSubscription(t, ep)
		if err := ValidatePushSubscription(sub); err == nil {
			t.Errorf("ValidatePushSubscription(%q) in prod should have failed", ep)
		}
		if _, err := prod.SendNotification(t.Context(), sub, []byte(`{"type":"decision.pending"}`)); err == nil {
			t.Errorf("SendNotification(%q) in prod should have failed", ep)
		}
	}

	// Valid public HTTPS push subscription must pass ValidatePushSubscription.
	publicSub, _, _ := makeTestPushSubscription(t, "https://fcm.googleapis.com/fcm/send/valid-sub")
	if err := ValidatePushSubscription(publicSub); err != nil {
		t.Errorf("ValidatePushSubscription(public) failed: %v", err)
	}

	// Also test dialer control directly against private/loopback/reserved resolved IPs.
	ctrl := ssrfDialControl(false)
	for _, addr := range []string{
		"0.0.0.0:443",
		"0.1.2.3:443",
		"127.0.0.1:443",
		"10.1.2.3:443",
		"169.254.169.254:80",
		"100.64.1.1:443",
		"192.0.0.1:443",
		"198.18.0.1:443",
		"198.19.255.254:443",
		"240.0.0.1:443",
		"255.255.255.255:443",
		"[::1]:443",
		"[::ffff:127.0.0.1]:443",
		"[::ffff:198.18.0.1]:443",
	} {
		if err := ctrl("tcp", addr, nil); err == nil {
			t.Errorf("ssrfDialControl should reject %q", addr)
		}
	}
	if err := ctrl("tcp", "142.250.180.14:443", nil); err != nil {
		t.Errorf("ssrfDialControl should allow public IP, got: %v", err)
	}
}

func TestWebPushEncryptionVAPIDEventTriggerAnd410Pruning(t *testing.T) {
	t.Setenv(EnvStateDir, t.TempDir())
	authStore, err := OpenAuthStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	vapidPub, _, err := authStore.VAPIDKeyPair()
	if err != nil {
		t.Fatal(err)
	}

	type receivedPush struct {
		path       string
		authHeader string
		encoding   string
		ttl        string
		body       []byte
	}
	var (
		mu       sync.Mutex
		received []receivedPush
	)
	gotGood := make(chan struct{}, 1)
	gotGone := make(chan struct{}, 1)

	mockPush := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		mu.Lock()
		received = append(received, receivedPush{
			path:       r.URL.Path,
			authHeader: r.Header.Get("Authorization"),
			encoding:   r.Header.Get("Content-Encoding"),
			ttl:        r.Header.Get("TTL"),
			body:       data,
		})
		mu.Unlock()
		if r.URL.Path == "/gone" {
			w.WriteHeader(http.StatusGone)
			select {
			case gotGone <- struct{}{}:
			default:
			}
			return
		}
		w.WriteHeader(http.StatusCreated)
		select {
		case gotGood <- struct{}{}:
		default:
		}
	}))
	defer mockPush.Close()

	goodSub, uaPriv, authSecret := makeTestPushSubscription(t, mockPush.URL+"/ok")
	goneSub, _, _ := makeTestPushSubscription(t, mockPush.URL+"/gone")
	if err := authStore.UpsertPushSubscription(goodSub); err != nil {
		t.Fatal(err)
	}
	if err := authStore.UpsertPushSubscription(goneSub); err != nil {
		t.Fatal(err)
	}

	hub := server.NewSSEHub()
	hub.Start()
	defer hub.Stop()

	dispatcher := newWebPushDispatcher(authStore, true, "mailto:jokateko@localhost", "Alpha Project", true, nil)
	dispatcher.Start(t.Context(), hub)
	defer dispatcher.Stop()

	// Non-pending decision should NOT trigger push.
	hub.Broadcast("decision.created", model.Decision{
		ID:     "261217-already-answered",
		Title:  "Answered Decision",
		Status: model.DecisionStatusAnswered,
	})
	time.Sleep(50 * time.Millisecond)
	mu.Lock()
	if len(received) != 0 {
		t.Fatalf("expected 0 pushes for non-pending decision, got %d", len(received))
	}
	mu.Unlock()

	// Pending decision triggers encrypted Web Push to both subscriptions.
	hub.Broadcast("decision.created", model.Decision{
		ID:     "261217-choose-db",
		Title:  "Choose database engine?",
		Status: model.DecisionStatusPending,
	})

	for _, ch := range []chan struct{}{gotGood, gotGone} {
		select {
		case <-ch:
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for mock push delivery")
		}
	}

	// Wait briefly for 410 pruning goroutine to finish updating AuthStore.
	deadline := time.Now().Add(3 * time.Second)
	for authStore.PushSubscriptionCount() != 1 {
		if time.Now().After(deadline) {
			t.Fatalf("expected 410 subscription to be pruned, remaining=%d", authStore.PushSubscriptionCount())
		}
		time.Sleep(15 * time.Millisecond)
	}
	remaining := authStore.ListPushSubscriptions()
	if len(remaining) != 1 || remaining[0].Endpoint != goodSub.Endpoint {
		t.Fatalf("unexpected remaining subscriptions: %+v", remaining)
	}

	// Verify RFC 8291 decryption and RFC 8292 VAPID ES256 JWT signature on the good push.
	mu.Lock()
	defer mu.Unlock()
	var okPush *receivedPush
	for i := range received {
		if received[i].path == "/ok" {
			okPush = &received[i]
			break
		}
	}
	if okPush == nil {
		t.Fatal("missing /ok push request")
	}
	if okPush.encoding != "aes128gcm" {
		t.Errorf("Content-Encoding: got %q, want aes128gcm", okPush.encoding)
	}
	if okPush.ttl != "3600" {
		t.Errorf("TTL: got %q, want 3600", okPush.ttl)
	}
	if strings.Contains(string(okPush.body), "Choose database engine") {
		t.Fatal("push body must be E2E encrypted, never plaintext")
	}

	verifyVAPIDHeader(t, okPush.authHeader, vapidPub, mockPush.URL, "mailto:jokateko@localhost")

	plain := decryptRFC8291(t, okPush.body, uaPriv, authSecret)
	var decoded PushNotificationPayload
	if err := json.Unmarshal(plain, &decoded); err != nil {
		t.Fatalf("unmarshal decrypted push payload: %v", err)
	}
	if decoded.Type != "decision.pending" ||
		decoded.ID != "261217-choose-db" ||
		decoded.Title != "Choose database engine?" ||
		decoded.Project != "Alpha Project" {
		t.Fatalf("unexpected decrypted push payload: %+v", decoded)
	}
}
