package verdict

import (
	"testing"

	"feed-mapper-sim/internal/simdevice"
)

func TestInstalledWrongListsDevicesClampedOnAnotherCableEnd(t *testing.T) {
	at := func(term string, slot int) *simdevice.Clamp { return &simdevice.Clamp{Site: "S", Terminal: term, Slot: slot} }
	recs := map[string]Record{
		// Right: clamped where assigned.
		"02-00-00-00-00-01": {Label: "XH1", Channels: [3]ChannelRecord{{Clamp: at("CB-1", 1), Assigned: at("CB-1", 1)}}},
		// Wrong: assigned to DB-3, clamped on DB-1's line.
		"02-00-00-00-00-03": {Label: "XT3", Channels: [3]ChannelRecord{{Clamp: at("DB-1", 1), Assigned: at("DB-3", 1)}}},
		// Another slot of the same cable end: a phase order, not a wrong install.
		"02-00-00-00-00-05": {Label: "XT5", Channels: [3]ChannelRecord{{Clamp: at("DB-5", 2), Assigned: at("DB-5", 1)}}},
		// Assigned, but its CT is on nothing.
		"02-00-00-00-00-06": {Label: "XT6", Channels: [3]ChannelRecord{{Clamp: nil, Assigned: at("DB-6", 1)}}},
	}
	got := InstalledWrong(recs)
	want := []Misplaced{
		{DeviceID: "02-00-00-00-00-03", Name: "XT3", CableEnd: "DB-3", ClampedOn: "DB-1"},
		{DeviceID: "02-00-00-00-00-06", Name: "XT6", CableEnd: "DB-6", ClampedOn: ""},
	}
	if len(got) != len(want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %+v, want %+v", got, want)
		}
	}
}
