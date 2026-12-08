// Package names keeps the devices' names as mapper-server knows them: a device
// is named in the portal when it is approved (and may be renamed there), so the
// simulator shows that name, never one of its own. The list is read with the
// mapping key every few seconds.
package names

import (
	"context"
	"sync"
	"time"
)

// Device is a device as mapper-server lists it (GET /devices).
type Device struct {
	DeviceID string  `json:"device_id"`
	Name     *string `json:"name"`
}

// Store holds each known device's name by MAC.
type Store struct {
	mu    sync.RWMutex
	names map[string]string
	// OnChange is told the MACs whose name changed (set before Run).
	OnChange func(macs []string)
}

// New makes an empty store.
func New() *Store { return &Store{names: map[string]string{}} }

// Name is the device's name on the server; "" when it has none (not approved yet, or unknown).
func (s *Store) Name(mac string) string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.names[mac]
}

// Set takes a fresh list from the server: a device missing from it has no
// name any more. Returns the MACs whose name changed, sorted as listed.
func (s *Store) Set(list []Device) []string {
	next := make(map[string]string, len(list))
	for _, d := range list {
		if d.Name != nil && *d.Name != "" {
			next[d.DeviceID] = *d.Name
		}
	}
	s.mu.Lock()
	var changed []string
	for mac, n := range next {
		if s.names[mac] != n {
			changed = append(changed, mac)
		}
	}
	for mac := range s.names {
		if _, ok := next[mac]; !ok {
			changed = append(changed, mac)
		}
	}
	s.names = next
	s.mu.Unlock()
	if len(changed) > 0 && s.OnChange != nil {
		s.OnChange(changed)
	}
	return changed
}

// Run reads the list now and then every `every` until ctx ends. A failed read
// keeps the names as they were (mapper-server may be restarting).
func (s *Store) Run(ctx context.Context, every time.Duration, fetch func(context.Context) ([]Device, error)) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		rctx, cancel := context.WithTimeout(ctx, every)
		list, err := fetch(rctx)
		cancel()
		if err == nil {
			s.Set(list)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
