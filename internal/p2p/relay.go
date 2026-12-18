package p2p

import (
	json "encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	maxRelayRooms              = 4096
	maxRelaySubscribersPerRoom = 32
	relaySubscriberBufSize     = 32
	maxRelayBodyBytes          = 32 << 10 // 32 KiB
	relayPingInterval          = 20 * time.Second
)

var (
	roomIDRe    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	sessionIDRe = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)
)

// RelayMessage is the JSON payload exchanged through the blind HTTP/SSE signaling relay.
// Payload is an opaque base64url AES-256-GCM envelope that the relay cannot decrypt.
type RelayMessage struct {
	From      string `json:"from"`
	SessionID string `json:"session_id"`
	Payload   string `json:"payload"`
}

type relaySubscriber struct {
	role      string
	sessionID string
	ch        chan []byte
}

type relayServer struct {
	pingInterval time.Duration
	maxRooms     int
	maxPerRoom   int

	mu    sync.RWMutex
	rooms map[string]map[*relaySubscriber]struct{}
}

// NewRelayHandler returns a stateless blind HTTP/SSE signaling relay handler.
// It never inspects or stores signaling payloads; messages are forwarded in-memory
// between active SSE subscribers of opposite roles in the same room.
func NewRelayHandler() http.Handler {
	return newRelayHandler(relayPingInterval, maxRelayRooms, maxRelaySubscribersPerRoom)
}

func newRelayHandler(pingInterval time.Duration, maxRooms, maxPerRoom int) http.Handler {
	r := &relayServer{
		pingInterval: pingInterval,
		maxRooms:     maxRooms,
		maxPerRoom:   maxPerRoom,
		rooms:        make(map[string]map[*relaySubscriber]struct{}),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", r.handleHealth)
	mux.HandleFunc("GET /v1/rooms/{roomID}/events", r.handleEvents)
	mux.HandleFunc("POST /v1/rooms/{roomID}/messages", r.handleMessages)
	mux.HandleFunc("OPTIONS /v1/rooms/{roomID}/events", r.handleOptions)
	mux.HandleFunc("OPTIONS /v1/rooms/{roomID}/messages", r.handleOptions)

	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		setRelayCORS(w)
		if req.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		mux.ServeHTTP(w, req)
	})
}

func setRelayCORS(w http.ResponseWriter) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	w.Header().Set("X-Content-Type-Options", "nosniff")
}

func (r *relayServer) handleOptions(w http.ResponseWriter, _ *http.Request) {
	w.WriteHeader(http.StatusNoContent)
}

func (r *relayServer) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeRelayJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (r *relayServer) handleEvents(w http.ResponseWriter, req *http.Request) {
	roomID := req.PathValue("roomID")
	if !roomIDRe.MatchString(roomID) {
		writeRelayError(w, http.StatusBadRequest, "invalid room id")
		return
	}
	role := req.URL.Query().Get("role")
	if role != "daemon" && role != "client" {
		writeRelayError(w, http.StatusBadRequest, "invalid role; expected daemon or client")
		return
	}
	sessionID := req.URL.Query().Get("session_id")
	if !sessionIDRe.MatchString(sessionID) {
		writeRelayError(w, http.StatusBadRequest, "invalid session_id")
		return
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeRelayError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}

	sub := &relaySubscriber{
		role:      role,
		sessionID: sessionID,
		ch:        make(chan []byte, relaySubscriberBufSize),
	}

	if err := r.addSubscriber(roomID, sub); err != nil {
		if errors.Is(err, errRelayTooManyRooms) {
			writeRelayError(w, http.StatusServiceUnavailable, "relay room capacity exceeded")
			return
		}
		writeRelayError(w, http.StatusTooManyRequests, "room subscriber capacity exceeded")
		return
	}
	defer r.removeSubscriber(roomID, sub)

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	_, _ = fmt.Fprint(w, "event: connected\ndata: {}\n\n")
	flusher.Flush()

	ticker := time.NewTicker(r.pingInterval)
	defer ticker.Stop()

	ctx := req.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_, _ = fmt.Fprint(w, "event: ping\ndata: {}\n\n")
			flusher.Flush()
		case raw := <-sub.ch:
			_, _ = fmt.Fprintf(w, "event: message\ndata: %s\n\n", raw)
			flusher.Flush()
		}
	}
}

