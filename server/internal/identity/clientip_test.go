package identity

import (
	"net/http/httptest"
	"testing"
)

func TestClientIP(t *testing.T) {
	cases := []struct {
		name       string
		trustProxy bool
		remoteAddr string
		xff        string
		want       string
	}{
		{
			name:       "trusted proxy off ignores forwarded header",
			trustProxy: false,
			remoteAddr: "192.0.2.10:4321",
			xff:        "203.0.113.9, 198.51.100.7",
			want:       "192.0.2.10",
		},
		{
			name:       "trusted proxy uses rightmost entry",
			trustProxy: true,
			remoteAddr: "192.0.2.10:4321",
			xff:        "203.0.113.9, 198.51.100.7",
			want:       "198.51.100.7",
		},
		{
			name:       "trusted proxy ignores client-supplied leading entries",
			trustProxy: true,
			remoteAddr: "192.0.2.10:4321",
			xff:        "1.2.3.4, 203.0.113.9",
			want:       "203.0.113.9",
		},
		{
			name:       "trusted proxy handles whitespace and ipv6",
			trustProxy: true,
			remoteAddr: "192.0.2.10:4321",
			xff:        " 203.0.113.9 ,\t2001:db8::2 ",
			want:       "2001:db8::2",
		},
		{
			name:       "trusted proxy single entry",
			trustProxy: true,
			remoteAddr: "192.0.2.10:4321",
			xff:        "203.0.113.9",
			want:       "203.0.113.9",
		},
		{
			name:       "trusted proxy invalid rightmost falls back to peer",
			trustProxy: true,
			remoteAddr: "192.0.2.10:4321",
			xff:        "203.0.113.9, not-an-ip",
			want:       "192.0.2.10",
		},
		{
			name:       "trusted proxy empty header falls back to peer",
			trustProxy: true,
			remoteAddr: "192.0.2.10:4321",
			xff:        "   ",
			want:       "192.0.2.10",
		},
		{
			name:       "ipv6 peer falls back correctly",
			trustProxy: true,
			remoteAddr: "[2001:db8::10]:443",
			xff:        "",
			want:       "2001:db8::10",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			svc := &Service{cfg: Config{TrustProxy: tc.trustProxy}}
			req := httptest.NewRequest("GET", "/", nil)
			req.RemoteAddr = tc.remoteAddr
			if tc.xff != "" {
				req.Header.Set("X-Forwarded-For", tc.xff)
			}
			if got := svc.ClientIP(req); got != tc.want {
				t.Fatalf("ClientIP() = %q, want %q", got, tc.want)
			}
		})
	}
}
