package p2p

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	json "encoding/json/v2"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/RJuho/jokateko/internal/config"
	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/model"
	"github.com/RJuho/jokateko/internal/server"
	"github.com/RJuho/jokateko/internal/service"
	"github.com/RJuho/jokateko/internal/store"
	"github.com/RJuho/jokateko/internal/writer"
	"github.com/pion/webrtc/v4"
)

type testDaemonStack struct {
	workspace string
	srv       *server.Server
	svc       *service.Service
	sse       *server.SSEHub
	st        *store.Store
	engine    *Engine
	relay     *httptest.Server
}

func setupTestDaemonStack(t *testing.T, withRelay bool) *testDaemonStack {
	t.Helper()
	t.Setenv(EnvStateDir, t.TempDir())

	ws := t.TempDir()
	cfg := config.Default(ws)
	cfg.Project.Name = "P2P Test Project"
	cfg.P2P.Enabled = true
	cfg.P2P.STUNServers = nil // loopback ICE only, no external network calls in tests
	cfg.P2P.SignalingURL = "" // no external signaling relay unless withRelay is true
	cfg.P2P.PushEnabled = true

	var relay *httptest.Server
	if withRelay {
		relay = httptest.NewServer(NewRelayHandler())
		t.Cleanup(relay.Close)
		cfg.P2P.SignalingURL = relay.URL
	}

	st, err := store.OpenMemory()
	if err != nil {
		t.Fatalf("OpenMemory: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	wr := writer.New(nil)
	sse := server.NewSSEHub()
	sse.Start()
	t.Cleanup(sse.Stop)

	svc := service.New(cfg, ws, st, wr, sse)
	srv := server.New(svc, sse)

	eng, err := NewEngine(EngineConfig{
		WorkspaceDir:             ws,
		ProjectName:              cfg.Project.Name,
		P2P:                      cfg.P2P,
		APIHandler:               srv.APIHandler(),
		SSEHub:                   sse,
		MediaEngine:              svc.Media(),
		MediaLookup:              st.FindDecisionMedia,
		allowLoopbackPushForTest: true,
	})
	if err != nil {
		t.Fatalf("NewEngine: %v", err)
	}
	if err := eng.Start(t.Context()); err != nil {
		t.Fatalf("Engine.Start: %v", err)
	}
	t.Cleanup(func() { _ = eng.Close() })
	srv.SetP2PController(eng)

	if withRelay {
		deadline := time.Now().Add(3 * time.Second)
		for !eng.Status().SignalingConnected {
			if time.Now().After(deadline) {
				t.Fatal("timed out waiting for engine signaling connection")
			}
			time.Sleep(15 * time.Millisecond)
		}
	}

	return &testDaemonStack{
		workspace: ws,
		srv:       srv,
		svc:       svc,
		sse:       sse,
		st:        st,
		engine:    eng,
		relay:     relay,
	}
}

type testPeerClient struct {
	pc       *webrtc.PeerConnection
	rpcDC    *webrtc.DataChannel
	mediaDC  *webrtc.DataChannel
	rpcIn    chan rpcMessage
	mediaIn  chan webrtc.DataChannelMessage
	rpcClose chan struct{}
	localFP  string
	remoteFP string
}

func dialPeerViaManualOffer(t *testing.T, eng *Engine) *testPeerClient {
	t.Helper()
	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatalf("client NewPeerConnection: %v", err)
	}
	t.Cleanup(func() { _ = pc.Close() })

	rpcDC, err := pc.CreateDataChannel("rpc", nil)
	if err != nil {
		t.Fatalf("create rpc channel: %v", err)
	}
	mediaDC, err := pc.CreateDataChannel("media", nil)
	if err != nil {
		t.Fatalf("create media channel: %v", err)
	}

	cli := &testPeerClient{
		pc:       pc,
		rpcDC:    rpcDC,
		mediaDC:  mediaDC,
		rpcIn:    make(chan rpcMessage, 64),
		mediaIn:  make(chan webrtc.DataChannelMessage, 256),
		rpcClose: make(chan struct{}),
	}

	rpcDC.OnMessage(func(msg webrtc.DataChannelMessage) {
		var frame rpcMessage
		if err := json.Unmarshal(msg.Data, &frame); err == nil {
			cli.rpcIn <- frame
		}
	})
	rpcDC.OnClose(func() {
		select {
		case <-cli.rpcClose:
		default:
			close(cli.rpcClose)
		}
	})
	mediaDC.OnMessage(func(msg webrtc.DataChannelMessage) {
		cli.mediaIn <- msg
	})

	offer, err := pc.CreateOffer(nil)
	if err != nil {
		t.Fatalf("CreateOffer: %v", err)
	}
	gatherDone := webrtc.GatheringCompletePromise(pc)
	if err := pc.SetLocalDescription(offer); err != nil {
		t.Fatalf("SetLocalDescription: %v", err)
	}
	<-gatherDone

	localDesc := pc.LocalDescription()
	cli.localFP, err = ExtractDTLSFingerprint(localDesc.SDP)
	if err != nil {
		t.Fatalf("ExtractDTLSFingerprint(client): %v", err)
	}

	offerB64, err := encodeManualSDP(*localDesc)
	if err != nil {
		t.Fatal(err)
	}
	answerB64, err := eng.AcceptManualOffer(t.Context(), offerB64)
	if err != nil {
		t.Fatalf("AcceptManualOffer: %v", err)
	}
	answerDesc, err := decodeManualSDP(answerB64)
	if err != nil {
		t.Fatalf("decodeManualSDP: %v", err)
	}
	cli.remoteFP, err = ExtractDTLSFingerprint(answerDesc.SDP)
	if err != nil {
		t.Fatalf("ExtractDTLSFingerprint(daemon): %v", err)
	}
	if err := pc.SetRemoteDescription(answerDesc); err != nil {
		t.Fatalf("SetRemoteDescription: %v", err)
	}
	return cli
}

func (c *testPeerClient) waitRPC(t *testing.T, timeout time.Duration) rpcMessage {
	t.Helper()
	select {
	case msg := <-c.rpcIn:
		return msg
	case <-time.After(timeout):
		t.Fatal("timed out waiting for rpc message")
		return rpcMessage{}
	}
}

func (c *testPeerClient) sendRPC(t *testing.T, msg rpcMessage) {
	t.Helper()
	raw, err := json.Marshal(msg)
	if err != nil {
		t.Fatal(err)
	}
	if err := c.rpcDC.SendText(string(raw)); err != nil {
		t.Fatalf("rpcDC.SendText: %v", err)
	}
}

func (c *testPeerClient) authenticate(t *testing.T, authCode string) rpcMessage {
	t.Helper()
	challenge := c.waitRPC(t, 5*time.Second)
	if challenge.Type != "auth.challenge" || challenge.ServerNonce == "" {
		t.Fatalf("expected auth.challenge, got %+v", challenge)
	}

	authKey, err := DeriveAuthKey(authCode)
	if err != nil {
		t.Fatal(err)
	}
	clientNonce, err := GenerateNonce()
	if err != nil {
		t.Fatal(err)
	}
	mac := ComputeHandshakeMAC(authKey, "client", c.localFP, c.remoteFP, clientNonce, challenge.ServerNonce)

	c.sendRPC(t, rpcMessage{
		Type:        "auth.response",
		ClientNonce: clientNonce,
		MAC:         base64.RawURLEncoding.EncodeToString(mac),
		DeviceName:  "Test PWA",
	})

	resp := c.waitRPC(t, 5*time.Second)
	if resp.Type != "auth.ok" {
		t.Fatalf("expected auth.ok, got %+v", resp)
	}
	daemonMAC, err := decodeBase64URL(resp.MAC)
	if err != nil {
		t.Fatalf("decode daemon MAC: %v", err)
	}
	if !VerifyHandshakeMAC(authKey, "daemon", c.remoteFP, c.localFP, clientNonce, challenge.ServerNonce, daemonMAC) {
		t.Fatal("daemon auth.ok MAC failed verification")
	}
	return resp
}

func TestEngineWebRTCHandshakeRPCMediaEventsAndRotation(t *testing.T) {
	stack := setupTestDaemonStack(t, false)
	authCode := stack.engine.AuthStore().AuthCode()

	// Create a real >100 KiB PNG-headed media file referenced by a Decision.
	mediaBytes := make([]byte, 140*1024+777)
	copy(mediaBytes, []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'})
	if _, err := rand.Read(mediaBytes[8:]); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(mediaBytes)
	expectedSHA := hex.EncodeToString(sum[:])

	mediaRelPath := filepath.Join("assets", "large-screenshot.png")
	absMediaPath := filepath.Join(stack.workspace, mediaRelPath)
	if err := os.MkdirAll(filepath.Dir(absMediaPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(absMediaPath, mediaBytes, 0o644); err != nil {
		t.Fatal(err)
	}

	attached, err := stack.svc.Media().AttachLocalFile(t.Context(), absMediaPath, "Large screenshot", "")
	if err != nil {
		t.Fatalf("AttachLocalFile: %v", err)
	}
	if attached.SHA256 != expectedSHA {
		t.Fatalf("attached SHA256 mismatch: got %s, want %s", attached.SHA256, expectedSHA)
	}

	_, err = stack.svc.CreateDecision(t.Context(), service.NewDecision{
		Title:         "Media Review",
		Summary:       "Check high-res screenshot",
		Question:      "Does this look right?",
		QuestionMedia: []model.MediaDescriptor{attached},
	})
	if err != nil {
		t.Fatalf("CreateDecision: %v", err)
	}

	// Connect and complete DTLS-bound mutual HMAC handshake.
	cli := dialPeerViaManualOffer(t, stack.engine)
	okFrame := cli.authenticate(t, authCode)
	if okFrame.Project != "P2P Test Project" || okFrame.PeerID == "" {
		t.Fatalf("unexpected auth.ok frame: %+v", okFrame)
	}

	// Status reports the authenticated peer.
	st := stack.engine.Status()
	if len(st.Peers) != 1 || st.Peers[0].DeviceName != "Test PWA" {
		t.Fatalf("expected 1 authenticated peer in Status(), got %+v", st.Peers)
	}

	// 1. Authenticated RPC -> APIHandler(): GET /api/board and POST /api/tasks.
	cli.sendRPC(t, rpcMessage{Type: "rpc.request", ID: "r1", Method: "GET", Path: "/api/board"})
	boardResp := cli.waitRPC(t, 5*time.Second)
	if boardResp.Type != "rpc.response" || boardResp.ID != "r1" || boardResp.Status != http.StatusOK {
		t.Fatalf("GET /api/board over P2P failed: %+v", boardResp)
	}
	if !strings.Contains(boardResp.Body, "P2P Test Project") {
		t.Errorf("expected board JSON to include project name, got %s", boardResp.Body)
	}

	cli.sendRPC(t, rpcMessage{
		Type:   "rpc.request",
		ID:     "r2",
		Method: "POST",
		Path:   "/api/tasks",
		Body:   `{"title":"Created over WebRTC","summary":"via P2P rpc"}`,
	})
	// We expect both rpc.response (id=r2) AND live SSE event (task.created)!
	var (
		gotCreateResp bool
		gotSSEEvent   bool
	)
	deadline := time.Now().Add(5 * time.Second)
	for !(gotCreateResp && gotSSEEvent) {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for create resp (%v) and SSE event (%v)", gotCreateResp, gotSSEEvent)
		}
		frame := cli.waitRPC(t, time.Until(deadline))
		if frame.Type == "rpc.response" && frame.ID == "r2" {
			if frame.Status != http.StatusCreated {
				t.Fatalf("POST /api/tasks over P2P: status=%d body=%s", frame.Status, frame.Body)
			}
			gotCreateResp = true
		} else if frame.Type == "event" && frame.Event == "task.created" {
			gotSSEEvent = true
		}
	}

	// 2. Local-only, MCP, and /api/media endpoints MUST be blocked with 403 over P2P RPC (including traversal attempts).
	for _, blocked := range []string{
		"/api/local/p2p/status",
		"/api/local/p2p/rotate",
		"/api/tasks/../local/p2p/status",
		"/api/mcp",
		"/api/mcp/stream",
		"/api/media",
		"/api/media/foo",
		"/api/tasks/../media/foo",
		"/robots.txt",
	} {
		cli.sendRPC(t, rpcMessage{Type: "rpc.request", ID: "blk-" + blocked, Method: "GET", Path: blocked})
		resp := cli.waitRPC(t, 5*time.Second)
		if resp.Status != http.StatusForbidden {
			t.Errorf("RPC GET %s: got status %d, want 403 (%s)", blocked, resp.Status, resp.Body)
		}
	}

	// 3. Push endpoints over authenticated P2P RPC.
	cli.sendRPC(t, rpcMessage{Type: "rpc.request", ID: "v1", Method: "GET", Path: "/api/p2p/push/vapid-key"})
	vapidResp := cli.waitRPC(t, 5*time.Second)
	if vapidResp.Status != http.StatusOK || !strings.Contains(vapidResp.Body, stack.engine.AuthStore().VAPIDPublicKey()) {
		t.Fatalf("GET /api/p2p/push/vapid-key failed: %+v", vapidResp)
	}
	sub, _, _ := makeTestPushSubscription(t, "https://push.example.com/sub/abc")
	subJSON, _ := json.Marshal(sub)
	cli.sendRPC(t, rpcMessage{Type: "rpc.request", ID: "s1", Method: "POST", Path: "/api/p2p/push/subscribe", Body: string(subJSON)})
	subResp := cli.waitRPC(t, 5*time.Second)
	if subResp.Status != http.StatusOK || stack.engine.AuthStore().PushSubscriptionCount() != 1 {
		t.Fatalf("POST /api/p2p/push/subscribe failed: %+v count=%d", subResp, stack.engine.AuthStore().PushSubscriptionCount())
	}

	// 4. Media DataChannel: strictly read-only (binary upload rejected with 405).
	if err := cli.mediaDC.Send([]byte{0x01, 0x02, 0x03}); err != nil {
		t.Fatal(err)
	}
	select {
	case m := <-cli.mediaIn:
		var meta MediaMetaResponse
		if err := json.Unmarshal(m.Data, &meta); err != nil || meta.Status != http.StatusMethodNotAllowed {
			t.Fatalf("expected 405 on binary media upload, got %s", string(m.Data))
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for 405 response on binary media upload")
	}

	// 5. Media DataChannel: full-file 32 KiB chunked streaming with SHA-256 verification.
	fullReq, _ := json.Marshal(MediaRequest{ReqID: 42, MediaID: attached.ID, RangeStart: 0})
	if err := cli.mediaDC.SendText(string(fullReq)); err != nil {
		t.Fatal(err)
	}
	metaMsg := waitMediaMsg(t, cli.mediaIn)
	var meta MediaMetaResponse
	if err := json.Unmarshal(metaMsg.Data, &meta); err != nil {
		t.Fatalf("unmarshal media meta: %v", err)
	}
	if meta.ReqID != 42 || meta.Status != http.StatusOK || meta.MIME != "image/png" ||
		meta.TotalSize != int64(len(mediaBytes)) || meta.RangeStart != 0 || meta.RangeEnd != int64(len(mediaBytes)-1) ||
		meta.SHA256 != expectedSHA {
		t.Fatalf("unexpected media meta: %+v", meta)
	}

	var assembled bytes.Buffer
	chunkCount := 0
	for {
		frame := waitMediaMsg(t, cli.mediaIn)
		if frame.IsString {
			t.Fatalf("unexpected text frame during media stream: %s", string(frame.Data))
		}
		if len(frame.Data) < mediaFrameHeaderSize {
			t.Fatalf("short media frame: %d", len(frame.Data))
		}
		reqID := binary.BigEndian.Uint32(frame.Data[0:4])
		flags := frame.Data[4]
		payload := frame.Data[5:]
		if reqID != 42 {
			t.Fatalf("unexpected frame req_id %d", reqID)
		}
		if flags == MediaFrameData {
			if len(payload) > MediaChunkSize {
				t.Fatalf("chunk size %d exceeded %d", len(payload), MediaChunkSize)
			}
			assembled.Write(payload)
			chunkCount++
		} else if flags == MediaFrameEOF {
			break
		} else {
			t.Fatalf("unexpected media frame flag %d", flags)
		}
	}
	if chunkCount < 4 {
		t.Errorf("expected >= 4 chunks for 140 KiB media, got %d", chunkCount)
	}
	gotSum := sha256.Sum256(assembled.Bytes())
	if hex.EncodeToString(gotSum[:]) != expectedSHA {
		t.Fatalf("assembled media SHA-256 mismatch: got %x, want %s", gotSum, expectedSHA)
	}

	// 6. Media DataChannel: partial byte Range [1024, 2047] -> 206 Partial Content.
	endRange := int64(2047)
	partReq, _ := json.Marshal(MediaRequest{ReqID: 43, MediaID: attached.ID, RangeStart: 1024, RangeEnd: &endRange})
	if err := cli.mediaDC.SendText(string(partReq)); err != nil {
		t.Fatal(err)
	}
	partMetaMsg := waitMediaMsg(t, cli.mediaIn)
	var partMeta MediaMetaResponse
	if err := json.Unmarshal(partMetaMsg.Data, &partMeta); err != nil {
		t.Fatal(err)
	}
	if partMeta.Status != http.StatusPartialContent || partMeta.RangeStart != 1024 || partMeta.RangeEnd != 2047 {
		t.Fatalf("unexpected partial meta: %+v", partMeta)
	}
	var partBuf bytes.Buffer
	for {
		frame := waitMediaMsg(t, cli.mediaIn)
		if frame.Data[4] == MediaFrameData {
			partBuf.Write(frame.Data[5:])
		} else if frame.Data[4] == MediaFrameEOF {
			break
		}
	}
	if !bytes.Equal(partBuf.Bytes(), mediaBytes[1024:2048]) {
		t.Fatal("partial range bytes mismatch")
	}

	// 7. Media DataChannel: invalid range (416) and unreferenced media (404).
	badRangeReq, _ := json.Marshal(MediaRequest{ReqID: 44, MediaID: attached.ID, RangeStart: int64(len(mediaBytes)) + 10})
	_ = cli.mediaDC.SendText(string(badRangeReq))
	var range416 MediaMetaResponse
	_ = json.Unmarshal(waitMediaMsg(t, cli.mediaIn).Data, &range416)
	if range416.Status != http.StatusRequestedRangeNotSatisfiable {
		t.Fatalf("expected 416 for out-of-range request, got %+v", range416)
	}

	missingReq, _ := json.Marshal(MediaRequest{ReqID: 45, MediaID: "261217-0000000000000000.png", RangeStart: 0})
	_ = cli.mediaDC.SendText(string(missingReq))
	var notFound MediaMetaResponse
	_ = json.Unmarshal(waitMediaMsg(t, cli.mediaIn).Data, &notFound)
	if notFound.Status != http.StatusNotFound {
		t.Fatalf("expected 404 for unreferenced media, got %+v", notFound)
	}

	// Verify media.ValidateID rejects traversal.
	traversalReq, _ := json.Marshal(MediaRequest{ReqID: 46, MediaID: "../secret.png", RangeStart: 0})
	_ = cli.mediaDC.SendText(string(traversalReq))
	var badID MediaMetaResponse
	_ = json.Unmarshal(waitMediaMsg(t, cli.mediaIn).Data, &badID)
	if badID.Status != http.StatusBadRequest {
		t.Fatalf("expected 400 for traversal media id, got %+v", badID)
	}

	// Verify oversized media JSON request (> 4 KiB) is rejected cleanly with 413.
	oversizedReq := `{"req_id":47,"media_id":"` + strings.Repeat("a", maxMediaReqBytes+128) + `","range_start":0}`
	_ = cli.mediaDC.SendText(oversizedReq)
	var tooLarge MediaMetaResponse
	_ = json.Unmarshal(waitMediaMsg(t, cli.mediaIn).Data, &tooLarge)
	if tooLarge.Status != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 for oversized media request, got %+v", tooLarge)
	}

	// 8. Auth code rotation: immediately disconnects active peer AND clears push subscriptions!
	rotRes, err := stack.engine.Rotate()
	if err != nil {
		t.Fatalf("Rotate: %v", err)
	}
	if rotRes.DisconnectedPeers != 1 {
		t.Errorf("expected DisconnectedPeers=1, got %d", rotRes.DisconnectedPeers)
	}
	if stack.engine.AuthStore().PushSubscriptionCount() != 0 {
		t.Errorf("expected push subscriptions cleared on Rotate, got %d", stack.engine.AuthStore().PushSubscriptionCount())
	}
	select {
	case <-cli.rpcClose:
	case <-time.After(5 * time.Second):
		t.Fatal("expected active peer rpc channel to close immediately on Rotate()")
	}
}

func TestEngineRejectsUnauthorizedPeers(t *testing.T) {
	t.Run("wrong auth code fails handshake and closes peer", func(t *testing.T) {
		stack := setupTestDaemonStack(t, false)
		cli := dialPeerViaManualOffer(t, stack.engine)
		challenge := cli.waitRPC(t, 5*time.Second)

		wrongKey, _ := DeriveAuthKey(strings.Repeat("W", 43))
		cn, _ := GenerateNonce()
		badMAC := ComputeHandshakeMAC(wrongKey, "client", cli.localFP, cli.remoteFP, cn, challenge.ServerNonce)
		cli.sendRPC(t, rpcMessage{
			Type:        "auth.response",
			ClientNonce: cn,
			MAC:         base64.RawURLEncoding.EncodeToString(badMAC),
		})
		resp := cli.waitRPC(t, 5*time.Second)
		if resp.Type != "auth.error" {
			t.Fatalf("expected auth.error, got %+v", resp)
		}
		select {
		case <-cli.rpcClose:
		case <-time.After(5 * time.Second):
			t.Fatal("expected peer to close after wrong auth code")
		}
	})

	t.Run("tampered DTLS fingerprint fails handshake", func(t *testing.T) {
		stack := setupTestDaemonStack(t, false)
		authKey, _ := DeriveAuthKey(stack.engine.AuthStore().AuthCode())
		cli := dialPeerViaManualOffer(t, stack.engine)
		challenge := cli.waitRPC(t, 5*time.Second)

		fakeFP := "00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00:00"
		cn, _ := GenerateNonce()
		badMAC := ComputeHandshakeMAC(authKey, "client", fakeFP, cli.remoteFP, cn, challenge.ServerNonce)
		cli.sendRPC(t, rpcMessage{
			Type:        "auth.response",
			ClientNonce: cn,
			MAC:         base64.RawURLEncoding.EncodeToString(badMAC),
		})
		resp := cli.waitRPC(t, 5*time.Second)
		if resp.Type != "auth.error" {
			t.Fatalf("expected auth.error on tampered fingerprint, got %+v", resp)
		}
		select {
		case <-cli.rpcClose:
		case <-time.After(5 * time.Second):
			t.Fatal("expected peer to close after tampered fingerprint")
		}
	})

	t.Run("unauthenticated rpc request immediately closes peer", func(t *testing.T) {
		stack := setupTestDaemonStack(t, false)
		cli := dialPeerViaManualOffer(t, stack.engine)
		_ = cli.waitRPC(t, 5*time.Second) // auth.challenge

		cli.sendRPC(t, rpcMessage{Type: "rpc.request", ID: "sneaky", Method: "GET", Path: "/api/board"})
		resp := cli.waitRPC(t, 5*time.Second)
		if resp.Type != "auth.error" {
			t.Fatalf("expected auth.error on unauthenticated RPC, got %+v", resp)
		}
		select {
		case <-cli.rpcClose:
		case <-time.After(5 * time.Second):
			t.Fatal("expected peer to close on unauthenticated RPC")
		}
	})

	t.Run("unauthenticated media message immediately closes peer", func(t *testing.T) {
		stack := setupTestDaemonStack(t, false)
		cli := dialPeerViaManualOffer(t, stack.engine)
		_ = cli.waitRPC(t, 5*time.Second) // wait until connected

		// Wait until mediaDC is open too.
		mediaOpen := make(chan struct{})
		if cli.mediaDC.ReadyState() == webrtc.DataChannelStateOpen {
			close(mediaOpen)
		} else {
			cli.mediaDC.OnOpen(func() { close(mediaOpen) })
		}
		select {
		case <-mediaOpen:
		case <-time.After(5 * time.Second):
			t.Fatal("mediaDC did not open")
		}

		_ = cli.mediaDC.SendText(`{"req_id":1,"media_id":"261217-aaaaaaaaaaaaaaaa.png","range_start":0}`)
		select {
		case <-cli.rpcClose:
		case <-time.After(5 * time.Second):
			t.Fatal("expected peer to close on unauthenticated media request")
		}
	})
}

func TestEngineBlindSignalingRelayEndToEnd(t *testing.T) {
	stack := setupTestDaemonStack(t, true)
	authCode := stack.engine.AuthStore().AuthCode()
	roomID := DeriveRoomID(authCode)
	sigKey, _ := DeriveSignalKey(authCode)

	// Open client SSE stream on the blind relay.
	sseCtx, sseCancel := context.WithCancel(t.Context())
	defer sseCancel()
	sseReq, _ := http.NewRequestWithContext(sseCtx, http.MethodGet, stack.relay.URL+"/v1/rooms/"+roomID+"/events?role=client&session_id=pwa-e2e-1", nil)
	sseResp, err := stack.relay.Client().Do(sseReq)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = sseResp.Body.Close() }()

	pc, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = pc.Close() }()

	rpcDC, err := pc.CreateDataChannel("rpc", nil)
	if err != nil {
		t.Fatal(err)
	}
	cli := &testPeerClient{
		pc:       pc,
		rpcDC:    rpcDC,
		rpcIn:    make(chan rpcMessage, 16),
		rpcClose: make(chan struct{}),
	}
	rpcDC.OnMessage(func(msg webrtc.DataChannelMessage) {
		var f rpcMessage
		if err := json.Unmarshal(msg.Data, &f); err == nil {
			cli.rpcIn <- f
		}
	})

	offer, err := pc.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	gatherDone := webrtc.GatheringCompletePromise(pc)
	if err := pc.SetLocalDescription(offer); err != nil {
		t.Fatal(err)
	}
	<-gatherDone

	cli.localFP, _ = ExtractDTLSFingerprint(pc.LocalDescription().SDP)

	// Seal offer and post to relay.
	offerPlain, _ := json.Marshal(SignalMessage{Type: "offer", SDP: pc.LocalDescription().SDP})
	offerSealed, _ := SealSignalEnvelope(sigKey, roomID, offerPlain)
	postRelay(t, stack.relay, roomID, RelayMessage{
		From:      "client",
		SessionID: "pwa-e2e-1",
		Payload:   offerSealed,
	})

	// Receive encrypted answer + trickle ICE over SSE and apply to client PC.
	scanner := bufio.NewScanner(sseResp.Body)
	answerApplied := make(chan struct{})
	go func() {
		var ev, data string
		for scanner.Scan() {
			line := scanner.Text()
			if line == "" {
				if ev == "message" {
					var rm RelayMessage
					if json.Unmarshal([]byte(data), &rm) == nil {
						if plain, err := OpenSignalEnvelope(sigKey, roomID, rm.Payload); err == nil {
							var sm SignalMessage
							if json.Unmarshal(plain, &sm) == nil {
								switch sm.Type {
								case "answer":
									cli.remoteFP, _ = ExtractDTLSFingerprint(sm.SDP)
									_ = pc.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeAnswer, SDP: sm.SDP})
									select {
									case <-answerApplied:
									default:
										close(answerApplied)
									}
								case "ice":
									var mid *string
									if sm.SDPMid != "" {
										m := sm.SDPMid
										mid = &m
									}
									_ = pc.AddICECandidate(webrtc.ICECandidateInit{
										Candidate:     sm.Candidate,
										SDPMid:        mid,
										SDPMLineIndex: sm.SDPMLineIndex,
									})
								}
							}
						}
					}
				}
				ev, data = "", ""
				continue
			}
			if v, ok := strings.CutPrefix(line, "event:"); ok {
				ev = strings.TrimSpace(v)
			} else if v, ok := strings.CutPrefix(line, "data:"); ok {
				data = strings.TrimSpace(v)
			}
		}
	}()

	select {
	case <-answerApplied:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for signaled answer")
	}

	cli.authenticate(t, authCode)

	cli.sendRPC(t, rpcMessage{Type: "rpc.request", ID: "h1", Method: "GET", Path: "/api/health"})
	resp := cli.waitRPC(t, 5*time.Second)
	if resp.Status != http.StatusOK || !strings.Contains(resp.Body, `"status":"ok"`) {
		t.Fatalf("signaled P2P /api/health failed: %+v", resp)
	}
}