func (r *relayServer) handleMessages(w http.ResponseWriter, req *http.Request) {
	roomID := req.PathValue("roomID")
	if !roomIDRe.MatchString(roomID) {
		writeRelayError(w, http.StatusBadRequest, "invalid room id")
		return
	}

	body, err := io.ReadAll(http.MaxBytesReader(w, req.Body, maxRelayBodyBytes))
	if err != nil {
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			writeRelayError(w, http.StatusRequestEntityTooLarge, "message exceeds 32 KiB limit")
			return
		}
		writeRelayError(w, http.StatusBadRequest, "failed to read request body")
		return
	}

	var msg RelayMessage
	if err := json.Unmarshal(body, &msg); err != nil {
		writeRelayError(w, http.StatusBadRequest, "invalid JSON message")
		return
	}
	if msg.From != "daemon" && msg.From != "client" {
		writeRelayError(w, http.StatusBadRequest, "invalid from; expected daemon or client")
		return
	}
	if !sessionIDRe.MatchString(msg.SessionID) {
		writeRelayError(w, http.StatusBadRequest, "invalid session_id")
		return
	}
	if strings.TrimSpace(msg.Payload) == "" {
		writeRelayError(w, http.StatusBadRequest, "payload is required")
		return
	}

	encoded, err := json.Marshal(msg)
	if err != nil {
		writeRelayError(w, http.StatusInternalServerError, "failed to encode relay message")
		return
	}

	delivered := r.forward(roomID, msg.From, msg.SessionID, encoded)
	writeRelayJSON(w, http.StatusAccepted, map[string]int{"delivered": delivered})
}

var (
	errRelayTooManyRooms = errors.New("too many rooms")
	errRelayRoomFull     = errors.New("room full")
)

func (r *relayServer) addSubscriber(roomID string, sub *relaySubscriber) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	subs, exists := r.rooms[roomID]
	if !exists {
		if len(r.rooms) >= r.maxRooms {
			return errRelayTooManyRooms
		}
		subs = make(map[*relaySubscriber]struct{})
		r.rooms[roomID] = subs
	}
	if len(subs) >= r.maxPerRoom {
		return errRelayRoomFull
	}
	subs[sub] = struct{}{}
	return nil
}

func (r *relayServer) removeSubscriber(roomID string, sub *relaySubscriber) {
	r.mu.Lock()
	defer r.mu.Unlock()

	subs, exists := r.rooms[roomID]
	if !exists {
		return
	}
	delete(subs, sub)
	if len(subs) == 0 {
		delete(r.rooms, roomID)
	}
}

func (r *relayServer) forward(roomID, fromRole, sessionID string, encoded []byte) int {
	r.mu.RLock()
	subs := r.rooms[roomID]
	if len(subs) == 0 {
		r.mu.RUnlock()
		return 0
	}

	targetRole := "daemon"
	if fromRole == "daemon" {
		targetRole = "client"
	}

	delivered := 0
	for sub := range subs {
		if sub.role != targetRole {
			continue
		}
		if fromRole == "daemon" && sub.sessionID != sessionID {
			continue
		}
		select {
		case sub.ch <- encoded:
			delivered++
		default:
			// Never block the relay when a subscriber falls behind.
		}
	}
	r.mu.RUnlock()
	return delivered
}

func writeRelayJSON(w http.ResponseWriter, status int, payload any) {
	raw, err := json.Marshal(payload)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(raw)
}

func writeRelayError(w http.ResponseWriter, status int, msg string) {
	writeRelayJSON(w, status, map[string]string{"error": msg})
}
