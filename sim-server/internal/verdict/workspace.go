package verdict

import (
	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/simdevice"
	"feed-mapper-sim/internal/sites"
)

// Answer is what a run should conclude for one tail terminal, by the same
// rules as a verdict: as if its slots were clamped as they are, with every
// head terminal in the run and no other tail.
type Answer struct {
	Terminal string   `json:"terminal"`
	Expected Expected `json:"expected"`
	// With: the other tail terminals on the same line (names). The answer is
	// for this tail run alone; run together (the same user's run records all
	// their tails) the run cannot tell which tail goes with the head.
	With []string `json:"with,omitempty"`
}

// Answers is the answer key of a site's workspace (shown under it).
func Answers(site sites.Site, res Resolver) []Answer {
	recs := map[string]Record{}
	ends := map[string]mapper.EndInfo{}
	var heads []chRef
	for _, t := range site.Terminals {
		r := Record{MAC: t.ID}
		for k := range t.Slots {
			c := &simdevice.Clamp{Site: site.ExternalID, Terminal: t.ID, Slot: k + 1}
			cr := ChannelRecord{Clamp: c, Assigned: c}
			if sl, ln, ok := res.At(c.Site, c.Terminal, c.Slot); ok {
				cr.Slot, cr.Line = &sl, ln
				if ln != nil {
					cr.Twins = res.Twins(c.Site, ln, LagUs(DefaultCaptureMs))
				}
			}
			r.Channels[k] = cr
		}
		recs[t.ID] = r
		e := mapper.EndInfo{ID: t.ID, Side: t.Side, DeviceID: t.ID, ExternalID: t.ID, Name: t.Name}
		ends[t.ID] = e
		if t.Side == "head" {
			for k := range t.Slots {
				heads = append(heads, chRef{t.ID, k + 1})
			}
		}
	}
	out := []Answer{}
	for _, t := range site.Terminals {
		if t.Side != "tail" {
			continue
		}
		rc := runChannels{minAmps: DefaultMinAmps, captureMs: DefaultCaptureMs, end: map[chRef]mapper.EndInfo{}, heads: heads, tails: map[string][]chRef{}, tailE: map[string]mapper.EndInfo{t.ID: ends[t.ID]}, order: []string{t.ID}}
		for _, h := range heads {
			rc.end[h] = ends[h.mac]
		}
		for k := range t.Slots {
			ref := chRef{t.ID, k + 1}
			rc.end[ref] = ends[t.ID]
			rc.tails[t.ID] = append(rc.tails[t.ID], ref)
		}
		out = append(out, Answer{Terminal: t.ID, Expected: expectEnd(rc.tails[t.ID], rc, recs)})
	}
	// Tails that share a line with another tail.
	lines := func(id string) map[string]bool {
		keys := map[string]bool{}
		for _, c := range recs[id].Channels {
			if c.Line != nil {
				keys[c.Line.Key] = true
			}
		}
		return keys
	}
	for i := range out {
		mine := lines(out[i].Terminal)
		for _, t := range site.Terminals {
			if t.Side != "tail" || t.ID == out[i].Terminal {
				continue
			}
			for k := range lines(t.ID) {
				if mine[k] {
					out[i].With = append(out[i].With, nameOr(t.Name, t.ID))
					break
				}
			}
		}
	}
	return out
}

func nameOr(name, id string) string {
	if name != "" {
		return name
	}
	return id
}
