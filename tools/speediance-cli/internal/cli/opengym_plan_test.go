package cli

import "testing"

func TestSlugPlanName(t *testing.T) {
	if got := slugPlanName("  Push / Day (v2)  "); got != "Push-Day-v2" {
		t.Fatalf("slug wrong: %q", got)
	}
	if got := slugPlanName(""); got != "plan" {
		t.Fatalf("empty slug wrong: %q", got)
	}
	if got := slugPlanName("  "); got != "plan" {
		t.Fatalf("blank slug wrong: %q", got)
	}
}
