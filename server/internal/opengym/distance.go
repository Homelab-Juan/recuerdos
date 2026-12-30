// distance.js: the cardio-distance read half (#887) — a set logged by
// distance keeps `km`, and everything that reads speed and minutes gets the
// same distance without knowing about it. The writers (byDistance,
// withCardioBy, settleSpeed, fromDist, distUnitOf) belong to the edit
// surface, so only the readers land here.
package opengym

import (
	"fmt"
	"math"
)

// distLabel is distance.js distLabel: "mi" stays "mi", everything else "km".
func distLabel(unit string) string {
	if unit == "mi" {
		return "mi"
	}
	return "km"
}

// toDist converts kilometres to the unit on screen, to ten metres (a hundredth
// of a mile). Non-finite input is not a distance; callers only pass numbers.
func toDist(km float64, unit string) float64 {
	if unit == "mi" {
		km = km / kmhPerMph
	}
	return jsRound(km*100) / 100
}

// distanceKmOf is a set's distance in km: its own `km` when logged by
// distance, else speed × time.
func distanceKmOf(s map[string]any) float64 {
	if km := num0(s["km"]); km > 0 {
		return km
	}
	min, speed := num0(s["min"]), num0(s["speed"])
	if speed > 0 && min > 0 {
		return speed * min / 60
	}
	return 0
}

// fmtDist is a set's distance, shown: "5 km", "3.1 mi".
func fmtDist(km float64, unit string) string {
	return fmtNum(toDist(km, unit)) + " " + distLabel(unit)
}

// fmtPace is the pace of a set, "6:00 /km": minutes per kilometre or mile.
// Empty without both numbers.
func fmtPace(s map[string]any, unit string) string {
	d := toDist(distanceKmOf(s), unit)
	min := num0(s["min"])
	if !(d > 0) || !(min > 0) {
		return ""
	}
	sec := jsRound(min * 60 / d)
	return fmt.Sprintf("%d:%02d /%s", int(sec/60), int(math.Mod(sec, 60)), distLabel(unit))
}
