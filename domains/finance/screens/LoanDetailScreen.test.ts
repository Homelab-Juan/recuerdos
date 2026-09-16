import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const LOAN_DETAIL = path.resolve(__dirname, "LoanDetailScreen.tsx");
const ES_I18N = path.resolve(__dirname, "../../../i18n/es.ts");
const EN_I18N = path.resolve(__dirname, "../../../i18n/en.ts");

describe("LoanDetailScreen UI contract (Stage 4 redesign)", () => {
  it("the top card is NOT wrapped in DataCardSection (no Card-in-a-Card)", () => {
    // DataCardSection renders a Card, and DataCard itself is a
    // Card. Wrapping a DataCard in a DataCardSection produced
    // a Card-in-a-Card visual. The new design uses the
    // DataCard standalone.
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    // The opening DataCardSection + DataCard inside it should
    // be gone. The DataCard should be at the top level (inside
    // <Screen> but NOT inside <DataCardSection>).
    expect(content).not.toMatch(/<DataCardSection>\s*\n\s*<DataCard/);
  });

  it("the top card surfaces useful information at the bottom of the progress bar", () => {
    // The progress bar is followed by an `amount` slot
    // (Capital pendiente — what the user still owes) and a
    // `hint` slot (Principal original — what they borrowed).
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    // The DataCard has progress= and amount={...} with the
    // remaining principal label.
    expect(content).toMatch(
      /amount=\{\{[\s\S]*?label:\s*t\('finance\.loan_remaining_principal'\)[\s\S]*?\}\}/,
    );
    // The hint mentions the original principal.
    expect(content).toContain("loan_original_principal");
    expect(content).toMatch(/hint=\{`\$\{t\('finance\.loan_original_principal'\)\}: /);
  });

  it("the lower grid has exactly 6 stat cards (not the 7 from the old design)", () => {
    // The user specified: cuota actual, interés, cuotas
    // restantes, total pagado, total pagado sin intereses,
    // intereses pagados.
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    // Count the StatCard usages in the lower grid (the
    // SummaryGrid component).
    const summaryGridStart = content.indexOf("function SummaryGrid(");
    const summaryGridEnd = content.indexOf(
      "function ActionButton(",
      summaryGridStart,
    );
    const grid = content.slice(summaryGridStart, summaryGridEnd);
    const cardCount = (grid.match(/<StatCard\b/g) ?? []).length;
    expect(cardCount).toBe(6);
  });

  it("the lower grid includes the 6 required stats", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    // Pull out the SummaryGrid body and check it references
    // each of the 6 i18n keys.
    const summaryGridStart = content.indexOf("function SummaryGrid(");
    const summaryGridEnd = content.indexOf(
      "function ActionButton(",
      summaryGridStart,
    );
    const grid = content.slice(summaryGridStart, summaryGridEnd);
    // cuota actual
    expect(grid).toContain("loan_current_installment");
    // interés
    expect(grid).toContain("loan_interest_rate");
    // cuotas restantes
    expect(grid).toContain("loan_installments_remaining");
    // total pagado
    expect(grid).toContain("loan_total_paid");
    // total pagado sin intereses (capital amortizado)
    expect(grid).toContain("loan_principal_paid");
    // intereses pagados
    expect(grid).toContain("loan_interest_paid");
  });

  it("Tramos de tipo is omitted for fixed loans", () => {
    // The Tramos de tipo section is only meaningful for
    // variable or mixed loans — a fixed loan has a single
    // rate period that duplicates the loan's initial rate,
    // which is noise. The new design omits the section when
    // rateType === 'fixed'.
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toMatch(
      /loan\.rateType\s*!==\s*['"]fixed['"]\s*\?\s*\([\s\S]*?LoanRatePeriodsList/,
    );
  });
});

describe("LoanDetailScreen XA2 renditions (FULL_UI_AUDIT_FINDINGS.md §6.11)", () => {
  it("desktop (wide && !singleColumn) uses a 55/45 two-column layout", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toContain("const isDesktop = wide && !singleColumn;");
    expect(content).toContain("width: '55%'");
    expect(content).toContain("width: '45%'");
  });

  it("mobile summary shows 3 stats in one row, progress, Editar and Ver detalle completo", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toMatch(/const isMobile = !wide && !singleColumn;/);
    expect(content).toContain("function LoanMobileSummary(");
    // ① 3 numbers in one row (Cant. prestada / Restante / Cuota actual)
    const statUsages = (content.match(/<MobileSummaryStat\b/g) ?? []).length;
    expect(statUsages).toBe(3);
    // ② progress + "N cuotas restantes" ③ Editar ④ Ver detalle completo
    expect(content).toContain("loan_remaining_count");
    expect(content).toContain("loan_view_full_detail");
    expect(content).toMatch(/<ActionButton\s+icon=\{<Pencil[\s\S]*?onPress=\{onEdit\}/);
  });

  it("not-found renders a Card with a primary Volver a Recurrentes button (EA2)", () => {
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toMatch(
      /loan_not_found_title[\s\S]*?variant="primary"/,
    );
    expect(content).toContain("loan_not_found_back");
    // The generic EmptyState is no longer used on this screen.
    expect(content).not.toContain("EmptyState");
  });

  it("i18n exposes loan_view_full_detail + loan_remaining_count in es + en", () => {
    const es = fs.readFileSync(ES_I18N, "utf-8");
    const en = fs.readFileSync(EN_I18N, "utf-8");
    for (const key of ["loan_view_full_detail", "loan_remaining_count"]) {
      expect(es).toContain(`${key}:`);
      expect(en).toContain(`${key}:`);
    }
  });
});

describe("LoanDetailScreen i18n keys (es + en)", () => {
  const requiredKeys = [
    "loan_installments_remaining",
    "loan_principal_paid",
    "loan_years_months",
    "loan_months_only",
  ];
  for (const locale of [["es", ES_I18N], ["en", EN_I18N]] as const) {
    it(`[${locale[0]}] exposes the new loan keys`, () => {
      const content = fs.readFileSync(locale[1], "utf-8");
      for (const key of requiredKeys) {
        expect(content).toContain(`${key}:`);
      }
    });
  }
});

describe("LoanDetailScreen progress + years/months", () => {
  it("the top card's progress prop sets showPercent: true", () => {
    // The user wanted the % payed rendered next to the
    // progress bar so the share is unambiguous.
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toMatch(
      /progress=\{\{[\s\S]*?showPercent:\s*true[\s\S]*?\}\}/,
    );
  });

  it("the lower grid renders installments_remaining via the formatYearsMonths helper", () => {
    // The stat card uses `formatYearsMonths(installmentsRemaining)`
    // so 83 months becomes "6y 11m" (or "83m" in non-i18n
    // translations). The raw month count `${installmentsRemaining}`
    // is no longer the displayed value.
    const content = fs.readFileSync(LOAN_DETAIL, "utf-8");
    expect(content).toContain("formatYearsMonths(installmentsRemaining)");
    // The old `${installmentsRemaining}` raw rendering is gone.
    expect(content).not.toMatch(/value=\{`\$\{installmentsRemaining\}`\}/);
  });

  it("formatYearsMonths converts 83 months to '83m | 6a 11m' (es) and '83m | 6y 11m' (en)", () => {
    // The i18n strings drive the format. Spanish uses "a"
    // (año) and English uses "y" (year). The leading
    // "{months}m" carries the precise count alongside the
    // rounded year+month form.
    const es = fs.readFileSync(ES_I18N, "utf-8");
    const en = fs.readFileSync(EN_I18N, "utf-8");
    expect(es).toMatch(
      /loan_years_months:\s*"\{months\}m \| \{years\}a \{remMonths\}m"/,
    );
    expect(en).toMatch(
      /loan_years_months:\s*"\{months\}m \| \{years\}y \{remMonths\}m"/,
    );
    // The < 12 months branch is just "Xm" (no year prefix).
    expect(es).toMatch(/loan_months_only:\s*"\{months\}m"/);
    expect(en).toMatch(/loan_months_only:\s*"\{months\}m"/);
  });
});
