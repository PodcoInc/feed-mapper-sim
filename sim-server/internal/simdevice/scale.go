package simdevice

// Amps to ADC counts. The real conversion is for the hardware and firmware to
// define (P2); until then this is mapper-server's provisional formula
// (device/scale.rs), so that what a simulated device means to send comes back
// as the same amps on the server. Change it here and in scale.rs together.

const (
	// headroom is full scale over the CT's rated max_current.
	headroom = 5.0
	// defaultMaxA is the full scale of a channel without a bound CT.
	defaultMaxA = 100.0
)

// fallbackMaxCurrent is used when the CT model cannot be looked up (the same
// table as mapper-server's simulator).
func fallbackMaxCurrent(model string) float64 {
	switch model {
	case "ECS10", "FR008":
		return 30
	case "FR020":
		return 200
	case "FR050":
		return 1000
	default:
		return 100
	}
}

// aPerCount is the amps of one count on a channel: with its CT (ct non-nil),
// HEADROOM × max_current ÷ full scale ÷ gain; without one, the default range.
func aPerCount(ct *CTSampling, maxCurrent float64) float64 {
	if ct == nil || maxCurrent <= 0 {
		return defaultMaxA / FullScaleCounts
	}
	gain := ct.Gain
	if gain <= 0 {
		gain = 1
	}
	return headroom * maxCurrent / FullScaleCounts / gain
}
