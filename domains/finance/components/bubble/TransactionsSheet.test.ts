import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const SHEET = path.resolve(__dirname, "TransactionsSheet.tsx");
const ES_I18N = path.resolve(__dirname, "../../../../i18n/es.ts");
const EN_I18N = path.resolve(__dirname, "../../../../i18n/en.ts");

describe("TransactionsSheet XA2 renditions (proposal §7.6)", () => {
  it("desktop (wide && !singleColumn) widens the sheet to 640px", () => {
    const content = fs.readFileSync(SHEET, "utf-8");
    expect(content).toContain("const isDesktop = wide && !singleColumn;");
    expect(content).toContain("width={isDesktop ? 640 : undefined}");
  });

  it("mobile renders a compact planned/realized summary with Ver detalle completo", () => {
    const content = fs.readFileSync(SHEET, "utf-8");
    expect(content).toMatch(/const isMobile = !wide && !singleColumn;/);
    expect(content).toContain("transactions_count");
    expect(content).toContain("view_full_detail");
    expect(content).toContain("mobileSummary");
  });

  it("i18n exposes view_full_detail + transactions_count in es + en", () => {
    const es = fs.readFileSync(ES_I18N, "utf-8");
    const en = fs.readFileSync(EN_I18N, "utf-8");
    for (const key of ["view_full_detail", "transactions_count"]) {
      expect(es).toContain(`${key}:`);
      expect(en).toContain(`${key}:`);
    }
  });
});
