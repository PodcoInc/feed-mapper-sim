package sources

import (
	"testing"

	"feed-mapper-sim/internal/state"
)

// A frequency set to 0 is refused (not quietly made the default), so the page can say so.
func TestUpdateRefusesAZeroFrequency(t *testing.T) {
	dir, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(Source{Name: "F", RmsA: 20, Load: Load{Kind: "constant"}}, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Update("F", []byte(`{"freq_hz":0}`)); err == nil || err.Error() != "freq_hz: 40–70" {
		t.Fatalf("freq 0: %v", err)
	}
	if got, err := s.Update("F", []byte(`{"rms_a":25}`)); err != nil || got.FreqHz != DefaultFreqHz {
		t.Fatalf("other fields still patch, frequency kept: %+v %v", got, err)
	}
}
