package p2p

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	json "encoding/json/v2"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestAuthCodeGenerationAndDerivation(t *testing.T) {
	c1, err := GenerateAuthCode()
	if err != nil {
		t.Fatalf("GenerateAuthCode: %v", err)
	}
	c2, err := GenerateAuthCode()
	if err != nil {
		t.Fatalf("GenerateAuthCode #2: %v", err)
	}
	if len(c1) < MinAuthCodeLen || len(c1) != 43 {
		t.Fatalf("expected 43-char auth code (>= %d), got len=%d (%q)", MinAuthCodeLen, len(c1), c1)
	}
	if c1 == c2 {
		t.Fatal("expected distinct random auth codes")
	}

	for _, bad := range []string{"", "too-short", strings.Repeat("a", 31), strings.Repeat("a", 31) + " ", strings.Repeat("a", 32) + "\n"} {
		if err := ValidateAuthCode(bad); err == nil {
			t.Errorf("expected ValidateAuthCode(%q) to fail", bad)
		}
	}

	roomID := DeriveRoomID(c1)
	if !roomIDRe.MatchString(roomID) {
		t.Fatalf("expected 64-char lowercase hex roomID, got %q", roomID)
	}
	if roomID != DeriveRoomID(c1) {
		t.Fatal("DeriveRoomID must be deterministic")
	}
	if roomID == DeriveRoomID(c2) {
		t.Fatal("distinct auth codes must produce distinct room IDs")
	}

	sigKey, err := DeriveSignalKey(c1)
	if err != nil || len(sigKey) != 32 {
		t.Fatalf("DeriveSignalKey: len=%d err=%v", len(sigKey), err)
	}
	authKey, err := DeriveAuthKey(c1)
	if err != nil || len(authKey) != 32 {
		t.Fatalf("DeriveAuthKey: len=%d err=%v", len(authKey), err)
	}
	if bytes.Equal(sigKey, authKey) {
		t.Fatal("signalKey and authKey must be domain-separated")
	}
}

func TestSignalEnvelopeRoundTripAndTampering(t *testing.T) {
	code, err := GenerateAuthCode()
	if err != nil {
		t.Fatal(err)
	}
	roomID := DeriveRoomID(code)
	sigKey, err := DeriveSignalKey(code)
	if err != nil {
		t.Fatal(err)
	}

	plain := []byte(`{"type":"offer","sdp":"v=0..."}`)
	sealed, err := SealSignalEnvelope(sigKey, roomID, plain)
	if err != nil {
		t.Fatalf("SealSignalEnvelope: %v", err)
	}
	opened, err := OpenSignalEnvelope(sigKey, roomID, sealed)
	if err != nil {
		t.Fatalf("OpenSignalEnvelope: %v", err)
	}
	if !bytes.Equal(opened, plain) {
		t.Fatalf("round-trip mismatch: got %q, want %q", opened, plain)
	}

	// Wrong AAD (roomID) fails authentication.
	otherRoom := DeriveRoomID(strings.Repeat("x", 43))
	if _, err := OpenSignalEnvelope(sigKey, otherRoom, sealed); err == nil {
		t.Error("expected OpenSignalEnvelope with wrong roomID AAD to fail")
	}

	// Wrong key fails authentication.
	otherKey, _ := DeriveSignalKey(strings.Repeat("y", 43))
	if _, err := OpenSignalEnvelope(otherKey, roomID, sealed); err == nil {
		t.Error("expected OpenSignalEnvelope with wrong key to fail")
	}

	// Tampered ciphertext fails authentication.
	raw, _ := base64.RawURLEncoding.DecodeString(sealed)
	raw[len(raw)-1] ^= 0xff
	tampered := base64.RawURLEncoding.EncodeToString(raw)
	if _, err := OpenSignalEnvelope(sigKey, roomID, tampered); err == nil {
		t.Error("expected OpenSignalEnvelope with tampered ciphertext to fail")
	}
}

