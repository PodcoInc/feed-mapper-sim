package simdevice

import (
	"math"
	"math/rand/v2"

	"feed-mapper-sim/internal/sources"
)

// What a channel reads: the source of the wire it is clamped on, through the
// wire's adjustments (scale, invert, noise, delay) and the device's
// measurement error (gain, phase, offset, noise, clock). Two devices on one
// source so read similar waveforms, never the same.

type reading struct {
	src     *sources.Source
	gain    float64 // scale × (1 + gain error), negative when inverted
	delayUs float64 // the phase error as a delay
	offset  float64 // amps
	noise   float64 // amps
}

// newReading: a nil line (no current) still reads the offset and the noise.
func newReading(ln *Line, e Errors, i int) *reading {
	r := &reading{offset: e.OffsetA[i], noise: e.NoiseA, gain: 1 + e.GainErrPct[i]/100}
	if ln == nil || ln.Source == nil {
		return r
	}
	r.src = ln.Source
	if ln.Scale != 0 {
		r.gain *= ln.Scale
	}
	if ln.Invert {
		r.gain = -r.gain
	}
	r.noise += ln.NoiseA
	r.delayUs = ln.DelayUs
	if r.src.FreqHz > 0 {
		r.delayUs += e.PhaseErrDeg[i] / 360 / r.src.FreqHz * 1e6
	}
	return r
}

// value at tUs, without noise.
func (r *reading) value(tUs float64) float64 {
	if r == nil {
		return 0
	}
	v := r.offset
	if r.src != nil {
		v += r.src.Amps(tUs-r.delayUs) * r.gain
	}
	return v
}

// rms over [t0, t0+durUs), in amps.
func (r *reading) rms(t0, durUs int64) float64 {
	if r == nil || durUs <= 0 {
		return 0
	}
	// A point every 2.5 ms: an eighth of a 50 Hz cycle, a sixth and a bit of a 60 Hz one.
	points := max(durUs/2500, 8)
	var sq float64
	for k := int64(0); k < points; k++ {
		v := r.value(float64(t0 + k*durUs/points))
		sq += v * v
	}
	return math.Sqrt(sq / float64(points))
}

// sample is n ADC counts at the nominal rate fs by a crystal off by ppm, from
// startUs, at aPerCount amps per count, with noise; clipped at the ADC's limits.
func (r *reading) sample(startUs int64, n int, fs uint32, ppm, aPerCount float64) []int32 {
	out := make([]int32, n)
	dtUs := 1e6 / (float64(fs) * (1 + ppm*1e-6))
	noise := 0.0
	if r != nil {
		noise = r.noise
	}
	for i := range out {
		t := float64(startUs) + float64(i)*dtUs
		out[i] = toCounts((r.value(t) + (rand.Float64()*2-1)*noise) / aPerCount)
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

// DefaultErrors is a device's own small error, the same for the same MAC:
// clock ±50 ppm, gain ±0.5 %, phase 0–0.5°, offset ±0.05 A, noise 0.02 A.
func DefaultErrors(mac string) Errors {
	h := uint64(0xcbf29ce484222325)
	for i := 0; i < len(mac); i++ {
		h = (h ^ uint64(mac[i])) * 0x100000001b3
	}
	rng := rand.New(rand.NewPCG(h, h^0x9e3779b97f4a7c15))
	in := func(lo, hi float64) float64 { return math.Round((lo+(hi-lo)*rng.Float64())*1000) / 1000 }
	e := Errors{ClockPPM: math.Round(in(-50, 50)), NoiseA: 0.02}
	for i := 0; i < 3; i++ {
		e.GainErrPct[i] = in(-0.5, 0.5)
		e.PhaseErrDeg[i] = in(0, 0.5)
		e.OffsetA[i] = in(-0.05, 0.05)
	}
	return e
}
