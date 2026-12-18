package server_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	"github.com/RJuho/jokateko/internal/server"
)

type stubP2PController struct {
	status      server.P2PStatus
	rotateRes   server.P2PRotateResult
	rotateErr   error
	answerOut   string
	answerErr   error
	lastOffer   string
	rotateCalls int
}

func (s *stubP2PController) Status() server.P2PStatus {
	return s.status
}

func (s *stubP2PController) Rotate() (server.P2PRotateResult, error) {
	s.rotateCalls++
	return s.rotateRes, s.rotateErr
}

func (s *stubP2PController) AcceptManualOffer(_ context.Context, offerB64 string) (string, error) {
	s.lastOffer = offerB64
	return s.answerOut, s.answerErr
}

func TestLocalP2PEndpoints(t *testing.T) {
	srv, _, _, _ := setupTestServer(t)

	// When P2P controller is not configured: status reports enabled=false, rotate/manual-offer return 409.
	rec := do(t, srv.Handler(), http.MethodGet, "/api/local/p2p/status", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/local/p2p/status (disabled): got %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("expected Cache-Control: no-store, got %q", rec.Header().Get("Cache-Control"))
	}
	var disabled server.P2PStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &disabled); err != nil {
		t.Fatal(err)
	}
	if disabled.Enabled || disabled.Peers == nil {
		t.Fatalf("unexpected disabled status: %+v", disabled)
	}

	rotDisabled := do(t, srv.Handler(), http.MethodPost, "/api/local/p2p/rotate", `{}`)
	if rotDisabled.Code != http.StatusConflict {
		t.Fatalf("POST /api/local/p2p/rotate (disabled): got %d, want 409", rotDisabled.Code)
	}

	offerDisabled := do(t, srv.Handler(), http.MethodPost, "/api/local/p2p/manual-offer", `{"offer":"abc"}`)
	if offerDisabled.Code != http.StatusConflict {
		t.Fatalf("POST /api/local/p2p/manual-offer (disabled): got %d, want 409", offerDisabled.Code)
	}

	// Attach P2P controller.
	stub := &stubP2PController{
		status: server.P2PStatus{
			Enabled:            true,
			AuthCode:           "0123456789abcdef0123456789abcdef0123456789a",
			PairURL:            "https://jokateko.dev/#pair=test",
			SignalingConnected: true,
			PushEnabled:        true,
			Peers: []server.P2PPeerInfo{
				{ID: "peer-1", DeviceName: "Phone", ConnectedAt: "2026-12-17T10:00:00Z", ConnectionType: "direct"},
			},
		},
		rotateRes: server.P2PRotateResult{
			AuthCode:          "fedcba9876543210fedcba9876543210fedcba98765",
			PairURL:           "https://jokateko.dev/#pair=new",
			RotatedAt:         "2026-12-17T10:01:00Z",
			DisconnectedPeers: 1,
		},
		answerOut: "encoded-answer",
	}
	srv.SetP2PController(stub)

	rec = do(t, srv.Handler(), http.MethodGet, "/api/local/p2p/status", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/local/p2p/status: got %d (%s)", rec.Code, rec.Body.String())
	}
	var gotStatus server.P2PStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &gotStatus); err != nil {
		t.Fatal(err)
	}
	if !gotStatus.Enabled || gotStatus.AuthCode != stub.status.AuthCode || len(gotStatus.Peers) != 1 {
		t.Fatalf("unexpected P2P status: %+v", gotStatus)
	}

	rotRec := do(t, srv.Handler(), http.MethodPost, "/api/local/p2p/rotate", `{}`)
	if rotRec.Code != http.StatusOK {
		t.Fatalf("POST /api/local/p2p/rotate: got %d (%s)", rotRec.Code, rotRec.Body.String())
	}
	var gotRot server.P2PRotateResult
	if err := json.Unmarshal(rotRec.Body.Bytes(), &gotRot); err != nil {
		t.Fatal(err)
	}
	if stub.rotateCalls != 1 || gotRot.AuthCode != stub.rotateRes.AuthCode || gotRot.DisconnectedPeers != 1 {
		t.Fatalf("unexpected rotate response: %+v", gotRot)
	}

	offerRec := do(t, srv.Handler(), http.MethodPost, "/api/local/p2p/manual-offer", `{"offer":"encoded-offer"}`)
	if offerRec.Code != http.StatusOK {
		t.Fatalf("POST /api/local/p2p/manual-offer: got %d (%s)", offerRec.Code, offerRec.Body.String())
	}
	if stub.lastOffer != "encoded-offer" {
		t.Errorf("expected offer 'encoded-offer', got %q", stub.lastOffer)
	}
	var ans map[string]string
	if err := json.Unmarshal(offerRec.Body.Bytes(), &ans); err != nil || ans["answer"] != "encoded-answer" {
		t.Fatalf("unexpected manual-offer response: %s", offerRec.Body.String())
	}

	// Empty offer -> 400.
	badOffer := do(t, srv.Handler(), http.MethodPost, "/api/local/p2p/manual-offer", `{"offer":""}`)
	if badOffer.Code != http.StatusBadRequest {
		t.Fatalf("empty offer: got %d, want 400", badOffer.Code)
	}

	// Controller error -> 400.
	stub.answerErr = errors.New("bad SDP")
	errOffer := do(t, srv.Handler(), http.MethodPost, "/api/local/p2p/manual-offer", `{"offer":"broken"}`)
	if errOffer.Code != http.StatusBadRequest {
		t.Fatalf("error offer: got %d, want 400", errOffer.Code)
	}
}