func TestHandshakeMACAndFingerprintExtraction(t *testing.T) {
	code, _ := GenerateAuthCode()
	authKey, _ := DeriveAuthKey(code)

	fpLower := "ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89:ab:cd:ef:01:23:45:67:89"
	sdp := "v=0\r\na=fingerprint:sha-256 " + fpLower + "\r\n"
	fp, err := ExtractDTLSFingerprint(sdp)
	if err != nil {
		t.Fatalf("ExtractDTLSFingerprint: %v", err)
	}
	if fp != strings.ToUpper(fpLower) {
		t.Fatalf("expected uppercase fingerprint, got %q", fp)
	}

	// Conflicting fingerprints must fail closed.
	badSDP := sdp + "a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff\r\n"
	if _, err := ExtractDTLSFingerprint(badSDP); err == nil {
		t.Error("expected conflicting fingerprints in SDP to fail")
	}
	if _, err := ExtractDTLSFingerprint("v=0\r\n"); err == nil {
		t.Error("expected missing fingerprint in SDP to fail")
	}

	// Non-sha-256 or malformed a=fingerprint lines must fail closed even when a valid sha-256 line is present.
	sha512FP := strings.TrimSuffix(strings.Repeat("aa:", 64), ":")
	sha1FP := strings.TrimSuffix(strings.Repeat("bb:", 20), ":")
	for _, tc := range []struct {
		name string
		sdp  string
	}{
		{"extra sha-512 line", sdp + "a=fingerprint:sha-512 " + sha512FP + "\r\n"},
		{"sha-512 before sha-256", "v=0\r\na=fingerprint:sha-512 " + sha512FP + "\r\na=fingerprint:sha-256 " + fpLower + "\r\n"},
		{"extra sha-1 line", sdp + "a=fingerprint:sha-1 " + sha1FP + "\r\n"},
		{"malformed fingerprint without space", sdp + "a=fingerprint:sha-256\r\n"},
		{"malformed fingerprint garbage", sdp + "a=fingerprint:invalid\r\n"},
	} {
		if _, err := ExtractDTLSFingerprint(tc.sdp); !errors.Is(err, ErrMissingFingerprint) {
			t.Errorf("%s: expected ErrMissingFingerprint, got %v", tc.name, err)
		}
	}

	// Verify formatSHA256Fingerprint matches normalizeSHA256Fingerprint output.
	certDigest := sha256.Sum256([]byte("sample-dtls-certificate-der"))
	formatted := formatSHA256Fingerprint(certDigest)
	if normalized, ok := normalizeSHA256Fingerprint(formatted); !ok || normalized != formatted {
		t.Fatalf("formatSHA256Fingerprint produced non-canonical output %q", formatted)
	}

	otherFP := "00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF"
	mac := ComputeHandshakeMAC(authKey, "client", fp, otherFP, "c-nonce-12345678", "s-nonce-12345678")
	if !VerifyHandshakeMAC(authKey, "client", fp, otherFP, "c-nonce-12345678", "s-nonce-12345678", mac) {
		t.Fatal("expected valid handshake MAC to verify")
	}
	if VerifyHandshakeMAC(authKey, "daemon", fp, otherFP, "c-nonce-12345678", "s-nonce-12345678", mac) {
		t.Error("expected wrong role to fail verification")
	}
	if VerifyHandshakeMAC(authKey, "client", otherFP, fp, "c-nonce-12345678", "s-nonce-12345678", mac) {
		t.Error("expected swapped fingerprints to fail verification")
	}
	if VerifyHandshakeMAC(authKey, "client", fp, otherFP, "tampered-nonce!!", "s-nonce-12345678", mac) {
		t.Error("expected wrong nonce to fail verification")
	}
}

