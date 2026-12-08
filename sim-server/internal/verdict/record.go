// Package verdict is the simulator's answer key and verdicts (design §10):
// what each simulated channel read when a capture started (runs.jsonl), what
// the server should therefore conclude for each tail end, and whether it did.
package verdict

import (
	"encoding/json"
	"fmt"
	"math"
	"sync"
	"time"

	"feed-mapper-sim/internal/simdevice"
	"feed-mapper-sim/internal/sites"
	"feed-mapper-sim/internal/sources"
	"feed-mapper-sim/internal/state"
)

const logName = "runs.jsonl"

// ChannelRecord is what one channel read at the start of a capture.
type ChannelRecord struct {
	// Clamp: the slot the CT was on (nil: nothing); Assigned: where the app
	// said it was. They differ for an installation mistake.
	Clamp    *simdevice.Clamp `json:"clamp"`
	Assigned *simdevice.Clamp `json:"assigned,omitempty"`
	// Slot: the slot's adjustments; Line: the line it carried (nil: none),
	// on or off, with its full current.
	Slot *sites.Slot `json:"slot,omitempty"`
	Line *sites.Line `json:"line,omitempty"`
	// Twins: the other lines on the site with the same current (keys): a run
	// cannot tell them from this one.
	Twins []string `json:"twins,omitempty"`
	// Flat: the line's load stayed level for a quarter of the capture or more
	// (MinOverlap): the server, sliding captures to line them up, may then
	// compare only that level stretch, where nothing tells the line from
	// another with such a stretch.
	Flat bool `json:"flat,omitempty"`
	// CaptureRmsA: the RMS the slot carried over the capture (its load as it
	// went, times the slot's scale); 0 in older records.
	CaptureRmsA float64 `json:"capture_rms_a,omitempty"`

	// v0.3 records: a wire and the source it carried (the source was the
	// line).
	OldWire   *sites.Slot `json:"wire,omitempty"`
	OldSource *oldSource  `json:"source,omitempty"`
}

type oldSource struct {
	sources.Source
	On *bool `json:"on"`
}

// upgrade reads a v0.3 record as a line keyed by its source's name.
func (c *ChannelRecord) upgrade() {
	if c.Line != nil || c.OldSource == nil {
		return
	}
	src := c.OldSource.Source
	c.Line = &sites.Line{Key: "source:" + src.Name, Name: src.Name, On: c.OldSource.On == nil || *c.OldSource.On, Source: &src}
	c.Slot = c.OldWire
	for i, t := range c.Twins {
		c.Twins[i] = "source:" + t
	}
	c.OldSource, c.OldWire = nil, nil
}

// Resolver looks up what a record needs: a clamp's slot and line, and the
// line's twins on the site.
type Resolver struct {
	At    func(site, terminal string, n int) (sites.Slot, *sites.Line, bool)
	Twins func(site string, l *sites.Line, lagUs float64) []string
	// Name is a device's name on mapper-server ("" when it has none); nil: none.
	Name func(mac string) string
}

// Record is one simulated device of one run.
type Record struct {
	RunID    string           `json:"run_id"`
	MAC      string           `json:"mac"`
	At       time.Time        `json:"at"`
	Name     string           `json:"name,omitempty"` // on mapper-server when the capture started
	Channels [3]ChannelRecord `json:"channels"`
	Errors   simdevice.Errors `json:"errors"`
	// DurationMs: how long the capture recorded.
	DurationMs uint32 `json:"duration_ms,omitempty"`
	// Changed: what changed on its channels between the capture's start and
	// its end (a clamp moved, a line switched): the run's answer key no
	// longer says what the device recorded.
	Changed []string `json:"changed,omitempty"`
}

// Log is runs.jsonl, kept in memory by run.
type Log struct {
	st *state.Dir

	mu   sync.RWMutex
	runs map[string]map[string]Record // run → MAC → record
}

// OpenLog reads runs.jsonl.
func OpenLog(st *state.Dir) (*Log, error) {
	l := &Log{st: st, runs: map[string]map[string]Record{}}
	err := st.Lines(logName, func(b []byte) {
		var r Record
		if json.Unmarshal(b, &r) == nil && r.RunID != "" {
			for i := range r.Channels {
				r.Channels[i].upgrade()
			}
			l.put(r)
		}
	})
	return l, err
}

func (l *Log) put(r Record) {
	m := l.runs[r.RunID]
	if m == nil {
		m = map[string]Record{}
		l.runs[r.RunID] = m
	}
	m[r.MAC] = r
}

// Capture records a device's channels as a capture of durationMs starts: the
// clamps, the slots and lines as they are now, and which lines' loads stay
// level until it ends.
func (l *Log) Capture(runID string, cfg simdevice.Config, durationMs uint32, res Resolver) error {
	r := Record{RunID: runID, MAC: cfg.MAC, At: time.Now().UTC(), Errors: cfg.Errors, DurationMs: durationMs}
	if res.Name != nil {
		r.Name = res.Name(cfg.MAC)
	}
	for i, c := range cfg.Clamps {
		cr := ChannelRecord{Clamp: c, Assigned: cfg.Assigned[i]}
		if c != nil {
			if sl, ln, ok := res.At(c.Site, c.Terminal, c.Slot); ok {
				cr.Slot, cr.Line = &sl, ln
				if ln != nil {
					cr.Twins = res.Twins(c.Site, ln, LagUs(durationMs))
					cr.CaptureRmsA = rmsOver(ln.Source, float64(r.At.UnixMicro()), float64(durationMs)*1000) * scaleOf(&sl)
					cr.Flat = levelFor(ln.Source, float64(r.At.UnixMicro()), float64(durationMs)*1000, LagMinUs(durationMs))
				}
			}
		}
		r.Channels[i] = cr
	}
	l.mu.Lock()
	l.put(r)
	l.mu.Unlock()
	return l.st.Append(logName, r)
}

