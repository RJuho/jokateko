package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/p2p"
	"github.com/RJuho/jokateko/internal/server"
)

func cmdP2P(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 || args[0] == "-h" || args[0] == "--help" || args[0] == "help" {
		printP2PUsage(stdout)
		if len(args) == 0 {
			return 1
		}
		return 0
	}

	subcmd := args[0]
	fs := flag.NewFlagSet("p2p "+subcmd, flag.ContinueOnError)
	fs.SetOutput(stderr)
	dirFlag := fs.String("dir", ".", "Project root directory")
	portFlag := fs.Int("port", -1, "Running daemon HTTP port (overrides config.toml)")

	if err := fs.Parse(args[1:]); err != nil {
		return 1
	}

	if err := requireDir(*dirFlag); err != nil {
		fmt.Fprintf(stderr, "%v\n", err)
		return 1
	}
	workspaceDir, err := filepath.Abs(*dirFlag)
	if err != nil {
		fmt.Fprintf(stderr, "failed to resolve directory %q: %v\n", *dirFlag, err)
		return 1
	}

	cfg, err := config.Load(workspaceDir)
	if err != nil {
		fmt.Fprintf(stderr, "failed to load configuration: %v\n", err)
		return 1
	}
	if *portFlag >= 0 {
		cfg.Server.Port = *portFlag
	}

	switch subcmd {
	case "code":
		return runP2PCode(workspaceDir, cfg, stdout, stderr)
	case "rotate":
		return runP2PRotate(ctx, workspaceDir, cfg, stdout, stderr)
	case "status":
		return runP2PStatus(ctx, workspaceDir, cfg, stdout, stderr)
	default:
		fmt.Fprintf(stderr, "unknown p2p subcommand: %q\n", subcmd)
		printP2PUsage(stderr)
		return 1
	}
}

func printP2PUsage(out io.Writer) {
	fmt.Fprintln(out, `Usage:
  jokateko p2p <status|code|rotate> [-dir PATH] [-port PORT]

Subcommands:
  status    Show daemon P2P status, signaling connection, and connected peers
  code      Display (or initialize) the workspace P2P authentication code and pairing URL
  rotate    Rotate the authentication code (immediately disconnects all paired remote peers)`)
}

func runP2PCode(workspaceDir string, cfg *config.Config, stdout, stderr io.Writer) int {
	authStore, err := p2p.OpenAuthStore(workspaceDir)
	if err != nil {
		fmt.Fprintf(stderr, "failed to load P2P auth cache: %v\n", err)
		return 1
	}
	code := authStore.AuthCode()
	pairURL := p2p.BuildPairURL("", code, cfg.P2P.SignalingURL, cfg.Project.Name)

	fmt.Fprintf(stdout, "Project:   %s\n", cfg.Project.Name)
	fmt.Fprintf(stdout, "Auth Code: %s\n", code)
	fmt.Fprintf(stdout, "Pair URL:  %s\n", pairURL)
	fmt.Fprintf(stdout, "Cache:     %s\n", authStore.FilePath())
	return 0
}

func runP2PRotate(ctx context.Context, workspaceDir string, cfg *config.Config, stdout, stderr io.Writer) int {
	baseURL := localDaemonBaseURL(cfg)
	if probeMatchingDaemon(ctx, baseURL, workspaceDir) {
		res, handled, err := rotateViaDaemon(ctx, baseURL)
		if err != nil {
			fmt.Fprintf(stderr, "failed to rotate via running daemon: %v\n", err)
			return 1
		}
		if handled {
			fmt.Fprintf(stdout, "Rotated P2P authentication code via running daemon (%d peers disconnected).\n", res.DisconnectedPeers)
			fmt.Fprintf(stdout, "Auth Code: %s\n", res.AuthCode)
			fmt.Fprintf(stdout, "Pair URL:  %s\n", res.PairURL)
			return 0
		}
	}

	authStore, err := p2p.OpenAuthStore(workspaceDir)
	if err != nil {
		fmt.Fprintf(stderr, "failed to load P2P auth cache: %v\n", err)
		return 1
	}
	newCode, _, err := authStore.Rotate()
	if err != nil {
		fmt.Fprintf(stderr, "failed to rotate P2P auth code: %v\n", err)
		return 1
	}
	pairURL := p2p.BuildPairURL("", newCode, cfg.P2P.SignalingURL, cfg.Project.Name)
	fmt.Fprintln(stdout, "Rotated P2P authentication code in host cache (daemon offline or P2P inactive).")
	fmt.Fprintf(stdout, "Auth Code: %s\n", newCode)
	fmt.Fprintf(stdout, "Pair URL:  %s\n", pairURL)
	return 0
}

