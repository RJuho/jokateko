package p2p

import (
	"crypto/ecdh"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	json "encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	// EnvStateDir overrides the host-local directory used to cache P2P auth codes,
	// VAPID keys, and push subscriptions. Never points inside .jokateko/.
	EnvStateDir = "JOKATEKO_P2P_STATE_DIR"

	// DefaultPWABaseURL is the canonical hosted PWA origin for pairing links.
	DefaultPWABaseURL = "https://jokateko.dev"

	hostStateVersion     = 1
	maxPushSubscriptions = 64
	p256PublicKeyBytes   = 65
	p256PrivateKeyBytes  = 32
)

// PushSubscription stores one Web Push subscription registered by an authenticated PWA peer.
type PushSubscription struct {
	Endpoint  string `json:"endpoint"`
	P256DH    string `json:"p256dh"`
	Auth      string `json:"auth"`
	CreatedAt string `json:"created_at,omitempty"`
}

type hostStateFile struct {
	Version           int                `json:"version"`
	Workspace         string             `json:"workspace"`
	AuthCode          string             `json:"auth_code"`
	CreatedAt         string             `json:"created_at"`
	RotatedAt         string             `json:"rotated_at,omitempty"`
	VAPIDPublicKey    string             `json:"vapid_public_key"`
	VAPIDPrivateKey   string             `json:"vapid_private_key"`
	PushSubscriptions []PushSubscription `json:"push_subscriptions,omitempty"`
}

// AuthStore persists a workspace's P2P authentication code, P-256 VAPID keypair,
// and push subscriptions in a host-local 0600 JSON cache outside the repository.
type AuthStore struct {
	mu       sync.RWMutex
	filePath string
	state    hostStateFile
}

// StateDir returns the host-local state directory (JOKATEKO_P2P_STATE_DIR or
// os.UserConfigDir()/jokateko).
func StateDir() (string, error) {
	if override := strings.TrimSpace(os.Getenv(EnvStateDir)); override != "" {
		return filepath.Clean(override), nil
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("p2p: resolve user config dir: %w", err)
	}
	return filepath.Join(base, "jokateko"), nil
}

// CanonicalWorkspace resolves workspaceDir to a clean, symlink-evaluated path.
func CanonicalWorkspace(workspaceDir string) (string, error) {
	abs, err := filepath.Abs(workspaceDir)
	if err != nil {
		return "", fmt.Errorf("p2p: resolve workspace dir %q: %w", workspaceDir, err)
	}
	clean := filepath.Clean(abs)
	if resolved, err := filepath.EvalSymlinks(clean); err == nil {
		return filepath.Clean(resolved), nil
	}
	return clean, nil
}

// CacheFilePath returns the deterministic host cache file path for workspaceDir.
func CacheFilePath(workspaceDir string) (string, string, error) {
	stateDir, err := StateDir()
	if err != nil {
		return "", "", err
	}
	canon, err := CanonicalWorkspace(workspaceDir)
	if err != nil {
		return "", "", err
	}
	sum := sha256.Sum256([]byte(canon))
	name := fmt.Sprintf("p2p-%s.json", hex.EncodeToString(sum[:8]))
	return filepath.Join(stateDir, name), canon, nil
}

// OpenAuthStore loads or initializes the host-local P2P credential store for workspaceDir.
// Stored auth codes shorter than MinAuthCodeLen or corrupted files are regenerated cleanly.
func OpenAuthStore(workspaceDir string) (*AuthStore, error) {
	filePath, canon, err := CacheFilePath(workspaceDir)
	if err != nil {
		return nil, err
	}

	var state hostStateFile
	needsSave := false

	raw, err := os.ReadFile(filePath)
	if err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			return nil, fmt.Errorf("p2p: read auth cache %q: %w", filePath, err)
		}
		needsSave = true
	} else {
		if unmarshalErr := json.Unmarshal(raw, &state); unmarshalErr != nil {
			state = hostStateFile{}
			needsSave = true
		}
	}

	if state.Version != hostStateVersion {
		state.Version = hostStateVersion
		needsSave = true
	}
	if state.Workspace != canon {
		state.Workspace = canon
		needsSave = true
	}

	now := time.Now().UTC().Format(time.RFC3339)
	if ValidateAuthCode(state.AuthCode) != nil {
		code, genErr := GenerateAuthCode()
		if genErr != nil {
			return nil, genErr
		}
		state.AuthCode = code
		if state.CreatedAt == "" {
			state.CreatedAt = now
		} else {
			state.RotatedAt = now
		}
		state.PushSubscriptions = nil
		needsSave = true
	}
	if state.CreatedAt == "" {
		state.CreatedAt = now
		needsSave = true
	}

	if !validVAPIDKeys(state.VAPIDPublicKey, state.VAPIDPrivateKey) {
		pubB64, privB64, keyErr := generateVAPIDKeyPair()
		if keyErr != nil {
			return nil, keyErr
		}
		state.VAPIDPublicKey = pubB64
		state.VAPIDPrivateKey = privB64
		needsSave = true
	}

	store := &AuthStore{
		filePath: filePath,
		state:    state,
	}
	if needsSave {
		if err := store.saveLocked(); err != nil {
			return nil, err
		}
	}
	return store, nil
}

