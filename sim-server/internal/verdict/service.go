package verdict

import (
	"context"
	"errors"
	"sort"
	"sync"
	"time"

	"feed-mapper-sim/internal/mapper"
)

// Errors the API maps to status codes.
var (
	// ErrNoRecord: no simulated device recorded in this run.
	ErrNoRecord = errors.New("no simulated device recorded in this run")
)

// NotDone: the run has not ended yet.
type NotDone struct{ State string }

func (e *NotDone) Error() string { return "the run is " + e.State }

// RunVerdict is the verdict on a run: on each tail end, or why there is none.
type RunVerdict struct {
	RunID         string            `json:"run_id"`
	Domain        string            `json:"domain"`
	User          mapper.UserRef    `json:"user"`
	State         string            `json:"state"`
	QueuedAt      time.Time         `json:"queued_at"`
	FailureReason *string           `json:"failure_reason,omitempty"`
	Counts        map[string]int    `json:"counts"`
	Ends          []EndVerdict      `json:"ends"`
	Records       map[string]Record `json:"records,omitempty"`
	// InstalledWrong: the run's devices whose CT was on another cable end
	// than the app's assignment says (the verdict follows the real clamp).
	InstalledWrong []Misplaced `json:"installed_wrong,omitempty"`
}

// Misplaced is a device clamped on another cable end than the one the app
// assigned it to.
type Misplaced struct {
	DeviceID string `json:"device_id"`
	Name     string `json:"name,omitempty"`
	// CableEnd: where the app says it is; ClampedOn: where its CT really is
	// ("" when on nothing).
	CableEnd  string `json:"cable_end"`
	ClampedOn string `json:"clamped_on"`
}

// InstalledWrong lists the devices of a run whose CT was on another cable
// end than assigned (one entry per device, by MAC). A CT on another slot of
// the same cable end is not counted here: that is a phase order, which the
// run itself shows.
func InstalledWrong(recs map[string]Record) []Misplaced {
	macs := make([]string, 0, len(recs))
	for m := range recs {
		macs = append(macs, m)
	}
	sort.Strings(macs)
	var out []Misplaced
	for _, m := range macs {
		r := recs[m]
		for _, c := range r.Channels {
			if c.Assigned == nil {
				continue
			}
			on := ""
			if c.Clamp != nil {
				on = c.Clamp.Terminal
			}
			if on != c.Assigned.Terminal {
				out = append(out, Misplaced{DeviceID: m, Name: r.Label, CableEnd: c.Assigned.Terminal, ClampedOn: on})
				break
			}
		}
	}
	return out
}

// Service works verdicts out when asked, and keeps those of ended runs
// (their conclusions do not change).
type Service struct {
	Log    *Log
	Mapper *mapper.Client

	mu    sync.Mutex
	cache map[string]*RunVerdict
}

// Run is the verdict on one run, read with the mapping key.
func (s *Service) Run(ctx context.Context, domain, runID string) (*RunVerdict, error) {
	recs := s.Log.Run(runID)
	if recs == nil {
		return nil, ErrNoRecord
	}
	s.mu.Lock()
	v, ok := s.cache[runID]
	s.mu.Unlock()
	if ok && v.Domain == domain {
		return v, nil
	}
	run, err := s.Mapper.Run(ctx, domain, runID)
	if err != nil {
		return nil, err
	}
	v = &RunVerdict{
		RunID: run.ID, Domain: run.Domain, User: run.User, State: run.State,
		QueuedAt: run.QueuedAt, FailureReason: run.FailureReason, Ends: []EndVerdict{}, Records: recs,
	}
	switch run.State {
	case "done":
		v.Ends = Judge(run, recs)
	case "failed", "cancelled":
	default:
		return nil, &NotDone{State: run.State}
	}
	v.Counts = Count(v.Ends)
	v.InstalledWrong = InstalledWrong(recs)
	s.mu.Lock()
	if s.cache == nil {
		s.cache = map[string]*RunVerdict{}
	}
	s.cache[runID] = v
	s.mu.Unlock()
	return v, nil
}

// Summary is a run of a domain with its verdict counts (none until it ends).
type Summary struct {
	RunID         string         `json:"run_id"`
	User          mapper.UserRef `json:"user"`
	State         string         `json:"state"`
	QueuedAt      time.Time      `json:"queued_at"`
	FinishedAt    *time.Time     `json:"finished_at,omitempty"`
	TailDeviceIDs []string       `json:"tail_device_ids"`
	FailureReason *string        `json:"failure_reason,omitempty"`
	Counts        map[string]int `json:"counts,omitempty"`
	// InstalledWrong: as in RunVerdict.
	InstalledWrong []Misplaced `json:"installed_wrong,omitempty"`
	Error          string      `json:"error,omitempty"`
	// Unjudged: the simulated devices recorded nothing for the run (it
	// failed or was cancelled before the capture): there is nothing to judge.
	Unjudged string `json:"unjudged,omitempty"`
}

// Domain lists the domain's newest runs, as mapper-server has them: judged when
// the simulated devices recorded them, else said to be unjudged.
func (s *Service) Domain(ctx context.Context, domain string, limit int) ([]Summary, error) {
	runs, err := s.Mapper.Runs(ctx, domain, limit)
	if mapper.IsNotFound(err) {
		// No domain on mapper-server yet (made with the first device assigned): no runs.
		return []Summary{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := []Summary{}
	for _, r := range runs {
		sum := Summary{RunID: r.ID, User: r.User, State: r.State, QueuedAt: r.QueuedAt, FinishedAt: r.FinishedAt, TailDeviceIDs: r.TailDeviceIDs, FailureReason: r.FailureReason}
		if !s.Log.Has(r.ID) {
			sum.Unjudged = "the devices recorded nothing: it ended before the capture"
			out = append(out, sum)
			continue
		}
		if v, err := s.Run(ctx, domain, r.ID); err == nil {
			sum.State, sum.Counts, sum.InstalledWrong = v.State, v.Counts, v.InstalledWrong
		} else if nd := (*NotDone)(nil); !errors.As(err, &nd) {
			sum.Error = err.Error()
		}
		out = append(out, sum)
	}
	return out, nil
}
