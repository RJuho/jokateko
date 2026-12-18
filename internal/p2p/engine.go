package p2p

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	json "encoding/json/v2"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/server"
	"github.com/pion/webrtc/v4"
)

const (
	authHandshakeTimeout       = 5 * time.Second
	manualPeerIdleTimeout      = 5 * time.Minute
	manualGatherTimeout        = 5 * time.Second
	maxAuthFailuresPerMinute   = 10
	authFailureWindow          = 1 * time.Minute
	maxConcurrentPeers         = 16
	maxRPCConcurrencyPerPeer   = 8
	maxMediaConcurrencyPerPeer = 8
	maxRPCFrameBytes           = 2 << 20  // 2 MiB outer JSON frame
	maxRPCBodyBytes            = 1 << 20  // 1 MiB HTTP request body
	maxRPCResponseBytes        = 16 << 20 // 16 MiB HTTP response body cap
	maxDeviceNameRunes         = 64
	maxNonceLen                = 128
	minNonceLen                = 16
)

// EngineConfig supplies runtime dependencies for the WebRTC P2P engine.
type EngineConfig struct {
	WorkspaceDir string
	ProjectName  string
	P2P          config.P2PConfig
	PWABaseURL   string
	APIHandler   http.Handler
	SSEHub       *server.SSEHub
	MediaEngine  *media.Engine
	MediaLookup  server.MediaLookup
	Logf         func(format string, args ...any)

	// allowLoopbackPushForTest permits http://127.0.0.1 push endpoints in unit tests only.
	allowLoopbackPushForTest bool
}

// Engine manages WebRTC PeerConnections, blind signaling, DTLS-bound mutual
// authentication, RPC dispatch, read-only media streaming, and Web Push delivery.
type Engine struct {
	cfg     EngineConfig
	auth    *AuthStore
	push    *WebPushDispatcher
	limiter *authRateLimiter
	logf    func(format string, args ...any)
	rtcCfg  webrtc.Configuration
	closed  atomic.Bool
	runCtx  context.Context
	runStop context.CancelFunc
	wg      sync.WaitGroup

	sigMu  sync.Mutex
	signal *SignalingClient

	peersMu sync.RWMutex
	peers   map[string]*peerSession
	bySess  map[string]*peerSession
}

// NewEngine initializes the P2P engine, opening or generating the host-local
// credential cache outside .jokateko/.
func NewEngine(cfg EngineConfig) (*Engine, error) {
	if strings.TrimSpace(cfg.WorkspaceDir) == "" {
		return nil, errors.New("p2p: workspace directory is required")
	}
	if cfg.APIHandler == nil {
		return nil, errors.New("p2p: APIHandler is required")
	}
	logf := cfg.Logf
	if logf == nil {
		logf = func(string, ...any) {}
	}

	authStore, err := OpenAuthStore(cfg.WorkspaceDir)
	if err != nil {
		return nil, err
	}

	iceServers := buildICEServers(cfg.P2P, logf)
	pushDispatcher := newWebPushDispatcher(
		authStore,
		cfg.P2P.PushEnabled,
		cfg.P2P.PushSubject,
		cfg.ProjectName,
		cfg.allowLoopbackPushForTest,
		logf,
	)

	return &Engine{
		cfg:     cfg,
		auth:    authStore,
		push:    pushDispatcher,
		limiter: newAuthRateLimiter(maxAuthFailuresPerMinute, authFailureWindow),
		logf:    logf,
		rtcCfg:  webrtc.Configuration{ICEServers: iceServers},
		peers:   make(map[string]*peerSession),
		bySess:  make(map[string]*peerSession),
	}, nil
}

// Start activates Web Push listening and, when signaling_url is configured,
// connects to the blind signaling relay.
func (e *Engine) Start(ctx context.Context) error {
	if e.closed.Load() {
		return errors.New("p2p: engine is closed")
	}
	runCtx, cancel := context.WithCancel(ctx)
	e.runCtx = runCtx
	e.runStop = cancel

	if e.cfg.P2P.PushEnabled && e.cfg.SSEHub != nil {
		e.push.Start(runCtx, e.cfg.SSEHub)
	}
	if strings.TrimSpace(e.cfg.P2P.SignalingURL) != "" {
		if err := e.restartSignaling(runCtx); err != nil {
			return err
		}
	}
	return nil
}

// Close shuts down signaling, Web Push delivery, and all active PeerConnections.
func (e *Engine) Close() error {
	if e.closed.Swap(true) {
		return nil
	}
	if e.runStop != nil {
		e.runStop()
	}
	e.stopSignaling()
	e.closeAllPeers()
	e.push.Stop()
	e.wg.Wait()
	return nil
}

// AuthStore returns the underlying host-local credential store.
func (e *Engine) AuthStore() *AuthStore {
	return e.auth
}

