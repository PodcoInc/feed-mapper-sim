package verdict

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/sites"
	"feed-mapper-sim/internal/sources"
)

// DefaultMinAmps is mapper-server's default min_amps: below it (RMS over
// the capture) a channel carries no usable current. A run's own thresholds
// say what it used.
const DefaultMinAmps = 0.5

// Expected kinds.
const (
	ExpectMatch        = "match"
	ExpectNoMatch      = "no_match"
	ExpectInconclusive = "inconclusive"
	// ExpectUnknown: the records cannot say (a real device, or settings that
	// contradict each other).
	ExpectUnknown = "unknown"
)

// Expected is what the server should conclude for a tail end.
type Expected struct {
	Kind string          `json:"kind"`
	Head *mapper.EndInfo `json:"head,omitempty"`
	// Pairs: [head channel, tail channel] reading the same line.
	Pairs [][2]int `json:"pairs,omitempty"`
	// Why, in a few words (also what a written expectation says).
	Why string `json:"why"`
	// Alike: a tail that cannot be told apart: the heads (end ids) whose
	// current is the same as its own.
	Alike []string `json:"alike,omitempty"`
	// Either: the tail's load and another line's of the run stayed level for
	// a quarter of the capture: the server may line them up there, where
	// nothing tells them apart, so cannot tell is right too.
	Either bool `json:"either,omitempty"`
	// MaybeAlike: heads (names) whose line carries the same waveform as the
	// tail's and whose load barely changes in a capture (sources.MaybeAlike):
	// a run may not tell them apart, so cannot tell is right too (Either).
	MaybeAlike []string `json:"maybe_alike,omitempty"`
	// PhasesAlike: the tail's channels are phases of one line whose phases
	// share one load exactly, apart only by their phase: which phase is
	// which cannot be told (Phases unclear). Kind is inconclusive; Head and
	// Pairs say how it is wired.
	PhasesAlike bool `json:"phases_alike,omitempty"`
	// NoCurrent: a channel of the tail carries no usable current (Kind is
	// inconclusive): whatever the server says, the end is not judged.
	NoCurrent bool `json:"no_current,omitempty"`
}

// chRef is a channel of a device in the run.
type chRef struct {
	mac string
	ch  int
}

// runChannels: every bound channel of the run by side, with its cable end.
type runChannels struct {
	minAmps float64
	// captureMs: how long the run's captures were (DefaultCaptureMs when not known).
	captureMs float64
	end       map[chRef]mapper.EndInfo
	heads     []chRef
	tails     map[string][]chRef // tail end id → its channels
	tailE     map[string]mapper.EndInfo
	order     []string // tail end ids, in the run's order
}

// channelCount: how many of the run's head channels are on cable end id.
func (rc runChannels) channelCount(id string) int {
	n := 0
	for _, k := range rc.heads {
		if rc.end[k].ID == id {
			n++
		}
	}
	return n
}

// phasesHas: a cable end's phases after its name, as the app says them ("has 2 wires").
func phasesHas(n int) string {
	if n == 2 {
		return "has 2 wires"
	}
	if n == 1 {
		return "is 1-phase"
	}
	return fmt.Sprintf("is %d-phase", n)
}

func channelsOf(run *mapper.Run) runChannels {
	rc := runChannels{minAmps: DefaultMinAmps, captureMs: DefaultCaptureMs, end: map[chRef]mapper.EndInfo{}, tails: map[string][]chRef{}, tailE: map[string]mapper.EndInfo{}}
	if run.Thresholds != nil && run.Thresholds.MinAmps != nil {
		rc.minAmps = *run.Thresholds.MinAmps
	}
	for _, d := range run.Devices {
		for _, c := range d.Channels {
			k := chRef{d.DeviceID, c.Channel}
			rc.end[k] = c.CableEnd
			if c.CableEnd.Side == "head" {
				rc.heads = append(rc.heads, k)
				continue
			}
			id := c.CableEnd.ID
			if _, ok := rc.tails[id]; !ok {
				rc.order = append(rc.order, id)
				rc.tailE[id] = c.CableEnd
			}
			rc.tails[id] = append(rc.tails[id], k)
		}
	}
	return rc
}