func runP2PStatus(ctx context.Context, workspaceDir string, cfg *config.Config, stdout, stderr io.Writer) int {
	baseURL := localDaemonBaseURL(cfg)
	if probeMatchingDaemon(ctx, baseURL, workspaceDir) {
		status, err := fetchDaemonP2PStatus(ctx, baseURL)
		if err != nil {
			fmt.Fprintf(stderr, "failed to query daemon P2P status: %v\n", err)
			return 1
		}
		fmt.Fprintf(stdout, "Daemon:       online (%s)\n", baseURL)
		fmt.Fprintf(stdout, "P2P Enabled:  %v\n", status.Enabled)
		if !status.Enabled {
			return 0
		}
		sigState := "offline"
		if status.SignalingConnected {
			sigState = "connected"
		}
		if status.SignalingURL == "" {
			sigState = "unconfigured (manual SDP only)"
		}
		fmt.Fprintf(stdout, "Signaling:    %s\n", sigState)
		fmt.Fprintf(stdout, "Push Subs:    %d\n", status.PushSubscriptions)
		fmt.Fprintf(stdout, "Peers:        %d\n", len(status.Peers))
		for _, peer := range status.Peers {
			label := peer.ID
			if peer.DeviceName != "" {
				label += " (" + peer.DeviceName + ")"
			}
			fmt.Fprintf(stdout, "  - %s [%s] since %s\n", label, peer.ConnectionType, peer.ConnectedAt)
		}
		return 0
	}

	authStore, err := p2p.OpenAuthStore(workspaceDir)
	if err != nil {
		fmt.Fprintf(stderr, "failed to inspect P2P host cache: %v\n", err)
		return 1
	}
	fmt.Fprintln(stdout, "Daemon:       offline")
	fmt.Fprintf(stdout, "P2P Config:   enabled=%v\n", cfg.P2P.Enabled)
	fmt.Fprintf(stdout, "Cache:        %s\n", authStore.FilePath())
	fmt.Fprintf(stdout, "Push Subs:    %d\n", authStore.PushSubscriptionCount())
	if rotated := authStore.RotatedAt(); rotated != "" {
		fmt.Fprintf(stdout, "Last Rotated: %s\n", rotated)
	}
	return 0
}

func cmdSignal(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("signal", flag.ContinueOnError)
	fs.SetOutput(stderr)
	addrFlag := fs.String("addr", "127.0.0.1:8090", "TCP address to listen on for the blind HTTP/SSE signaling relay")

	if err := fs.Parse(args); err != nil {
		return 1
	}

	ln, err := net.Listen("tcp", strings.TrimSpace(*addrFlag))
	if err != nil {
		fmt.Fprintf(stderr, "failed to bind signaling relay on %q: %v\n", *addrFlag, err)
		return 1
	}

	srv := &http.Server{
		Handler:           p2p.NewRelayHandler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	serveErr := make(chan error, 1)
	go func() {
		err := srv.Serve(ln)
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			serveErr <- err
		}
		close(serveErr)
	}()

	fmt.Fprintf(stdout, "Jokateko signaling relay active: http://%s\n", ln.Addr().String())

	select {
	case err := <-serveErr:
		if err != nil {
			fmt.Fprintf(stderr, "signaling relay error: %v\n", err)
			return 1
		}
		return 0
	case <-ctx.Done():
		fmt.Fprintln(stdout, "\nShutting down signaling relay...")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			fmt.Fprintf(stderr, "error shutting down signaling relay: %v\n", err)
			return 1
		}
		return 0
	}
}

func localDaemonBaseURL(cfg *config.Config) string {
	port := cfg.Server.Port
	if port <= 0 {
		port = 8080
	}
	host := "127.0.0.1"
	if h := cfg.Server.Host; h == "localhost" {
		host = h
	} else if ip := net.ParseIP(h); ip != nil && ip.IsLoopback() {
		host = h
	}
	return "http://" + net.JoinHostPort(host, strconv.Itoa(port))
}

func probeMatchingDaemon(ctx context.Context, baseURL, workspaceDir string) bool {
	probeCtx, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	defer cancel()

	req, err := http.NewRequestWithContext(probeCtx, http.MethodGet, baseURL+"/api/health", nil)
	if err != nil {
		return false
	}
	client := &http.Client{Timeout: 500 * time.Millisecond}
	resp, err := client.Do(req)
	if err != nil {
		return false
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return false
	}
	var health struct {
		Workspace string `json:"workspace"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&health); err != nil {
		return false
	}
	return sameWorkspaceDir(health.Workspace, workspaceDir)
}

func sameWorkspaceDir(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	if filepath.Clean(a) == filepath.Clean(b) {
		return true
	}
	ai, errA := os.Stat(a)
	bi, errB := os.Stat(b)
	return errA == nil && errB == nil && os.SameFile(ai, bi)
}

func fetchDaemonP2PStatus(ctx context.Context, baseURL string) (server.P2PStatus, error) {
	reqCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, baseURL+"/api/local/p2p/status", nil)
	if err != nil {
		return server.P2PStatus{}, err
	}
	resp, err := (&http.Client{Timeout: 2 * time.Second}).Do(req)
	if err != nil {
		return server.P2PStatus{}, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return server.P2PStatus{}, fmt.Errorf("daemon returned HTTP %d", resp.StatusCode)
	}
	var status server.P2PStatus
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256<<10)).Decode(&status); err != nil {
		return server.P2PStatus{}, err
	}
	return status, nil
}

func rotateViaDaemon(ctx context.Context, baseURL string) (server.P2PRotateResult, bool, error) {
	reqCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, baseURL+"/api/local/p2p/rotate", strings.NewReader("{}"))
	if err != nil {
		return server.P2PRotateResult{}, false, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := (&http.Client{Timeout: 3 * time.Second}).Do(req)
	if err != nil {
		return server.P2PRotateResult{}, false, err
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode == http.StatusConflict {
		// Daemon is running without P2P enabled; fall back to host cache rotation.
		return server.P2PRotateResult{}, false, nil
	}
	if resp.StatusCode != http.StatusOK {
		return server.P2PRotateResult{}, true, fmt.Errorf("daemon returned HTTP %d", resp.StatusCode)
	}
	var res server.P2PRotateResult
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&res); err != nil {
		return server.P2PRotateResult{}, true, err
	}
	return res, true, nil
}
