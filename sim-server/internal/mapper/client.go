// Package mapper is the sim-server's client of mapper-server's mapping API,
// with the mapping key (the app's backend's key).
package mapper

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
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
	resp, err := c.http.Do(req)
	return resp, reached(ctx, err)
}

// Unreachable: mapper-server did not answer (not running, or no network); the cause is in Err.
type Unreachable struct{ Err error }

func (e *Unreachable) Error() string { return "mapper-server not reachable" }
func (e *Unreachable) Unwrap() error { return e.Err }

// cause is what made a request fail: an Unreachable's own error, else err.
func cause(err error) error {
	var u *Unreachable
	if errors.As(err, &u) {
		return u.Err
	}
	return err
}

// reached turns a failed request into Unreachable, unless the caller gave up (its context ended).
func reached(ctx context.Context, err error) error {
	if err == nil || ctx.Err() != nil {
		return err
	}
	return &Unreachable{Err: err}
}

// CheckMappingKey makes sure the key is accepted and is not an admin key: the
// sim-server must not hold one.
func (c *Client) CheckMappingKey(ctx context.Context) error {
	resp, err := c.get(ctx, "/ct-types")
	if err != nil {
		return fmt.Errorf("cannot reach mapper-server at %s: %w", c.base, cause(err))
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("mapper-server refused SIM_API_KEY (GET /ct-types: HTTP %d)", resp.StatusCode)
	}
	resp, err = c.get(ctx, "/admin/domains")
	if err != nil {
		return fmt.Errorf("cannot reach mapper-server at %s: %w", c.base, cause(err))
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
		return nil, reached(ctx, err)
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
	// Tails: how many tails each app user (id) has installed there.
	Tails map[string]int `json:"tails,omitempty"`
	// Names: each device's name on mapper-server, by its MAC.
	Names map[string]string `json:"names,omitempty"`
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
		ConfigVersion int `json:"config_version"`
		Devices       []struct {
			ID   string `json:"device_id"`
			Name string `json:"name"`
			Side string `json:"side"`
			User *struct {
				ID string `json:"id"`
			} `json:"user"`
		} `json:"devices"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&d); err != nil {
		return DomainInfo{}, err
	}
	tails := map[string]int{}
	names := map[string]string{}
	for _, dv := range d.Devices {
		if dv.Name != "" {
			names[dv.ID] = dv.Name
		}
		if dv.Side == "tail" && dv.User != nil {
			tails[dv.User.ID]++
		}
	}
	return DomainInfo{Exists: true, Name: d.Domain.Name, ConfigVersion: d.ConfigVersion, Devices: len(d.Devices), Tails: tails, Names: names}, nil
}

// IsNotFound: mapper-server answered 404.
// RenameDomain gives mapper-server the site's new name (PUT /domains/{id}).
// A site with no domain yet (no device ever assigned) answers not found: the
// first assignment brings the name anyway.
func (c *Client) RenameDomain(ctx context.Context, externalID, name string) error {
	body, _ := json.Marshal(map[string]string{"name": name})
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, c.base+"/api/v1/domains/"+url.PathEscape(externalID), bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return reached(ctx, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
		return &HTTPError{Status: resp.StatusCode, Body: b}
	}
	return nil
}

func IsNotFound(err error) bool {
	var h *HTTPError
	return errors.As(err, &h) && h.Status == http.StatusNotFound
}

// Device is a device as GET /devices lists it: every device that is not
// retired, approved ones only (a device waiting to join is not listed).
type Device struct {
	DeviceID string  `json:"device_id"`
	Name     *string `json:"name"`
}

// Devices lists the devices mapper-server knows, with their names.
func (c *Client) Devices(ctx context.Context) ([]Device, error) {
	var out []Device
	err := c.getJSON(ctx, "/devices", &out)
	return out, err
}

// getJSON reads path into v; any status but 200 is an *HTTPError.
func (c *Client) getJSON(ctx context.Context, path string, v any) error {
	resp, err := c.get(ctx, path)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		return &HTTPError{Status: resp.StatusCode, Body: b}
	}
	return json.Unmarshal(b, v)
}

// EndInfo is a cable end as mapper-server shows it.
type EndInfo struct {
	ID         string   `json:"id"`
	Side       string   `json:"side"`
	DeviceID   string   `json:"device_id"`
	ExternalID string   `json:"external_id"`
	Name       string   `json:"name"`
	User       *UserRef `json:"user,omitempty"`
}

// RunSummary is a run as listed.
type RunSummary struct {
	ID            string    `json:"id"`
	Domain        string    `json:"domain"`
	User          UserRef   `json:"user"`
	State         string    `json:"state"`
	TailDeviceIDs []string  `json:"tail_device_ids"`
	FailureReason *string   `json:"failure_reason"`
	QueuedAt      time.Time `json:"queued_at"`
	// FinishedAt: when it ended; nil while queued or running.
	FinishedAt *time.Time `json:"finished_at"`
}

// Run is GET /domains/{id}/runs/{run_id} with the mapping key: what the
// simulator's verdicts need of it.
type Run struct {
	RunSummary
	Devices []RunDevice `json:"devices"`
	// Thresholds the run matched with; MinAmps: below it a channel carries
	// no usable current (nil: an older server).
	Thresholds *struct {
		MinAmps *float64 `json:"min_amps"`
	} `json:"thresholds"`
	Result *struct {
		Ends []struct {
			CableEnd   EndInfo  `json:"cable_end"`
			Outcome    string   `json:"outcome"`
			MatchedEnd *EndInfo `json:"matched_end"`
			Reason     *string  `json:"reason"`
			// ReasonDetail: passed on as it is (a no head's size_mismatch, S-1).
			ReasonDetail json.RawMessage `json:"reason_detail"`
		} `json:"ends"`
		Pairs []struct {
			Head       EndInfo `json:"head"`
			Tail       EndInfo `json:"tail"`
			Matched    bool    `json:"matched"`
			ChannelMap []struct {
				Head struct {
					Channel int `json:"channel"`
				} `json:"head"`
				Tail struct {
					Channel int `json:"channel"`
				} `json:"tail"`
			} `json:"channel_map"`
		} `json:"pairs"`
	} `json:"result"`
}

// RunDevice is a device of a run: its side and which cable end each
// recorded channel was bound to.
type RunDevice struct {
	DeviceID string `json:"device_id"`
	Side     string `json:"side"`
	Channels []struct {
		Channel  int     `json:"channel"`
		CableEnd EndInfo `json:"cable_end"`
	} `json:"channels"`
}

// Run reads one run of a domain.
func (c *Client) Run(ctx context.Context, domain, runID string) (*Run, error) {
	var r Run
	if err := c.getJSON(ctx, "/domains/"+url.PathEscape(domain)+"/runs/"+url.PathEscape(runID), &r); err != nil {
		return nil, err
	}
	return &r, nil
}

// Results is a domain's results list (GET /domains/{id}/results) as
// mapper-server sends it: every cable end with where it stands, everyone's.
func (c *Client) Results(ctx context.Context, domain string) (json.RawMessage, error) {
	var raw json.RawMessage
	err := c.getJSON(ctx, "/domains/"+url.PathEscape(domain)+"/results", &raw)
	return raw, err
}

// Runs lists a domain's newest runs.
func (c *Client) Runs(ctx context.Context, domain string, limit int) ([]RunSummary, error) {
	var list []RunSummary
	err := c.getJSON(ctx, fmt.Sprintf("/domains/%s/runs?limit=%d", url.PathEscape(domain), limit), &list)
	return list, err
}
