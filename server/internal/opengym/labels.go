// Formatting glue between the lib helpers (which speak {0}/{1} templates) and
// the JSON returned to the LLM (mcp/labels.js). The lib returns final text in
// English; the templates are substituted here so a tool never answers with a
// template string.
package opengym

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// tmpl is labels.js fmt: apply {0}, {1}, … substitutions to the template
// strings the lib returns. A missing argument leaves the placeholder.
func tmpl(template string, args ...any) string {
	v := template
	for i, a := range args {
		v = strings.ReplaceAll(v, fmt.Sprintf("{%d}", i), argString(a))
	}
	return v
}

// argString is the template argument's String(): numbers in their shortest
// form, strings as they are, anything else "".
func argString(v any) string {
	switch a := v.(type) {
	case string:
		return a
	case float64:
		return strconv.FormatFloat(a, 'f', -1, 64)
	case int:
		return strconv.Itoa(a)
	case int64:
		return strconv.FormatInt(a, 10)
	case bool:
		if a {
			return "true"
		}
		return "false"
	}
	return ""
}

// tA is the label-template form of t — i18n-core's t(s, ...args): the EN
// value (the key itself when the dictionary does not carry it) with {0},{1}…
// substituted. The English pack carries the label templates verbatim, so the
// substitution is the answer.
func tA(key string, args ...any) string { return tmpl(t(key), args...) }

// policyName12 is progression.ts POLICY_NAME — the twelve rules a whole
// routine or profile can name. The EN dictionary carries six of them
// (policyNamesEN); policyName resolves the dictionary first, then this, then
// the slug itself.
var policyName12 = map[string]string{
	"off":          "No automatic progression",
	"linear":       "Linear progression",
	"greyskull":    "Greyskull LP",
	"double":       "Double progression",
	"triple":       "Triple progression",
	"steady":       "Steady double progression",
	"undulating":   "Undulating days",
	"density":      "Shorter rests",
	"ladder":       "Skill ladder",
	"time":         "Add time",
	"wendler":      "5/3/1",
	"accumulation": "Accumulation / intensification",
}

// policyName: t('policy_names')[policy] || POLICY_NAME[policy] || policy.
func policyName(policy string) string {
	if name, ok := policyNamesEN[policy]; ok {
		return name
	}
	if name, ok := policyName12[policy]; ok {
		return name
	}
	return policy
}

// friendlyDuration is labels.js friendlyDuration: fmtDur when there is a
// duration, null when there is not (0, NaN and absent all read as null — the
// JSON answer then omits the field rather than saying "0 min").
func friendlyDuration(ms float64) (string, bool) {
	if !(ms > 0) {
		return "", false
	}
	return fmtDur(ms), true
}

// fmtDur is format.ts fmtDur: the UI language's "5 min" / "1h 30m". The EN
// pack carries both templates verbatim, so the substitution is the answer.
func fmtDur(ms float64) string {
	m := int(math.Floor(ms / 60000))
	if m >= 60 {
		return tmpl("{0}h {1}m", m/60, m%60)
	}
	return tmpl("{0} min", m)
}

// ratio is labels.js ratio: "3/5" — how many of a session's sets are done.
func ratio(done, total float64) string {
	return numString(done) + "/" + numString(total)
}

// numString is a number the way String() writes it in a label: whole numbers
// whole, decimals shortest, no trailing zeros.
func numString(v float64) string {
	if v != v || math.IsInf(v, 0) {
		return "0"
	}
	return strconv.FormatFloat(v, 'f', -1, 64)
}
