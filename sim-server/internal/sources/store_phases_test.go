package sources

import (
	"testing"

	"feed-mapper-sim/internal/state"
)

// A source's phases are set when it is created: an update with other phases is refused,
// the same phases (or none given) still patch the rest.
func TestUpdateKeepsPhases(t *testing.T) {
	dir, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, src := range []Source{
		{Name: "One", Phases: 1, RmsA: 20, Load: Load{Kind: "constant"}},
		{Name: "Three", Phases: 3, RmsA: 30, Load: Load{Kind: "constant"}},
	} {
		if _, err := s.Create(src, ""); err != nil {
			t.Fatalf("create %s: %v", src.Name, err)
		}
	}
	for _, c := range []struct{ name, patch string }{
		{"One", `{"phases":3}`},
		{"Three", `{"phases":1}`},
		{"Three", `{"phases":0}`},
	} {
		if _, err := s.Update(c.name, []byte(c.patch)); err == nil || err.Error() != "phases: set when the source is created" {
			t.Fatalf("%s %s: %v", c.name, c.patch, err)
		}
	}
	if got, err := s.Update("Three", []byte(`{"phases":3,"rms_a":40}`)); err != nil || got.Phases != 3 || got.RmsA != 40 {
		t.Fatalf("same phases still patch: %+v %v", got, err)
	}
	if got, err := s.Update("One", []byte(`{"rms_a":25}`)); err != nil || got.Phases != 1 || got.RmsA != 25 {
		t.Fatalf("phases left out still patch: %+v %v", got, err)
	}
}