// CaptureEnd looks at a device's channels again as its capture ends (cfg: its
// configuration now) and records what changed since the start, if anything.
func (l *Log) CaptureEnd(runID string, cfg simdevice.Config, res Resolver) error {
	l.mu.Lock()
	r, ok := l.runs[runID][cfg.MAC]
	l.mu.Unlock()
	if !ok {
		return nil
	}
	var changed []string
	for i, c := range cfg.Clamps {
		was := r.Channels[i]
		label := fmt.Sprintf("ch%d", i+1)
		switch {
		case (c == nil) != (was.Clamp == nil) || (c != nil && *c != *was.Clamp):
			changed = append(changed, label+": its CT was moved")
			continue
		case c == nil:
			continue
		}
		_, ln, _ := res.At(c.Site, c.Terminal, c.Slot)
		switch {
		case (ln == nil) != (was.Line == nil) || (ln != nil && ln.Key != was.Line.Key):
			changed = append(changed, label+": its slot was wired to another line")
		case ln != nil && ln.On != was.Line.On:
			state := "off"
			if ln.On {
				state = "on"
			}
			changed = append(changed, fmt.Sprintf("%s: %s was switched %s", label, ln.Name, state))
		}
	}
	if len(changed) == 0 {
		return nil
	}
	r.Changed = changed
	l.mu.Lock()
	l.put(r)
	l.mu.Unlock()
	return l.st.Append(logName, r)
}

// Run is the records of a run by MAC (nil: none).
func (l *Log) Run(runID string) map[string]Record {
	l.mu.RLock()
	defer l.mu.RUnlock()
	m := l.runs[runID]
	if m == nil {
		return nil
	}
	out := make(map[string]Record, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

// Has tells whether a run has records.
func (l *Log) Has(runID string) bool {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return len(l.runs[runID]) > 0
}

// FlatPct: a load that moves less than this (% of its highest) over a
// stretch is level there.
const FlatPct = 2.0

// levelFor tells whether src's load stays level for minUs or more somewhere
// in [fromUs, fromUs+durUs): looked at every 20 ms (about a mains cycle; the load changes far slower).
func levelFor(src *sources.Source, fromUs, durUs, minUs float64) bool {
	if src == nil || durUs <= 0 {
		return false
	}
	const step = 20_000.0
	start := 0.0
	lo, hi := math.Inf(1), math.Inf(-1)
	for t := 0.0; t <= durUs; t += step {
		v := src.LoadPct(fromUs + t)
		nlo, nhi := math.Min(lo, v), math.Max(hi, v)
		if nhi > 0 && (nhi-nlo)/nhi*100 >= FlatPct {
			// The level stretch ends here; a new one starts.
			start, nlo, nhi = t, v, v
		}
		lo, hi = nlo, nhi
		if t-start >= minUs {
			return true
		}
	}
	return false
}

// MinOverlap is the share of a capture two must still overlap when the
// server slides them to line them up (feed-match's DEFAULT_MIN_OVERLAP_FRAC).
const MinOverlap = 0.25

// DefaultCaptureMs is mapper-server's capture length, for answers worked out
// before any capture (the workspace's answer key).
const DefaultCaptureMs = 5000

// LagUs: how far the server may slide two captures of durationMs against
// each other.
func LagUs(durationMs uint32) float64 { return float64(durationMs) * 1000 * (1 - MinOverlap) }

// LagMinUs: the shortest stretch two captures of durationMs must still share
// when the server slides them.
func LagMinUs(durationMs uint32) float64 { return float64(durationMs) * 1000 * MinOverlap }

// RmsA is the current the channel read over the capture: as recorded, or (in
// older records and the workspace's answers) the line's base current times
// the slot's scale.
func (c ChannelRecord) RmsA() float64 {
	if c.Line == nil || c.Line.Source == nil {
		return 0
	}
	if c.CaptureRmsA > 0 {
		return c.CaptureRmsA
	}
	return c.Line.Source.RmsA * scaleOf(c.Slot)
}

func scaleOf(sl *sites.Slot) float64 {
	if sl == nil || sl.Scale == 0 {
		return 1
	}
	return sl.Scale
}

// rmsOver is a line's RMS over [fromUs, fromUs+durUs): its base current times
// the root mean square of its load, looked at every 20 ms (the load changes far slower than a cycle).
func rmsOver(src *sources.Source, fromUs, durUs float64) float64 {
	if src == nil || durUs <= 0 {
		return 0
	}
	var sq float64
	n := 0
	for t := 0.0; t <= durUs; t += 20_000 {
		p := src.LoadPct(fromUs + t)
		sq += p * p
		n++
	}
	return src.RmsA * math.Sqrt(sq/float64(n))
}
