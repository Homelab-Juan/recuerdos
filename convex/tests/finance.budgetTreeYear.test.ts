/// <reference types="vite/client" />

import { describe, expect, it } from "vitest";

import { enumerateMonths, shiftMonth } from "../finance/monthKeys";

describe("monthKeys helpers", () => {
  it("enumerateMonths returns 12 months for a year", () => {
    const months = enumerateMonths("2026-01", "2027-01");
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2026-01");
    expect(months[11]).toBe("2026-12");
  });

  it("enumerateMonths handles year boundaries", () => {
    const months = enumerateMonths("2025-11", "2026-02");
    expect(months).toEqual(["2025-11", "2025-12", "2026-01"]);
  });

  it("shiftMonth moves forward and backward across year boundaries", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-06", 6)).toBe("2026-12");
    expect(shiftMonth("2026-06", -6)).toBe("2025-12");
  });
});
