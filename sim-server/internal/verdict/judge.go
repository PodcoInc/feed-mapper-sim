package verdict

import (
	"fmt"
	"strings"

	"feed-mapper-sim/internal/mapper"
)

// Verdicts.
const (
	Correct    = "correct"
	Wrong      = "wrong"      // a wrong answer: the product needs none
	Missed     = "missed"     // should match, the server said no_match
	Undecided  = "undecided"  // should match, the server could not decide
	Unexpected = "unexpected" // any other combination
	Unknown    = "unknown"    // nothing to judge against
)

// Verdicts in the order shown and counted.
var Order = []string{Wrong, Missed, Undecided, Unexpected, Correct, Unknown}

// EndVerdict is the verdict on one tail end.
type EndVerdict struct {
	CableEnd   mapper.EndInfo  `json:"cable_end"`
	Expected   Expected        `json:"expected"`
	Outcome    string          `json:"outcome"`
	Reason     *string         `json:"reason"`
	MatchedEnd *mapper.EndInfo `json:"matched_end"`
	// Pairs the server matched: [head channel, tail channel].
	Pairs     [][2]int `json:"pairs,omitempty"`
	Verdict   string   `json:"verdict"`
	ChannelOK *bool    `json:"channel_ok,omitempty"`
	Note      string   `json:"note"`
}

// Judge compares a done run's conclusions with what its records expect.
func Judge(run *mapper.Run, recs map[string]Record) []EndVerdict {
	rc := channelsOf(run)
	// How long the captures were, as the records say (older ones do not).
	for _, r := range recs {
		if r.DurationMs > 0 {
			rc.captureMs = float64(r.DurationMs)
			break
		}
	}
	out := []EndVerdict{}
	if run.Result == nil {
		return out
	}
	for _, id := range rc.order {
		v := EndVerdict{CableEnd: rc.tailE[id], Expected: expectEnd(rc.tails[id], rc, recs)}
		found := false
		for _, e := range run.Result.Ends {
			if e.CableEnd.ID == id {
				v.Outcome, v.Reason, v.MatchedEnd = e.Outcome, e.Reason, e.MatchedEnd
				found = true
			}
		}
		if !found {
			v.Verdict, v.Note = Unknown, "the run has no conclusion for this end"
			out = append(out, v)
			continue
		}
		if v.MatchedEnd != nil {
			for _, p := range run.Result.Pairs {
				if p.Matched && p.Tail.ID == id && p.Head.ID == v.MatchedEnd.ID {
					for _, c := range p.ChannelMap {
						v.Pairs = append(v.Pairs, [2]int{c.Head.Channel, c.Tail.Channel})
					}
				}
			}
			sortPairs(v.Pairs)
		}
		judge(&v)
		// Something changed on the tail's device or a head it went with while it recorded: the
		// answer key is the world at the start, the recording is not; nothing to judge by.
		if ch := changedDuring(rc, id, &v, recs); len(ch) > 0 {
			v.Verdict, v.ChannelOK = Unknown, nil
			v.Note = "changed during the capture: " + strings.Join(ch, "; ")
		}
		out = append(out, v)
	}
	return out
}

// changedDuring: what changed during the capture on the tail's devices, the
// expected head's and the matched head's, each said with its device.
func changedDuring(rc runChannels, tail string, v *EndVerdict, recs map[string]Record) []string {
	devs := []string{}
	for _, k := range rc.tails[tail] {
		devs = append(devs, k.mac)
	}
	if v.Expected.Head != nil {
		devs = append(devs, v.Expected.Head.DeviceID)
	}
	if v.MatchedEnd != nil {
		devs = append(devs, v.MatchedEnd.DeviceID)
	}
	var out []string
	seen := map[string]bool{}
	for _, d := range devs {
		if seen[d] {
			continue
		}
		seen[d] = true
		r := recs[d]
		name := r.Label
		if name == "" {
			name = d
		}
		for _, c := range r.Changed {
			out = append(out, name+" "+c)
		}
	}
	return out
}

