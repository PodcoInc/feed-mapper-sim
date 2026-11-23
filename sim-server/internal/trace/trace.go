// Package trace keeps every message that passes through the sim-server: the
// last N in a ring, and each new one sent to every subscriber.
package trace

import (
	"encoding/json"
	"sync"
	"time"
)

// Entry is one message or event.
type Entry struct {
	Seq    uint64          `json:"seq"`
	T      time.Time       `json:"t"`
	Source string          `json:"source"` // device | app | sim
	Device string          `json:"device,omitempty"`
	User   string          `json:"user,omitempty"`
	Dir    string          `json:"dir,omitempty"` // in | out | conn
	Kind   string          `json:"kind"`
	Method string          `json:"method,omitempty"`
	Path   string          `json:"path,omitempty"`
	Status int             `json:"status,omitempty"`
	Ms     int64           `json:"ms,omitempty"`
	Msg    json.RawMessage `json:"msg,omitempty"`
	Req    json.RawMessage `json:"req,omitempty"`
	Res    json.RawMessage `json:"res,omitempty"`
	Bytes  int             `json:"bytes,omitempty"`
	SeqNo  *uint32         `json:"seq_no,omitempty"`
	Note   string          `json:"note,omitempty"`
	State  any             `json:"state,omitempty"`
}

// Hub is the ring and its subscribers.
type Hub struct {
	mu   sync.Mutex
	size int
	ring []Entry
	next uint64
	subs map[chan Entry]struct{}
}

// New keeps the last size entries.
func New(size int) *Hub {
	return &Hub{size: size, next: 1, subs: map[chan Entry]struct{}{}}
}

// Publish numbers e, keeps it and sends it to every subscriber. A subscriber
// that cannot keep up is dropped (its channel is closed).
func (h *Hub) Publish(e Entry) {
	h.mu.Lock()
	defer h.mu.Unlock()
	e.Seq = h.next
	h.next++
	if e.T.IsZero() {
		e.T = time.Now().UTC()
	}
	h.ring = append(h.ring, e)
	if len(h.ring) > h.size {
		h.ring = h.ring[len(h.ring)-h.size:]
	}
	for c := range h.subs {
		select {
		case c <- e:
		default:
			delete(h.subs, c)
			close(c)
		}
	}
}

// Subscribe returns the kept entries after seq `after`, and a channel of the
// new ones from then on; cancel stops it.
func (h *Hub) Subscribe(after uint64) (backlog []Entry, ch <-chan Entry, cancel func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	// A sequence number beyond the last one comes from before a restart (the
	// numbers start again at 1): send everything kept.
	if after >= h.next {
		after = 0
	}
	for _, e := range h.ring {
		if e.Seq > after {
			backlog = append(backlog, e)
		}
	}
	c := make(chan Entry, 512)
	h.subs[c] = struct{}{}
	return backlog, c, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if _, ok := h.subs[c]; ok {
			delete(h.subs, c)
			close(c)
		}
	}
}
