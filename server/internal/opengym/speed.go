// speed.js: the speed-unit conversions and the one label the cardio rows read
// with. Upstream's fromSpeed/speedLabel have no caller in the Go slice (the
// writers carry raw km/h + the unit, never a formatted label), so they are
// skipped; toSpeed is the read half every view needs.
package opengym

const kmhPerMph = 1.609344

// toSpeed converts one speed between the profile's unit and km/h. unit is the
// SOURCE unit: "mph" divides km/h into miles per hour, anything else (the
// profile's "kmh") passes through — upstream toSpeed(kmh, unit) does the same,
// and the only caller hands it the source unit, not a target.
func toSpeed(v float64, unit string) float64 {
	if unit == "mph" {
		return v / kmhPerMph
	}
	return v
}

// speedLabel is speed.js speedLabel: "mph" or "km/h".
func speedLabel(unit string) string {
	if unit == "mph" {
		return "mph"
	}
	return "km/h"
}

// fmtSpeed is speed.js fmtSpeed: a cardio speed as the screens show it, in
// the unit on screen.
func fmtSpeed(kmh float64, unit string) string {
	return fmtNum(toSpeed(kmh, unit)) + " " + speedLabel(unit)
}

// speedUnitOf is speed.js speedUnitOf: the unit a profile's cardio reads in —
// its own speedUnit setting when it carries one, else mph on an lb profile
// (the machines there are rated in mph), else km/h.
func speedUnitOf(S any) string {
	sm := objOf(S)
	if sm == nil {
		return "kmh"
	}
	if s, _ := sm["speedUnit"].(string); s == "mph" || s == "kmh" {
		return s
	}
	if u, _ := sm["unit"].(string); u == "lb" {
		return "mph"
	}
	return "kmh"
}
