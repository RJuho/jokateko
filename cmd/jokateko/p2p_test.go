package main

import (
	"bytes"
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/p2p"
)

type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func TestCLI_P2PCodeStatusRotateOfflineAndOnline(t *testing.T) {
	t.Setenv(p2p.EnvStateDir, t.TempDir())
	t.Setenv(config.EnvP2PSignalingURL, "")
	dir := t.TempDir()

	// Initialize workspace first.
	var out, errOut bytes.Buffer
	if code := run(t.Context(), []string{"init", "-dir", dir}, &out, &errOut); code != 0 {
		t.Fatalf("init failed: %s", errOut.String())
	}

	// 1. Offline: `jokateko p2p code` generates and prints auth code & pairing URL.
	out.Reset()
	errOut.Reset()
	if code := run(t.Context(), []string{"p2p", "code", "-dir", dir}, &out, &errOut); code != 0 {
		t.Fatalf("p2p code failed: %s", errOut.String())
	}
	codeOut := out.String()
	if !strings.Contains(codeOut, "Auth Code:") || !strings.Contains(codeOut, "https://jokateko.dev/#pair=") {
		t.Fatalf("unexpected p2p code output:\n%s", codeOut)
	}
	var initialCode string
	for line := range strings.SplitSeq(codeOut, "\n") {
		if v, ok := strings.CutPrefix(line, "Auth Code:"); ok {
			initialCode = strings.TrimSpace(v)
		}
	}
	if len(initialCode) < p2p.MinAuthCodeLen {
		t.Fatalf("invalid extracted auth code: %q", initialCode)
	}

	// 2. Offline: `jokateko p2p status` reports offline + host cache.
	out.Reset()
	errOut.Reset()
	if code := run(t.Context(), []string{"p2p", "status", "-dir", dir, "-port", "1"}, &out, &errOut); code != 0 {
		t.Fatalf("p2p status offline failed: %s", errOut.String())
	}
	if !strings.Contains(out.String(), "Daemon:       offline") {
		t.Fatalf("expected offline status, got:\n%s", out.String())
	}

	// 3. Offline: `jokateko p2p rotate` rotates host cache directly.
	out.Reset()
	errOut.Reset()
	if code := run(t.Context(), []string{"p2p", "rotate", "-dir", dir, "-port", "1"}, &out, &errOut); code != 0 {
		t.Fatalf("p2p rotate offline failed: %s", errOut.String())
	}
	if strings.Contains(out.String(), initialCode) {
		t.Fatal("expected rotated code to differ from initial code")
	}

	// 4. Online: start `jokateko serve -p2p` on a free port, verify startup stdout lines,
	// ensure auth code appears on stdout line 3 and never on stderr, then run `p2p status` and `p2p rotate` against it!
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()

	serveCtx, serveCancel := context.WithCancel(t.Context())
	defer serveCancel()
	var serveOut, serveErr syncBuffer
	serveDone := make(chan int, 1)
	go func() {
		serveDone <- run(serveCtx, []string{"serve", "-dir", dir, "-port", strconv.Itoa(port), "-p2p"}, &serveOut, &serveErr)
	}()

	// Wait until daemon /api/health responds.
	healthURL := "http://127.0.0.1:" + strconv.Itoa(port) + "/api/health"
	deadline := time.Now().Add(5 * time.Second)
	for {
		resp, err := http.Get(healthURL)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				break
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("serve -p2p did not become healthy; stdout=%q stderr=%q", serveOut.String(), serveErr.String())
		}
		time.Sleep(25 * time.Millisecond)
	}

	// Wait for the three startup stdout lines (server starts listening before printing them).
	for strings.Count(serveOut.String(), "\n") < 3 {
		if time.Now().After(deadline) {
			t.Fatalf("serve -p2p did not print startup lines; stdout=%q stderr=%q", serveOut.String(), serveErr.String())
		}
		time.Sleep(10 * time.Millisecond)
	}

	// Verify startup stdout preserves first two lines, prints auth code on line 3, and never prints it to stderr.
	lines := strings.Split(strings.TrimSpace(serveOut.String()), "\n")
	if len(lines) < 3 ||
		!strings.HasPrefix(lines[0], "Jokateko daemon active: http://") ||
		!strings.HasPrefix(lines[1], "Serving project ") {
		t.Fatalf("startup stdout lines changed:\n%s", serveOut.String())
	}

	authStore, err := p2p.OpenAuthStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	wantLine3 := "Remote P2P enabled — Auth code: " + authStore.AuthCode()
	if lines[2] != wantLine3 {
		t.Fatalf("startup stdout line 3 = %q, want %q", lines[2], wantLine3)
	}
	if !strings.Contains(serveOut.String(), authStore.AuthCode()) {
		t.Fatalf("expected serve stdout to contain active P2P auth code:\n%s", serveOut.String())
	}
	if strings.Contains(serveErr.String(), authStore.AuthCode()) {
		t.Fatal("jokateko serve must never log the plaintext P2P auth code to stderr")
	}

	// Online `jokateko p2p status` talks to the live daemon.
	out.Reset()
	errOut.Reset()
	if code := run(t.Context(), []string{"p2p", "status", "-dir", dir, "-port", strconv.Itoa(port)}, &out, &errOut); code != 0 {
		t.Fatalf("p2p status online failed: %s", errOut.String())
	}
	if !strings.Contains(out.String(), "Daemon:       online") || !strings.Contains(out.String(), "P2P Enabled:  true") {
		t.Fatalf("unexpected online p2p status:\n%s", out.String())
	}

	// Online `jokateko p2p rotate` rotates via POST /api/local/p2p/rotate.
	out.Reset()
	errOut.Reset()
	if code := run(t.Context(), []string{"p2p", "rotate", "-dir", dir, "-port", strconv.Itoa(port)}, &out, &errOut); code != 0 {
		t.Fatalf("p2p rotate online failed: %s", errOut.String())
	}
	if !strings.Contains(out.String(), "via running daemon") {
		t.Fatalf("expected daemon-driven rotation, got:\n%s", out.String())
	}

	serveCancel()
	if code := <-serveDone; code != 0 {
		t.Fatalf("serve exited with %d: %s", code, serveErr.String())
	}
}

