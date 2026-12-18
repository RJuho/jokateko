package p2p

import (
	"context"
	"encoding/binary"
	json "encoding/json/v2"
	"errors"
	"io"
	"net/http"
	"sync"

	"github.com/RJuho/jokateko/internal/media"
	"github.com/RJuho/jokateko/internal/server"
	"github.com/pion/webrtc/v4"
)

const (
	// MediaChunkSize is the maximum payload size per binary DataChannel chunk (32 KiB).
	MediaChunkSize = 32 * 1024

	// MediaMaxBuffered pauses media chunk sending while DataChannel buffered bytes exceed 512 KiB.
	MediaMaxBuffered = 512 * 1024

	// MediaBufferedLow resumes media chunk sending once buffered bytes fall below 128 KiB.
	MediaBufferedLow = 128 * 1024

	// maxMediaReqBytes caps incoming JSON request frames on the media DataChannel (4 KiB).
	maxMediaReqBytes = 4096

	mediaFrameHeaderSize = 5

	// MediaFrameData marks a binary payload chunk.
	MediaFrameData byte = 0
	// MediaFrameEOF marks clean end-of-stream for a media request.
	MediaFrameEOF byte = 1
	// MediaFrameError marks an abrupt read failure mid-stream.
	MediaFrameError byte = 2
)

// MediaRequest is a read-only byte-range request sent by an authenticated PWA peer
// over the "media" DataChannel.
type MediaRequest struct {
	ReqID      uint32 `json:"req_id"`
	MediaID    string `json:"media_id"`
	RangeStart int64  `json:"range_start"`
	RangeEnd   *int64 `json:"range_end,omitempty"`
}

// MediaMetaResponse is the JSON header frame sent before binary media chunks.
type MediaMetaResponse struct {
	ReqID      uint32 `json:"req_id"`
	Status     int    `json:"status"`
	MIME       string `json:"mime,omitempty"`
	TotalSize  int64  `json:"total_size"`
	RangeStart int64  `json:"range_start"`
	RangeEnd   int64  `json:"range_end"`
	SHA256     string `json:"sha256,omitempty"`
	Error      string `json:"error,omitempty"`
}

type mediaChannelSession struct {
	dc          *webrtc.DataChannel
	mediaEngine *media.Engine
	mediaLookup server.MediaLookup

	sendMu    sync.Mutex
	lowCh     chan struct{}
	closed    chan struct{}
	closeOnce sync.Once
}

func newMediaChannelSession(dc *webrtc.DataChannel, engine *media.Engine, lookup server.MediaLookup) *mediaChannelSession {
	ms := &mediaChannelSession{
		dc:          dc,
		mediaEngine: engine,
		mediaLookup: lookup,
		lowCh:       make(chan struct{}, 1),
		closed:      make(chan struct{}),
	}
	dc.SetBufferedAmountLowThreshold(MediaBufferedLow)
	dc.OnBufferedAmountLow(func() {
		select {
		case ms.lowCh <- struct{}{}:
		default:
		}
	})
	return ms
}

func (ms *mediaChannelSession) markClosed() {
	ms.closeOnce.Do(func() {
		close(ms.closed)
	})
}

