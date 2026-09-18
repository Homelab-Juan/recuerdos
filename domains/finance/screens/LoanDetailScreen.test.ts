import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const LOAN_DETAIL = path.resolve(__dirname, "LoanDetailScreen.tsx");
const ES_I18N = path.resolve(__dirname, "../../../i18n/es.ts");
const EN_I18N = path.resolve(__dirname, "../../../i18n/en.ts");

describe("LoanDetailScreen UI contract (rebuild finance 03-A: list + full ledger)", () => {
  it("the top card is NOT wrapped in DataCardSection (no Card-in-a-Card)", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).not.toMatch(/<DataCardSection>\s*\n\s*<DataCard/);
  });

  it("the top card surfaces the remaining principal under the progress bar", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toMatch(
      /amount=\{\{[\s\S]*?label:\s*t\('finance\.loan_remaining_principal'\)[\s\S]*?\}\}/,
    );
    expect(content).toContain("loan_original_principal");
    expect(content).toMatch(/hint=\{`\$\{t\('finance\.loan_original_principal'\)\}: /);
  });

  it("the lower grid has exactly 6 stat cards", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    const summaryGridStart = content.indexOf("function SummaryGrid(");
    const summaryGridEnd = content.indexOf("function ActionButton(", summaryGridStart);
    const grid = content.slice(summaryGridStart, summaryGridEnd);
    const cardCount = (grid.match(/<StatCard\b/g) ?? []).length;
    expect(cardCount).toBe(6);
  });

  it("the lower grid includes the 6 required stats", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    const summaryGridStart = content.indexOf("function SummaryGrid(");
    const summaryGridEnd = content.indexOf("function ActionButton(", summaryGridStart);
    const grid = content.slice(summaryGridStart, summaryGridEnd);
    expect(grid).toContain("loan_current_installment");
    expect(grid).toContain("loan_interest_rate");
    expect(grid).toContain("loan_installments_remaining");
    expect(grid).toContain("loan_total_paid");
    expect(grid).toContain("loan_principal_paid");
    expect(grid).toContain("loan_interest_paid");
  });

  it("Tramos de tipo is omitted for fixed loans", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toMatch(
      /loan\.rateType\s*!==\s*['"]fixed['"]\s*\?\s*\([\s\S]*?LoanRatePeriodsList/,
    );
  });

  it("desktop (wide && !singleColumn) uses a 55/45 full ledger (schedule + events + adjustments side by side)", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toContain("const isDesktop = wide && !singleColumn;");
    expect(content).toContain("width: '55%'");
    expect(content).toContain("width: '45%'");
    // The desktop right column renders the schedule, the amortization
    // events and the balance adjustment together (no gating).
    expect(content).toMatch(
      /<View style=\{\{ width: '45%' \}\}>[\s\S]*?\{schedule\}[\s\S]*?\{amortizationEvents\}[\s\S]*?\{balanceAdjustment\}[\s\S]*?<\/View>/,
    );
  });

  it("mobile shows the status hero + tabs (summary / schedule / adjustments) without a ver-detalle gate", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toMatch(/const isMobile = !wide && !singleColumn;/);
    expect(content).toContain("function LoanMobileSummary(");
    expect(content).toContain("SwipeableTabs");
    expect(content).toContain("t('finance.loan_tab_summary')");
    expect(content).toContain("t('finance.loan_tab_schedule')");
    expect(content).toContain("t('finance.loan_tab_adjustments')");
    expect(content).not.toContain("loan_view_full_detail");
  });

  it("not-found renders a Card with a primary Volver a préstamos button", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toMatch(
      /loan_not_found_title[\s\S]*?variant="primary"/,
    );
    expect(content).toContain("loan_not_found_back");
    expect(content).toContain("router.replace('/finance/loans')");
    expect(content).not.toContain("EmptyState");
  });

  it("i18n exposes the schedule + tab keys in es + en", () => {
    const es = fs.readFileSync(ES_I18N, "utf-8");
    const en = fs.readFileSync(EN_I18N, "utf-8");
    for (const key of [
      "loan_schedule",
      "loan_schedule_status_paid",
      "loan_schedule_status_upcoming",
      "loan_schedule_status_imported",
      "loan_tab_summary",
      "loan_tab_schedule",
      "loan_tab_adjustments",
    ]) {
      expect(es).toContain(`${key}:`);
      expect(en).toContain(`${key}:`);
    }
  });

  it("the top card's progress prop sets showPercent: true", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toMatch(
      /progress=\{\{[\s\S]*?showPercent:\s*true[\s\S]*?\}\}/,
    );
  });

  it("the lower grid renders installments_remaining via the formatYearsMonths helper", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toContain("formatYearsMonths(installmentsRemaining)");
    expect(content).not.toMatch(/value=\{`\$\{installmentsRemaining\}`\}/);
  });

  it("formatYearsMonths converts 83 months to '83m | 6a 11m' (es) and '83m | 6y 11m' (en)", () => {
    const es = fs.readFileSync(ES_I18N, "utf-8");
    const en = fs.readFileSync(EN_I18N, "utf-8");
    expect(es).toMatch(
      /loan_years_months:\s*"\{months\}m \| \{years\}a \{remMonths\}m"/,
    );
    expect(en).toMatch(
      /loan_years_months:\s*"\{months\}m \| \{years\}y \{remMonths\}m"/,
    );
    expect(es).toMatch(/loan_months_only:\s*"\{months\}m"/);
    expect(en).toMatch(/loan_months_only:\s*"\{months\}m"/);
  });
});