func TestCLI_SignalSubcommand(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	var out, errOut syncBuffer
	done := make(chan int, 1)
	go func() {
		done <- run(ctx, []string{"signal", "-addr", "127.0.0.1:0"}, &out, &errOut)
	}()

	var baseURL string
	deadline := time.Now().Add(3 * time.Second)
	for {
		s := out.String()
		if _, after, ok := strings.Cut(s, "Jokateko signaling relay active: "); ok {
			if line, _, hasNL := strings.Cut(after, "\n"); hasNL {
				baseURL = strings.TrimSpace(line)
				break
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("signal relay did not start: stdout=%q stderr=%q", out.String(), errOut.String())
		}
		time.Sleep(15 * time.Millisecond)
	}

	resp, err := http.Get(baseURL + "/healthz")
	if err != nil {
		t.Fatalf("GET /healthz: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /healthz status: got %d, want 200", resp.StatusCode)
	}

	cancel()
	if code := <-done; code != 0 {
		t.Fatalf("signal exited with %d: %s", code, errOut.String())
	}
}

func TestCLI_ServePortZeroWithSignalingURL(t *testing.T) {
	t.Setenv(p2p.EnvStateDir, t.TempDir())
	dir := t.TempDir()

	var out, errOut bytes.Buffer
	if code := run(t.Context(), []string{"init", "-dir", dir}, &out, &errOut); code != 0 {
		t.Fatalf("init failed: %s", errOut.String())
	}

	relay := httptest.NewServer(p2p.NewRelayHandler())
	defer relay.Close()

	// 1. -port 0 alongside a valid loopback -signaling-url must start cleanly.
	serveCtx, serveCancel := context.WithCancel(t.Context())
	defer serveCancel()
	var serveOut, serveErr syncBuffer
	serveDone := make(chan int, 1)
	go func() {
		serveDone <- run(serveCtx, []string{
			"serve", "-dir", dir, "-port", "0", "-p2p", "-signaling-url", relay.URL,
		}, &serveOut, &serveErr)
	}()

	var baseURL string
	deadline := time.Now().Add(5 * time.Second)
	for {
		s := serveOut.String()
		if _, after, ok := strings.Cut(s, "Jokateko daemon active: "); ok {
			if line, _, hasNL := strings.Cut(after, "\n"); hasNL {
				baseURL = strings.TrimSpace(line)
				break
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("serve -port 0 -p2p -signaling-url did not start; stdout=%q stderr=%q", serveOut.String(), serveErr.String())
		}
		time.Sleep(20 * time.Millisecond)
	}

	resp, err := http.Get(baseURL + "/api/health")
	if err != nil {
		t.Fatalf("GET /api/health: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/health status: got %d, want 200", resp.StatusCode)
	}

	serveCancel()
	if code := <-serveDone; code != 0 {
		t.Fatalf("serve exited with %d: %s", code, serveErr.String())
	}

	// 2. -port 0 alongside an invalid non-loopback http:// -signaling-url must still fail CFG-013 (not CFG-004).
	out.Reset()
	errOut.Reset()
	code := run(t.Context(), []string{
		"serve", "-dir", dir, "-port", "0", "-p2p", "-signaling-url", "http://example.com",
	}, &out, &errOut)
	if code == 0 {
		t.Fatal("expected serve to reject non-loopback http:// signaling-url")
	}
	errStr := errOut.String()
	if !strings.Contains(errStr, "CFG-013") || strings.Contains(errStr, "CFG-004") {
		t.Fatalf("expected CFG-013 error without CFG-004, got: %s", errStr)
	}
}

func TestCLI_ServeP2PDefaultAndOverrides(t *testing.T) {
	cases := []struct {
		name        string
		configTOML  string
		envEnabled  string
		extraArgs   []string
		wantEnabled bool
	}{
		{
			name:        "enabled by default",
			wantEnabled: true,
		},
		{
			name:        "disabled by config.toml",
			configTOML:  "\n[p2p]\nenabled = false\n",
			wantEnabled: false,
		},
		{
			name:        "disabled by -p2p=false flag overriding config.toml",
			configTOML:  "\n[p2p]\nenabled = true\n",
			extraArgs:   []string{"-p2p=false"},
			wantEnabled: false,
		},
		{
			name:        "enabled by -p2p=true flag overriding config.toml",
			configTOML:  "\n[p2p]\nenabled = false\n",
			extraArgs:   []string{"-p2p=true"},
			wantEnabled: true,
		},
		{
			name:        "disabled by JOKATEKO_P2P_ENABLED=false",
			envEnabled:  "false",
			wantEnabled: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv(p2p.EnvStateDir, t.TempDir())
			t.Setenv(config.EnvP2PEnabled, tc.envEnabled)
			t.Setenv(config.EnvP2PSignalingURL, "")
			dir := t.TempDir()

			var out, errOut bytes.Buffer
			if code := run(t.Context(), []string{"init", "-dir", dir}, &out, &errOut); code != 0 {
				t.Fatalf("init failed: %s", errOut.String())
			}

			if tc.configTOML != "" {
				cfgPath := filepath.Join(dir, ".jokateko", "config.toml")
				f, err := os.OpenFile(cfgPath, os.O_APPEND|os.O_WRONLY, 0)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := f.WriteString(tc.configTOML); err != nil {
					_ = f.Close()
					t.Fatal(err)
				}
				if err := f.Close(); err != nil {
					t.Fatal(err)
				}
			}

			serveCtx, serveCancel := context.WithCancel(t.Context())
			defer serveCancel()
			var serveOut, serveErr syncBuffer
			serveDone := make(chan int, 1)
			args := append([]string{"serve", "-dir", dir, "-port", "0"}, tc.extraArgs...)
			go func() {
				serveDone <- run(serveCtx, args, &serveOut, &serveErr)
			}()

			var baseURL string
			deadline := time.Now().Add(5 * time.Second)
			for {
				if _, after, ok := strings.Cut(serveOut.String(), "Jokateko daemon active: "); ok {
					if line, _, hasNL := strings.Cut(after, "\n"); hasNL {
						baseURL = strings.TrimSpace(line)
						break
					}
				}
				if time.Now().After(deadline) {
					t.Fatalf("serve did not start; stdout=%q stderr=%q", serveOut.String(), serveErr.String())
				}
				time.Sleep(20 * time.Millisecond)
			}

			status, err := fetchDaemonP2PStatus(t.Context(), baseURL)
			if err != nil {
				t.Fatalf("GET /api/local/p2p/status: %v", err)
			}
			if status.Enabled != tc.wantEnabled {
				t.Errorf("GET /api/local/p2p/status enabled = %v, want %v (stdout=%q)", status.Enabled, tc.wantEnabled, serveOut.String())
			}

			serveCancel()
			if code := <-serveDone; code != 0 {
				t.Fatalf("serve exited with %d: %s", code, serveErr.String())
			}
			if !tc.wantEnabled && strings.Contains(serveOut.String(), "Auth code:") {
				t.Errorf("expected serve stdout not to contain Auth code when P2P is disabled, got:\n%s", serveOut.String())
			}
			if tc.wantEnabled && !strings.Contains(serveOut.String(), "Auth code:") {
				t.Errorf("expected serve stdout to contain Auth code when P2P is enabled, got:\n%s", serveOut.String())
			}
		})
	}
}