// Status implements server.P2PLocalController for local-only status inspection.
func (e *Engine) Status() server.P2PStatus {
	code := e.auth.AuthCode()
	pairURL := BuildPairURL(e.cfg.PWABaseURL, code, e.cfg.P2P.SignalingURL, e.cfg.ProjectName)

	e.sigMu.Lock()
	sigConnected := e.signal != nil && e.signal.Connected()
	e.sigMu.Unlock()

	e.peersMu.RLock()
	peers := make([]server.P2PPeerInfo, 0, len(e.peers))
	for _, p := range e.peers {
		if !p.authenticated.Load() {
			continue
		}
		peers = append(peers, p.info())
	}
	e.peersMu.RUnlock()

	slices.SortFunc(peers, func(a, b server.P2PPeerInfo) int {
		if c := strings.Compare(a.ConnectedAt, b.ConnectedAt); c != 0 {
			return c
		}
		return strings.Compare(a.ID, b.ID)
	})

	return server.P2PStatus{
		Enabled:            true,
		AuthCode:           code,
		PairURL:            pairURL,
		SignalingURL:       e.cfg.P2P.SignalingURL,
		SignalingConnected: sigConnected,
		PushEnabled:        e.cfg.P2P.PushEnabled,
		PushSubscriptions:  e.auth.PushSubscriptionCount(),
		CreatedAt:          e.auth.CreatedAt(),
		RotatedAt:          e.auth.RotatedAt(),
		Peers:              peers,
	}
}

// Rotate implements server.P2PLocalController: generates a new auth code,
// clears push subscriptions, immediately disconnects all active peers, and
// moves signaling to the newly derived blind room.
func (e *Engine) Rotate() (server.P2PRotateResult, error) {
	newCode, rotatedAt, err := e.auth.Rotate()
	if err != nil {
		return server.P2PRotateResult{}, err
	}

	disconnected := e.closeAllPeers()

	if strings.TrimSpace(e.cfg.P2P.SignalingURL) != "" && e.runCtx != nil && !e.closed.Load() {
		if err := e.restartSignaling(e.runCtx); err != nil {
			e.logf("p2p signaling restart after rotate failed: %v", err)
		}
	}

	return server.P2PRotateResult{
		AuthCode:          newCode,
		PairURL:           BuildPairURL(e.cfg.PWABaseURL, newCode, e.cfg.P2P.SignalingURL, e.cfg.ProjectName),
		RotatedAt:         rotatedAt,
		DisconnectedPeers: disconnected,
	}, nil
}

// AcceptManualOffer implements server.P2PLocalController for manual copy-paste
// SDP offer/answer pairing when no signaling relay is configured or reachable.
func (e *Engine) AcceptManualOffer(ctx context.Context, offerInput string) (string, error) {
	if e.closed.Load() {
		return "", errors.New("p2p: engine is closed")
	}
	offer, err := decodeManualSDP(offerInput)
	if err != nil {
		return "", err
	}
	if offer.Type != webrtc.SDPTypeOffer {
		return "", errors.New("p2p: expected an SDP offer")
	}

	peer, err := e.createPeerSession("")
	if err != nil {
		return "", err
	}

	cleanupOnErr := true
	defer func() {
		if cleanupOnErr {
			peer.close()
		}
	}()

	if err := peer.acceptOffer(offer); err != nil {
		return "", err
	}

	gatherDone := webrtc.GatheringCompletePromise(peer.pc)
	gatherCtx, cancel := context.WithTimeout(ctx, manualGatherTimeout)
	defer cancel()

	select {
	case <-gatherDone:
	case <-gatherCtx.Done():
	}

	localDesc := peer.pc.LocalDescription()
	if localDesc == nil {
		return "", errors.New("p2p: failed to build local SDP answer")
	}
	answerB64, err := encodeManualSDP(*localDesc)
	if err != nil {
		return "", err
	}

	// Guard against abandoned manual offers that never connect ICE.
	peer.startIdleTimer(manualPeerIdleTimeout)
	cleanupOnErr = false
	return answerB64, nil
}

func (e *Engine) restartSignaling(ctx context.Context) error {
	e.stopSignaling()

	code := e.auth.AuthCode()
	roomID := DeriveRoomID(code)
	sigKey, err := DeriveSignalKey(code)
	if err != nil {
		return err
	}

	client, err := NewSignalingClient(e.cfg.P2P.SignalingURL, roomID, sigKey, e.onSignalMessage, e.logf)
	if err != nil {
		return err
	}

	e.sigMu.Lock()
	e.signal = client
	e.sigMu.Unlock()

	client.Start(ctx)
	return nil
}

func (e *Engine) stopSignaling() {
	e.sigMu.Lock()
	client := e.signal
	e.signal = nil
	e.sigMu.Unlock()

	if client != nil {
		client.Stop()
	}
}

func (e *Engine) onSignalMessage(clientSessionID string, msg SignalMessage) {
	if e.closed.Load() {
		return
	}
	switch msg.Type {
	case "offer":
		e.handleSignaledOffer(clientSessionID, msg.SDP)
	case "ice":
		e.handleSignaledICE(clientSessionID, msg)
	case "bye":
		e.peersMu.RLock()
		peer := e.bySess[clientSessionID]
		e.peersMu.RUnlock()
		if peer != nil {
			peer.close()
		}
	}
}