func TestAuthStoreHostCachePermissionsAndRotation(t *testing.T) {
	stateDir := filepath.Join(t.TempDir(), "p2p-state")
	workspace := t.TempDir()
	t.Setenv(EnvStateDir, stateDir)

	store, err := OpenAuthStore(workspace)
	if err != nil {
		t.Fatalf("OpenAuthStore: %v", err)
	}
	initialCode := store.AuthCode()
	if len(initialCode) < MinAuthCodeLen {
		t.Fatalf("expected auth code >= %d chars, got %d", MinAuthCodeLen, len(initialCode))
	}
	if strings.Contains(store.FilePath(), ".jokateko") {
		t.Fatalf("host cache must never live inside .jokateko/: %s", store.FilePath())
	}

	if runtime.GOOS != "windows" {
		dirInfo, err := os.Stat(stateDir)
		if err != nil {
			t.Fatal(err)
		}
		if perm := dirInfo.Mode().Perm(); perm != 0o700 {
			t.Errorf("expected state dir mode 0700, got %04o", perm)
		}
		fileInfo, err := os.Stat(store.FilePath())
		if err != nil {
			t.Fatal(err)
		}
		if perm := fileInfo.Mode().Perm(); perm != 0o600 {
			t.Errorf("expected cache file mode 0600, got %04o", perm)
		}
	}

	// Reopening preserves the exact same auth code and VAPID keys.
	vapidPub := store.VAPIDPublicKey()
	store2, err := OpenAuthStore(workspace)
	if err != nil {
		t.Fatalf("reopen OpenAuthStore: %v", err)
	}
	if store2.AuthCode() != initialCode {
		t.Fatalf("expected persisted auth code %q, got %q", initialCode, store2.AuthCode())
	}
	if store2.VAPIDPublicKey() != vapidPub {
		t.Fatal("expected persisted VAPID public key")
	}

	// Add a push subscription, then rotate: code changes and subscriptions are cleared.
	if err := store2.UpsertPushSubscription(PushSubscription{
		Endpoint: "https://push.example.com/sub/1",
		P256DH:   "dummy",
		Auth:     "dummy",
	}); err != nil {
		t.Fatalf("UpsertPushSubscription: %v", err)
	}
	if store2.PushSubscriptionCount() != 1 {
		t.Fatalf("expected 1 push subscription, got %d", store2.PushSubscriptionCount())
	}

	rotatedCode, rotatedAt, err := store2.Rotate()
	if err != nil {
		t.Fatalf("Rotate: %v", err)
	}
	if rotatedCode == initialCode || len(rotatedCode) < MinAuthCodeLen {
		t.Fatalf("expected fresh rotated code, got %q", rotatedCode)
	}
	if rotatedAt == "" {
		t.Error("expected rotated_at timestamp")
	}
	if store2.PushSubscriptionCount() != 0 {
		t.Errorf("expected Rotate to clear push subscriptions, got %d", store2.PushSubscriptionCount())
	}

	// Rejecting short stored auth code regenerates cleanly.
	raw, err := os.ReadFile(store2.FilePath())
	if err != nil {
		t.Fatal(err)
	}
	var fileState hostStateFile
	if err := json.Unmarshal(raw, &fileState); err != nil {
		t.Fatal(err)
	}
	fileState.AuthCode = "short-code"
	badData, _ := json.Marshal(fileState)
	if err := os.WriteFile(store2.FilePath(), badData, 0o600); err != nil {
		t.Fatal(err)
	}
	store3, err := OpenAuthStore(workspace)
	if err != nil {
		t.Fatalf("OpenAuthStore after short code: %v", err)
	}
	if len(store3.AuthCode()) < MinAuthCodeLen || store3.AuthCode() == "short-code" {
		t.Fatalf("expected short stored code to be regenerated, got %q", store3.AuthCode())
	}

	// Verify BuildPairURL puts payload strictly in fragment.
	pairURL := BuildPairURL("", store3.AuthCode(), "https://signal.example.com", "Demo")
	prefix, frag, ok := strings.Cut(pairURL, "/#pair=")
	if !ok || prefix != DefaultPWABaseURL {
		t.Fatalf("unexpected pair URL format: %q", pairURL)
	}
	decoded, err := base64.RawURLEncoding.DecodeString(frag)
	if err != nil {
		t.Fatalf("decode pair fragment: %v", err)
	}
	var link pairLinkPayload
	if err := json.Unmarshal(decoded, &link); err != nil {
		t.Fatalf("unmarshal pair payload: %v", err)
	}
	if link.V != 1 || link.Code != store3.AuthCode() || link.Signal != "https://signal.example.com" || link.Name != "Demo" {
		t.Fatalf("unexpected pair payload: %+v", link)
	}
}

func TestAuthRateLimiterSlidingWindow(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC)
	lim := newAuthRateLimiter(maxAuthFailuresPerMinute, authFailureWindow)
	lim.now = func() time.Time { return now }

	for i := range maxAuthFailuresPerMinute {
		if !lim.Allow() {
			t.Fatalf("expected failure %d to be allowed before cap", i)
		}
		lim.RecordFailure()
	}
	if lim.Allow() {
		t.Fatal("expected rate limiter to block after 10 failures in 1 minute")
	}

	now = now.Add(authFailureWindow + time.Second)
	if !lim.Allow() {
		t.Fatal("expected rate limiter to recover after window elapses")
	}
}
