// Package mapper is the sim-server's client of mapper-server's mapping API,
// with the mapping key (the app's backend's key).
package mapper

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Client calls mapper-server with the mapping key.
type Client struct {
	base string
	key  string
	http *http.Client

	mu        sync.Mutex
	cts       map[string]float64 // model → max_current
	ctsLoaded time.Time
}

// New: base is the server's address (http://host:port), key the mapping key.
func New(base, key string) *Client {
	return &Client{
		base: strings.TrimRight(base, "/"),
		key:  key,
		http: &http.Client{Timeout: 5 * time.Second},
		cts:  map[string]float64{},
	}
}

// DeviceWSURL is where devices connect.
func (c *Client) DeviceWSURL() string {
	u := c.base
	switch {
	case strings.HasPrefix(u, "https://"):
		u = "wss://" + strings.TrimPrefix(u, "https://")
	case strings.HasPrefix(u, "http://"):
		u = "ws://" + strings.TrimPrefix(u, "http://")
	}
	return u + "/device/v1/ws"
}

func (c *Client) get(ctx context.Context, path string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+"/api/v1"+path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.key)
	return c.http.Do(req)
}

// CheckMappingKey makes sure the key is accepted and is not an admin key: the
// sim-server must not hold one.
func (c *Client) CheckMappingKey(ctx context.Context) error {
	resp, err := c.get(ctx, "/ct-types")
	if err != nil {
		return fmt.Errorf("cannot reach mapper-server at %s: %w", c.base, err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("mapper-server refused SIM_API_KEY (GET /ct-types: HTTP %d)", resp.StatusCode)
	}
	resp, err = c.get(ctx, "/admin/domains")
	if err != nil {
		return fmt.Errorf("cannot reach mapper-server at %s: %w", c.base, err)
	}
	resp.Body.Close()
	if resp.StatusCode == http.StatusOK {
		return fmt.Errorf("SIM_API_KEY is an admin key; the sim-server takes a mapping key only")
	}
	return nil
}

// MaxCurrent is a CT model's max_current from GET /ct-types. The list is read
// again when a model is missing (at most every 10 s).
func (c *Client) MaxCurrent(model string) (float64, bool) {
	c.mu.Lock()
	v, ok := c.cts[model]
	stale := time.Since(c.ctsLoaded) > 10*time.Second
	c.mu.Unlock()
	if ok || !stale {
		return v, ok
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	resp, err := c.get(ctx, "/ct-types")
	if err != nil {
		return 0, false
	}
	defer resp.Body.Close()
	var list []struct {
		Model      string  `json:"model"`
		MaxCurrent float64 `json:"max_current"`
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(resp.Body).Decode(&list) != nil {
		return 0, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.cts = map[string]float64{}
	for _, t := range list {
		c.cts[t.Model] = t.MaxCurrent
	}
	c.ctsLoaded = time.Now()
	v, ok = c.cts[model]
	return v, ok
}
