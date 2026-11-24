// Package mapper is the sim-server's client of mapper-server's mapping API,
// with the mapping key (the app's backend's key).
package mapper

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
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

// Base is mapper-server's address.
func (c *Client) Base() string { return c.base }

// TokenRequest is POST /auth/token's body. Domains nil: every domain.
type TokenRequest struct {
	User    UserRef  `json:"user"`
	Domains []string `json:"domains,omitempty"`
	TTLs    int      `json:"ttl_s,omitempty"`
}

// UserRef is {id, name}.
type UserRef struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
}

// TokenResponse is POST /auth/token's answer.
type TokenResponse struct {
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expires_at"`
	ExpiresIn int       `json:"expires_in"`
	User      UserRef   `json:"user"`
	Domains   []string  `json:"domains,omitempty"`
}

// HTTPError is mapper-server's answer when it is not a success: its status and
// body, to pass on as they are.
type HTTPError struct {
	Status int
	Body   []byte
}

func (e *HTTPError) Error() string {
	return fmt.Sprintf("mapper-server: HTTP %d: %s", e.Status, e.Body)
}

// IssueToken gets a user token, as the app's backend does.
func (c *Client) IssueToken(ctx context.Context, r TokenRequest) (*TokenResponse, error) {
	body, err := json.Marshal(r)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base+"/api/v1/auth/token", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, &HTTPError{Status: resp.StatusCode, Body: b}
	}
	var t TokenResponse
	if err := json.Unmarshal(b, &t); err != nil {
		return nil, fmt.Errorf("mapper-server: token response: %w", err)
	}
	return &t, nil
}

// DomainInfo is what the site pages show of a domain.
type DomainInfo struct {
	Exists        bool   `json:"exists"`
	Name          string `json:"name,omitempty"`
	ConfigVersion int    `json:"config_version,omitempty"`
	Devices       int    `json:"devices"`
}

// Domain tells whether mapper-server has a domain for this external id yet.
func (c *Client) Domain(ctx context.Context, externalID string) (DomainInfo, error) {
	resp, err := c.get(ctx, "/domains/"+url.PathEscape(externalID))
	if err != nil {
		return DomainInfo{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return DomainInfo{}, nil
	}
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
		return DomainInfo{}, &HTTPError{Status: resp.StatusCode, Body: b}
	}
	var d struct {
		Domain struct {
			Name string `json:"name"`
		} `json:"domain"`
		ConfigVersion int               `json:"config_version"`
		Devices       []json.RawMessage `json:"devices"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&d); err != nil {
		return DomainInfo{}, err
	}
	return DomainInfo{Exists: true, Name: d.Domain.Name, ConfigVersion: d.ConfigVersion, Devices: len(d.Devices)}, nil
}
