package health

import (
	"errors"
	"math/big"
	"strings"
)

// Exact decimal-string arithmetic (ADR 0014 D1.3): normalization is
// round_half_up(Decimal(value_string) × scale) computed on the
// delivered string with big integers — binary floating point never
// touches a value server-side. Truncation is rejected as a rule
// (it is off-by-one-quantum on roughly half of Float-derived values).

var errDecimalGrammar = errors.New("invalid decimal grammar")

type decimalParts struct {
	neg      bool
	digits   *big.Int // magnitude of all digits (integer+fraction)
	fracLen  int
	digitStr string // canonical digit string (for zero checks)
}

// parseDecimal validates the frozen grammar: optional '-', digits,
// optional '.' followed by digits. No exponent, no '+', no bare
// '.' forms. With integerGrammar, only unsigned digits are allowed
// (metabolic_age, D2.3) — sign and fraction both reject.
func parseDecimal(text string, integerGrammar bool) (decimalParts, error) {
	if text == "" {
		return decimalParts{}, errDecimalGrammar
	}
	s := text
	neg := false
	if s[0] == '-' {
		if integerGrammar {
			return decimalParts{}, errDecimalGrammar
		}
		neg = true
		s = s[1:]
		if s == "" {
			return decimalParts{}, errDecimalGrammar
		}
	}
	intPart, fracPart := s, ""
	hasFrac := false
	if i := strings.IndexByte(s, '.'); i >= 0 {
		if integerGrammar {
			return decimalParts{}, errDecimalGrammar
		}
		hasFrac = true
		intPart, fracPart = s[:i], s[i+1:]
		if fracPart == "" || strings.Contains(fracPart, ".") {
			return decimalParts{}, errDecimalGrammar
		}
	}
	if intPart == "" {
		return decimalParts{}, errDecimalGrammar
	}
	for _, c := range intPart {
		if c < '0' || c > '9' {
			return decimalParts{}, errDecimalGrammar
		}
	}
	for _, c := range fracPart {
		if c < '0' || c > '9' {
			return decimalParts{}, errDecimalGrammar
		}
	}
	_ = hasFrac
	n, ok := new(big.Int).SetString(intPart+fracPart, 10)
	if !ok {
		return decimalParts{}, errDecimalGrammar
	}
	return decimalParts{neg: neg, digits: n, fracLen: len(fracPart), digitStr: intPart + fracPart}, nil
}

// NormalizeScaled returns round_half_up(value × scale) as an int64,
// or an error for grammar violations and int64 overflow. Half-up is
// applied to the magnitude (negatives are hard-rejected by callers
// before normalization on every v1 metric, ADR 0014 D2.3).
func NormalizeScaled(text string, scale int64, integerGrammar bool) (int64, error) {
	p, err := parseDecimal(text, integerGrammar)
	if err != nil {
		return 0, err
	}
	return p.scaled(scale)
}

func (p decimalParts) scaled(scale int64) (int64, error) {
	num := new(big.Int).Mul(p.digits, big.NewInt(scale))
	den := new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(p.fracLen)), nil)
	q, r := new(big.Int).QuoRem(num, den, new(big.Int))
	// round half up on the magnitude: 2r >= den => q++
	twice := new(big.Int).Lsh(r, 1)
	if twice.Cmp(den) >= 0 {
		q.Add(q, big.NewInt(1))
	}
	if p.neg {
		q.Neg(q)
	}
	if !q.IsInt64() {
		return 0, errors.New("scaled value overflow")
	}
	return q.Int64(), nil
}

// decimalIsZero reports whether the (grammatically valid) text is 0;
// "-0" parses to 0 (D2.3 presence rules decide its meaning).
func decimalIsZero(p decimalParts) bool {
	return p.digits.Sign() == 0
}

// decimalIsNegative reports a strictly negative nonzero value.
func decimalIsNegative(p decimalParts) bool {
	return p.neg && p.digits.Sign() != 0
}

// decimalExceeds100 reports value > 100 (percent scale-domain bound).
func decimalExceeds100(p decimalParts) bool {
	limit := new(big.Int).Mul(big.NewInt(100), new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(p.fracLen)), nil))
	return p.digits.Cmp(limit) > 0
}
