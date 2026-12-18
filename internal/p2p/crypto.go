// Package p2p implements Jokateko's opt-in WebRTC P2P remote transport,
// blind HTTP/SSE signaling relay and client, DTLS-bound mutual HMAC authentication,
// read-only chunked media streaming, and pure-Go RFC 8291/8292 Web Push notifications.
package p2p

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
)

const (
	// MinAuthCodeLen is the minimum permitted length of a P2P authentication code.
	MinAuthCodeLen = 32

	authCodeRandomBytes = 32
	nonceRandomBytes    = 16
	derivedKeyBytes     = 32

	roomIDDomain  = "jokateko-p2p-room-v1"
	signalKeyInfo = "jokateko-p2p-signal-v1"
	authKeyInfo   = "jokateko-p2p-auth-v1"
)

var (
	// ErrInvalidAuthCode indicates an auth code is empty, too short, or malformed.
	ErrInvalidAuthCode = errors.New("p2p: authentication code must be at least 32 non-whitespace characters")
	// ErrInvalidEnvelope indicates an encrypted signaling envelope failed validation or authentication.
	ErrInvalidEnvelope = errors.New("p2p: invalid signaling envelope")
	// ErrMissingFingerprint indicates an SDP document does not contain a valid SHA-256 DTLS fingerprint.
	ErrMissingFingerprint = errors.New("p2p: missing or invalid SHA-256 DTLS fingerprint in SDP")
)