// one is the expectation for a single tail channel.
type one struct {
	kind   string
	head   *mapper.EndInfo
	pairs  [][2]int
	why    string
	either bool
	alike  []string
	// maybe: heads whose line may be alike to the tail's (names), and those
	// lines' names, for the why.
	maybe, maybeLines []string
	// noCurrent: the channel carries no usable current.
	noCurrent bool
}

func expectChannel(k chRef, rc runChannels, recs map[string]Record) one {
	rec, ok := recs[k.mac]
	if !ok {
		return one{kind: ExpectUnknown, why: k.mac + " is not a simulated device"}
	}
	c := rec.Channels[k.ch-1]
	if c.Line == nil || !c.Line.On || c.RmsA() < rc.minAmps {
		why := "no current"
		switch {
		case c.Clamp == nil:
			why += ": the CT is on nothing"
		case c.Line == nil:
			why += fmt.Sprintf(": %s L%d carries nothing", c.Clamp.Terminal, c.Clamp.Slot)
		case !c.Line.On:
			why += fmt.Sprintf(": %s is off", c.Line.Name)
		default:
			why += fmt.Sprintf(": %.2f A over the capture, under the server's %g A", c.RmsA(), rc.minAmps)
		}
		return one{kind: ExpectInconclusive, why: why, noCurrent: true}
	}
	key, name := c.Line.Key, c.Line.Name
	mistake := ""
	if c.Clamp != nil && (c.Assigned == nil || *c.Clamp != *c.Assigned) {
		mistake = fmt.Sprintf(" (installation mistake: clamped on %s L%d)", c.Clamp.Terminal, c.Clamp.Slot)
	}
	var twinHeads, twinIDs, maybeHeads, maybeLines []string
	captureMs := rc.captureMs
	if captureMs <= 0 {
		captureMs = DefaultCaptureMs
	}
	// Another line of the run (a head's, or another tail's) with a level
	// stretch too: the server may line the two up there.
	flatOther := false
	byHead := map[string]*one{}
	var heads []string
	for _, h := range rc.heads {
		hr, ok := recs[h.mac]
		if !ok {
			// A real board: it reads a real line, never one the simulator
			// makes, so it is no rival to this tail.
			continue
		}
		hc := hr.Channels[h.ch-1]
		if hc.Line == nil || !hc.Line.On {
			continue
		}
		e := rc.end[h]
		if hc.Line.Key != key {
			flatOther = flatOther || hc.Flat
			if slices.Contains(c.Twins, hc.Line.Key) && !slices.Contains(twinHeads, e.Name) {
				twinHeads = append(twinHeads, e.Name)
				twinIDs = append(twinIDs, e.ID)
			} else if sources.MaybeAlike(c.Line.Source, hc.Line.Source, captureMs) && !slices.Contains(maybeHeads, e.Name) {
				maybeHeads = append(maybeHeads, e.Name)
				if !slices.Contains(maybeLines, hc.Line.Name) {
					maybeLines = append(maybeLines, hc.Line.Name)
				}
			}
			continue
		}
		o := byHead[e.ID]
		if o == nil {
			o = &one{kind: ExpectMatch, head: &e}
			byHead[e.ID] = o
			heads = append(heads, e.ID)
		}
		o.pairs = append(o.pairs, [2]int{h.ch, k.ch})
	}
	for _, id := range rc.order {
		for _, t := range rc.tails[id] {
			if t == k {
				continue
			}
			if tr, ok := recs[t.mac]; ok {
				if tc := tr.Channels[t.ch-1]; tc.Line != nil && tc.Line.On && tc.Flat && tc.Line.Key != key {
					flatOther = true
				}
			}
		}
	}
	either := c.Flat && flatOther
	// Another tail of the run on the same line: a head can match only one.
	self := rc.end[k].ID
	for _, id := range rc.order {
		if id == self {
			continue
		}
		for _, t := range rc.tails[id] {
			if tr, ok := recs[t.mac]; ok {
				if tc := tr.Channels[t.ch-1]; tc.Line != nil && tc.Line.On && (tc.Line.Key == key || slices.Contains(c.Twins, tc.Line.Key)) && len(heads) > 0 {
					also := name + " is also"
					if tc.Line.Key != key {
						also = tc.Line.Name + ", alike to " + name + ", is"
					}
					return one{kind: ExpectInconclusive, why: fmt.Sprintf("%s on tail %s in this run: one head, two tails%s", also, rc.tailE[id].Name, mistake)}
				}
			}
		}
	}
	if len(twinHeads) > 0 {
		return one{kind: ExpectInconclusive, why: fmt.Sprintf("same current as on %s%s", few(twinHeads), mistake), alike: twinIDs}
	}
	switch len(heads) {
	case 0:
		return one{kind: ExpectNoMatch, why: fmt.Sprintf("no head is on %s%s", name, mistake), either: either, maybe: maybeHeads, maybeLines: lineNames(name, maybeLines)}
	case 1:
		o := *byHead[heads[0]]
		o.why = fmt.Sprintf("both on %s%s", name, mistake)
		o.either = either
		o.maybe, o.maybeLines = maybeHeads, lineNames(name, maybeLines)
		return o
	default:
		names := make([]string, 0, len(heads))
		for _, id := range heads {
			names = append(names, byHead[id].head.Name)
		}
		return one{kind: ExpectInconclusive, why: fmt.Sprintf("%s is on more than one head: %s%s", name, strings.Join(names, ", "), mistake)}
	}
}

