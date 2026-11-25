// Package verdict is the simulator's answer key and verdicts (design §10):
// what each simulated channel read when a capture started (runs.jsonl), what
// the server should therefore conclude for each tail end, and whether it did.
package verdict

import (
	"encoding/json"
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
	Twins func(site string, l *sites.Line) []string
}

// Record is one simulated device of one run.
type Record struct {
	RunID    string           `json:"run_id"`
	MAC      string           `json:"mac"`
	At       time.Time        `json:"at"`
	Label    string           `json:"label,omitempty"`
	Channels [3]ChannelRecord `json:"channels"`
	Errors   simdevice.Errors `json:"errors"`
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

// Capture records a device's channels as a capture starts: the clamps, and
// the slots and lines as they are now.
func (l *Log) Capture(runID string, cfg simdevice.Config, res Resolver) error {
	r := Record{RunID: runID, MAC: cfg.MAC, At: time.Now().UTC(), Label: cfg.Label, Errors: cfg.Errors}
	for i, c := range cfg.Clamps {
		cr := ChannelRecord{Clamp: c, Assigned: cfg.Assigned[i]}
		if c != nil {
			if sl, ln, ok := res.At(c.Site, c.Terminal, c.Slot); ok {
				cr.Slot, cr.Line = &sl, ln
				if ln != nil {
					cr.Twins = res.Twins(c.Site, ln)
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
