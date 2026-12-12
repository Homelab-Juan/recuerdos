// Package finance is the M7 finance core domain (ADR 0009): accounts,
// transactions, transfers, categories, payees and summaries, authorized
// server-side from the M6 principal seam. It never interprets sessions
// itself and never trusts caller-supplied household/owner/visibility.
package finance

import (
	"math"
	"strings"
)

// Currency is an ISO 4217 currency with its minor-unit exponent.
// The exponent table below is the pinned v1 source (ADR 0009 D2/U-7):
// adding a currency is a deliberate code + test change.
type Currency struct {
	Code     string
	Exponent int
}

// HouseholdCurrency is the single supported v1 currency (ADR 0009 D3).
const HouseholdCurrency = "EUR"

// currencyTable pins code -> exponent. EUR only in v1.
var currencyTable = map[string]Currency{
	"EUR": {Code: "EUR", Exponent: 2},
}

// LookupCurrency resolves a currency code or returns
// ErrUnsupportedCurrency.
func LookupCurrency(code string) (Currency, error) {
	c, ok := currencyTable[strings.ToUpper(strings.TrimSpace(code))]
	if !ok {
		return Currency{}, ErrUnsupportedCurrency
	}
	return c, nil
}

// MaxMinor bounds every monetary amount: 2^53-1, the largest integer
// exactly representable as a JSON/JavaScript number. Zero is never a
// valid transaction amount (ADR 0009 D2).
const MaxMinor int64 = 9007199254740991

func validMagnitude(minor int64) bool {
	if minor == math.MinInt64 {
		return false
	}
	magnitude := minor
	if magnitude < 0 {
		magnitude = -magnitude
	}
	return magnitude <= MaxMinor
}

// ValidateAmount checks a signed transaction amount.
func ValidateAmount(minor int64) error {
	if minor == 0 || !validMagnitude(minor) {
		return ErrInvalidAmount
	}
	return nil
}

// ValidateOpeningBalance allows zero (no opening leg) within bounds.
func ValidateOpeningBalance(minor int64) error {
	if !validMagnitude(minor) {
		return ErrInvalidAmount
	}
	return nil
}

// ValidateTransferAmount checks a positive transfer magnitude.
func ValidateTransferAmount(minor int64) error {
	if minor <= 0 || !validMagnitude(minor) {
		return ErrInvalidAmount
	}
	return nil
}

// CheckedAdd adds two minor amounts with int64 overflow detection.
func CheckedAdd(a, b int64) (int64, error) {
	sum := a + b
	if (a > 0 && b > 0 && sum < 0) || (a < 0 && b < 0 && sum >= 0) {
		return 0, ErrInvalidAmount
	}
	if !validMagnitude(sum) && sum != 0 {
		// Sums may legitimately exceed the per-amount bound only via
		// aggregation; aggregation overflow is an error, never a wrap.
		return 0, ErrInvalidAmount
	}
	return sum, nil
}
