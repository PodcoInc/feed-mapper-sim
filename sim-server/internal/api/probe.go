package api

import (
	"context"
	"net/http"
	"sync"
	"time"
)

// Probe tells whether mapper-server answers: its /healthz every 10 s.
type Probe struct {
	URL    string
	Client *http.Client

	mu    sync.Mutex
	ok    bool
	since time.Time // when it last went down (zero while up)
}

// NewProbe probes base (mapper-server's address); up until a probe fails.
func NewProbe(base string) *Probe {
	return &Probe{URL: base + "/healthz", Client: &http.Client{Timeout: 2 * time.Second}, ok: true}
}

// Run probes until ctx ends.
func (p *Probe) Run(ctx context.Context) {
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	for {
		p.Check(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// Check probes once.
func (p *Probe) Check(ctx context.Context) {
	ok := false
	if req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.URL, nil); err == nil {
		if resp, err := p.Client.Do(req); err == nil {
			ok = resp.StatusCode == http.StatusOK
			resp.Body.Close()
		}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if !ok && p.ok {
		p.since = time.Now()
	}
	if ok {
		p.since = time.Time{}
	}
	p.ok = ok
}

// Status: whether mapper-server answered the last probe, and since when it has not.
func (p *Probe) Status() (bool, time.Time) {
	if p == nil {
		return true, time.Time{}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.ok, p.since
}