// expectEnd puts a tail end's channels together: one channel
// unknown or inconclusive makes the end so; all no_match is no_match; all on
// one head is a match with every pair.
func expectEnd(chs []chRef, rc runChannels, recs map[string]Record) Expected {
	var list []one
	for _, k := range chs {
		list = append(list, expectChannel(k, rc, recs))
	}
	for _, kind := range []string{ExpectUnknown, ExpectInconclusive} {
		for i, o := range list {
			if o.kind == kind {
				return Expected{Kind: kind, Why: label(chs[i], len(chs)) + o.why, Alike: o.alike, NoCurrent: o.noCurrent}
			}
		}
	}
	noMatch := 0
	for _, o := range list {
		if o.kind == ExpectNoMatch {
			noMatch++
		}
	}
	if noMatch == len(list) {
		either := false
		for _, o := range list {
			either = either || o.either
		}
		why := list[0].why
		if either {
			why += "; " + levelWhy
		}
		maybe, mw := maybeOf(list)
		if len(maybe) > 0 {
			why += "; " + mw
		}
		return Expected{Kind: ExpectNoMatch, Why: why, Either: either || len(maybe) > 0, MaybeAlike: maybe}
	}
	if noMatch > 0 {
		return Expected{Kind: ExpectUnknown, Why: "some channels should match and some should not: the settings contradict"}
	}
	head := list[0].head
	var pairs [][2]int
	for _, o := range list {
		if o.head.ID != head.ID {
			return Expected{Kind: ExpectUnknown, Why: fmt.Sprintf("channels point at different heads (%s, %s): the settings contradict", head.Name, o.head.Name)}
		}
		pairs = append(pairs, o.pairs...)
	}
	sortPairs(pairs)
	// A run compares only ends with the same number of phases: a head of another count is never
	// compared, so the records cannot say what the run should answer.
	if n := rc.channelCount(head.ID); n > 0 && n != len(chs) {
		return Expected{Kind: ExpectUnknown, Why: fmt.Sprintf("%s %s and %s %s: a run compares only ends with the same number of phases", head.Name, phasesHas(n), rc.end[chs[0]].Name, phasesHas(len(chs)))}
	}
	either := false
	for _, o := range list {
		either = either || o.either
	}
	why := joinWhy(list)
	if phasesAlike(chs, recs) {
		why += "; its phases carry one load, apart only by their phase: which phase is which cannot be told"
		return Expected{Kind: ExpectInconclusive, Head: head, Pairs: pairs, Why: why, Either: either, PhasesAlike: true}
	}
	if either {
		why += "; " + levelWhy
	}
	maybe, mw := maybeOf(list)
	if len(maybe) > 0 {
		why += "; " + mw
	}
	return Expected{Kind: ExpectMatch, Head: head, Pairs: pairs, Why: why, Either: either || len(maybe) > 0, MaybeAlike: maybe}
}

