import { describe, expect, it } from 'vitest';
import { buildPillarBubbleView, buildTreeForMonth, type ExpandedLine } from './budgetEngine';

/**
 * Regression: a root category with no budget rule but with an
 * expense transaction must show realized != 0 in the budget tree.
 *
 * User export snapshot:
 * - finance_categories: Comida { id: 1, convexId: "n571nf9y9089krfgwy1nz25wch8b2g3r" }
 * - finance_transactions: Test { categoryId: "n571nf9y9089krfgwy1nz25wch8b2g3r", kind: "expense", amount: 5, dayKey: "2026-07-23" }
 */
describe('buildTreeForMonth — local/Convex id matching regression', () => {
  it('matches a transaction whose categoryId is already a Convex id to a category whose normalized id is the same Convex id', () => {
    const categoryId = 'n571nf9y9089krfgwy1nz25wch8b2g3r';
    const accountId = 'n17d84yjh4erpzn5b8w3z8187h8b1p3g';
    const today = new Date('2026-07-23T12:00:00.000Z');
    const monthKey = '2026-07';
    const todayKey = '2026-07-23';

    const categories = [
      {
        id: categoryId,
        convexId: categoryId,
        name: 'Comida',
        parentIds: undefined,
        parentId: undefined,
        color: '#EF4444',
        icon: undefined,
      },
      {
        id: 'n57ff32ary1wq7f06070psnhxs8b195t',
        convexId: 'n57ff32ary1wq7f06070psnhxs8b195t',
        name: 'Nomina',
        parentIds: undefined,
        parentId: undefined,
        color: '#22C55E',
        icon: undefined,
      },
    ];

    const accounts = [
      {
        id: accountId,
        convexId: accountId,
        name: 'Prueba',
        type: 'checking',
      },
    ];

    const transactions: ExpandedLine[] = [
      {
        id: 'q572k2mzc00wt0c2nfv9q9cdz58b2whw',
        parentId: 'q572k2mzc00wt0c2nfv9q9cdz58b2whw',
        amount: 5,
        accountId,
        kind: 'expense',
        dayKey: '2026-07-23',
        occurredAt: new Date('2026-07-23T14:09:00.000Z').getTime(),
        isSplitChild: false,
        categoryId,
      },
    ];

    const tree = buildTreeForMonth(
      {
        rules: [],
        goals: [],
        allTransactions: transactions,
        accounts,
        categories,
        recurrings: [],
        sharedRules: [],
        sharedGoals: [],
        sharedCategories: [],
        sharedRecurring: [],
      },
      monthKey,
      today,
      todayKey,
    );

    const comidaNode = tree.byCategoryId[categoryId];
    expect(comidaNode).toBeDefined();
    expect(comidaNode!.name).toBe('Comida');
    expect(comidaNode!.realized).toBe(-5);
    expect(comidaNode!.actualRealized).toBe(-5);
    expect(tree.expenseCategoryIds).toContain(categoryId);
  });

  it('still matches when the category object uses a numeric local id with a convexId field', () => {
    const categoryId = 'n571nf9y9089krfgwy1nz25wch8b2g3r';
    const accountId = 'n17d84yjh4erpzn5b8w3z8187h8b1p3g';
    const today = new Date('2026-07-23T12:00:00.000Z');
    const monthKey = '2026-07';
    const todayKey = '2026-07-23';

    const categories = [
      {
        id: 1,
        convexId: categoryId,
        name: 'Comida',
        parentIds: undefined,
        parentId: undefined,
        color: '#EF4444',
        icon: undefined,
      },
    ];

    const accounts = [
      {
        id: 1,
        convexId: accountId,
        name: 'Prueba',
        type: 'checking',
      },
    ];

    const transactions: ExpandedLine[] = [
      {
        id: 'q572k2mzc00wt0c2nfv9q9cdz58b2whw',
        parentId: 'q572k2mzc00wt0c2nfv9q9cdz58b2whw',
        amount: 5,
        accountId,
        kind: 'expense',
        dayKey: '2026-07-23',
        occurredAt: new Date('2026-07-23T14:09:00.000Z').getTime(),
        isSplitChild: false,
        categoryId,
      },
    ];

    const tree = buildTreeForMonth(
      {
        rules: [],
        goals: [],
        allTransactions: transactions,
        accounts,
        categories,
        recurrings: [],
        sharedRules: [],
        sharedGoals: [],
        sharedCategories: [],
        sharedRecurring: [],
      },
      monthKey,
      today,
      todayKey,
    );

    const comidaNode = tree.byCategoryId[categoryId];
    expect(comidaNode).toBeDefined();
    expect(comidaNode!.realized).toBe(-5);
    expect(comidaNode!.actualRealized).toBe(-5);
    expect(tree.expenseCategoryIds).toContain(categoryId);
  });
});

describe('buildPillarBubbleView — loan recurring regression', () => {
  it('includes an unpaid loan installment in the expense pending total', () => {
    const categoryId = 'category-mortgage';
    const accountId = 'account-checking';
    const monthKey = '2026-07';

    const view = buildPillarBubbleView({
      monthKey,
      today: new Date('2026-07-10T12:00:00.000Z'),
      todayKey: '2026-07-10',
      rules: [
        {
          id: 'rule-mortgage',
          categoryId,
          pillar: 'expense',
          kind: 'fixed',
          amount: 210.92,
          frequency: 'monthly',
          createdAt: 1,
          isActive: true,
        },
      ],
      goals: [],
      transactions: [],
      accounts: [{ id: accountId, type: 'checking' }],
      categories: [{ id: categoryId, name: 'Hipoteca' }],
      recurrings: [
        {
          id: 'recurring-mortgage',
          categoryId,
          accountId,
          name: 'Hipoteca',
          amount: 210.92,
          kind: 'expense',
          frequency: 'monthly',
          dayOfMonth: 20,
          isActive: true,
          loanId: 'loan-mortgage',
        },
      ],
      sharedRules: [],
      sharedGoals: [],
      sharedCategories: [],
      sharedTransactions: [],
    });

    expect(view.totalsByPillar.expense.pending).toBe(-210.92);
    expect(view.rows.find((row) => row.categoryId === categoryId)?.pending).toBe(-210.92);
  });
});

