import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const HOOKS_DIR = path.resolve(__dirname);

describe("useBudgetFeatureFlag", () => {
  it("is exported from the hooks barrel", () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, "index.ts"), "utf-8");
    expect(content).toContain("useBudgetFeatureFlag");
  });

  it("persists under the documented key", () => {
    const content = fs.readFileSync(
      path.join(HOOKS_DIR, "useBudgetFeatureFlag.ts"),
      "utf-8",
    );
    expect(content).toContain("'finance:goal-engine:enabled'");
  });

  it("defaults to enabled", () => {
    const content = fs.readFileSync(
      path.join(HOOKS_DIR, "useBudgetFeatureFlag.ts"),
      "utf-8",
    );
    expect(content).toMatch(/stored\s*===\s*undefined\s*\?\s*true/);
  });
});

describe("usePillarBubbleView", () => {
  it("is exported from the hooks barrel", () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, "index.ts"), "utf-8");
    expect(content).toContain("usePillarBubbleView");
  });

  it("subscribes to the new engine query", () => {
    const content = fs.readFileSync(
      path.join(HOOKS_DIR, "usePillarBubbleView.ts"),
      "utf-8",
    );
    expect(content).toContain("finance/presupuestoEngine");
    expect(content).toContain("getPillarBubbleView");
  });

  it("exposes a groupRowsByPillar helper", () => {
    const content = fs.readFileSync(
      path.join(HOOKS_DIR, "usePillarBubbleView.ts"),
      "utf-8",
    );
    expect(content).toContain("groupRowsByPillar");
    expect(content).toContain("PILLARS");
  });
});
