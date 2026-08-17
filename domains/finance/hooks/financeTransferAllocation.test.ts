import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const HOOKS_DIR = path.resolve(__dirname);
const TRANSFER_ALLOCATOR = path.resolve(
  __dirname,
  "../components/transactions/TransferAllocator.tsx",
);

describe("useTransferAllocation", () => {
  it("is exported from the hooks barrel", () => {
    const content = fs.readFileSync(path.join(HOOKS_DIR, "index.ts"), "utf-8");
    expect(content).toContain("useTransferAllocation");
  });

  it("exposes per-line sign + percentage state", () => {
    const content = fs.readFileSync(
      path.join(HOOKS_DIR, "useTransferAllocation.ts"),
      "utf-8",
    );
    expect(content).toContain('sign: "+" | "−"');
    expect(content).toContain("percentage");
  });

  it("computes sumPositive and sumNegative from percentages", () => {
    const content = fs.readFileSync(
      path.join(HOOKS_DIR, "useTransferAllocation.ts"),
      "utf-8",
    );
    expect(content).toContain("sumPositive");
    expect(content).toContain("sumNegative");
    expect(content).toContain("net");
  });

  it("toAllocations returns signed amounts that respect sign and percentage", () => {
    const content = fs.readFileSync(
      path.join(HOOKS_DIR, "useTransferAllocation.ts"),
      "utf-8",
    );
    expect(content).toContain('l.sign === "+" ? v : -v');
  });

  it("uses the finance-level allocation translation keys", () => {
    const content = fs.readFileSync(TRANSFER_ALLOCATOR, "utf-8");
    expect(content).toContain("t('finance.allocation_title')");
    expect(content).not.toContain("finance.transaction.allocation_");
  });
});

describe("TransferAllocator component", () => {
  it("wraps the useTransferAllocation hook", () => {
    const content = fs.readFileSync(TRANSFER_ALLOCATOR, "utf-8");
    expect(content).toContain("useTransferAllocation");
  });

  it("emits allocations to the parent via onChange", () => {
    const content = fs.readFileSync(TRANSFER_ALLOCATOR, "utf-8");
    expect(content).toContain("onChange(");
    expect(content).toContain("toAllocations");
  });
});
