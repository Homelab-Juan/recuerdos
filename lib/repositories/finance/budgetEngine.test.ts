import { describe, expect, it } from 'vitest';
import {
  buildPillarBubbleView,
  buildTreeForMonth,
  planMonthlyContribution,
  type ExpandedLine,
} from './budgetEngine';

const MONTH = '2026-08';
const TODAY = new Date('2026-08-15T12:00:00.000Z');

function treeData(overrides: Partial<Parameters<typeof buildTreeForMonth>[0]> = {}) {
  return {
    rules: [],
    goals: [],
    allTransactions: [],
    accounts: [{ id: 'account-1', type: 'checking' }],
    categories: [],
    recurrings: [],
    sharedRules: [],
    sharedGoals: [],
    sharedCategories: [],
    sharedRecurring: [],
    ...overrides,
  };
}

function bubbleData(
  overrides: Partial<Parameters<typeof buildPillarBubbleView>[0]> = {},
) {
  return {
    monthKey: MONTH,
    today: TODAY,
    todayKey: '2026-08-15',
    rules: [],
    goals: [],
    transactions: [],
    accounts: [{ id: 'account-1', type: 'checking' }],
    categories: [],
    recurrings: [],
    sharedRules: [],
    sharedGoals: [],
    sharedCategories: [],
    sharedTransactions: [],
    ...overrides,
  };
}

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

describe('planMonthlyContribution — pacing and status paths', () => {
  it('uses zero months left and the user pace when no deadline is supplied', () => {
    expect(planMonthlyContribution(
      { targetAmount: 1_000, startDayKey: '2026-01-01', userMonthlyPace: 125 },
      250,
      new Date('2026-03-15T12:00:00Z'),
    )).toMatchObject({ plannedMonthly: 125, monthsLeft: 0, remaining: 750, expectedByToday: 0 });
  });

  it('marks a no-deadline goal behind its user pace', () => {
    expect(planMonthlyContribution(
      { targetAmount: 1_000, startDayKey: '2026-01-01', userMonthlyPace: 200 },
      100,
      new Date('2026-04-15T12:00:00Z'),
    ).status).toBe('behind');
  });

  it('marks a no-deadline goal ahead when savings exceed pace', () => {
    expect(planMonthlyContribution(
      { targetAmount: 1_000, startDayKey: '2026-01-01', userMonthlyPace: 100 },
      400,
      new Date('2026-04-15T12:00:00Z'),
    ).status).toBe('ahead');
  });

  it('uses the remaining amount over the months left without a user pace', () => {
    expect(planMonthlyContribution(
      { targetAmount: 1_000, startDayKey: '2026-01-01', estimatedGoalDayKey: '2026-07-01' },
      400,
      new Date('2026-04-01T12:00:00Z'),
    )).toMatchObject({ plannedMonthly: 200, monthsLeft: 3, remaining: 600, expectedByToday: 500 });
  });

  it('clamps a completed goal to zero remaining and zero months left', () => {
    expect(planMonthlyContribution(
      { targetAmount: 500, startDayKey: '2026-01-01', estimatedGoalDayKey: '2026-03-01' },
      600,
      new Date('2026-04-01T12:00:00Z'),
    )).toMatchObject({ plannedMonthly: 0, monthsLeft: 0, remaining: 0, percentComplete: 120 });
  });
});