func (ms *mediaChannelSession) handleMessage(ctx context.Context, msg webrtc.DataChannelMessage) {
	// Strictly half-duplex read-only: reject binary uploads from remote peers.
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

	var req MediaRequest
	if err := json.Unmarshal(msg.Data, &req); err != nil {
		_ = ms.sendMeta(MediaMetaResponse{
			Status: http.StatusBadRequest,
			Error:  "invalid media request",
		})
		return
	}

	if err := media.ValidateID(req.MediaID); err != nil {
		_ = ms.sendMeta(MediaMetaResponse{
			ReqID:  req.ReqID,
			Status: http.StatusBadRequest,
			Error:  "invalid media id",
		})
		return
	}

	if ms.mediaEngine == nil || ms.mediaLookup == nil {
		_ = ms.sendMeta(MediaMetaResponse{
			ReqID:  req.ReqID,
			Status: http.StatusNotFound,
			Error:  "media not found",
		})
		return
	}

	desc, ok := ms.mediaLookup(ctx, req.MediaID)
	if !ok {
		_ = ms.sendMeta(MediaMetaResponse{
			ReqID:  req.ReqID,
			Status: http.StatusNotFound,
			Error:  "media not found",
		})
		return
	}
	if desc.ID == "" {
		desc.ID = req.MediaID
	} else if desc.ID != req.MediaID {
		_ = ms.sendMeta(MediaMetaResponse{
			ReqID:  req.ReqID,
			Status: http.StatusNotFound,
			Error:  "media not found",
		})
		return
	}

	file, actualMeta, _, err := ms.mediaEngine.Open(desc)
	if err != nil {
		status := http.StatusInternalServerError
		errMsg := "failed to open media"
		if errors.Is(err, media.ErrNotFound) ||
			errors.Is(err, media.ErrUnsupportedMedia) ||
			errors.Is(err, media.ErrOutsideAllowList) ||
			errors.Is(err, media.ErrTooLarge) {
			status = http.StatusNotFound
			errMsg = "media not found"
		}
		_ = ms.sendMeta(MediaMetaResponse{
			ReqID:  req.ReqID,
			Status: status,
			Error:  errMsg,
		})
		return
	}
	defer func() { _ = file.Close() }()

	start, end, valid := computeMediaRange(actualMeta.Size, req.RangeStart, req.RangeEnd)
	if !valid {
		_ = ms.sendMeta(MediaMetaResponse{
			ReqID:     req.ReqID,
			Status:    http.StatusRequestedRangeNotSatisfiable,
			TotalSize: actualMeta.Size,
			Error:     "requested range not satisfiable",
		})
		return
	}

	status := http.StatusOK
	if start > 0 || end < actualMeta.Size-1 {
		status = http.StatusPartialContent
	}

	meta := MediaMetaResponse{
		ReqID:      req.ReqID,
		Status:     status,
		MIME:       actualMeta.MIME,
		TotalSize:  actualMeta.Size,
		RangeStart: start,
		RangeEnd:   end,
		SHA256:     actualMeta.SHA256,
	}
	if err := ms.sendMeta(meta); err != nil {
		return
	}

	length := end - start + 1
	reader := io.NewSectionReader(file, start, length)
	buf := make([]byte, mediaFrameHeaderSize+MediaChunkSize)
	binary.BigEndian.PutUint32(buf[0:4], req.ReqID)

	for {
		n, readErr := reader.Read(buf[mediaFrameHeaderSize:])
		if n > 0 {
			buf[4] = MediaFrameData
			if err := ms.sendBinaryWithBackpressure(ctx, buf[:mediaFrameHeaderSize+n]); err != nil {
				return
			}
		}
		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				buf[4] = MediaFrameEOF
				_ = ms.sendBinaryWithBackpressure(ctx, buf[:mediaFrameHeaderSize])
				return
			}
			buf[4] = MediaFrameError
			_ = ms.sendBinaryWithBackpressure(ctx, buf[:mediaFrameHeaderSize])
			return
		}
	}
}

func computeMediaRange(totalSize, reqStart int64, reqEnd *int64) (start, end int64, ok bool) {
	if totalSize <= 0 || reqStart < 0 || reqStart >= totalSize {
		return 0, 0, false
	}
	if reqEnd == nil || *reqEnd < 0 {
		end = totalSize - 1
	} else {
		end = min(*reqEnd, totalSize-1)
	}
	if end < reqStart {
		return 0, 0, false
	}
	return reqStart, end, true
}

func (ms *mediaChannelSession) sendMeta(meta MediaMetaResponse) error {
	raw, err := json.Marshal(meta)
	if err != nil {
		return err
	}
	ms.sendMu.Lock()
	defer ms.sendMu.Unlock()
	return ms.dc.SendText(string(raw))
}

func (ms *mediaChannelSession) sendBinaryWithBackpressure(ctx context.Context, frame []byte) error {
	ms.sendMu.Lock()
	defer ms.sendMu.Unlock()

	for ms.dc.BufferedAmount() > MediaMaxBuffered {
		select {
		case <-ms.lowCh:
		case <-ms.closed:
			return io.ErrClosedPipe
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return ms.dc.Send(frame)
}
