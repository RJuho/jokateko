package server

import (
	"context"
	"net/http"
	"strings"
)

// P2PPeerInfo describes an authenticated remote WebRTC peer for local status display.
type P2PPeerInfo struct {
	ID             string `json:"id"`
	DeviceName     string `json:"device_name,omitempty"`
	ConnectedAt    string `json:"connected_at"`
	ConnectionType string `json:"connection_type"`
}

// P2PStatus describes local P2P daemon state, auth code, pairing link, and peers.
// Served strictly on local-only HTTP routes; never exposed on APIHandler().
type P2PStatus struct {
	Enabled            bool          `json:"enabled"`
	AuthCode           string        `json:"auth_code,omitempty"`
	PairURL            string        `json:"pair_url,omitempty"`
	SignalingURL       string        `json:"signaling_url,omitempty"`
	SignalingConnected bool          `json:"signaling_connected"`
	PushEnabled        bool          `json:"push_enabled"`
	PushSubscriptions  int           `json:"push_subscriptions"`
	CreatedAt          string        `json:"created_at,omitempty"`
	RotatedAt          string        `json:"rotated_at,omitempty"`
	Peers              []P2PPeerInfo `json:"peers"`
}

// P2PRotateResult is returned after rotating the host P2P authentication code.
type P2PRotateResult struct {
	AuthCode          string `json:"auth_code"`
	PairURL           string `json:"pair_url"`
	RotatedAt         string `json:"rotated_at"`
	DisconnectedPeers int    `json:"disconnected_peers"`
}

// P2PLocalController exposes local-only P2P status, credential rotation, and
// manual SDP pairing to the loopback HTTP mux.
type P2PLocalController interface {
	Status() P2PStatus
	Rotate() (P2PRotateResult, error)
	AcceptManualOffer(ctx context.Context, offerB64 string) (string, error)
}

// SetP2PController attaches an optional P2P controller for local-only HTTP routes.
func (s *Server) SetP2PController(c P2PLocalController) {
	s.p2pMu.Lock()
	s.p2pCtrl = c
	s.p2pMu.Unlock()
}

func (s *Server) getP2PController() P2PLocalController {
	s.p2pMu.RLock()
	ctrl := s.p2pCtrl
	s.p2pMu.RUnlock()
	return ctrl
}

func (s *Server) handleLocalP2PStatus(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ctrl := s.getP2PController()
	if ctrl == nil {
		writeJSON(w, http.StatusOK, P2PStatus{
			Enabled: false,
			Peers:   []P2PPeerInfo{},
		})
		return
	}
	status := ctrl.Status()
	if status.Peers == nil {
		status.Peers = []P2PPeerInfo{}
	}
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handleLocalP2PRotate(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ctrl := s.getP2PController()
	if ctrl == nil {
		writeError(w, http.StatusConflict, "remote P2P is not enabled")
		return
	}
	res, err := ctrl.Rotate()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to rotate authentication code: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleLocalP2PManualOffer(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	ctrl := s.getP2PController()
	if ctrl == nil {
		writeError(w, http.StatusConflict, "remote P2P is not enabled")
		return
	}
	var req struct {
		Offer string `json:"offer"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	if strings.TrimSpace(req.Offer) == "" {
		writeError(w, http.StatusBadRequest, "offer is required")
		return
	}
	answer, err := ctrl.AcceptManualOffer(r.Context(), req.Offer)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"answer": answer,
	})
}
