package devices

import (
	"testing"

	"feed-mapper-sim/internal/names"
)

func ptr(s string) *string { return &s }

// A device's name is the server's: none while it waits, the portal's once
// approved, the new one after a rename; the pages are told of each change.
func TestDeviceNamesAreTheServers(t *testing.T) {
	m, _, _ := wiringSite(t)
	store := names.New()
	store.OnChange = m.NamesChanged
	m.Names = store
	_, ch, cancel := m.hub.Subscribe(^uint64(0))
	defer cancel()
	told := func() string {
		for {
			select {
			case e := <-ch:
				if e.Kind == "device" && e.Device == headMAC {
					return e.State.(View).Name
				}
			default:
				t.Fatal("the pages were not told")
				return ""
			}
		}
	}

	if v, _ := m.Get(headMAC); v.Name != "" {
		t.Fatalf("waiting device named %q", v.Name)
	}
	store.Set([]names.Device{{DeviceID: headMAC, Name: ptr("Panel 1")}})
	if n := told(); n != "Panel 1" {
		t.Fatalf("told %q", n)
	}
	if v, _ := m.Get(headMAC); v.Name != "Panel 1" {
		t.Fatalf("approved: %q", v.Name)
	}
	store.Set([]names.Device{{DeviceID: headMAC, Name: ptr("Panel 1 west")}})
	if n := told(); n != "Panel 1 west" {
		t.Fatalf("renamed, told %q", n)
	}
	if v, _ := m.Get(headMAC); v.Name != "Panel 1 west" {
		t.Fatalf("renamed: %q", v.Name)
	}
}
