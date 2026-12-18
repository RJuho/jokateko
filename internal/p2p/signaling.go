package p2p

import (
	"bufio"
	"bytes"
	"context"
	json "encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	signalBackoffInitial = 1 * time.Second
	signalBackoffMax     = 30 * time.Second
	signalPostTimeout    = 10 * time.Second
	signalMaxEventLine   = 64 << 10
)

// SignalMessage is the decrypted WebRTC signaling payload exchanged between a
// remote PWA client and the local daemon inside an AES-256-GCM envelope.
type SignalMessage struct {
	Type          string  `json:"type"` // "offer", "answer", "ice", "bye"
	SDP           string  `json:"sdp,omitempty"`
	Candidate     string  `json:"candidate,omitempty"`
	SDPMid        string  `json:"sdp_mid,omitempty"`
	SDPMLineIndex *uint16 `json:"sdp_mline_index,omitempty"`
}

// SignalingClient maintains a reconnecting SSE subscription to a blind signaling
// relay and seals/opens all signaling messages with the auth-code-derived key.
type SignalingClient struct {
	baseURL    string
	roomID     string
	signalKey  []byte
	sessionID  string
	onMessage  func(clientSessionID string, msg SignalMessage)
	logf       func(format string, args ...any)
	httpClient *http.Client
	sseClient  *http.Client

	connected atomic.Bool
	cancel    context.CancelFunc
	wg        sync.WaitGroup
}

// NewSignalingClient creates a blind signaling client for the daemon role.
func NewSignalingClient(
	signalingURL string,
	roomID string,
	signalKey []byte,
	onMessage func(clientSessionID string, msg SignalMessage),
	logf func(format string, args ...any),
) (*SignalingClient, error) {
	base := strings.TrimRight(strings.TrimSpace(signalingURL), "/")
	if base == "" {
		return nil, errors.New("p2p: signaling URL is empty")
	}
	if !roomIDRe.MatchString(roomID) {
		return nil, errors.New("p2p: invalid derived room ID")
	}
	if len(signalKey) != derivedKeyBytes {
		return nil, errors.New("p2p: invalid signal key length")
	}
	sid, err := GenerateNonce()
	if err != nil {
		return nil, err
	}
	if logf == nil {
		logf = func(string, ...any) {}
	}
	return &SignalingClient{
		baseURL:    base,
		roomID:     roomID,
		signalKey:  bytes.Clone(signalKey),
		sessionID:  "daemon-" + sid,
		onMessage:  onMessage,
		logf:       logf,
		httpClient: &http.Client{Timeout: signalPostTimeout},
		sseClient:  &http.Client{}, // No overall timeout for streaming SSE.
	}, nil
}

// Start begins the background SSE subscription loop with exponential backoff.
func (c *SignalingClient) Start(parent context.Context) {
	ctx, cancel := context.WithCancel(parent)
	c.cancel = cancel
	c.wg.Go(func() {
		c.runLoop(ctx)
	})
}

// Stop closes the SSE stream and waits for the background loop to exit.
func (c *SignalingClient) Stop() {
	if c.cancel != nil {
		c.cancel()
	}
	c.wg.Wait()
	c.connected.Store(false)
}

// Connected reports whether the SSE connection to the signaling relay is active.
func (c *SignalingClient) Connected() bool {
	return c.connected.Load()
}

// Send seals msg with AES-256-GCM bound to roomID and posts it to the relay for clientSessionID.
func (c *SignalingClient) Send(ctx context.Context, clientSessionID string, msg SignalMessage) error {
	plain, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("p2p: encode signal message: %w", err)
	}
	sealed, err := SealSignalEnvelope(c.signalKey, c.roomID, plain)
	if err != nil {
		return err
	}
	relayBody, err := json.Marshal(RelayMessage{
		From:      "daemon",
		SessionID: clientSessionID,
		Payload:   sealed,
	})
	if err != nil {
		return fmt.Errorf("p2p: encode relay message: %w", err)
	}

	endpoint := fmt.Sprintf("%s/v1/rooms/%s/messages", c.baseURL, c.roomID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(relayBody))
	if err != nil {
		return fmt.Errorf("p2p: build signal post request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("p2p: post signaling message: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("p2p: signaling relay returned HTTP %d", resp.StatusCode)
	}
	return nil
}

func (c *SignalingClient) runLoop(ctx context.Context) {
	backoff := signalBackoffInitial
	offlineLogged := false
	for {
		if ctx.Err() != nil {
			c.connected.Store(false)
			return
		}

		connectedOnce, err := c.streamOnce(ctx, offlineLogged)
		c.connected.Store(false)
		if ctx.Err() != nil {
			return
		}
		if connectedOnce {
			backoff = signalBackoffInitial
			offlineLogged = false
		}
		if err != nil && !offlineLogged {
			c.logf("p2p signaling offline (%v); retrying in background", err)
			offlineLogged = true
		}

		timer := time.NewTimer(backoff)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
		backoff = min(backoff*2, signalBackoffMax)
	}
}

func (c *SignalingClient) streamOnce(ctx context.Context, wasOffline bool) (bool, error) {
	q := url.Values{}
	q.Set("role", "daemon")
	q.Set("session_id", c.sessionID)
	endpoint := fmt.Sprintf("%s/v1/rooms/%s/events?%s", c.baseURL, c.roomID, q.Encode())

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Accept", "text/event-stream")

	resp, err := c.sseClient.Do(req)
	if err != nil {
		return false, err
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return false, fmt.Errorf("unexpected HTTP %d", resp.StatusCode)
	}

	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 4096), signalMaxEventLine)

	var (
		eventName     string
		dataLines     []string
		connectedOnce bool
	)

	dispatch := func() {
		if eventName == "" && len(dataLines) == 0 {
			return
		}
		name := eventName
		data := strings.Join(dataLines, "\n")
		eventName = ""
		dataLines = dataLines[:0]

		switch name {
		case "connected":
			c.connected.Store(true)
			if !connectedOnce {
				connectedOnce = true
				if wasOffline {
					c.logf("p2p signaling reconnected")
				}
			}
		case "ping", "":
			// keepalive
		case "message":
			c.handleRelayData(data)
		}
	}

	for scanner.Scan() {
		line := strings.TrimRight(scanner.Text(), "\r")
		if line == "" {
			dispatch()
			continue
		}
		if strings.HasPrefix(line, ":") {
			continue
		}
		if v, ok := strings.CutPrefix(line, "event:"); ok {
			eventName = strings.TrimSpace(v)
		} else if v, ok := strings.CutPrefix(line, "data:"); ok {
			dataLines = append(dataLines, strings.TrimSpace(v))
		}
	}
	dispatch()

	if err := scanner.Err(); err != nil {
		return connectedOnce, err
	}
	return connectedOnce, io.EOF
}

func (c *SignalingClient) handleRelayData(data string) {
	var msg RelayMessage
	if err := json.Unmarshal([]byte(data), &msg); err != nil {
		return
	}
	if msg.From != "client" || !sessionIDRe.MatchString(msg.SessionID) {
		return
	}
	plain, err := OpenSignalEnvelope(c.signalKey, c.roomID, msg.Payload)
	if err != nil {
		// Silently drop messages sealed with a wrong key or tampered AAD.
		return
	}
	var sig SignalMessage
	if err := json.Unmarshal(plain, &sig); err != nil {
		return
	}
	if c.onMessage != nil {
		c.onMessage(msg.SessionID, sig)
	}
}
