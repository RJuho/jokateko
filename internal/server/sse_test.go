package server_test

import (
	"bufio"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/RJuho/jokateko/internal/server"
)

func TestSSEHubSubscribeBroadcastMultiple(t *testing.T) {
	hub := server.NewSSEHub()
	hub.Start()
	defer hub.Stop()

	ch1, unsub1 := hub.Subscribe()
	defer unsub1()
	ch2, unsub2 := hub.Subscribe()
	defer unsub2()

	payload := map[string]string{"id": "task-1"}
	hub.Broadcast("task.created", payload)

	for i, ch := range []<-chan server.SSEEvent{ch1, ch2} {
		select {
		case ev, ok := <-ch:
			if !ok {
				t.Fatalf("subscriber %d: channel closed unexpectedly", i+1)
			}
			if ev.Type != "task.created" {
				t.Errorf("subscriber %d: type = %q, want %q", i+1, ev.Type, "task.created")
			}
			gotPayload, ok := ev.Payload.(map[string]string)
			if !ok || gotPayload["id"] != "task-1" {
				t.Errorf("subscriber %d: payload = %#v, want %#v", i+1, ev.Payload, payload)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("subscriber %d: timed out waiting for event", i+1)
		}
	}
}

func TestSSEHubUnsubscribeIdempotentAndStopsDelivery(t *testing.T) {
	hub := server.NewSSEHub()
	hub.Start()
	defer hub.Stop()

	ch1, unsub1 := hub.Subscribe()
	ch2, unsub2 := hub.Subscribe()
	defer unsub2()

	// Calling unsubscribe multiple times must be safe and stop delivery to ch1.
	unsub1()
	unsub1()
	unsub1()

	hub.Broadcast("task.updated", map[string]string{"id": "after-unsub"})

	// Wait until ch2 receives the event so we know the broadcast loop processed it.
	select {
	case ev, ok := <-ch2:
		if !ok || ev.Type != "task.updated" {
			t.Fatalf("ch2: got (%+v, %v), want task.updated", ev, ok)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("ch2: timed out waiting for event")
	}

	// ch1 must not have received the event.
	select {
	case ev, ok := <-ch1:
		t.Fatalf("unsubscribed ch1 unexpectedly received (%+v, ok=%v)", ev, ok)
	default:
	}
}

func TestSSEHubStopClosesSubscribers(t *testing.T) {
	hub := server.NewSSEHub()
	hub.Start()

	ch1, unsub1 := hub.Subscribe()
	ch2, unsub2 := hub.Subscribe()
	defer unsub1()
	defer unsub2()

	hub.Stop()

	for i, ch := range []<-chan server.SSEEvent{ch1, ch2} {
		select {
		case _, ok := <-ch:
			if ok {
				t.Fatalf("subscriber %d: expected closed channel after Stop", i+1)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("subscriber %d: channel was not closed by Stop", i+1)
		}
	}

	// Calling unsubscribe after Stop must be a safe no-op.
	unsub1()
	unsub2()
}

func TestSSEHubSubscribeAfterStopAndNil(t *testing.T) {
	t.Run("after Stop", func(t *testing.T) {
		hub := server.NewSSEHub()
		hub.Start()
		hub.Stop()

		ch, unsub := hub.Subscribe()
		select {
		case _, ok := <-ch:
			if ok {
				t.Fatal("expected already-closed channel from Subscribe after Stop")
			}
		default:
			t.Fatal("Subscribe after Stop did not return an immediately closed channel")
		}
		unsub()
		unsub()
	})

	t.Run("nil hub", func(t *testing.T) {
		var hub *server.SSEHub
		hub.Stop() // must not panic

		ch, unsub := hub.Subscribe()
		select {
		case _, ok := <-ch:
			if ok {
				t.Fatal("expected already-closed channel from nil hub Subscribe")
			}
		default:
			t.Fatal("nil hub Subscribe did not return an immediately closed channel")
		}
		unsub()
		unsub()
	})
}

func TestSSEHubLaggingSubscriberDoesNotBlockOthers(t *testing.T) {
	hub := server.NewSSEHub()
	hub.Start()
	defer hub.Stop()

	// slowCh never reads; its 16-item buffer will fill up.
	slowCh, unsubSlow := hub.Subscribe()
	defer unsubSlow()

	fastCh, unsubFast := hub.Subscribe()
	defer unsubFast()

	const total = 40
	received := make(chan int, total)
	done := make(chan struct{})
	go func() {
		defer close(done)
		for range total {
			select {
			case ev, ok := <-fastCh:
				if !ok {
					return
				}
				if id, ok := ev.Payload.(int); ok {
					received <- id
				}
			case <-time.After(2 * time.Second):
				return
			}
		}
	}()

	for i := range total {
		hub.Broadcast("task.updated", i)
		// Yield briefly so broadcastCh (capacity 64) and fastCh (capacity 16) stay drained.
		time.Sleep(time.Millisecond)
	}

	<-done
	close(received)
	gotCount := 0
	for range received {
		gotCount++
	}
	if gotCount != total {
		t.Fatalf("fast subscriber received %d events, want %d", gotCount, total)
	}

	// Slow subscriber should have at most its buffer capacity (16) queued.
	if len(slowCh) != 16 {
		t.Errorf("slow subscriber buffered %d events, want 16 (buffer full, remainder dropped)", len(slowCh))
	}
}

func TestSSEHubServeHTTPUnchanged(t *testing.T) {
	hub := server.NewSSEHub()
	hub.Start()
	defer hub.Stop()

	ts := httptest.NewServer(hub)
	defer ts.Close()

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, ts.URL, nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()

	if ct := resp.Header.Get("Content-Type"); ct != "text/event-stream" {
		t.Fatalf("Content-Type = %q, want text/event-stream", ct)
	}
	if cc := resp.Header.Get("Cache-Control"); cc != "no-cache" {
		t.Errorf("Cache-Control = %q, want no-cache", cc)
	}

	reader := bufio.NewReader(resp.Body)
	readFrame := func() string {
		t.Helper()
		var lines []string
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				t.Fatalf("read SSE frame: %v (partial: %v)", err, lines)
			}
			line = strings.TrimRight(line, "\n")
			if line == "" {
				return strings.Join(lines, "|")
			}
			lines = append(lines, line)
		}
	}

	if frame := readFrame(); frame != "event: connected|data: {}" {
		t.Fatalf("handshake frame = %q, want %q", frame, "event: connected|data: {}")
	}

	hub.Broadcast("task.created", map[string]string{"id": "http-sse-1"})
	if frame := readFrame(); frame != `event: task.created|data: {"id":"http-sse-1"}` {
		t.Fatalf("event frame = %q, want %q", frame, `event: task.created|data: {"id":"http-sse-1"}`)
	}

	hub.Broadcast("ping", nil)
	if frame := readFrame(); frame != "event: ping|data: {}" {
		t.Fatalf("ping frame = %q, want %q", frame, "event: ping|data: {}")
	}
}