// GenerateAuthCode returns a cryptographically random 43-character base64url
// authentication code with 256 bits of entropy.
func GenerateAuthCode() (string, error) {
	var buf [authCodeRandomBytes]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("p2p: generate auth code: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(buf[:]), nil
}

// ValidateAuthCode checks that code satisfies the minimum length and character rules.
func ValidateAuthCode(code string) error {
	if len(code) < MinAuthCodeLen {
		return ErrInvalidAuthCode
	}
	for i := range len(code) {
		c := code[i]
		if c <= 0x20 || c >= 0x7f {
			return ErrInvalidAuthCode
		}
	}
	return nil
}

// GenerateNonce returns a cryptographically random base64url challenge nonce.
func GenerateNonce() (string, error) {
	var buf [nonceRandomBytes]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return "", fmt.Errorf("p2p: generate nonce: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(buf[:]), nil
}

// DeriveRoomID derives the 64-character lowercase hex blind signaling room ID
// from authCode using HMAC-SHA256 with a fixed domain separator.
func DeriveRoomID(authCode string) string {
	mac := hmac.New(sha256.New, []byte(authCode))
	_, _ = mac.Write([]byte(roomIDDomain))
	return hex.EncodeToString(mac.Sum(nil))
}

// DeriveSignalKey derives the 32-byte AES-256-GCM key used to seal signaling
// envelopes with domain-separated HKDF-SHA256.
func DeriveSignalKey(authCode string) ([]byte, error) {
	if err := ValidateAuthCode(authCode); err != nil {
		return nil, err
	}
	key, err := hkdf.Key(sha256.New, []byte(authCode), nil, signalKeyInfo, derivedKeyBytes)
	if err != nil {
		return nil, fmt.Errorf("p2p: derive signal key: %w", err)
	}
	return key, nil
}

// DeriveAuthKey derives the 32-byte HMAC-SHA256 key used for the DTLS-bound
// mutual authentication handshake with domain-separated HKDF-SHA256.
func DeriveAuthKey(authCode string) ([]byte, error) {
	if err := ValidateAuthCode(authCode); err != nil {
		return nil, err
	}
	key, err := hkdf.Key(sha256.New, []byte(authCode), nil, authKeyInfo, derivedKeyBytes)
	if err != nil {
		return nil, fmt.Errorf("p2p: derive auth key: %w", err)
	}
	return key, nil
}

// SealSignalEnvelope encrypts plaintext using AES-256-GCM with a random 12-byte
// prepended nonce and roomID as AAD, returning raw base64url output.
func SealSignalEnvelope(signalKey []byte, roomID string, plaintext []byte) (string, error) {
	if len(signalKey) != derivedKeyBytes || roomID == "" {
		return "", ErrInvalidEnvelope
	}
	block, err := aes.NewCipher(signalKey)
	if err != nil {
		return "", fmt.Errorf("p2p: init signal cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", fmt.Errorf("p2p: init signal gcm: %w", err)
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", fmt.Errorf("p2p: generate signal nonce: %w", err)
	}
	sealed := gcm.Seal(nonce, nonce, plaintext, []byte(roomID))
	return base64.RawURLEncoding.EncodeToString(sealed), nil
}

// OpenSignalEnvelope decodes and authenticates a base64url AES-256-GCM signaling
// envelope bound to roomID via AAD.
func OpenSignalEnvelope(signalKey []byte, roomID string, encoded string) ([]byte, error) {
	if len(signalKey) != derivedKeyBytes || roomID == "" || encoded == "" {
		return nil, ErrInvalidEnvelope
	}
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		return nil, ErrInvalidEnvelope
	}
	block, err := aes.NewCipher(signalKey)
	if err != nil {
		return nil, fmt.Errorf("p2p: init signal cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("p2p: init signal gcm: %w", err)
	}
	nonceSize := gcm.NonceSize()
	if len(raw) < nonceSize+gcm.Overhead() {
		return nil, ErrInvalidEnvelope
	}
	plaintext, err := gcm.Open(nil, raw[:nonceSize], raw[nonceSize:], []byte(roomID))
	if err != nil {
		return nil, ErrInvalidEnvelope
	}
	return plaintext, nil
}

// ComputeHandshakeMAC computes the DTLS-bound mutual authentication tag:
// HMAC-SHA256(authKey, role+"|"+localFP+"|"+remoteFP+"|"+clientNonce+"|"+serverNonce).
func ComputeHandshakeMAC(authKey []byte, role, localFP, remoteFP, clientNonce, serverNonce string) []byte {
	mac := hmac.New(sha256.New, authKey)
	_, _ = mac.Write([]byte(role))
	_, _ = mac.Write([]byte("|"))
	_, _ = mac.Write([]byte(localFP))
	_, _ = mac.Write([]byte("|"))
	_, _ = mac.Write([]byte(remoteFP))
	_, _ = mac.Write([]byte("|"))
	_, _ = mac.Write([]byte(clientNonce))
	_, _ = mac.Write([]byte("|"))
	_, _ = mac.Write([]byte(serverNonce))
	return mac.Sum(nil)
}

// VerifyHandshakeMAC verifies a DTLS-bound handshake MAC in constant time.
func VerifyHandshakeMAC(authKey []byte, role, localFP, remoteFP, clientNonce, serverNonce string, provided []byte) bool {
	if len(authKey) != derivedKeyBytes || len(provided) != sha256.Size {
		return false
	}
	if role == "" || localFP == "" || remoteFP == "" || clientNonce == "" || serverNonce == "" {
		return false
	}
	expected := ComputeHandshakeMAC(authKey, role, localFP, remoteFP, clientNonce, serverNonce)
	return hmac.Equal(expected, provided)
}

// ExtractDTLSFingerprint extracts and normalizes the uppercase SHA-256 DTLS
// certificate fingerprint from an SDP document's a=fingerprint:sha-256 line.
// It fails closed if any a=fingerprint attribute is malformed, uses an algorithm
// other than sha-256, or specifies conflicting values.
func ExtractDTLSFingerprint(sdp string) (string, error) {
	var found string
	for line := range strings.SplitSeq(sdp, "\n") {
		line = strings.TrimSpace(line)
		const prefix = "a=fingerprint:"
		if len(line) < len(prefix) || !strings.EqualFold(line[:len(prefix)], prefix) {
			continue
		}
		rest := strings.TrimSpace(line[len(prefix):])
		algo, value, ok := strings.Cut(rest, " ")
		if !ok || !strings.EqualFold(strings.TrimSpace(algo), "sha-256") {
			return "", ErrMissingFingerprint
		}
		normalized, ok := normalizeSHA256Fingerprint(strings.TrimSpace(value))
		if !ok {
			return "", ErrMissingFingerprint
		}
		if found != "" && found != normalized {
			return "", ErrMissingFingerprint
		}
		found = normalized
	}
	if found == "" {
		return "", ErrMissingFingerprint
	}
	return found, nil
}

// formatSHA256Fingerprint formats a 32-byte SHA-256 digest as an uppercase
// colon-separated DTLS fingerprint (XX:YY:...).
func formatSHA256Fingerprint(sum [sha256.Size]byte) string {
	var b strings.Builder
	b.Grow(sha256.Size*3 - 1)
	const hexDigits = "0123456789ABCDEF"
	for i, v := range sum {
		if i > 0 {
			b.WriteByte(':')
		}
		b.WriteByte(hexDigits[v>>4])
		b.WriteByte(hexDigits[v&0x0f])
	}
	return b.String()
}

func normalizeSHA256Fingerprint(raw string) (string, bool) {
	parts := strings.Split(raw, ":")
	if len(parts) != sha256.Size {
		return "", false
	}
	var b strings.Builder
	b.Grow(sha256.Size*3 - 1)
	for i, part := range parts {
		if len(part) != 2 {
			return "", false
		}
		if _, err := hex.DecodeString(part); err != nil {
			return "", false
		}
		if i > 0 {
			b.WriteByte(':')
		}
		b.WriteString(strings.ToUpper(part))
	}
	return b.String(), true
}
