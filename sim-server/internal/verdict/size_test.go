package verdict

import (
	"reflect"
	"testing"

	"feed-mapper-sim/internal/mapper"
	"feed-mapper-sim/internal/sites"
)

// A missed tail names the settings that change the current's size: a slot's
// scale on the tail, a gain error past GainShown on its head; small gain
// errors (the simulator's own spread) are not named.
func TestSizeSettings(t *testing.T) {
	rc := runChannels{tails: map[string][]chRef{"t": {{mac: "T", ch: 1}}}}
	head := &mapper.EndInfo{ID: "h", Name: "HS-02", DeviceID: "H"}
	v := &EndVerdict{CableEnd: mapper.EndInfo{ID: "t", Name: "TS-02"}, Expected: Expected{Kind: ExpectMatch, Head: head, Pairs: [][2]int{{1, 1}}}}
	tr := Record{}
	tr.Channels[0].Slot = &sites.Slot{Instance: "L02", Scale: 0.5}
	tr.Errors.GainErrPct = [3]float64{0.3, 0, 0}
	hr := Record{}
	hr.Errors.GainErrPct = [3]float64{60, 0, 0}
	got := sizeSettings(rc, "t", v, map[string]Record{"T": tr, "H": hr})
	want := []string{"TS-02 ch1 slot.scale 0.5", "HS-02 ch1 gain_err_pct +60"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %q, want %q", got, want)
	}
	if got := sizeSettings(rc, "t", v, map[string]Record{"T": {}, "H": {}}); got != nil {
		t.Fatalf("nothing set: got %q", got)
	}
}