describe('buildTreeForMonth — rule and transaction edge paths', () => {
  it('plans a yearly rule only in its configured month', () => {
    const data = treeData({
      rules: [{ id: 'yearly', categoryId: 'cat', pillar: 'expense', kind: 'fixed', amount: 600, frequency: 'yearly', monthOfYear: 8, createdAt: 1, isActive: true }],
      categories: [{ id: 'cat', name: 'Insurance' }],
    });
    expect(buildTreeForMonth(data, MONTH, TODAY, '2026-08-15').byCategoryId.cat.planned).toBe(-600);
    expect(buildTreeForMonth(data, '2026-09', TODAY, '2026-08-15').byCategoryId.cat).toMatchObject({ planned: 0, realized: 0 });
  });

  it('lets a one-month rule override the regular rule for the same category and pillar', () => {
    const tree = buildTreeForMonth(treeData({
      rules: [
        { id: 'fixed', categoryId: 'cat', pillar: 'expense', kind: 'fixed', amount: 100, frequency: 'monthly', createdAt: 1, isActive: true },
        { id: 'override', categoryId: 'cat', pillar: 'expense', kind: 'one_month', amount: 250, monthKey: MONTH, createdAt: 1, isActive: true },
      ],
      categories: [{ id: 'cat', name: 'Travel' }],
    }), MONTH, TODAY, '2026-08-15');
    expect(tree.byCategoryId.cat.planned).toBe(-250);
  });

  it('excludes transfers, initial balances, and excluded transactions from realized totals', () => {
    const makeTx = (kind: ExpandedLine['kind'], amount: number, extra: Partial<ExpandedLine> = {}): ExpandedLine => ({ id: kind, parentId: kind, amount, accountId: 'account-1', kind, dayKey: '2026-08-10', occurredAt: 1, isSplitChild: false, categoryId: 'cat', ...extra });
    const tree = buildTreeForMonth(treeData({
      categories: [{ id: 'cat', name: 'Misc' }],
      allTransactions: [makeTx('expense', 10), makeTx('transfer', 50), makeTx('initial_balance', 100), makeTx('expense', 20, { id: 'excluded', excludeFromBudget: true })],
    }), MONTH, TODAY, '2026-08-15');
    expect(tree.byCategoryId.cat.actualRealized).toBe(-10);
  });

  it('includes future recurring amounts as pending and classifies their category', () => {
    const tree = buildTreeForMonth(treeData({
      categories: [{ id: 'cat', name: 'Rent' }],
      recurrings: [{ id: 'rent', categoryId: 'cat', accountId: 'account-1', kind: 'expense', amount: 800, frequency: 'monthly', dayOfMonth: 20, isActive: true }],
    }), MONTH, TODAY, '2026-08-15');
    expect(tree.byCategoryId.cat).toMatchObject({ realized: -800, actualRealized: 0 });
    expect(tree.expenseCategoryIds).toContain('cat');
  });
});

describe('buildPillarBubbleView — aggregation paths', () => {
  it('aggregates income and expense independently in totals', () => {
    const tx = (id: string, kind: 'income' | 'expense', amount: number): ExpandedLine => ({ id, parentId: id, amount, accountId: 'account-1', kind, dayKey: '2026-08-10', occurredAt: 1, isSplitChild: false, categoryId: id, pillar: kind });
    const view = buildPillarBubbleView(bubbleData({
      categories: [{ id: 'income-cat', name: 'Salary' }, { id: 'expense-cat', name: 'Food' }],
      rules: [
        { id: 'income-rule', categoryId: 'income-cat', pillar: 'income', kind: 'fixed', amount: 2_000, frequency: 'monthly', createdAt: 1, isActive: true },
        { id: 'expense-rule', categoryId: 'expense-cat', pillar: 'expense', kind: 'fixed', amount: 500, frequency: 'monthly', createdAt: 1, isActive: true },
      ],
      transactions: [tx('income-cat', 'income', 1_000), tx('expense-cat', 'expense', 100)],
    }));
    expect(view.totalsByPillar.income).toMatchObject({ planned: 2_000, realized: 1_000 });
    expect(view.totalsByPillar.expense).toMatchObject({ planned: 500, realized: -100 });
  });

  it('does not render an inactive shared rule', () => {
    const view = buildPillarBubbleView(bubbleData({
      sharedRules: [{ id: 'shared', categoryId: 'cat', pillar: 'expense', kind: 'fixed', amount: 50, frequency: 'monthly', createdAt: 1, isActive: false, userId: 'owner' }],
      categories: [{ id: 'cat', name: 'Shared' }],
    }));
    expect(view.rows).toHaveLength(0);
  });

  it('creates a savings container when savings rules produce a row', () => {
    const view = buildPillarBubbleView(bubbleData({
      rules: [{ id: 'save', categoryId: 'cat', pillar: 'savings', kind: 'fixed', amount: 75, frequency: 'monthly', createdAt: 1, isActive: true }],
      categories: [{ id: 'cat', name: 'Emergency fund' }],
    }));
    expect(view.rows[0]).toMatchObject({ id: '__container__::savings', pillar: 'savings', planned: 75, isContainer: true });
  });
});
