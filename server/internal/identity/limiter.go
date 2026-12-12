package identity

import (
	"sync"
	"time"
)

// loginLimiter is a bounded in-process sliding-window limiter over
// failed-login timestamps, keyed separately by normalized login and by
// source IP. Trade-off (documented in AUTHENTICATION_AND_SESSIONS §12):
// state is per-process memory, so a restart clears counters — acceptable
// for the single-instance deployment (a restart also drops the attacker's
// connection and Argon2id verification cost remains); no Redis we cannot
// justify at two users. Windows expire, so no account is ever permanently
// locked by unauthenticated failures.
type loginLimiter struct {
	mu      sync.Mutex
	window  time.Duration
	maxAcct int
	maxIP   int
	acct    map[string][]time.Time
	ip      map[string][]time.Time
	maxKeys int
}

func newLoginLimiter(window time.Duration, maxAcct, maxIP int) *loginLimiter {
	return &loginLimiter{
		window: window, maxAcct: maxAcct, maxIP: maxIP,
		acct: map[string][]time.Time{}, ip: map[string][]time.Time{},
		maxKeys: 10000,
	}
}

func prune(ts []time.Time, cutoff time.Time) []time.Time {
	out := ts[:0]
	for _, t := range ts {
		if t.After(cutoff) {
			out = append(out, t)
		}
	}
	return out
}

// blocked reports whether either key is at its limit, plus retry-after.
func (l *loginLimiter) blocked(loginKey, ipKey string, now time.Time) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	cutoff := now.Add(-l.window)
	if ts, ok := l.acct[loginKey]; ok {
		ts = prune(ts, cutoff)
		if len(ts) == 0 {
			delete(l.acct, loginKey)
		} else {
			l.acct[loginKey] = ts
			if len(ts) >= l.maxAcct {
				return true, ts[0].Add(l.window).Sub(now)
			}
		}
	}
	if ts, ok := l.ip[ipKey]; ok {
		ts = prune(ts, cutoff)
		if len(ts) == 0 {
			delete(l.ip, ipKey)
		} else {
			l.ip[ipKey] = ts
			if len(ts) >= l.maxIP {
				return true, ts[0].Add(l.window).Sub(now)
			}
		}
	}
	return false, 0
}

func (l *loginLimiter) recordFailure(loginKey, ipKey string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	cutoff := now.Add(-l.window)
	l.acct[loginKey] = append(prune(l.acct[loginKey], cutoff), now)
	if ipKey != "" {
		l.ip[ipKey] = append(prune(l.ip[ipKey], cutoff), now)
	}
	// Bound memory: when keys proliferate, drop expired buckets wholesale.
	if len(l.acct)+len(l.ip) > l.maxKeys {
		for k, ts := range l.acct {
			if len(prune(ts, cutoff)) == 0 {
				delete(l.acct, k)
			}
		}
		for k, ts := range l.ip {
			if len(prune(ts, cutoff)) == 0 {
				delete(l.ip, k)
			}
		}
	}
}

func (l *loginLimiter) recordSuccess(loginKey string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.acct, loginKey)
}