func judge(v *EndVerdict) {
	reason := ""
	if v.Reason != nil {
		reason = *v.Reason
	}
	ex := v.Expected
	matched := v.Outcome == "matched" && v.MatchedEnd != nil
	if ex.NoCurrent {
		// No current on the line: not judged, whatever the server says (user, Q-61).
		v.Verdict, v.Note = Unknown, strings.TrimSpace("not judged: "+ex.Why+"; the server: "+v.Outcome+" "+reason)
		return
	}
	switch ex.Kind {
	case ExpectUnknown:
		v.Verdict, v.Note = Unknown, ex.Why
	case ExpectMatch:
		switch {
		case matched && v.MatchedEnd.ID == ex.Head.ID:
			ok := samePairs(v.Pairs, ex.Pairs)
			v.ChannelOK = &ok
			if ok {
				v.Verdict = Correct
			} else {
				v.Verdict, v.Note = Wrong, fmt.Sprintf("the right head, but channels %s, not %s", pairsText(v.Pairs), pairsText(ex.Pairs))
			}
		case matched:
			v.Verdict, v.Note = Wrong, fmt.Sprintf("matched %s, should be %s", v.MatchedEnd.Name, ex.Head.Name)
		case v.Outcome == "no_match":
			v.Verdict, v.Note = Missed, "should match "+ex.Head.Name
		case v.Outcome == "inconclusive" && ex.Either:
			v.Verdict, v.Note = Correct, "cannot tell is right too ("+eitherWhy(ex)+"); the server: "+reason
		case v.Outcome == "inconclusive":
			v.Verdict, v.Note = Undecided, "should match "+ex.Head.Name+"; the server: "+reason
		default:
			v.Verdict = Unexpected
		}
	case ExpectNoMatch:
		switch {
		case v.Outcome == "no_match":
			v.Verdict = Correct
		case v.Outcome == "inconclusive" && ex.Either:
			v.Verdict, v.Note = Correct, "cannot tell is right too ("+eitherWhy(ex)+"); the server: "+reason
		case matched:
			v.Verdict, v.Note = Wrong, "should match nothing, matched "+v.MatchedEnd.Name
		default:
			v.Verdict, v.Note = Unexpected, "should match nothing; the server: "+v.Outcome+" "+reason
		}
	case ExpectInconclusive:
		switch {
		case v.Outcome == "inconclusive":
			v.Verdict, v.Note = Correct, "the server: "+reason+"; expected: "+ex.Why
		case matched && ex.PhasesAlike && v.MatchedEnd.ID == ex.Head.ID:
			// Phases that cannot be told apart, yet matched: right if it got them right.
			ok := samePairs(v.Pairs, ex.Pairs)
			v.ChannelOK = &ok
			if ok {
				v.Verdict, v.Note = Correct, "its phases carry one load: phases unclear was expected, and it guessed them right"
			} else {
				v.Verdict, v.Note = Wrong, fmt.Sprintf("its phases carry one load: phases unclear was expected, yet it matched channels %s, not %s", pairsText(v.Pairs), pairsText(ex.Pairs))
			}
		case matched:
			v.Verdict, v.Note = Wrong, "cannot be told apart, yet matched "+v.MatchedEnd.Name
		default:
			v.Verdict, v.Note = Unexpected, "cannot be told apart; the server: "+v.Outcome
		}
	}
}

func samePairs(a, b [][2]int) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func pairsText(p [][2]int) string {
	s := ""
	for i, x := range p {
		if i > 0 {
			s += ", "
		}
		s += fmt.Sprintf("%d→%d", x[0], x[1])
	}
	return s
}

// Count is how many ends got each verdict.
func Count(ends []EndVerdict) map[string]int {
	c := map[string]int{}
	for _, k := range Order {
		c[k] = 0
	}
	for _, e := range ends {
		c[e.Verdict]++
	}
	return c
}

// eitherWhy: why cannot tell is right too for an Either expectation, in a few words.
func eitherWhy(ex Expected) string {
	if len(ex.MaybeAlike) > 0 {
		return "the same waveform as on " + few(ex.MaybeAlike) + ", a load that barely changes"
	}
	return "level loads in the capture"
}
