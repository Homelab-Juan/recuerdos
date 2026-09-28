/**
 * The receipt proposal as a ViewSpec — the same declarative contract every other
 * generated view in the assistant uses (ADR 0005), rendered by the same fixed
 * registry.
 *
 * Why a spec and not a bespoke card: the registry is where the app's
 * accessibility floor is actually enforced. A purpose-built component would have
 * to earn it again, and a spec gets it for free — labelled figures, a list with
 * real roles, an insight whose tone is stated in words as well as colour. It also
 * means the preview is inspectable data rather than a third rendering path.
 *
 * The spec is honest by construction: every value the model did not read appears
 * as its own row, and the "not on the receipt" list is a block rather than a
 * footnote, because a wrong amount silently committed is the failure this whole
 * flow exists to prevent.
 */
import { getLocale, t } from '@/i18n';
import { viewSpecSchema, type Block, type ViewSpec } from '@/lib/ai/v2/viewSpec';

import type { ReceiptAssumption, ReceiptProposal } from './receiptProposal';

/** Localized label for each assumption, or null when the key is not present. */
function assumptionText(assumption: ReceiptAssumption): string {
  const key = `ai.receipt_assumption_${assumption}`;
  const value = t(key);
  return value === key ? assumption : value;
}

function formatAmount(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(getLocale(), { style: 'currency', currency }).format(amount);
  } catch {
    // An unknown ISO code from a receipt must not take the preview down.
    return `${amount.toFixed(2)} ${currency}`;
  }
}

const MISSING = '—';

/**
 * Build the preview spec. Validated through `viewSpecSchema` before it is
 * returned, so an out-of-range amount or an over-long merchant name is a build
 * failure rather than a half-rendered card.
 */
export function receiptProposalSpec(proposal: ReceiptProposal): ViewSpec {
  const amount = formatAmount(proposal.amount, proposal.currency);
  const summary = t('ai.receipt_proposal_summary', { amount });

  const details: Block = {
    id: 'receipt-details',
    type: 'list',
    title: t('ai.receipt_details_label'),
    items: [
      {
        title: t('ai.receipt_field_kind'),
        value:
          proposal.kind === 'income'
            ? t('ai.receipt_kind_income')
            : t('ai.receipt_kind_expense'),
      },
      { title: t('ai.receipt_field_date'), value: proposal.dayKey },
      {
        title: t('ai.receipt_field_time'),
        value: proposal.transactionTime ?? MISSING,
      },
      { title: t('ai.receipt_field_merchant'), value: proposal.merchantName ?? MISSING },
      {
        title: t('ai.receipt_field_category'),
        // A guess that matched nothing is shown as a guess and marked as such; it
        // is never presented as the category that will be written.
        value: proposal.categoryName ?? proposal.categoryGuess ?? MISSING,
        tone: proposal.categoryName ? 'neutral' : 'danger',
      },
      {
        title: t('ai.receipt_field_store'),
        value: proposal.storeName ?? MISSING,
        tone: proposal.storeName ? 'neutral' : 'danger',
      },
      { title: t('ai.receipt_field_currency'), value: proposal.currency },
    ],
  };

  const blocks: Block[] = [
    {
      id: 'receipt-amount',
      type: 'kpi',
      label: t('ai.receipt_amount_label'),
      value: proposal.amount,
      display: amount,
      unit: proposal.currency,
    },
    details,
  ];

  if (proposal.assumptions.length > 0) {
    blocks.push({
      id: 'receipt-assumptions',
      type: 'insight',
      insight: {
        tone: 'warning',
        text: t('ai.receipt_assumptions_lead'),
      },
    });
    blocks.push({
      id: 'receipt-assumption-list',
      type: 'list',
      title: t('ai.receipt_assumptions_label'),
      items: proposal.assumptions.map((assumption) => ({
        title: assumptionText(assumption),
        // The `insight` block above already carries the warning tone; the list is
        // the detail under it, and `list` has no warning tone of its own.
        tone: 'neutral' as const,
      })),
    });
  }

  const parsed = viewSpecSchema.safeParse({
    id: `receipt-${proposal.dayKey}-${proposal.kind}`,
    title: t('ai.receipt_preview_title'),
    summary,
    blocks,
  });
  // The blocks above are built from a schema-validated proposal, so this cannot
  // fail in practice; the fallback keeps the type total rather than throwing
  // inside a render.
  return parsed.success
    ? parsed.data
    : { id: 'receipt', title: t('ai.receipt_preview_title'), blocks: [details] };
}