// levelWhy: why cannot tell is right too when level stretches line up.
const levelWhy = "its load and another line's stayed level for a quarter of the capture: cannot tell is right too"

// lineNames: the tail's line first, then the others it may be alike to.
func lineNames(own string, others []string) []string {
	if len(others) == 0 {
		return nil
	}
	return append([]string{own}, others...)
}

// maybeOf: the heads the tail's channels may be alike to (names), and the
// why in plain words: "LED #1 and LED #2 carry the same waveform and their
// load barely changes in a capture: a run may not tell them apart, so cannot
// tell is right too".
func maybeOf(list []one) ([]string, string) {
	var heads, lines []string
	for _, o := range list {
		for _, h := range o.maybe {
			if !slices.Contains(heads, h) {
				heads = append(heads, h)
			}
		}
		for _, l := range o.maybeLines {
			if !slices.Contains(lines, l) {
				lines = append(lines, l)
			}
		}
	}
	if len(heads) == 0 {
		return nil, ""
	}
	return heads, fmt.Sprintf("%s carry the same waveform and their load barely changes in a capture: a run may not tell it from %s, so cannot tell is right too", andList(lines), andList(heads))
}

// andList: "a and b", "a, b and c".
func andList(xs []string) string {
	if len(xs) < 2 {
		return strings.Join(xs, "")
	}
	return strings.Join(xs[:len(xs)-1], ", ") + " and " + xs[len(xs)-1]
}

// phasesAlike: two or more channels on the phases of one line whose phases
// share one load exactly (sources.PhasesAlike): the same current but for its
// phase (120° apart on a three-phase line, 180° on a two-wire one), so a run
// cannot tell which phase is which.
func phasesAlike(chs []chRef, recs map[string]Record) bool {
	if len(chs) < 2 {
		return false
	}
	var first *sites.Line
	for _, k := range chs {
		l := recs[k.mac].Channels[k.ch-1].Line
		if l == nil || l.Source == nil {
			return false
		}
		if first == nil {
			first = l
			continue
		}
		// The key is SITE/instance/conductor: the same instance, another conductor.
		i, j := strings.LastIndex(l.Key, "/"), strings.LastIndex(first.Key, "/")
		if i < 0 || j < 0 || l.Key[:i] != first.Key[:j] || l.Key == first.Key || !sources.PhasesAlike(l.Source, first.Source) {
			return false
		}
	}
	return true
}

func label(k chRef, n int) string {
	if n == 1 {
		return ""
	}
	return fmt.Sprintf("ch%d: ", k.ch)
}

func sortPairs(p [][2]int) {
	sort.Slice(p, func(i, j int) bool {
		if p[i][0] != p[j][0] {
			return p[i][0] < p[j][0]
		}
		return p[i][1] < p[j][1]
	})
}

// joinWhy puts the channels' reasons together: "both on P #1 A, P #1 B"
// rather than the first alone.
func joinWhy(list []one) string {
	var names, other []string
	for _, o := range list {
		if rest, ok := strings.CutPrefix(o.why, "both on "); ok {
			if !slices.Contains(names, rest) {
				names = append(names, rest)
			}
		} else if !slices.Contains(other, o.why) {
			other = append(other, o.why)
		}
	}
	out := other
	if len(names) > 0 {
		out = append([]string{"both on " + strings.Join(names, ", ")}, other...)
	}
	return strings.Join(out, "; ")
}

// few lists the first three names and how many more.
func few(names []string) string {
	if len(names) <= 3 {
		return strings.Join(names, ", ")
	}
	return fmt.Sprintf("%s +%d", strings.Join(names[:3], ", "), len(names)-3)
}
