// format.ts: the profile's number format and the date helpers every reader
// shares. Upstream's `isoOf` is format.ts's own todayISO and lands in
// docutil.go already, so only fmtNum and the shared rounding survive here.
package opengym

import (
	"math"
	"strconv"
	"strings"
	"time"
)

// jsRound is the app's Math.round: halves up (Math.round(-0.6) === -1), unlike
// Go's math.Round which rounds away from zero.
func jsRound(v float64) float64 { return math.Floor(v + 0.5) }

// fmtNum is format.ts fmtNum: at most one decimal, trailing ".0" dropped,
// comma thousands, en-GB style. A number that is not finite reads as NaN or
// an infinity sign, never as a formatted digit.
func fmtNum(n float64) string {
	if math.IsNaN(n) {
		return "NaN"
	}
	if math.IsInf(n, 1) {
		return "∞"
	}
	if math.IsInf(n, -1) {
		return "-∞"
	}
	// Round first so 8054.98 formats as "8,055.0", not "8,054.9" the truncation
	// would give, then drop the ".0" for whole numbers.
	v := jsRound(n*10)/10 + 0 // +0 folds -0 into 0
	sign := ""
	if v < 0 {
		sign = "-"
		v = -v
	}
	whole := math.Floor(v)
	frac := v - whole
	s := strconv.FormatFloat(whole, 'f', -1, 64)
	// Comma thousands, counted from the right.
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteByte(s[i])
	}
	out := b.String()
	if frac > 0 {
		f := strconv.FormatFloat(frac, 'f', 1, 64)
		out += "." + f[2:] // strip "0." — one decimal is all fmtNum shows
	}
	return sign + out
}

// round1 and tidyWeight are the rounding the load grid uses (backoff.js
// round1/tidy, dumbbells.ts tidy): one decimal for a load step, three for
// the gram so a multiplied step leaves no float dust. Both are the app's
// Math.round — halves up.
func round1(v float64) float64 { return jsRound(v*10) / 10 }

func tidyWeight(v float64) float64 { return jsRound(v*1000)/1000 + 0 }

/* ---------- week and day helpers (format.ts) ---------- */

// The profile's first weekday. Monday is the default for every state written
// before the setting existed; Sunday and Saturday are the two other options.
const (
	weekMonday   = 1
	weekSunday   = 0
	weekSaturday = 6
)

// weekStartOf is format.ts weekStartOf: the profile's first weekday,
// defaulting to Monday for every state written before this.
func weekStartOf(S any) int {
	if sm := objOf(S); sm != nil {
		if f, ok := numStrict(sm["weekStart"]); ok && (f == weekSunday || f == weekSaturday) {
			return int(f)
		}
	}
	return weekMonday
}

// weekOrder is format.ts weekOrder: getDay() indices in display order —
// [1..6,0] for a Monday start, [0..6] for a Sunday one.
func weekOrder(ws int) []int {
	out := make([]int, 7)
	for i := 0; i < 7; i++ {
		out[i] = (ws + i + 700) % 7
	}
	return out
}

// weekDayOffset is format.ts weekDayOffset: how many days a weekday sits
// past the start of its week. 0..6, so it doubles as a column.
func weekDayOffset(day, ws int) int { return (day - ws + 7) % 7 }

// startOfWeek is format.ts startOfWeek: the local-noon day that starts the
// week `iso` falls in (noon, so DST cannot shift the day).
func startOfWeek(iso string, ws int) time.Time {
	d := isoAt(iso)
	if d.IsZero() {
		return d
	}
	return d.AddDate(0, 0, -weekDayOffset(int(d.Weekday()), ws))
}

// weekKey is format.ts weekKey: a key that is equal for two dates in the
// same week — the ISO date of the week's first day. Only ever compared or
// used as a map key, never shown or stored. (Upstream memoises it; the
// server recomputes — the memo never outlives one request.)
func weekKey(iso string, ws int) string {
	t := startOfWeek(iso, ws)
	if t.IsZero() {
		return ""
	}
	return localIso(t)
}