// FilePath returns the absolute path of the host-local credential cache file.
func (s *AuthStore) FilePath() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.filePath
}

// AuthCode returns the active P2P authentication code.
func (s *AuthStore) AuthCode() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state.AuthCode
}

// CreatedAt returns the RFC3339 timestamp when the host state was first created.
func (s *AuthStore) CreatedAt() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state.CreatedAt
}

// RotatedAt returns the RFC3339 timestamp of the last auth code rotation, if any.
func (s *AuthStore) RotatedAt() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state.RotatedAt
}

// VAPIDPublicKey returns the base64url-encoded 65-byte uncompressed P-256 VAPID public key.
func (s *AuthStore) VAPIDPublicKey() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state.VAPIDPublicKey
}

// VAPIDKeyPair returns the raw uncompressed public key (65 bytes) and raw private scalar (32 bytes).
func (s *AuthStore) VAPIDKeyPair() (pub []byte, priv []byte, err error) {
	s.mu.RLock()
	pubStr := s.state.VAPIDPublicKey
	privStr := s.state.VAPIDPrivateKey
	s.mu.RUnlock()

	pub, err = base64.RawURLEncoding.DecodeString(pubStr)
	if err != nil || len(pub) != p256PublicKeyBytes {
		return nil, nil, errors.New("p2p: invalid stored VAPID public key")
	}
	priv, err = base64.RawURLEncoding.DecodeString(privStr)
	if err != nil || len(priv) != p256PrivateKeyBytes {
		return nil, nil, errors.New("p2p: invalid stored VAPID private key")
	}
	return pub, priv, nil
}

// Rotate generates a new 43-character auth code, updates rotated_at, clears all stored
// push subscriptions, and atomically persists the host cache.
func (s *AuthStore) Rotate() (newCode string, rotatedAt string, err error) {
	code, err := GenerateAuthCode()
	if err != nil {
		return "", "", err
	}
	now := time.Now().UTC().Format(time.RFC3339)

	s.mu.Lock()
	defer s.mu.Unlock()

	prev := s.state
	s.state.AuthCode = code
	s.state.RotatedAt = now
	s.state.PushSubscriptions = nil

	if err := s.saveLocked(); err != nil {
		s.state = prev
		return "", "", err
	}
	return code, now, nil
}

// ListPushSubscriptions returns a copy of all stored Web Push subscriptions.
func (s *AuthStore) ListPushSubscriptions() []PushSubscription {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return slices.Clone(s.state.PushSubscriptions)
}

// PushSubscriptionCount returns the number of registered Web Push subscriptions.
func (s *AuthStore) PushSubscriptionCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.state.PushSubscriptions)
}