func (e *Engine) handleSignaledOffer(clientSessionID, offerSDP string) {
	if strings.TrimSpace(offerSDP) == "" {
		return
	}

	// Replace any previous peer for the same client session.
	e.peersMu.RLock()
	existing := e.bySess[clientSessionID]
	e.peersMu.RUnlock()
	if existing != nil {
		existing.close()
	}

	peer, err := e.createPeerSession(clientSessionID)
	if err != nil {
		e.logf("p2p reject signaled offer: %v", err)
		return
	}

	peer.pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c == nil || e.closed.Load() {
			return
		}
		init := c.ToJSON()
		var sdpMid string
		if init.SDPMid != nil {
			sdpMid = *init.SDPMid
		}
		e.sigMu.Lock()
		client := e.signal
		e.sigMu.Unlock()
		if client == nil {
			return
		}
		ctx, cancel := context.WithTimeout(e.baseCtx(), signalPostTimeout)
		defer cancel()
		_ = client.Send(ctx, clientSessionID, SignalMessage{
			Type:          "ice",
			Candidate:     init.Candidate,
			SDPMid:        sdpMid,
			SDPMLineIndex: init.SDPMLineIndex,
		})
	})

	if err := peer.acceptOffer(webrtc.SessionDescription{
		Type: webrtc.SDPTypeOffer,
		SDP:  offerSDP,
	}); err != nil {
		e.logf("p2p accept signaled offer failed: %v", err)
		peer.close()
		return
	}

	localDesc := peer.pc.LocalDescription()
	if localDesc == nil {
		peer.close()
		return
	}

	e.sigMu.Lock()
	client := e.signal
	e.sigMu.Unlock()
	if client == nil {
		peer.close()
		return
	}

	sendCtx, cancel := context.WithTimeout(e.baseCtx(), signalPostTimeout)
	defer cancel()
	if err := client.Send(sendCtx, clientSessionID, SignalMessage{
		Type: "answer",
		SDP:  localDesc.SDP,
	}); err != nil {
		e.logf("p2p send signaled answer failed: %v", err)
		peer.close()
		return
	}

	peer.startIdleTimer(30 * time.Second)
}

func (e *Engine) handleSignaledICE(clientSessionID string, msg SignalMessage) {
	if msg.Candidate == "" {
		return
	}
	e.peersMu.RLock()
	peer := e.bySess[clientSessionID]
	e.peersMu.RUnlock()
	if peer == nil {
		return
	}
	var midPtr *string
	if msg.SDPMid != "" {
		mid := msg.SDPMid
		midPtr = &mid
	}
	_ = peer.addRemoteICE(webrtc.ICECandidateInit{
		Candidate:     msg.Candidate,
		SDPMid:        midPtr,
		SDPMLineIndex: msg.SDPMLineIndex,
	})
}

func (e *Engine) createPeerSession(clientSessionID string) (*peerSession, error) {
	authKey, err := DeriveAuthKey(e.auth.AuthCode())
	if err != nil {
		return nil, err
	}

	e.peersMu.Lock()
	if len(e.peers) >= maxConcurrentPeers {
		e.peersMu.Unlock()
		return nil, errors.New("p2p: maximum concurrent peers reached")
	}
	e.peersMu.Unlock()

	pc, err := webrtc.NewPeerConnection(e.rtcCfg)
	if err != nil {
		return nil, fmt.Errorf("p2p: create peer connection: %w", err)
	}

	peerID := generatePeerID()
	p := &peerSession{
		id:              peerID,
		clientSessionID: clientSessionID,
		engine:          e,
		pc:              pc,
		authKey:         authKey,
		connectedAt:     time.Now().UTC(),
		rpcSem:          make(chan struct{}, maxRPCConcurrencyPerPeer),
		mediaSem:        make(chan struct{}, maxMediaConcurrencyPerPeer),
	}

	e.peersMu.Lock()
	if len(e.peers) >= maxConcurrentPeers {
		e.peersMu.Unlock()
		_ = pc.Close()
		return nil, errors.New("p2p: maximum concurrent peers reached")
	}
	e.peers[peerID] = p
	if clientSessionID != "" {
		e.bySess[clientSessionID] = p
	}
	e.peersMu.Unlock()

	pc.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
		switch state {
		case webrtc.PeerConnectionStateFailed, webrtc.PeerConnectionStateClosed:
			p.close()
		}
	})

	pc.OnDataChannel(func(dc *webrtc.DataChannel) {
		p.attachDataChannel(dc)
	})

	return p, nil
}

func (e *Engine) removePeer(p *peerSession) {
	e.peersMu.Lock()
	delete(e.peers, p.id)
	if p.clientSessionID != "" && e.bySess[p.clientSessionID] == p {
		delete(e.bySess, p.clientSessionID)
	}
	e.peersMu.Unlock()
}

func (e *Engine) closeAllPeers() int {
	e.peersMu.Lock()
	list := make([]*peerSession, 0, len(e.peers))
	for _, p := range e.peers {
		list = append(list, p)
	}
	clear(e.peers)
	clear(e.bySess)
	e.peersMu.Unlock()

	disconnected := 0
	for _, p := range list {
		if p.authenticated.Load() {
			disconnected++
		}
		p.close()
	}
	return disconnected
}

