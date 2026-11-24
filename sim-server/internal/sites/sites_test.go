package sites

import (
	"errors"
	"testing"

	"feed-mapper-sim/internal/state"
)

func open(t *testing.T) (*Store, *state.Dir) {
	t.Helper()
	st, err := state.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s, err := Open(st)
	if err != nil {
		t.Fatal(err)
	}
	return s, st
}

func TestCreateListDomains(t *testing.T) {
	s, st := open(t)
	if _, err := s.Create(Site{ExternalID: "SITE-40", Members: []string{"ken", " amy", "ken"},
		CableEnds: []CableEnd{{ExternalID: "MDP-CB1", Side: "head", Phases: 3}}}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(Site{ExternalID: "SITE-41", Name: "Other", Members: []string{"amy"}}); err != nil {
		t.Fatal(err)
	}
	site, _ := s.Get("SITE-40")
	if site.Name != "SITE-40" || len(site.Members) != 2 || site.CableEnds[0].Name != "MDP-CB1" {
		t.Fatalf("defaults not applied: %+v", site)
	}
	if got := s.DomainsFor("ken"); len(got) != 1 || got[0] != "SITE-40" {
		t.Fatalf("ken: %v", got)
	}
	if got := s.DomainsFor("amy"); len(got) != 2 {
		t.Fatalf("amy: %v", got)
	}
	if got := s.DomainsFor("zoe"); len(got) != 0 {
		t.Fatalf("zoe: %v", got)
	}
	if _, err := s.Create(Site{ExternalID: "SITE-40"}); !errors.Is(err, ErrExists) {
		t.Fatalf("duplicate: %v", err)
	}
	again, err := Open(st)
	if err != nil || len(again.List("")) != 2 {
		t.Fatalf("reload: %v %v", err, again.List(""))
	}
}

func TestValidate(t *testing.T) {
	s, _ := open(t)
	bad := []Site{
		{ExternalID: ""},
		{ExternalID: "a/b"},
		{ExternalID: "S", Members: []string{"bad user"}},
		{ExternalID: "S", CableEnds: []CableEnd{{ExternalID: "X"}, {ExternalID: "X"}}},
		{ExternalID: "S", CableEnds: []CableEnd{{ExternalID: "X", Phases: 2}}},
		{ExternalID: "S", CableEnds: []CableEnd{{ExternalID: "X", Side: "middle"}}},
	}
	for _, b := range bad {
		if _, err := s.Create(b); err == nil {
			t.Errorf("accepted %+v", b)
		}
	}
}

func TestUpdateDelete(t *testing.T) {
	s, _ := open(t)
	if _, err := s.Create(Site{ExternalID: "S1"}); err != nil {
		t.Fatal(err)
	}
	name := "Site one"
	members := []string{"ken"}
	site, err := s.Update("S1", Patch{Name: &name, Members: &members})
	if err != nil || site.Name != name || len(site.Members) != 1 {
		t.Fatalf("update: %+v %v", site, err)
	}
	empty := ""
	if _, err := s.Update("S1", Patch{Name: &empty}); err == nil {
		t.Fatal("empty name accepted")
	}
	if err := s.Delete("S1"); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete("S1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("delete twice: %v", err)
	}
}
