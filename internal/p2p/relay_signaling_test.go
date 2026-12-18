package p2p

import (
	"bufio"
	"bytes"
	"context"
	json "encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestRelayValidationAndCORS(t *testing.T) {
	srv := httptest.NewServer(NewRelayHandler())
	defer srv.Close()

	roomID := DeriveRoomID(strings.Repeat("a", 43))

	// OPTIONS preflight returns 204 with CORS headers.
	optReq, _ := http.NewRequest(http.MethodOptions, srv.URL+"/v1/rooms/"+roomID+"/messages", nil)
	optResp, err := srv.Client().Do(optReq)
	if err != nil {
		t.Fatal(err)
	}
	_ = optResp.Body.Close()
	if optResp.StatusCode != http.StatusNoContent {
		t.Fatalf("OPTIONS status: got %d, want 204", optResp.StatusCode)
	}
	if optResp.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Errorf("missing CORS Allow-Origin header: %q", optResp.Header.Get("Access-Control-Allow-Origin"))
	}

	// Invalid roomID rejected with 400.
	resp, err := srv.Client().Get(srv.URL + "/v1/rooms/not-a-hex-room/events?role=daemon&session_id=s1")
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid roomID: got %d, want 400", resp.StatusCode)
	}

	// Oversized POST (>32 KiB) rejected with 413.
	big := `{"from":"client","session_id":"c1","payload":"` + strings.Repeat("A", 33<<10) + `"}`
	postResp, err := srv.Client().Post(srv.URL+"/v1/rooms/"+roomID+"/messages", "application/json", strings.NewReader(big))
	if err != nil {
		t.Fatal(err)
	}
	_ = postResp.Body.Close()
	if postResp.StatusCode != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized relay POST: got %d, want 413", postResp.StatusCode)
	}
}

func TestSignalingClientEncryptedRoundTripThroughRelay(t *testing.T) {
	relay := httptest.NewServer(newRelayHandler(100*time.Millisecond, 16, 8))
	defer relay.Close()

	code, err := GenerateAuthCode()
	if err != nil {
		t.Fatal(err)
	}
	roomID := DeriveRoomID(code)
	sigKey, err := DeriveSignalKey(code)
	if err != nil {
		t.Fatal(err)
	}

	gotCh := make(chan SignalMessage, 4)
	client, err := NewSignalingClient(relay.URL, roomID, sigKey, func(sess string, msg SignalMessage) {
		if sess == "client-1" {
			gotCh <- msg
		}
	}, nil)
	if err != nil {
		t.Fatalf("NewSignalingClient: %v", err)
	}
	client.Start(t.Context())
	defer client.Stop()

	deadline := time.Now().Add(3 * time.Second)
	for !client.Connected() {
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting for signaling client SSE connect")
		}
		time.Sleep(15 * time.Millisecond)
	}

	// Open a client SSE subscriber to verify daemon -> client targeted forwarding.
	clientCtx, clientCancel := context.WithCancel(t.Context())
	defer clientCancel()
	sseReq, _ := http.NewRequestWithContext(clientCtx, http.MethodGet, relay.URL+"/v1/rooms/"+roomID+"/events?role=client&session_id=client-1", nil)
	sseResp, err := relay.Client().Do(sseReq)
	if err != nil {
		t.Fatalf("open client SSE: %v", err)
	}
	defer func() { _ = sseResp.Body.Close() }()

	scanner := bufio.NewScanner(sseResp.Body)
	waitEvent := func(want string) string {
		t.Helper()
		var ev, data string
		for scanner.Scan() {
			line := scanner.Text()
			if line == "" {
				if ev == want {
					return data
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
		t.Fatalf("SSE stream ended before event %q", want)
		return ""
	}
	_ = waitEvent("connected")

	// Send tampered/wrong-key message from client -> must be silently dropped by daemon signaling client.
	wrongKey, _ := DeriveSignalKey(strings.Repeat("z", 43))
	badPlain, _ := json.Marshal(SignalMessage{Type: "offer", SDP: "evil"})
	badSealed, _ := SealSignalEnvelope(wrongKey, roomID, badPlain)
	postRelay(t, relay, roomID, RelayMessage{From: "client", SessionID: "client-1", Payload: badSealed})

	// Send valid encrypted offer from client -> daemon receives decrypted SignalMessage.
	offerPlain, _ := json.Marshal(SignalMessage{Type: "offer", SDP: "v=0-offer"})
	offerSealed, _ := SealSignalEnvelope(sigKey, roomID, offerPlain)
	postRelay(t, relay, roomID, RelayMessage{From: "client", SessionID: "client-1", Payload: offerSealed})

	select {
	case msg := <-gotCh:
		if msg.Type != "offer" || msg.SDP != "v=0-offer" {
			t.Fatalf("unexpected decrypted message: %+v", msg)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for decrypted offer on daemon signaling client")
	}

	// Daemon sends answer back to client-1; client decrypts it.
	if err := client.Send(t.Context(), "client-1", SignalMessage{Type: "answer", SDP: "v=0-answer"}); err != nil {
		t.Fatalf("client.Send: %v", err)
	}
	rawMsg := waitEvent("message")
	var relayMsg RelayMessage
	if err := json.Unmarshal([]byte(rawMsg), &relayMsg); err != nil {
		t.Fatalf("unmarshal relay message: %v", err)
	}
	if relayMsg.From != "daemon" || relayMsg.SessionID != "client-1" {
		t.Fatalf("unexpected relay envelope metadata: %+v", relayMsg)
	}
	if strings.Contains(relayMsg.Payload, "v=0-answer") {
		t.Fatal("signaling relay payload must be encrypted, never plaintext SDP")
	}
	opened, err := OpenSignalEnvelope(sigKey, roomID, relayMsg.Payload)
	if err != nil {
		t.Fatalf("client OpenSignalEnvelope: %v", err)
	}
	var ans SignalMessage
	if err := json.Unmarshal(opened, &ans); err != nil {
		t.Fatal(err)
	}
	if ans.Type != "answer" || ans.SDP != "v=0-answer" {
		t.Fatalf("unexpected answer: %+v", ans)
	}
}

func postRelay(t *testing.T, relay *httptest.Server, roomID string, msg RelayMessage) {
	t.Helper()
	body, err := json.Marshal(msg)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := relay.Client().Post(relay.URL+"/v1/rooms/"+roomID+"/messages", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatalf("POST relay: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusAccepted {
		t.Fatalf("POST relay status: got %d, want 202", resp.StatusCode)
	}
}
