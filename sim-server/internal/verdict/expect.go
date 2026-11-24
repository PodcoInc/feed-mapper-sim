package verdict

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	"feed-mapper-sim/internal/mapper"
)

// MinAmps is the smallest current the server compares: below it a channel
// reads no current.
const MinAmps = 2.0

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
}

// chRef is a channel of a device in the run.
type chRef struct {
	mac string
	ch  int
}

// runChannels: every bound channel of the run by side, with its cable end.
type runChannels struct {
	end   map[chRef]mapper.EndInfo
	heads []chRef
	tails map[string][]chRef // tail end id → its channels
	tailE map[string]mapper.EndInfo
	order []string // tail end ids, in the run's order
}

func channelsOf(run *mapper.Run) runChannels {
	rc := runChannels{end: map[chRef]mapper.EndInfo{}, tails: map[string][]chRef{}, tailE: map[string]mapper.EndInfo{}}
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
	kind  string
	head  *mapper.EndInfo
	pairs [][2]int
	why   string
}

func expectChannel(k chRef, rc runChannels, recs map[string]Record) one {
	rec, ok := recs[k.mac]
	if !ok {
		return one{kind: ExpectUnknown, why: k.mac + " is not a simulated device"}
	}
	c := rec.Channels[k.ch-1]
	scale := 1.0
	if c.Wire != nil && c.Wire.Scale != 0 {
		scale = c.Wire.Scale
	}
	if c.Source == nil || !c.Source.IsOn() || c.Source.RmsA*scale < MinAmps {
		why := "no current"
		switch {
		case c.Clamp == nil:
			why += ": the CT is on nothing"
		case c.Source == nil:
			why += fmt.Sprintf(": %s L%d carries no source", c.Clamp.CableEnd, c.Clamp.Wire)
		case !c.Source.IsOn():
			why += fmt.Sprintf(": %s is off", c.Source.Name)
		}
		return one{kind: ExpectInconclusive, why: why}
	}
	name := c.Source.Name
	mistake := ""
	if c.Clamp != nil && (c.Assigned == nil || *c.Clamp != *c.Assigned) {
		mistake = fmt.Sprintf(" (installation mistake: clamped on %s L%d)", c.Clamp.CableEnd, c.Clamp.Wire)
	}
	var unknownHeads, twinHeads, twinsOnHeads []string
	byHead := map[string]*one{}
	var heads []string
	for _, h := range rc.heads {
		hr, ok := recs[h.mac]
		if !ok {
			unknownHeads = append(unknownHeads, h.mac)
			continue
		}
		hc := hr.Channels[h.ch-1]
		if hc.Source == nil || !hc.Source.IsOn() {
			continue
		}
		e := rc.end[h]
		if hc.Source.Name != name {
			if slices.Contains(c.Twins, hc.Source.Name) && !slices.Contains(twinHeads, e.Name) {
				twinHeads = append(twinHeads, e.Name)
				if !slices.Contains(twinsOnHeads, hc.Source.Name) {
					twinsOnHeads = append(twinsOnHeads, hc.Source.Name)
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
	if len(unknownHeads) > 0 {
		return one{kind: ExpectUnknown, why: "heads that are not simulated: " + strings.Join(unknownHeads, ", ")}
	}
	// Another tail of the run on the same line: a head can match only one.
	self := rc.end[k].ID
	for _, id := range rc.order {
		if id == self {
			continue
		}
		for _, t := range rc.tails[id] {
			if tr, ok := recs[t.mac]; ok {
				if tc := tr.Channels[t.ch-1]; tc.Source != nil && tc.Source.IsOn() && tc.Source.Name == name && len(heads) > 0 {
					return one{kind: ExpectInconclusive, why: fmt.Sprintf("%s is also on tail %s in this run: one head, two tails%s", name, rc.tailE[id].Name, mistake)}
				}
			}
		}
	}
	if len(twinHeads) > 0 {
		return one{kind: ExpectInconclusive, why: fmt.Sprintf("%s is the same as %s, which is on %s: cannot be told apart%s", name, strings.Join(twinsOnHeads, ", "), strings.Join(twinHeads, ", "), mistake)}
	}
	switch len(heads) {
	case 0:
		return one{kind: ExpectNoMatch, why: fmt.Sprintf("no head is on %s%s", name, mistake)}
	case 1:
		o := *byHead[heads[0]]
		o.why = fmt.Sprintf("both on %s%s", name, mistake)
		return o
	default:
		names := make([]string, 0, len(heads))
		for _, id := range heads {
			names = append(names, byHead[id].head.Name)
		}
		return one{kind: ExpectInconclusive, why: fmt.Sprintf("%s is on more than one head: %s%s", name, strings.Join(names, ", "), mistake)}
	}
}

// expectEnd puts a tail end's channels together (design §10): one channel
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
				return Expected{Kind: kind, Why: label(chs[i], len(chs)) + o.why}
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
		return Expected{Kind: ExpectNoMatch, Why: list[0].why}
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
	return Expected{Kind: ExpectMatch, Head: head, Pairs: pairs, Why: list[0].why}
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