func (e *Engine) baseCtx() context.Context {
	if e.runCtx != nil {
		return e.runCtx
	}
	return context.Background()
}

func buildICEServers(cfg config.P2PConfig, logf func(string, ...any)) []webrtc.ICEServer {
	var servers []webrtc.ICEServer
	if len(cfg.STUNServers) > 0 {
		servers = append(servers, webrtc.ICEServer{
			URLs: slices.Clone(cfg.STUNServers),
		})
	}
	for _, ts := range cfg.TURNServers {
		cred := os.Getenv(ts.CredentialEnv)
		if cred == "" {
			logf("p2p warning: TURN credential env %q is unset; skipping TURN server", ts.CredentialEnv)
			continue
		}
		servers = append(servers, webrtc.ICEServer{
			URLs:           slices.Clone(ts.URLs),
			Username:       ts.Username,
			Credential:     cred,
			CredentialType: webrtc.ICECredentialTypePassword,
		})
	}
	return servers
}

func generatePeerID() string {
	var b [6]byte
	_, _ = rand.Read(b[:])
	return "peer-" + hex.EncodeToString(b[:])
}

type manualSDPPayload struct {
	Type string `json:"type"`
	SDP  string `json:"sdp"`
}

func encodeManualSDP(desc webrtc.SessionDescription) (string, error) {
	raw, err := json.Marshal(manualSDPPayload{
		Type: desc.Type.String(),
		SDP:  desc.SDP,
	})
	if err != nil {
		return "", fmt.Errorf("p2p: encode manual SDP: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

func decodeManualSDP(input string) (webrtc.SessionDescription, error) {
	trimmed := strings.TrimSpace(input)
	if trimmed == "" {
		return webrtc.SessionDescription{}, errors.New("p2p: empty manual SDP")
	}

	raw := []byte(trimmed)
	if !strings.HasPrefix(trimmed, "{") {
		decoded, err := decodeBase64URL(trimmed)
		if err != nil {
			return webrtc.SessionDescription{}, errors.New("p2p: invalid base64url manual SDP")
		}
		raw = decoded
	}

	var payload manualSDPPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return webrtc.SessionDescription{}, errors.New("p2p: invalid manual SDP JSON")
	}
	sdpType := webrtc.NewSDPType(payload.Type)
	if sdpType == webrtc.SDPTypeUnknown || strings.TrimSpace(payload.SDP) == "" {
		return webrtc.SessionDescription{}, errors.New("p2p: incomplete manual SDP")
	}
	return webrtc.SessionDescription{
		Type: sdpType,
		SDP:  payload.SDP,
	}, nil
}

// peerSession tracks one remote WebRTC peer and enforces DTLS-bound auth before any RPC or media.
type peerSession struct {
	id              string
	clientSessionID string
	engine          *Engine
	pc              *webrtc.PeerConnection
	authKey         []byte
	connectedAt     time.Time

	mu            sync.Mutex
	localFP       string
	remoteFP      string
	remoteDescSet bool
	pendingICE    []webrtc.ICECandidateInit
	serverNonce   string
	deviceName    string
	rpcDC         *webrtc.DataChannel
	mediaDC       *webrtc.DataChannel
	mediaSession  *mediaChannelSession
	authTimer     *time.Timer
	idleTimer     *time.Timer
	sseCancel     context.CancelFunc

	rpcSendMu     sync.Mutex
	rpcSem        chan struct{}
	mediaSem      chan struct{}
	authenticated atomic.Bool
	rejected      atomic.Bool
	closed        atomic.Bool
	closeOnce     sync.Once
}

func (p *peerSession) acceptOffer(offer webrtc.SessionDescription) error {
	remoteFP, err := ExtractDTLSFingerprint(offer.SDP)
	if err != nil {
		return err
	}
	if err := p.pc.SetRemoteDescription(offer); err != nil {
		return fmt.Errorf("p2p: set remote description: %w", err)
	}
	answer, err := p.pc.CreateAnswer(nil)
	if err != nil {
		return fmt.Errorf("p2p: create answer: %w", err)
	}
	if err := p.pc.SetLocalDescription(answer); err != nil {
		return fmt.Errorf("p2p: set local description: %w", err)
	}
	localDesc := p.pc.LocalDescription()
	if localDesc == nil {
		return errors.New("p2p: missing local description")
	}
	localFP, err := ExtractDTLSFingerprint(localDesc.SDP)
	if err != nil {
		return err
	}

	p.mu.Lock()
	p.remoteFP = remoteFP
	p.localFP = localFP
	p.remoteDescSet = true
	queued := p.pendingICE
	p.pendingICE = nil
	p.mu.Unlock()

	for _, cand := range queued {
		_ = p.pc.AddICECandidate(cand)
	}
	return nil
}

func (p *peerSession) addRemoteICE(cand webrtc.ICECandidateInit) error {
	p.mu.Lock()
	if !p.remoteDescSet {
		if len(p.pendingICE) < 64 {
			p.pendingICE = append(p.pendingICE, cand)
		}
		p.mu.Unlock()
		return nil
	}
	p.mu.Unlock()
	return p.pc.AddICECandidate(cand)
}

func (p *peerSession) startIdleTimer(d time.Duration) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed.Load() || p.authenticated.Load() {
		return
	}
	if p.idleTimer != nil {
		p.idleTimer.Stop()
	}
	p.idleTimer = time.AfterFunc(d, func() {
		if !p.authenticated.Load() {
			p.close()
		}
	})
}

func (p *peerSession) attachDataChannel(dc *webrtc.DataChannel) {
	switch dc.Label() {
	case "rpc":
		p.attachRPCChannel(dc)
	case "media":
		p.attachMediaChannel(dc)
	default:
		// Unknown DataChannel labels fail closed.
		_ = dc.Close()
	}
}

func (p *peerSession) attachRPCChannel(dc *webrtc.DataChannel) {
	p.mu.Lock()
	if p.rpcDC != nil || p.closed.Load() {
		p.mu.Unlock()
		_ = dc.Close()
		return
	}
	p.rpcDC = dc
	p.mu.Unlock()

	dc.OnOpen(func() {
		nonce, err := GenerateNonce()
		if err != nil {
			p.close()
			return
		}
		p.mu.Lock()
		p.serverNonce = nonce
		p.authTimer = time.AfterFunc(authHandshakeTimeout, func() {
			if !p.authenticated.Load() {
				p.close()
			}
		})
		p.mu.Unlock()

		if err := p.sendRPCJSON(rpcMessage{
			Type:        "auth.challenge",
			ServerNonce: nonce,
		}); err != nil {
			p.close()
		}
	})

	dc.OnMessage(func(msg webrtc.DataChannelMessage) {
		p.handleRPCMessage(msg)
	})

	dc.OnClose(func() {
		p.close()
	})
}

func (p *peerSession) attachMediaChannel(dc *webrtc.DataChannel) {
	ms := newMediaChannelSession(dc, p.engine.cfg.MediaEngine, p.engine.cfg.MediaLookup)

	p.mu.Lock()
	if p.mediaDC != nil || p.closed.Load() {
		p.mu.Unlock()
		ms.markClosed()
		_ = dc.Close()
		return
	}
	p.mediaDC = dc
	p.mediaSession = ms
	p.mu.Unlock()

	dc.OnClose(func() {
		ms.markClosed()
	})

	dc.OnMessage(func(msg webrtc.DataChannelMessage) {
		if p.rejected.Load() || p.closed.Load() {
			return
		}
		if !p.authenticated.Load() {
			p.engine.limiter.RecordFailure()
			p.close()
			return
		}
		if !msg.IsString {
			_ = ms.sendMeta(MediaMetaResponse{
				Status: http.StatusMethodNotAllowed,
				Error:  "media channel is strictly read-only",
			})
			return
		}
		if len(msg.Data) > maxMediaReqBytes {
			_ = ms.sendMeta(MediaMetaResponse{
				Status: http.StatusRequestEntityTooLarge,
				Error:  "media request exceeds 4 KiB limit",
			})
			return
		}
		select {
		case p.mediaSem <- struct{}{}:
		case <-ms.closed:
			return
		case <-p.engine.baseCtx().Done():
			return
		}
		if p.closed.Load() {
			<-p.mediaSem
			return
		}
		p.engine.wg.Go(func() {
			defer func() { <-p.mediaSem }()
			ms.handleMessage(p.engine.baseCtx(), msg)
		})
	})
}

type rpcMessage struct {
	Type        string            `json:"type"`
	ID          string            `json:"id,omitempty"`
	ServerNonce string            `json:"server_nonce,omitempty"`
	ClientNonce string            `json:"client_nonce,omitempty"`
	MAC         string            `json:"mac,omitempty"`
	DeviceName  string            `json:"device_name,omitempty"`
	PeerID      string            `json:"peer_id,omitempty"`
	Project     string            `json:"project,omitempty"`
	Method      string            `json:"method,omitempty"`
	Path        string            `json:"path,omitempty"`
	Headers     map[string]string `json:"headers,omitempty"`
	Body        string            `json:"body,omitempty"`
	Status      int               `json:"status,omitzero"`
	Event       string            `json:"event,omitempty"`
	Payload     any               `json:"payload,omitempty"`
	Error       string            `json:"error,omitempty"`
}

func (p *peerSession) handleRPCMessage(msg webrtc.DataChannelMessage) {
	if p.rejected.Load() || p.closed.Load() {
		return
	}
	if !msg.IsString || len(msg.Data) > maxRPCFrameBytes {
		if !p.authenticated.Load() {
			p.engine.limiter.RecordFailure()
		}
		p.close()
		return
	}

	var frame rpcMessage
	if err := json.Unmarshal(msg.Data, &frame); err != nil {
		if !p.authenticated.Load() {
			p.engine.limiter.RecordFailure()
		}
		p.close()
		return
	}

	if !p.authenticated.Load() {
		p.handleAuthFrame(frame)
		return
	}

	if frame.Type != "rpc.request" {
		return
	}

	p.engine.wg.Go(func() {
		select {
		case p.rpcSem <- struct{}{}:
			defer func() { <-p.rpcSem }()
		case <-p.engine.baseCtx().Done():
			return
		}
		if p.closed.Load() {
			return
		}
		resp := p.dispatchRPC(frame)
		_ = p.sendRPCJSON(resp)
	})
}

func (p *peerSession) rejectAuth(errMsg string, recordFailure bool) {
	if p.rejected.Swap(true) {
		return
	}
	if recordFailure {
		p.engine.limiter.RecordFailure()
	}
	if err := p.sendRPCJSON(rpcMessage{Type: "auth.error", Error: errMsg}); err != nil {
		p.close()
		return
	}
	// Allow SCTP to flush the auth.error frame before tearing down the PeerConnection.
	// p.rejected is already true so no further rpc or media messages are processed.
	time.AfterFunc(25*time.Millisecond, p.close)
}

func (p *peerSession) handleAuthFrame(frame rpcMessage) {
	if frame.Type != "auth.response" {
		p.rejectAuth("authentication required", true)
		return
	}

	if !p.engine.limiter.Allow() {
		p.rejectAuth("authentication rate limit exceeded", false)
		return
	}

	clientNonce := strings.TrimSpace(frame.ClientNonce)
	if len(clientNonce) < minNonceLen || len(clientNonce) > maxNonceLen {
		p.rejectAuth("invalid client nonce", true)
		return
	}

	providedMAC, err := decodeBase64URL(frame.MAC)
	if err != nil {
		p.rejectAuth("authentication failed", true)
		return
	}

	p.mu.Lock()
	localFP := p.localFP
	remoteFP := p.remoteFP
	serverNonce := p.serverNonce
	p.mu.Unlock()

	negotiatedFP, ok := p.negotiatedRemoteFingerprint()
	if !ok || negotiatedFP != remoteFP {
		p.rejectAuth("authentication failed", true)
		return
	}

	if !VerifyHandshakeMAC(p.authKey, "client", remoteFP, localFP, clientNonce, serverNonce, providedMAC) {
		p.rejectAuth("authentication failed", true)
		return
	}

	p.mu.Lock()
	if p.authTimer != nil {
		p.authTimer.Stop()
		p.authTimer = nil
	}
	if p.idleTimer != nil {
		p.idleTimer.Stop()
		p.idleTimer = nil
	}
	p.deviceName = truncateRunes(strings.TrimSpace(frame.DeviceName), maxDeviceNameRunes)
	p.connectedAt = time.Now().UTC()
	p.mu.Unlock()

	p.authenticated.Store(true)

	daemonMAC := ComputeHandshakeMAC(p.authKey, "daemon", localFP, remoteFP, clientNonce, serverNonce)
	if err := p.sendRPCJSON(rpcMessage{
		Type:    "auth.ok",
		MAC:     base64.RawURLEncoding.EncodeToString(daemonMAC),
		PeerID:  p.id,
		Project: p.engine.cfg.ProjectName,
	}); err != nil {
		p.close()
		return
	}

	p.startSSEForwarding()
}

func (p *peerSession) startSSEForwarding() {
	hub := p.engine.cfg.SSEHub
	if hub == nil {
		return
	}
	sseCtx, cancel := context.WithCancel(p.engine.baseCtx())
	p.mu.Lock()
	if p.closed.Load() {
		p.mu.Unlock()
		cancel()
		return
	}
	p.sseCancel = cancel
	p.mu.Unlock()

	events, unsubscribe := hub.Subscribe()
	p.engine.wg.Go(func() {
		defer unsubscribe()
		for {
			select {
			case <-sseCtx.Done():
				return
			case ev, ok := <-events:
				if !ok {
					return
				}
				if ev.Type == "ping" {
					continue
				}
				if p.closed.Load() {
					return
				}
				if err := p.sendRPCJSON(rpcMessage{
					Type:    "event",
					Event:   ev.Type,
					Payload: ev.Payload,
				}); err != nil {
					return
				}
			}
		}
	})
}

func (p *peerSession) dispatchRPC(req rpcMessage) rpcMessage {
	method := strings.ToUpper(strings.TrimSpace(req.Method))
	switch method {
	case http.MethodGet, http.MethodPost, http.MethodPut, http.MethodDelete:
	default:
		return rpcErrorResponse(req.ID, http.StatusMethodNotAllowed, "method not allowed")
	}

	if len(req.Body) > maxRPCBodyBytes {
		return rpcErrorResponse(req.ID, http.StatusRequestEntityTooLarge, "request body exceeds 1 MiB limit")
	}

	u, err := url.ParseRequestURI(strings.TrimSpace(req.Path))
	if err != nil || u.Scheme != "" || u.Host != "" || !strings.HasPrefix(u.Path, "/") {
		return rpcErrorResponse(req.ID, http.StatusBadRequest, "invalid request path")
	}

	cleanPath := path.Clean(u.Path)
	if !strings.HasPrefix(cleanPath, "/api/") {
		return rpcErrorResponse(req.ID, http.StatusForbidden, "forbidden over remote P2P")
	}
	if cleanPath == "/api/local" || strings.HasPrefix(cleanPath, "/api/local/") ||
		cleanPath == "/api/mcp" || strings.HasPrefix(cleanPath, "/api/mcp/") ||
		cleanPath == "/api/media" || strings.HasPrefix(cleanPath, "/api/media/") {
		return rpcErrorResponse(req.ID, http.StatusForbidden, "endpoint forbidden over remote P2P")
	}

	// Authenticated P2P-only push management endpoints.
	switch cleanPath {
	case "/api/p2p/push/vapid-key":
		return p.handlePushVAPIDKey(req.ID, method)
	case "/api/p2p/push/subscribe":
		return p.handlePushSubscribe(req.ID, method, u.Query(), req.Body)
	}

	targetURL := cleanPath
	if u.RawQuery != "" {
		targetURL += "?" + u.RawQuery
	}

	httpReq, err := http.NewRequestWithContext(p.engine.baseCtx(), method, targetURL, strings.NewReader(req.Body))
	if err != nil {
		return rpcErrorResponse(req.ID, http.StatusBadRequest, "invalid request")
	}
	for k, v := range req.Headers {
		if strings.EqualFold(k, "Content-Type") || strings.EqualFold(k, "Accept") {
			httpReq.Header.Set(k, v)
		}
	}
	if (method == http.MethodPost || method == http.MethodPut) && httpReq.Header.Get("Content-Type") == "" {
		httpReq.Header.Set("Content-Type", "application/json")
	}

	rec := newRPCResponseRecorder(maxRPCResponseBytes)
	p.engine.cfg.APIHandler.ServeHTTP(rec, httpReq)
	if rec.overflow {
		return rpcErrorResponse(req.ID, http.StatusBadGateway, "response body exceeds 16 MiB limit")
	}

	headers := make(map[string]string, 1)
	if ct := rec.header.Get("Content-Type"); ct != "" {
		headers["Content-Type"] = ct
	}
	return rpcMessage{
		Type:    "rpc.response",
		ID:      req.ID,
		Status:  rec.statusCode(),
		Headers: headers,
		Body:    rec.body.String(),
	}
}

func (p *peerSession) handlePushVAPIDKey(reqID, method string) rpcMessage {
	if method != http.MethodGet {
		return rpcErrorResponse(reqID, http.StatusMethodNotAllowed, "method not allowed")
	}
	return rpcJSONResponse(reqID, http.StatusOK, map[string]any{
		"enabled":    p.engine.cfg.P2P.PushEnabled,
		"public_key": p.engine.auth.VAPIDPublicKey(),
	})
}

func (p *peerSession) handlePushSubscribe(reqID, method string, query url.Values, body string) rpcMessage {
	switch method {
	case http.MethodPost:
		if !p.engine.cfg.P2P.PushEnabled {
			return rpcErrorResponse(reqID, http.StatusForbidden, "web push is disabled")
		}
		var sub PushSubscription
		if err := json.Unmarshal([]byte(body), &sub); err != nil {
			return rpcErrorResponse(reqID, http.StatusBadRequest, "invalid push subscription JSON")
		}
		if err := validatePushSubscription(sub, p.engine.cfg.allowLoopbackPushForTest); err != nil {
			return rpcErrorResponse(reqID, http.StatusBadRequest, err.Error())
		}
		if err := p.engine.auth.UpsertPushSubscription(sub); err != nil {
			return rpcErrorResponse(reqID, http.StatusInternalServerError, "failed to store push subscription")
		}
		return rpcJSONResponse(reqID, http.StatusOK, map[string]string{"status": "subscribed"})

	case http.MethodDelete:
		endpoint := strings.TrimSpace(query.Get("endpoint"))
		if endpoint == "" && strings.TrimSpace(body) != "" {
			var payload struct {
				Endpoint string `json:"endpoint"`
			}
			if err := json.Unmarshal([]byte(body), &payload); err != nil {
				return rpcErrorResponse(reqID, http.StatusBadRequest, "invalid unsubscribe payload")
			}
			endpoint = strings.TrimSpace(payload.Endpoint)
		}
		if endpoint == "" {
			return rpcErrorResponse(reqID, http.StatusBadRequest, "endpoint is required")
		}
		if err := p.engine.auth.RemovePushSubscription(endpoint); err != nil {
			return rpcErrorResponse(reqID, http.StatusInternalServerError, "failed to remove push subscription")
		}
		return rpcJSONResponse(reqID, http.StatusOK, map[string]string{"status": "unsubscribed"})

	default:
		return rpcErrorResponse(reqID, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (p *peerSession) sendRPCJSON(msg rpcMessage) error {
	raw, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	p.mu.Lock()
	dc := p.rpcDC
	p.mu.Unlock()
	if dc == nil {
		return errors.New("p2p: rpc channel not attached")
	}

	p.rpcSendMu.Lock()
	defer p.rpcSendMu.Unlock()
	return dc.SendText(string(raw))
}

func (p *peerSession) negotiatedRemoteFingerprint() (string, bool) {
	sctp := p.pc.SCTP()
	if sctp == nil {
		return "", false
	}
	dtls := sctp.Transport()
	if dtls == nil {
		return "", false
	}
	certDER := dtls.GetRemoteCertificate()
	if len(certDER) == 0 {
		return "", false
	}
	return formatSHA256Fingerprint(sha256.Sum256(certDER)), true
}

func (p *peerSession) info() server.P2PPeerInfo {
	p.mu.Lock()
	name := p.deviceName
	connectedAt := p.connectedAt.Format(time.RFC3339)
	p.mu.Unlock()

	connType := "unknown"
	if sctp := p.pc.SCTP(); sctp != nil {
		if dtls := sctp.Transport(); dtls != nil {
			if ice := dtls.ICETransport(); ice != nil {
				if pair, err := ice.GetSelectedCandidatePair(); err == nil && pair != nil {
					if (pair.Local != nil && pair.Local.Typ == webrtc.ICECandidateTypeRelay) ||
						(pair.Remote != nil && pair.Remote.Typ == webrtc.ICECandidateTypeRelay) {
						connType = "relay"
					} else {
						connType = "direct"
					}
				}
			}
		}
	}

	return server.P2PPeerInfo{
		ID:             p.id,
		DeviceName:     name,
		ConnectedAt:    connectedAt,
		ConnectionType: connType,
	}
}

func (p *peerSession) close() {
	p.closeOnce.Do(func() {
		p.closed.Store(true)
		p.engine.removePeer(p)

		p.mu.Lock()
		if p.authTimer != nil {
			p.authTimer.Stop()
			p.authTimer = nil
		}
		if p.idleTimer != nil {
			p.idleTimer.Stop()
			p.idleTimer = nil
		}
		sseCancel := p.sseCancel
		p.sseCancel = nil
		rpcDC := p.rpcDC
		mediaDC := p.mediaDC
		ms := p.mediaSession
		p.mu.Unlock()

		if sseCancel != nil {
			sseCancel()
		}
		if ms != nil {
			ms.markClosed()
		}
		if rpcDC != nil {
			_ = rpcDC.Close()
		}
		if mediaDC != nil {
			_ = mediaDC.Close()
		}
		_ = p.pc.Close()
	})
}

func rpcJSONResponse(reqID string, status int, payload any) rpcMessage {
	raw, _ := json.Marshal(payload)
	return rpcMessage{
		Type:    "rpc.response",
		ID:      reqID,
		Status:  status,
		Headers: map[string]string{"Content-Type": "application/json; charset=utf-8"},
		Body:    string(raw),
	}
}

func rpcErrorResponse(reqID string, status int, msg string) rpcMessage {
	return rpcJSONResponse(reqID, status, map[string]string{"error": msg})
}

var errRPCResponseTooLarge = errors.New("p2p: rpc response body exceeds 16 MiB limit")

type rpcResponseRecorder struct {
	header   http.Header
	code     int
	body     bytes.Buffer
	maxBytes int
	overflow bool
}

func newRPCResponseRecorder(maxBytes int) *rpcResponseRecorder {
	return &rpcResponseRecorder{
		header:   make(http.Header),
		maxBytes: maxBytes,
	}
}

func (r *rpcResponseRecorder) Header() http.Header {
	return r.header
}

func (r *rpcResponseRecorder) WriteHeader(statusCode int) {
	if r.code == 0 {
		r.code = statusCode
	}
}

func (r *rpcResponseRecorder) Write(p []byte) (int, error) {
	if r.code == 0 {
		r.code = http.StatusOK
	}
	if r.overflow {
		return 0, errRPCResponseTooLarge
	}
	if r.maxBytes > 0 && len(p) > r.maxBytes-r.body.Len() {
		r.overflow = true
		r.body.Reset()
		return 0, errRPCResponseTooLarge
	}
	return r.body.Write(p)
}

func (r *rpcResponseRecorder) statusCode() int {
	if r.code == 0 {
		return http.StatusOK
	}
	return r.code
}

// authRateLimiter tracks failed authentication attempts over a sliding window.
type authRateLimiter struct {
	mu       sync.Mutex
	maxCount int
	window   time.Duration
	now      func() time.Time
	failures []time.Time
}

func newAuthRateLimiter(maxCount int, window time.Duration) *authRateLimiter {
	return &authRateLimiter{
		maxCount: maxCount,
		window:   window,
		now:      time.Now,
	}
}

func (l *authRateLimiter) Allow() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.pruneLocked(l.now())
	return len(l.failures) < l.maxCount
}

func (l *authRateLimiter) RecordFailure() {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.pruneLocked(now)
	l.failures = append(l.failures, now)
}

func (l *authRateLimiter) pruneLocked(now time.Time) {
	cutoff := now.Add(-l.window)
	idx := 0
	for idx < len(l.failures) && !l.failures[idx].After(cutoff) {
		idx++
	}
	if idx > 0 {
		l.failures = slices.Delete(l.failures, 0, idx)
	}
}
