package simdevice

import (
	"math"
	"math/rand/v2"
)

// Synthetic conductor currents, ported from mapper-server's sim/wave.rs (the
// physics of the simulation, not the protocol).
//
// Every conductor is named by a label. Its current is a deterministic function
// of the label and absolute time, so two simulated devices clamped on the same
// label record the same waveform, as two CTs on one conductor would. Different
// labels differ in base load, harmonics and a load envelope that changes every
// 200 ms, so they do not match each other.

const slotUs = 200_000

func waveHash(label string, k uint64) uint64 {
	// FNV-1a over the label, then splitmix64 with k.
	h := uint64(0xcbf29ce484222325)
	for i := 0; i < len(label); i++ {
		h = (h ^ uint64(label[i])) * 0x100000001b3
	}
	z := h ^ (k * 0x9e3779b97f4a7c15)
	z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9
	z = (z ^ (z >> 27)) * 0x94d049bb133111eb
	return z ^ (z >> 31)
}

// unit is uniform in [0, 1).
func unit(label string, k uint64) float64 {
	return float64(waveHash(label, k)>>11) / float64(uint64(1)<<53)
}

func floorDiv(a, b int64) int64 {
	q := a / b
	if (a%b != 0) && ((a < 0) != (b < 0)) {
		q--
	}
	return q
}

func floorMod(a, b int64) int64 { return a - floorDiv(a, b)*b }

func envelope(label string, tUs int64) float64 {
	slot := floorDiv(tUs, slotUs)
	f := float64(floorMod(tUs, slotUs)) / slotUs
	level := func(s int64) float64 { return 0.3 + 1.4*unit(label, uint64(1000+s)) }
	smooth := f * f * (3 - 2*f)
	return level(slot) + (level(slot+1)-level(slot))*smooth
}

// Amps is the current of conductor label at tUs (µs since the epoch). The
// empty label carries no current.
func Amps(label string, tUs int64, mainsHz uint32) float64 {
	if label == "" {
		return 0
	}
	if mainsHz == 0 {
		mainsHz = 50
	}
	base := 10 + 50*unit(label, 1)
	// A whole number of cycles per second: the phase needs only the µs within
	// the second, which keeps float64 exact for epoch-sized times.
	w := 2*math.Pi*float64(int64(mainsHz)*floorMod(tUs, 1_000_000))/1e6 + 2*math.Pi*unit(label, 2)
	h3 := 0.05 + 0.25*unit(label, 3)
	h5 := 0.02 + 0.12*unit(label, 5)
	shape := math.Sin(w) +
		h3*math.Sin(3*w+2*math.Pi*unit(label, 4)) +
		h5*math.Sin(5*w+2*math.Pi*unit(label, 6))
	return base * envelope(label, tUs) * shape
}

// rmsAmps is the RMS of label over [t0, t0+durUs), times scale.
func rmsAmps(label string, t0, durUs int64, mainsHz uint32, scale float64) float64 {
	if label == "" || durUs <= 0 {
		return 0
	}
	// A point every 2.5 ms: an eighth of a 50 Hz cycle.
	points := durUs / 2500
	if points < 8 {
		points = 8
	}
	var sq float64
	for k := int64(0); k < points; k++ {
		a := Amps(label, t0+k*durUs/points, mainsHz)
		sq += a * a
	}
	return math.Sqrt(sq/float64(points)) * scale
}

// sampleCounts is n ADC counts of label sampled at the nominal rate fs by a
// device whose crystal is off by ppm, from startUs, at aPerCount amps per
// count, times scale. It adds a little measurement noise and clips at the
// ADC's limits as a real one would.
func sampleCounts(label string, startUs int64, n int, fs uint32, ppm, aPerCount, scale float64, mainsHz uint32) []int32 {
	out := make([]int32, n)
	dtUs := 1e6 / (float64(fs) * (1 + ppm*1e-6))
	for i := range out {
		t := startUs + int64(math.Round(float64(i)*dtUs))
		noise := (rand.Float64()*2 - 1) * 0.02
		out[i] = toCounts((Amps(label, t, mainsHz)*scale + noise) / aPerCount)
	}
	return out
}

func toCounts(v float64) int32 {
	v = math.Round(v)
	if v > FullScaleCounts {
		return FullScaleCounts
	}
	if v < -FullScaleCounts-1 {
		return -FullScaleCounts - 1
	}
	return int32(v)
}
