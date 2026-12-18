package server_test

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/RJuho/jokateko/internal/model"
)

type panicReader struct{}

func (panicReader) Read([]byte) (int, error) { panic("simulated body panic") }
func (panicReader) Close() error             { return nil }

func TestAPIHandlerServesRESTRoutes(t *testing.T) {
	srv, _, _, _ := setupTestServer(t)
	h := srv.APIHandler()

	t.Run("GET /api/health", func(t *testing.T) {
		rec := do(t, h, http.MethodGet, "/api/health", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("GET /api/health: got %d, want 200 (%s)", rec.Code, rec.Body.String())
		}
	})

	t.Run("GET /api/board", func(t *testing.T) {
		rec := do(t, h, http.MethodGet, "/api/board", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("GET /api/board: got %d, want 200 (%s)", rec.Code, rec.Body.String())
		}
		var board model.BoardState
		if err := json.Unmarshal(rec.Body.Bytes(), &board); err != nil {
			t.Fatalf("decode board: %v", err)
		}
		if len(board.Columns) == 0 {
			t.Error("expected non-empty board columns")
		}
	})

	t.Run("POST /api/tasks and GET /api/tasks/{id}", func(t *testing.T) {
		rec := do(t, h, http.MethodPost, "/api/tasks", `{"title":"Transport task","summary":"via APIHandler"}`)
		if rec.Code != http.StatusCreated {
			t.Fatalf("POST /api/tasks: got %d, want 201 (%s)", rec.Code, rec.Body.String())
		}
		var created model.Task
		if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
			t.Fatalf("decode created task: %v", err)
		}
		if created.ID == "" {
			t.Fatal("expected created task ID")
		}

		getRec := do(t, h, http.MethodGet, "/api/tasks/"+created.ID, "")
		if getRec.Code != http.StatusOK {
			t.Fatalf("GET /api/tasks/%s: got %d, want 200 (%s)", created.ID, getRec.Code, getRec.Body.String())
		}
	})

	t.Run("HTTP-only routes are not mounted on APIHandler", func(t *testing.T) {
		for _, path := range []string{"/", "/robots.txt", "/api/mcp", "/api/events"} {
			rec := do(t, h, http.MethodGet, path, "")
			if rec.Code != http.StatusNotFound {
				t.Errorf("GET %s on APIHandler: got %d, want 404", path, rec.Code)
			}
		}
		localRoutes := []struct {
			method string
			path   string
		}{
			{http.MethodGet, "/api/local/p2p/status"},
			{http.MethodPost, "/api/local/p2p/rotate"},
			{http.MethodPost, "/api/local/p2p/manual-offer"},
		}
		for _, route := range localRoutes {
			rec := do(t, h, route.method, route.path, `{}`)
			if rec.Code != http.StatusNotFound {
				t.Errorf("%s %s on APIHandler: got %d, want 404", route.method, route.path, rec.Code)
			}
		}
	})
}

func TestAPIHandlerMiddlewareEnforcement(t *testing.T) {
	srv, _, _, _ := setupTestServer(t)
	h := srv.APIHandler()

	t.Run("rejects non-JSON Content-Type on POST with 415", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/api/tasks", strings.NewReader(`{"title":"x","summary":"s"}`))
		req.Header.Set("Content-Type", "text/plain")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnsupportedMediaType {
			t.Fatalf("text/plain POST: got %d, want 415 (%s)", rec.Code, rec.Body.String())
		}
	})

	t.Run("rejects non-JSON Content-Type on PUT with 415", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPut, "/api/tasks/nonexistent", strings.NewReader(`{}`))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnsupportedMediaType {
			t.Fatalf("form PUT: got %d, want 415 (%s)", rec.Code, rec.Body.String())
		}
	})

	t.Run("enforces maxRequestBody with 413", func(t *testing.T) {
		big := `{"title":"x","summary":"s","body":"` + strings.Repeat("a", 2<<20) + `"}`
		req := httptest.NewRequest(http.MethodPost, "/api/tasks", strings.NewReader(big))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("oversized POST: got %d, want 413 (%s)", rec.Code, rec.Body.String())
		}
	})

	t.Run("recovers from panics as 500", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodPost, "/api/tasks", nil)
		req.Body = panicReader{}
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusInternalServerError || !strings.Contains(rec.Body.String(), "internal server error") {
			t.Fatalf("panic recovery: got %d %s, want 500 internal server error", rec.Code, rec.Body.String())
		}
	})

	t.Run("allows non-loopback Host header", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
		req.Host = "evil.example:80"
		loopbackCtx := context.WithValue(req.Context(), http.LocalAddrContextKey, &net.TCPAddr{
			IP:   net.ParseIP("127.0.0.1"),
			Port: 8080,
		})
		req = req.WithContext(loopbackCtx)

		// Main HTTP handler still rejects non-loopback Host headers.
		httpRec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(httpRec, req)
		if httpRec.Code != http.StatusForbidden {
			t.Fatalf("Handler() with non-loopback Host: got %d, want 403", httpRec.Code)
		}

		// Transport-neutral APIHandler does not enforce loopback Host checks.
		apiRec := httptest.NewRecorder()
		h.ServeHTTP(apiRec, req)
		if apiRec.Code != http.StatusOK {
			t.Fatalf("APIHandler() with non-loopback Host: got %d, want 200 (%s)", apiRec.Code, apiRec.Body.String())
		}
	})

	t.Run("allows cross-site headers without browser CSRF rejection", func(t *testing.T) {
		body := `{"title":"P2P mutation","summary":"no browser CSRF check"}`
		makeReq := func() *http.Request {
			req := httptest.NewRequest(http.MethodPost, "/api/tasks", strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Sec-Fetch-Site", "cross-site")
			req.Header.Set("Origin", "https://remote-pwa.example")
			return req
		}

		httpRec := httptest.NewRecorder()
		srv.Handler().ServeHTTP(httpRec, makeReq())
		if httpRec.Code != http.StatusForbidden {
			t.Fatalf("Handler() cross-site POST: got %d, want 403", httpRec.Code)
		}

		apiRec := httptest.NewRecorder()
		h.ServeHTTP(apiRec, makeReq())
		if apiRec.Code != http.StatusCreated {
			t.Fatalf("APIHandler() cross-site POST: got %d, want 201 (%s)", apiRec.Code, apiRec.Body.String())
		}
	})
}