func waitMediaMsg(t *testing.T, ch <-chan webrtc.DataChannelMessage) webrtc.DataChannelMessage {
	t.Helper()
	select {
	case m := <-ch:
		return m
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for media DataChannel message")
		return webrtc.DataChannelMessage{}
	}
}

func TestRPCResponseRecorderCapAndDispatchOverflow(t *testing.T) {
	rec := newRPCResponseRecorder(16)
	n, err := rec.Write([]byte("0123456789"))
	if err != nil || n != 10 {
		t.Fatalf("first Write: n=%d err=%v", n, err)
	}
	if rec.overflow {
		t.Fatal("expected overflow=false before exceeding cap")
	}

	if _, err := rec.Write([]byte("abcdefg")); !errors.Is(err, errRPCResponseTooLarge) {
		t.Fatalf("expected errRPCResponseTooLarge, got %v", err)
	}
	if !rec.overflow || rec.body.Len() != 0 {
		t.Fatalf("expected overflow=true and cleared buffer, got overflow=%v len=%d", rec.overflow, rec.body.Len())
	}

	// Verify dispatchRPC returns 502 when APIHandler writes more than maxRPCResponseBytes.
	t.Setenv(EnvStateDir, t.TempDir())
	eng, err := NewEngine(EngineConfig{
		WorkspaceDir: t.TempDir(),
		ProjectName:  "Overflow Test",
		APIHandler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			chunk := make([]byte, 1<<20)
			for range 17 {
				if _, werr := w.Write(chunk); werr != nil {
					return
				}
			}
		}),
	})
	if err != nil {
		t.Fatalf("NewEngine: %v", err)
	}
	defer func() { _ = eng.Close() }()

	peer := &peerSession{engine: eng}
	resp := peer.dispatchRPC(rpcMessage{
		Type:   "rpc.request",
		ID:     "big-1",
		Method: http.MethodGet,
		Path:   "/api/board",
	})
	if resp.Status != http.StatusBadGateway {
		t.Fatalf("expected 502 on >16 MiB RPC response, got status=%d body=%s", resp.Status, resp.Body)
	}
}

var _ = media.ValidateID