describe('buildTreeForMonth — billing cycle pillar regression', () => {
  it('does not classify an income category as expense because of billing cycles', () => {
    const categoryId = 'category-payroll';
    const accountId = 'account-credit';
    const tree = buildTreeForMonth(
      {
        rules: [
          {
            id: 'rule-payroll',
            categoryId,
            pillar: 'income',
            kind: 'fixed',
            amount: 3176.26,
            frequency: 'monthly',
            createdAt: 1,
            isActive: true,
          },
        ],
        goals: [],
        allTransactions: [],
        accounts: [{ id: accountId, type: 'credit' }],
        categories: [{ id: categoryId, name: 'Nómina' }],
        recurrings: [
          {
            id: 'recurring-payroll',
            categoryId,
            accountId,
            kind: 'income',
            amount: 3176.26,
            frequency: 'monthly',
            dayOfMonth: 28,
            createdAt: 1,
            isActive: true,
          },
          {
            id: 'billing-cycle-payroll',
            categoryId,
            accountId,
            kind: 'billing_cycle',
            amount: 0,
            frequency: 'monthly',
            dayOfMonth: 0,
            createdAt: 1,
            isActive: true,
          },
        ],
        sharedRules: [],
        sharedGoals: [],
        sharedCategories: [],
        sharedRecurring: [],
      },
      '2026-08',
      new Date('2026-08-04T12:00:00.000Z'),
      '2026-08-04',
    );

    expect(tree.incomeCategoryIds).toContain(categoryId);
    expect(tree.expenseCategoryIds).not.toContain(categoryId);
  });
});

describe('buildTreeForMonth — multi-recurring planned reconciliation', () => {
  it('budgets a category for the sum of its monthly recurrings, not just the last recurring amount', () => {
    // Regression: a category with two loans has a budget rule that was
    // overwritten by the LAST loan created (107.33), but the scheduled
    // monthly spend is both loans (666.67 + 107.33 = 774). planned must
    // reflect the full recurring commitment so it matches realized/pending.
    const categoryId = 'category-tecnologia';
    const accountId = 'account-checking';
    const monthKey = '2026-08';

    const tree = buildTreeForMonth(
      {
        rules: [
          {
            id: 'rule-tecnologia',
            categoryId,
            pillar: 'expense',
            kind: 'fixed',
            amount: 107.33,
            frequency: 'monthly',
            createdAt: 1,
            isActive: true,
          },
        ],
        goals: [],
        allTransactions: [],
        accounts: [{ id: accountId, type: 'checking' }],
        categories: [{ id: categoryId, name: 'Tecnología' }],
        recurrings: [
          {
            id: 'recurring-macbook',
            categoryId,
            accountId,
            name: 'Macbook Pro',
            amount: 666.67,
            kind: 'expense',
            frequency: 'monthly',
            dayOfMonth: 2,
            isActive: true,
            loanId: 'loan-macbook',
          },
          {
            id: 'recurring-airpods',
            categoryId,
            accountId,
            name: 'Airpods Max 2',
            amount: 107.33,
            kind: 'expense',
            frequency: 'monthly',
            dayOfMonth: 13,
            isActive: true,
            loanId: 'loan-airpods',
          },
        ],
        sharedRules: [],
        sharedGoals: [],
        sharedCategories: [],
        sharedRecurring: [],
      },
      monthKey,
      new Date('2026-08-24T12:00:00.000Z'),
      '2026-08-24',
    );

    const node = tree.byCategoryId[categoryId];
    expect(node).toBeDefined();
    expect(node!.planned).toBe(-774);
    expect(node!.byPillar?.expense.planned).toBe(-774);
    // Both loans are unpaid this month, so pending puts realized at the same
    // 774 — i.e. P == R, which is exactly the under-plan bug being fixed.
    expect(node!.byPillar?.expense.realized).toBe(-774);
    expect(node!.realized).toBe(-774);
  });

  it('does not reduce a manual budget that already covers its recurrings', () => {
    const categoryId = 'category-manual';
    const accountId = 'account-checking';

    const tree = buildTreeForMonth(
      {
        rules: [
          {
            id: 'rule-manual',
            categoryId,
            pillar: 'expense',
            kind: 'fixed',
            amount: 500,
            frequency: 'monthly',
            createdAt: 1,
            isActive: true,
          },
        ],
        goals: [],
        allTransactions: [],
        accounts: [{ id: accountId, type: 'checking' }],
        categories: [{ id: categoryId, name: 'General' }],
        recurrings: [
          {
            id: 'recurring-1',
            categoryId,
            accountId,
            name: 'Cuota',
            amount: 100,
            kind: 'expense',
            frequency: 'monthly',
            dayOfMonth: 5,
            isActive: true,
          },
        ],
        sharedRules: [],
        sharedGoals: [],
        sharedCategories: [],
        sharedRecurring: [],
      },
      '2026-08',
      new Date('2026-08-24T12:00:00.000Z'),
      '2026-08-24',
    );

    const node = tree.byCategoryId[categoryId];
    expect(node!.planned).toBe(-500);
    expect(node!.byPillar?.expense.planned).toBe(-500);
  });
});