// UpsertPushSubscription inserts or replaces a Web Push subscription keyed by endpoint.
func (s *AuthStore) UpsertPushSubscription(sub PushSubscription) error {
	sub.Endpoint = strings.TrimSpace(sub.Endpoint)
	sub.P256DH = strings.TrimSpace(sub.P256DH)
	sub.Auth = strings.TrimSpace(sub.Auth)
	if sub.Endpoint == "" || sub.P256DH == "" || sub.Auth == "" {
		return errors.New("p2p: push subscription requires endpoint, p256dh, and auth")
	}
	if sub.CreatedAt == "" {
		sub.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	prev := slices.Clone(s.state.PushSubscriptions)
	idx := slices.IndexFunc(s.state.PushSubscriptions, func(existing PushSubscription) bool {
		return existing.Endpoint == sub.Endpoint
	})
	if idx >= 0 {
		s.state.PushSubscriptions[idx] = sub
	} else {
		if len(s.state.PushSubscriptions) >= maxPushSubscriptions {
			// Evict oldest subscription to keep host cache bounded.
			s.state.PushSubscriptions = append(s.state.PushSubscriptions[1:], sub)
		} else {
			s.state.PushSubscriptions = append(s.state.PushSubscriptions, sub)
		}
	}

	if err := s.saveLocked(); err != nil {
		s.state.PushSubscriptions = prev
		return err
	}
	return nil
}

// RemovePushSubscription deletes a Web Push subscription matching endpoint.
func (s *AuthStore) RemovePushSubscription(endpoint string) error {
	endpoint = strings.TrimSpace(endpoint)
	if endpoint == "" {
		return nil
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	prev := slices.Clone(s.state.PushSubscriptions)
	filtered := slices.DeleteFunc(slices.Clone(s.state.PushSubscriptions), func(sub PushSubscription) bool {
		return sub.Endpoint == endpoint
	})
	if len(filtered) == len(s.state.PushSubscriptions) {
		return nil
	}
	s.state.PushSubscriptions = filtered
	if err := s.saveLocked(); err != nil {
		s.state.PushSubscriptions = prev
		return err
	}
	return nil
}

func (s *AuthStore) saveLocked() error {
	data, err := json.Marshal(s.state)
	if err != nil {
		return fmt.Errorf("p2p: encode auth cache: %w", err)
	}
	data = append(data, '\n')
	return writeSecretFileAtomically(s.filePath, data)
}

// writeSecretFileAtomically writes data to targetPath with 0700 parent dir and
// 0600 file permissions using temp file + fsync + chmod + rename.
func writeSecretFileAtomically(targetPath string, data []byte) error {
	dir := filepath.Dir(targetPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("p2p: create state dir %q: %w", dir, err)
	}
	if runtime.GOOS != "windows" {
		_ = os.Chmod(dir, 0o700)
	}

	tmp, err := os.CreateTemp(dir, ".p2p-*.tmp")
	if err != nil {
		return fmt.Errorf("p2p: create temp auth cache: %w", err)
	}
	tmpPath := tmp.Name()
	var committed bool
	defer func() {
		if !committed {
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
		}
	}()

	if err := tmp.Chmod(0o600); err != nil && runtime.GOOS != "windows" {
		return fmt.Errorf("p2p: chmod temp auth cache: %w", err)
	}
	if _, err := tmp.Write(data); err != nil {
		return fmt.Errorf("p2p: write temp auth cache: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		return fmt.Errorf("p2p: sync temp auth cache: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("p2p: close temp auth cache: %w", err)
	}
	if err := os.Rename(tmpPath, targetPath); err != nil {
		return fmt.Errorf("p2p: rename auth cache: %w", err)
	}
	committed = true
	syncDirBestEffort(dir)
	return nil
}

func syncDirBestEffort(dir string) {
	if runtime.GOOS == "windows" {
		return
	}
	d, err := os.Open(dir)
	if err != nil {
		return
	}
	_ = d.Sync()
	_ = d.Close()
}

func generateVAPIDKeyPair() (pubB64, privB64 string, err error) {
	priv, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return "", "", fmt.Errorf("p2p: generate VAPID keypair: %w", err)
	}
	pubB64 = base64.RawURLEncoding.EncodeToString(priv.PublicKey().Bytes())
	privB64 = base64.RawURLEncoding.EncodeToString(priv.Bytes())
	return pubB64, privB64, nil
}

func validVAPIDKeys(pubB64, privB64 string) bool {
	pubBytes, err := base64.RawURLEncoding.DecodeString(pubB64)
	if err != nil || len(pubBytes) != p256PublicKeyBytes {
		return false
	}
	privBytes, err := base64.RawURLEncoding.DecodeString(privB64)
	if err != nil || len(privBytes) != p256PrivateKeyBytes {
		return false
	}
	priv, err := ecdh.P256().NewPrivateKey(privBytes)
	if err != nil {
		return false
	}
	return slices.Equal(priv.PublicKey().Bytes(), pubBytes)
}

type pairLinkPayload struct {
	V      int    `json:"v"`
	Code   string `json:"code"`
	Signal string `json:"signal,omitempty"`
	Name   string `json:"name,omitempty"`
}

// BuildPairURL encodes pairing metadata into a URL fragment for the hosted PWA.
// The fragment is never transmitted in HTTP requests to the static host.
func BuildPairURL(pwaBaseURL, authCode, signalingURL, projectName string) string {
	base := strings.TrimRight(strings.TrimSpace(pwaBaseURL), "/")
	if base == "" {
		base = DefaultPWABaseURL
	}
	payload := pairLinkPayload{
		V:      1,
		Code:   authCode,
		Signal: strings.TrimSpace(signalingURL),
		Name:   strings.TrimSpace(projectName),
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return base + "/"
	}
	return base + "/#pair=" + base64.RawURLEncoding.EncodeToString(raw)
}
