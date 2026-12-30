// Numbers in a right-to-left page (bidi.js): Arabic and Persian. A set reads
// "25 kg × 10" in every language, but digits and "×" have no direction of
// their own: dropped as they are into an Arabic line the bidi algorithm turns
// the run round, "kg × 10 25", and "22.5×12" becomes "12×22.5". Each such
// expression goes out as its own isolated run, so it keeps its left-to-right
// order whatever surrounds it, and the separators between them still follow
// the page.
//
// This slice serves the English contract (localeCode keeps `it`, the RTL
// runtime defers with it), so rtlLang is false and every helper here is the
// identity on the read path — the marks and the balance logic are ported
// intact so an Italian port lands on them instead of rediscovering them.
package opengym

import (
	"regexp"
	"strings"
)

// The Unicode isolates the labels carry (LRI/FSI … PDI).
const (
	lriMark = '\u2066'
	rliMark = '\u2067'
	fsiMark = '\u2068'
	pdiMark = '\u2069'
)

// bidiMarks is every direction mark, for stripBidi.
var bidiMarks = regexp.MustCompile("[\u2066-\u2069\u200e\u200f\u202a-\u202e]")

// rtlLetterRE matches Arabic and Hebrew letters, the presentation forms
// included: a set summary with one in it is first-strong (FSI), not LRI.
var rtlLetterRE = regexp.MustCompile("[\u0591-\u05f4\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]")

// rtlLang is bidi.js rtlLang: whether the app is showing a right-to-left
// language right now. The English contract answers false; the Italian pack
// (when it lands) is left-to-right too, so this stays the seam an Arabic or
// Persian port flips.
func rtlLang() bool { return false }

// balanceIso is bidi.js balanceIso: isolates closed that a cut (an ellipsis)
// left open, so they do not run into what follows.
func balanceIso(text string) string {
	open := 0
	for _, r := range text {
		switch {
		case r == lriMark || r == rliMark || r == fsiMark:
			open++
		case r == pdiMark && open > 0:
			open--
		}
	}
	if open == 0 {
		return text
	}
	return text + strings.Repeat(string(pdiMark), open)
}

// ltrRun is bidi.js ltrRun: `text` as a left-to-right run of its own
// (LRI … PDI) in a right-to-left language; the text itself otherwise.
func ltrRun(text string) string {
	if !rtlLang() || text == "" {
		return text
	}
	return string(lriMark) + balanceIso(text) + string(pdiMark)
}

// isoRun is bidi.js isoRun: `text` isolated in a right-to-left language —
// left to right (LRI) when it is numbers and Latin, first-strong (FSI) when
// it has Arabic or Persian words in it. Empty and LTR stay as they are.
func isoRun(text string) string {
	if !rtlLang() || text == "" {
		return text
	}
	if rtlLetterRE.MatchString(text) {
		return string(fsiMark) + balanceIso(text) + string(pdiMark)
	}
	return string(lriMark) + balanceIso(text) + string(pdiMark)
}

// stripBidi is bidi.js stripBidi: the text without any direction marks — for
// the native surfaces, which lay text out themselves.
func stripBidi(text string) string {
	return bidiMarks.ReplaceAllString(text, "")
}
