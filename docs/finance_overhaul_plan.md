# Finance Domain Overhaul Plan

**Status:** Planning (NOT STARTED)  
**Date:** May 4, 2026  
**Scope:** Full restructuring + Add Button Implementation + Backend Optimization

---

## Executive Summary

This plan restructures the finance domain to support:
1. **Navigation:** Cuentas as setup/onboarding flow; new Planificación screen for budgets and loans
2. **Add Buttons:** Implement add modals for accounts, categories, budget plans, and loans using reusable `SharedEditorModal`
3. **Backend:** Clean slate schema redesign with proper indexing, group scope support, and multi-user efficiency
4. **Onboarding:** Setup guard that blocks access to finance features until ≥1 account exists

**Why:** Finance domain has not shipped to production; clean redesign is low-risk and enables efficient multi-user scale.

---

## Current State Analysis

### Existing Structure

**Navigation:**
- `app/finance/index.tsx` → landing page
- `app/finance/cuentas.tsx` → accounts, categories, loans list (buttons not wired)
- `app/finance/movimientos.tsx` → transactions (working with add modal)
- `app/finance/presupuesto.tsx` → budgets/plans (buttons not wired)

**Backend:**
- `convex/finance/` → modular finance functions
- `convex/schema.ts` → validators using `trackerItems` for all finance types
- No group scope implemented
- Limited indexing (potential N+1 for multi-user queries)

**Reusable Popup Pattern (to reuse):**
- `SharedEditorModal` — complex forms with scrolling, keyboard aware, footer actions
- Used in: `FinanceTransactionEditorModal`, health domain's `EntryEditModal`
- Props: `visible`, `title`, `onClose`, `children`, `footer?`

### Existing Add Button Implementation Pattern

**From FinanceTransactionEditorModal** (`domains/finance/components/transactions/FinanceTransactionEditorModal.tsx`):
```typescript
// Form hook manages state
const form = useTransactionForm();

// Screen state for modal visibility
const [isModalOpen, setIsModalOpen] = useState(false);

// Button triggers modal
<Button onPress={() => { form.resetForm(); setIsModalOpen(true); }} />

// Modal wraps form
<FinanceTransactionEditorModal
  visible={isModalOpen}
  onClose={handleClose}
  form={form}
/>

// Form hook handles submission
onSubmit: async () => {
  const result = await createTransaction(form.data);
  if (result.ok) setIsModalOpen(false);
}
```

**This pattern will be replicated for:** accounts, categories, plans, loans

---

## Detailed Plan

### Phase 1: Backend Schema & API Redesign (Foundation)

#### 1.1 Audit Existing Finance Backend

**Current State:**
- Review [convex/schema.ts](convex/schema.ts) — understand existing `trackerItems` + finance validators
- Review [convex/finance/index.ts](convex/finance/index.ts) — existing mutations and queries
- Review [convex/finance/accounts.ts](convex/finance/accounts.ts), [categories.ts](convex/finance/categories.ts), [plans.ts](convex/finance/plans.ts), [loans.ts](convex/finance/loans.ts) — existing logic

**Deliverable:**
- Document current schema limitations:
  - No proper indexing for `(userId, groupId)` lookups
  - No group scope enforcement in mutations
  - Potential N+1 queries for account/category/plan lists
  - No soft-delete patterns across finance entities

#### 1.2 Design New Finance Schema

**New Tables & Indexes:**

```
Finance Accounts:
├─ accountId (primary)
├─ userId (indexed)
├─ groupId (indexed, nullable for personal)
├─ name
├─ type: "bank" | "cash" | "virtual" | "saving"
├─ currency: "EUR" (default)
├─ initialBalance
├─ currentBalance (cached, computed from transactions)
├─ isDeleted: boolean (soft delete)
├─ createdAt, updatedAt
└─ Indexes: (userId, isDeleted), (groupId, isDeleted), (userId, type)

Finance Categories:
├─ categoryId (primary)
├─ userId (indexed)
├─ groupId (indexed, nullable)
├─ name
├─ type: "income" | "expense" | "saving" | "loan"
├─ parentId (nullable, for subcategories)
├─ color (optional)
├─ icon (optional)
├─ isDeleted: boolean
├─ createdAt, updatedAt
└─ Indexes: (userId, isDeleted), (groupId, isDeleted), (userId, type), (parentId)

Finance Plans (Budgets):
├─ planId (primary)
├─ userId (indexed)
├─ groupId (indexed, nullable)
├─ categoryId (indexed, MUST exist)
├─ amount (monthly/yearly target)
├─ frequency: "monthly" | "yearly" | "custom"
├─ startDate (YYYY-MM-DD)
├─ endDate (optional)
├─ type: "budget" | "saving_goal" | "loan_plan"
├─ proration (how to handle partial months)
├─ isDeleted: boolean
├─ createdAt, updatedAt
└─ Indexes: (userId, isDeleted), (groupId, isDeleted), (userId, categoryId), (userId, startDate)

Finance Loans:
├─ loanId (primary)
├─ userId (indexed)
├─ groupId (indexed, nullable)
├─ name
├─ principal (original amount)
├─ interestRate (%)
├─ termMonths (duration)
├─ startDate (YYYY-MM-DD)
├─ monthlyPayment (computed)
├─ type: "external" | "internal" (internal = between group members)
├─ counterpartyId (if internal, who it's with)
├─ isDeleted: boolean
├─ createdAt, updatedAt
└─ Indexes: (userId, isDeleted), (groupId, isDeleted), (userId, startDate)
```

**Group Scope Rules:**
- `groupId: null` = personal (only owner can access)
- `groupId: <valid-id>` = group (all members can access/read, mutations authorized by group membership)
- Server-side enforcement: all queries filter by `(userId, groupId)` or `(groupId)` based on scope
- Mutations require `groupId` parameter (defaults to `null` for personal)

**Soft Delete Pattern:**
- All finance entities have `isDeleted: boolean` flag
- Queries always filter `isDeleted = false`
- No cascading deletes; raise error if:
  - Deleting account with transactions
  - Deleting category with plans/transactions
  - Deleting plan with transactions

#### 1.3 Implement Backend Mutations & Queries

**File Changes:** `convex/finance/index.ts`

**New Mutations (with group scope):**

```typescript
// Accounts
export const createAccount = mutation(
  defineAccountInput()
    .field("name", v.string())
    .field("type", v.union(v.literal("bank"), v.literal("cash"), v.literal("virtual"), v.literal("saving")))
    .field("currency", v.optional(v.string()))
    .field("initialBalance", v.number())
    .field("groupId", v.optional(v.id("groups"))),
  async (ctx, args) => {
    const userId = await getUserId(ctx);
    if (args.groupId) validateGroupMembership(ctx, userId, args.groupId);
    return await ctx.db.insert("financeAccounts", {
      userId,
      groupId: args.groupId ?? null,
      name: args.name,
      type: args.type,
      currency: args.currency ?? "EUR",
      initialBalance: args.initialBalance,
      currentBalance: args.initialBalance,
      isDeleted: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
);

export const updateAccount = mutation(
  defineAccountInput()
    .field("accountId", v.id("financeAccounts"))
    .field("name", v.string())
    .field("type", v.union(v.literal("bank"), v.literal("cash"), v.literal("virtual"), v.literal("saving")))
    .field("groupId", v.optional(v.id("groups"))),
  async (ctx, args) => {
    const userId = await getUserId(ctx);
    const account = await ctx.db.get(args.accountId);
    if (!account || account.userId !== userId) throw new Error("Unauthorized");
    return await ctx.db.patch(args.accountId, {
      name: args.name,
      type: args.type,
      updatedAt: Date.now(),
    });
  }
);

export const deleteAccount = mutation(
  { accountId: v.id("financeAccounts") },
  async (ctx, args) => {
    const userId = await getUserId(ctx);
    const account = await ctx.db.get(args.accountId);
    if (!account || account.userId !== userId) throw new Error("Unauthorized");
    
    // Check for transactions
    const txCount = await ctx.db
      .query("financeTransactions")
      .withIndex("by_accountId", (q) => q.eq("accountId", args.accountId))
      .count();
    if (txCount > 0) throw new Error("Cannot delete account with transactions");
    
    return await ctx.db.patch(args.accountId, { isDeleted: true, updatedAt: Date.now() });
  }
);

// Categories
export const createCategory = mutation(
  { name: v.string(), type: v.union(...), parentId: v.optional(v.id("financeCategories")), groupId: v.optional(v.id("groups")) },
  async (ctx, args) => {
    const userId = await getUserId(ctx);
    if (args.groupId) validateGroupMembership(ctx, userId, args.groupId);
    return await ctx.db.insert("financeCategories", {
      userId,
      groupId: args.groupId ?? null,
      name: args.name,
      type: args.type,
      parentId: args.parentId ?? null,
      isDeleted: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
);

// Plans (Budgets)
export const createPlan = mutation(
  { categoryId: v.id("financeCategories"), amount: v.number(), frequency: v.string(), startDate: v.string(), groupId: v.optional(v.id("groups")) },
  async (ctx, args) => {
    const userId = await getUserId(ctx);
    const category = await ctx.db.get(args.categoryId);
    if (!category || (category.userId !== userId && category.groupId !== args.groupId)) throw new Error("Unauthorized");
    
    return await ctx.db.insert("financePlans", {
      userId,
      groupId: args.groupId ?? null,
      categoryId: args.categoryId,
      amount: args.amount,
      frequency: args.frequency,
      startDate: args.startDate,
      endDate: null,
      type: "budget",
      isDeleted: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
);

// Loans
export const createLoan = mutation(
  { name: v.string(), principal: v.number(), interestRate: v.number(), termMonths: v.number(), startDate: v.string(), groupId: v.optional(v.id("groups")) },
  async (ctx, args) => {
    const userId = await getUserId(ctx);
    if (args.groupId) validateGroupMembership(ctx, userId, args.groupId);
    
    const monthlyPayment = calculateMonthlyPayment(args.principal, args.interestRate, args.termMonths);
    
    return await ctx.db.insert("financeLoans", {
      userId,
      groupId: args.groupId ?? null,
      name: args.name,
      principal: args.principal,
      interestRate: args.interestRate,
      termMonths: args.termMonths,
      startDate: args.startDate,
      monthlyPayment,
      type: "external",
      counterpartyId: null,
      isDeleted: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
);
```

**New Queries (optimized with indexes):**

```typescript
export const listAccountsForUser = query(
  { groupId: v.optional(v.id("groups")) },
  async (ctx, args) => {
    const userId = await getUserId(ctx);
    return await ctx.db
      .query("financeAccounts")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
      .collect();
  }
);

export const listPlansForMonth = query(
  { monthKey: v.string(), groupId: v.optional(v.id("groups")) },
  async (ctx, args) => {
    const userId = await getUserId(ctx);
    return await ctx.db
      .query("financePlans")
      .withIndex("by_userId_startDate", (q) => q.eq("userId", userId).gte("startDate", monthStart).lte("startDate", monthEnd))
      .collect();
  }
);

export const listLoansForUser = query(
  { groupId: v.optional(v.id("groups")) },
  async (ctx, args) => {
    const userId = await getUserId(ctx);
    return await ctx.db
      .query("financeLoans")
      .withIndex("by_userId_isDeleted", (q) => q.eq("userId", userId).eq("isDeleted", false))
      .collect();
  }
);
```

**Key Features:**
- All mutations include group scope parameter
- All queries filter by `(userId, isDeleted)` using indexes
- Authorization enforced server-side
- Soft deletes (no actual removal)
- Bounded collection counts to prevent N+1

---

### Phase 2: Frontend Navigation Restructure

#### 2.1 Create Planificación Screen

**File:** `domains/finance/screens/PlanificacionScreen.tsx`

**Responsibilities:**
- Display budget plans grouped by category
- Display loan payments
- Show "Add Budget Plan" + "Add Loan" buttons
- Reuse progress bar components from PresupuestoScreen
- Use `SharedEditorModal` for add/edit forms

**Structure:**
```typescript
export function PlanificacionScreen() {
  const { isLoading, categoryBudgets, loanPayments } = useFinancePlanningData();
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [showLoanModal, setShowLoanModal] = useState(false);
  const planForm = usePlanForm();
  const loanForm = useLoanForm();

  return (
    <Screen>
      {/* Categories & Budget Plans Section */}
      <SectionHeader title="Categorías" onAddPress={() => setShowPlanModal(true)} />
      {categoryBudgets.map(row => <CategoryBudgetRow key={row.categoryId} row={row} />)}

      {/* Loans Section */}
      <SectionHeader title="Préstamos" onAddPress={() => setShowLoanModal(true)} />
      {loanPayments.map(loan => <LoanRow key={loan.loanId} loan={loan} />)}

      {/* Modals */}
      <PlanFormModal visible={showPlanModal} onClose={() => setShowPlanModal(false)} form={planForm} />
      <LoanFormModal visible={showLoanModal} onClose={() => setShowLoanModal(false)} form={loanForm} />
    </Screen>
  );
}
```

#### 2.2 Restructure Cuentas as Setup Screen

**File:** `domains/finance/screens/CuentasScreen.tsx` (modified)

**Changes:**
- Remove loans section (moved to Planificación)
- Rename section: "Mis Cuentas" → "Configuración de Cuentas"
- Keep accounts + categories
- Focus on setup/management rather than planning
- Add "Add Account" button wired to `AccountFormModal`
- Add "Add Category" button wired to `CategoryFormModal`

**New Structure:**
```typescript
export function CuentasScreen() {
  const { isLoading, accounts, categories } = useFinanceAccountsData();
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const accountForm = useAccountForm();
  const categoryForm = useCategoryForm();

  return (
    <Screen>
      {/* Accounts Section */}
      <SectionHeader title="Cuentas" onAddPress={() => setShowAccountModal(true)} />
      {accounts.map(account => <AccountRow key={account.accountId} account={account} />)}

      {/* Categories Section */}
      <SectionHeader title="Categorías" onAddPress={() => setShowCategoryModal(true)} />
      {categories.map(cat => <CategoryChip key={cat.categoryId} category={cat} />)}

      {/* Modals */}
      <AccountFormModal visible={showAccountModal} onClose={() => setShowAccountModal(false)} form={accountForm} />
      <CategoryFormModal visible={showCategoryModal} onClose={() => setShowCategoryModal(false)} form={categoryForm} />
    </Screen>
  );
}
```

#### 2.3 Update Finance Navigation

**File:** `app/finance/_layout.tsx`

**Changes:**
- Add new route: `app/finance/planificacion.tsx` → Planificación screen
- Conditionally show Cuentas as initial onboarding vs. regular tab
- Update tab navigator structure:

**Before:**
```
Finance Tab:
├─ index (landing)
├─ cuentas (list)
├─ movimientos (transactions)
└─ presupuesto (budgets)
```

**After:**
```
Finance Navigation:
├─ Setup Gate (if no accounts: show Cuentas, disable others)
└─ Main Tabs:
   ├─ index (dashboard/panel)
   ├─ movimientos (transactions)
   ├─ planificacion (budgets + loans)
   └─ cuentas (setup, accessible from Panel bottom or settings)
```

**Implementation:**
```typescript
export default function FinanceLayout() {
  const { hasAccounts } = useFinanceSetupStatus();

  if (!hasAccounts) {
    return <CuentasScreen setupMode={true} />;
  }

  return (
    <Stack.Navigator>
      <Stack.Screen name="index" component={FinanceDashboard} />
      <Stack.Screen name="movimientos" component={MovimientosScreen} />
      <Stack.Screen name="planificacion" component={PlanificacionScreen} />
      <Stack.Screen name="cuentas" component={CuentasScreen} options={{ presentation: 'modal' }} />
    </Stack.Navigator>
  );
}
```

---

### Phase 3: Form Modals & Hooks

#### 3.1 Create Form Hooks

All form hooks follow the same pattern as `useTransactionForm`.

**File:** `domains/finance/hooks/useAccountForm.ts`

```typescript
export function useAccountForm() {
  const [name, setName] = useState('');
  const [type, setType] = useState<'bank' | 'cash' | 'virtual' | 'saving'>('bank');
  const [currency, setCurrency] = useState('EUR');
  const [initialBalance, setInitialBalance] = useState('');
  const [groupId, setGroupId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const createAccountMutation = useMutation(api.finance.createAccount);

  const handleSubmit = async () => {
    setIsSubmitting(true);
    setError(null);
    try {
      const balance = parseFloat(initialBalance) || 0;
      await createAccountMutation({
        name,
        type,
        currency,
        initialBalance: balance,
        groupId: groupId ? groupId : undefined,
      });
      resetForm();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = () => {
    setName('');
    setType('bank');
    setCurrency('EUR');
    setInitialBalance('');
    setGroupId(null);
    setError(null);
  };

  return { name, setName, type, setType, currency, setCurrency, initialBalance, setInitialBalance, groupId, setGroupId, error, isSubmitting, handleSubmit, resetForm };
}
```

**File:** `domains/finance/hooks/useCategoryForm.ts`

```typescript
export function useCategoryForm() {
  const [name, setName] = useState('');
  const [type, setType] = useState<'income' | 'expense' | 'saving' | 'loan'>('expense');
  const [parentId, setParentId] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const createCategoryMutation = useMutation(api.finance.createCategory);

  const handleSubmit = async () => {
    setIsSubmitting(true);
    setError(null);
    try {
      await createCategoryMutation({
        name,
        type,
        parentId: parentId ? parentId : undefined,
        groupId: groupId ? groupId : undefined,
      });
      resetForm();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = () => {
    setName('');
    setType('expense');
    setParentId(null);
    setGroupId(null);
    setError(null);
  };

  return { name, setName, type, setType, parentId, setParentId, groupId, setGroupId, error, isSubmitting, handleSubmit, resetForm };
}
```

**File:** `domains/finance/hooks/usePlanForm.ts`

```typescript
export function usePlanForm() {
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [frequency, setFrequency] = useState<'monthly' | 'yearly'>('monthly');
  const [startDate, setStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const createPlanMutation = useMutation(api.finance.createPlan);

  const handleSubmit = async () => {
    if (!categoryId) {
      setError('Category required');
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await createPlanMutation({
        categoryId,
        amount: parseFloat(amount) || 0,
        frequency,
        startDate,
        groupId: groupId ? groupId : undefined,
      });
      resetForm();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = () => {
    setCategoryId(null);
    setAmount('');
    setFrequency('monthly');
    setStartDate(new Date().toISOString().split('T')[0]);
    setGroupId(null);
    setError(null);
  };

  return { categoryId, setCategoryId, amount, setAmount, frequency, setFrequency, startDate, setStartDate, groupId, setGroupId, error, isSubmitting, handleSubmit, resetForm };
}
```

**File:** `domains/finance/hooks/useLoanForm.ts`

```typescript
export function useLoanForm() {
  const [name, setName] = useState('');
  const [principal, setPrincipal] = useState('');
  const [interestRate, setInterestRate] = useState('');
  const [termMonths, setTermMonths] = useState('');
  const [startDate, setStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const createLoanMutation = useMutation(api.finance.createLoan);

  const handleSubmit = async () => {
    setIsSubmitting(true);
    setError(null);
    try {
      await createLoanMutation({
        name,
        principal: parseFloat(principal) || 0,
        interestRate: parseFloat(interestRate) || 0,
        termMonths: parseInt(termMonths) || 0,
        startDate,
        groupId: groupId ? groupId : undefined,
      });
      resetForm();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = () => {
    setName('');
    setPrincipal('');
    setInterestRate('');
    setTermMonths('');
    setStartDate(new Date().toISOString().split('T')[0]);
    setGroupId(null);
    setError(null);
  };

  return { name, setName, principal, setPrincipal, interestRate, setInterestRate, termMonths, setTermMonths, startDate, setStartDate, groupId, setGroupId, error, isSubmitting, handleSubmit, resetForm };
}
```

**Export all from:** `domains/finance/hooks/index.ts`

#### 3.2 Create Form Modal Components

All modals use `SharedEditorModal` pattern.

**File:** `domains/finance/components/forms/AccountFormModal.tsx`

```typescript
import { SharedEditorModal, TextInput, Picker, FinanceAmountField } from '@/ui/components';
import { useAccountForm } from '../../hooks';

export function AccountFormModal({ visible, onClose, form }: { visible: boolean; onClose: () => void; form: ReturnType<typeof useAccountForm> }) {
  return (
    <SharedEditorModal
      visible={visible}
      title="Agregar Cuenta"
      onClose={() => {
        onClose();
        form.resetForm();
      }}
      footer={
        <Button
          label="Crear"
          onPress={form.handleSubmit}
          disabled={form.isSubmitting || !form.name}
          loading={form.isSubmitting}
        />
      }
    >
      <TextInput
        label="Nombre de Cuenta"
        value={form.name}
        onChangeText={form.setName}
        placeholder="Ej. Banco Principal"
      />
      <Picker
        label="Tipo"
        selectedValue={form.type}
        onValueChange={form.setType}
        items={[
          { label: 'Banco', value: 'bank' },
          { label: 'Efectivo', value: 'cash' },
          { label: 'Virtual', value: 'virtual' },
          { label: 'Ahorro', value: 'saving' },
        ]}
      />
      <FinanceAmountField
        label="Balance Inicial"
        value={form.initialBalance}
        onChangeText={form.setInitialBalance}
      />
      <Picker
        label="Alcance"
        selectedValue={form.groupId ?? 'personal'}
        onValueChange={(val) => form.setGroupId(val === 'personal' ? null : val)}
        items={[
          { label: 'Personal', value: 'personal' },
          { label: 'Grupo', value: 'group-id-here' },
        ]}
      />
      {form.error && <ErrorText>{form.error}</ErrorText>}
    </SharedEditorModal>
  );
}
```

**File:** `domains/finance/components/forms/CategoryFormModal.tsx`

```typescript
// Similar pattern: SharedEditorModal wrapping TextInput + Picker
// Fields: name, type (expense/income/saving/loan), parentId (optional)
```

**File:** `domains/finance/components/forms/PlanFormModal.tsx`

```typescript
// SharedEditorModal with:
// - CategoryPicker (dropdown of existing categories)
// - FinanceAmountField (monthly budget)
// - FrequencyPicker (monthly/yearly)
// - DatePicker (start date)
// - GroupScope selector
```

**File:** `domains/finance/components/forms/LoanFormModal.tsx`

```typescript
// SharedEditorModal with:
// - TextInput (loan name)
// - FinanceAmountField (principal)
// - PercentageField (interest rate)
// - MonthsField (term)
// - DatePicker (start date)
// - GroupScope selector
```

**Export all from:** `domains/finance/components/forms/index.ts`

#### 3.3 Create Onboarding Guard Hook

**File:** `domains/finance/hooks/useFinanceSetupStatus.ts`

```typescript
export function useFinanceSetupStatus() {
  const accounts = useCachedQuery(api.finance.listAccountsForUser, {});
  
  return {
    isLoading: accounts.isLoading,
    hasAccounts: (accounts.data ?? []).length > 0,
    accountCount: (accounts.data ?? []).length,
  };
}
```

---

### Phase 4: Integration & Wiring

#### 4.1 Wire Add Buttons to Modals

**In CuentasScreen:**
```typescript
const [showAccountModal, setShowAccountModal] = useState(false);
const [showCategoryModal, setShowCategoryModal] = useState(false);
const accountForm = useAccountForm();
const categoryForm = useCategoryForm();

// Button onClick handlers
<Button onPress={() => { accountForm.resetForm(); setShowAccountModal(true); }} label="+ Agregar Cuenta" />
<Button onPress={() => { categoryForm.resetForm(); setShowCategoryModal(true); }} label="+ Agregar Categoría" />

// Modal rendering
<AccountFormModal visible={showAccountModal} onClose={() => setShowAccountModal(false)} form={accountForm} />
<CategoryFormModal visible={showCategoryModal} onClose={() => setShowCategoryModal(false)} form={categoryForm} />
```

**In PlanificacionScreen:**
```typescript
const [showPlanModal, setShowPlanModal] = useState(false);
const [showLoanModal, setShowLoanModal] = useState(false);
const planForm = usePlanForm();
const loanForm = useLoanForm();

// Button handlers
<Button onPress={() => { planForm.resetForm(); setShowPlanModal(true); }} label="+ Agregar Plan" />
<Button onPress={() => { loanForm.resetForm(); setShowLoanModal(true); }} label="+ Agregar Préstamo" />

// Modal rendering
<PlanFormModal visible={showPlanModal} onClose={() => setShowPlanModal(false)} form={planForm} />
<LoanFormModal visible={showLoanModal} onClose={() => setShowLoanModal(false)} form={loanForm} />
```

#### 4.2 Implement Onboarding Guard

**File:** `app/finance/_layout.tsx`

```typescript
export default function FinanceLayout() {
  const { isLoading, hasAccounts } = useFinanceSetupStatus();

  if (isLoading) {
    return <LoadingScreen />;
  }

  if (!hasAccounts) {
    // Show only Cuentas (setup mode)
    return <CuentasScreen setupMode={true} />;
  }

  // Show full finance navigation
  return (
    <Stack.Navigator>
      <Stack.Screen name="index" component={FinanceDashboard} />
      <Stack.Screen name="movimientos" component={MovimientosScreen} />
      <Stack.Screen name="planificacion" component={PlanificacionScreen} />
      <Stack.Screen name="cuentas" component={CuentasScreen} options={{ presentation: 'modal', title: 'Configuración' }} />
    </Stack.Navigator>
  );
}
```

---

### Phase 5: Testing & Verification

#### 5.1 Backend Verification

**Checklist:**
- [ ] All mutations accept `groupId` parameter (null for personal, valid ID for group)
- [ ] All queries filter by `(userId, isDeleted=false)` using indexes
- [ ] Mutations enforce ownership: user A cannot modify user B's account
- [ ] Mutations enforce group membership: only group members can modify group items
- [ ] Queries return empty array if unauthorized
- [ ] Soft deletes work: deleted items return `isDeleted=true`, queries exclude them
- [ ] Foreign key validation: cannot delete category with plan, cannot delete account with transaction
- [ ] Load test: create 500+ accounts per user, list query returns in <200ms
- [ ] Index verification: `db.query().withIndex()` is used for all list queries

**Test Commands:**
```typescript
// Personal account creation
const accId = await createAccount({ name: "Bank", type: "bank", initialBalance: 1000 });

// Group account (requires groupId + membership validation)
const groupAccId = await createAccount({ name: "Shared", type: "virtual", initialBalance: 500, groupId: "group-123" });

// Unauthorized access attempt
const account = await getAccount(otherUserAccId); // Should throw or return null
```

#### 5.2 Frontend Verification

**Checklist:**
- [ ] Finance starts with no accounts → CuentasScreen shown, other tabs disabled
- [ ] "Add Account" button opens AccountFormModal
- [ ] AccountFormModal displays fields: name, type, currency, initialBalance, groupScope
- [ ] Form submit calls `createAccount` mutation with correct params
- [ ] On success: modal closes, form resets, list updates
- [ ] On error: error message displayed in modal, modal stays open
- [ ] After first account created: navigation switches to full tabs
- [ ] "Add Category" button opens CategoryFormModal
- [ ] "Add Plan" button opens PlanFormModal (only if categories exist)
- [ ] "Add Loan" button opens LoanFormModal
- [ ] All modals use `SharedEditorModal` pattern
- [ ] Scope selector visible in all modals, defaults to "Personal"
- [ ] Group selector works: account created with `groupId` when "Group" selected
- [ ] Navigation: Cuentas accessible from bottom of dashboard (settings icon)

**Manual Test Flow:**
1. Launch app → Finance starts → CuentasScreen (setup mode)
2. Tap "+ Agregar Cuenta" → AccountFormModal opens
3. Fill form: name="Banco Principal", type="bank", balance="5000"
4. Tap "Crear" → loading spinner → closes → Cuentas list shows new account
5. Tap "+ Agregar Categoría" → CategoryFormModal opens
6. Fill: name="Comida", type="expense"
7. Tap "Crear" → closes → categories list shows new category
8. Tabs now enabled → switch to Planificación
9. Tap "+ Agregar Plan" → PlanFormModal opens
10. Fill: select category="Comida", amount="200", frequency="monthly", startDate=today
11. Tap "Crear" → success → shows in budget list
12. Tap "+ Agregar Préstamo" → LoanFormModal opens
13. Fill: name="Car Loan", principal="10000", rate="5", term="60", startDate=today
14. Tap "Crear" → success → shows in loans list

#### 5.3 Performance Verification

**Load Test Scenarios:**
1. **Single user, 500 accounts:** List query latency < 200ms, not N+1
2. **Group with 20 members, 100 shared accounts:** List query returns correct scope, latency < 300ms
3. **User with 50 plans across categories:** Dashboard query returns grouped data, < 250ms
4. **User with 20 loans:** Loan list renders within 500ms

**Metrics to Monitor:**
- Query count (should be 1 per list, not N+1)
- Index utilization (verify `withIndex()` is being used)
- Network payload size (return only needed fields)

---

## File Structure Summary

### New Files (Create)
```
domains/finance/
├─ screens/
│  ├─ PlanificacionScreen.tsx (NEW)
│  └─ CuentasScreen.tsx (MODIFY)
├─ components/
│  └─ forms/
│     ├─ AccountFormModal.tsx (NEW)
│     ├─ CategoryFormModal.tsx (NEW)
│     ├─ PlanFormModal.tsx (NEW)
│     ├─ LoanFormModal.tsx (NEW)
│     └─ index.ts (NEW)
└─ hooks/
   ├─ useAccountForm.ts (NEW)
   ├─ useCategoryForm.ts (NEW)
   ├─ usePlanForm.ts (NEW)
   ├─ useLoanForm.ts (NEW)
   ├─ useFinanceSetupStatus.ts (NEW)
   └─ index.ts (UPDATE)

convex/
├─ finance/
│  ├─ index.ts (MAJOR UPDATE - new mutations/queries)
│  ├─ accounts.ts (REFACTOR - group scope)
│  ├─ categories.ts (REFACTOR - group scope)
│  ├─ plans.ts (REFACTOR - group scope)
│  ├─ loans.ts (REFACTOR - group scope)
│  └─ schema.ts (NEW - finance validators)
└─ schema.ts (UPDATE - add new tables with indexes)

app/
└─ finance/
   ├─ _layout.tsx (UPDATE - new route, onboarding guard)
   ├─ planificacion.tsx (NEW)
   └─ cuentas.tsx (UPDATE - link to new CuentasScreen)
```

### Modified Files (Update)
```
domains/finance/screens/PresupuestoScreen.tsx → Remove (logic moved to PlanificacionScreen)
app/finance/_layout.tsx → Add routes, navigation structure, setup guard
convex/schema.ts → Add new finance table definitions with indexes
i18n/en.ts, i18n/es.ts → Add new translation keys for modals, labels
```

---

## Key Decisions & Rationale

| Decision | Rationale |
|----------|-----------|
| **Clean slate backend redesign** | Finance not in production; clean schema enables proper indexing and multi-user scale |
| **Group scope at mutation level** | Centralized authorization logic; mutations accept `groupId` param, enforce on server |
| **Soft deletes only** | Preserves transaction history; prevents orphaned references |
| **Indexes on (userId, isDeleted)** | Eliminates N+1 queries; enables efficient personal/group filtering |
| **SharedEditorModal reuse** | Consistency with transactions domain; familiar UX pattern |
| **Onboarding guard** | Prevents incomplete setup; ensures ≥1 account before accessing other finance features |
| **Cuentas as setup screen** | Contextual: users see account setup first; can return for management via settings |
| **Planificación for budgets+loans** | Logical grouping: all planning features in one place; separate from setup/transactions |
| **Per-entity form hooks** | Replicates proven transaction pattern; isolated state per entity type |

---

## Risk Mitigation

| Risk | Mitigation |
|------|-----------|
| **Group scope bugs allow cross-user access** | Server-side enforcement in every mutation; no client-side auth shortcuts; load test with multiple users |
| **Indexes don't work as expected** | Test with `withIndex()` explicitly; monitor query performance; fallback to non-indexed query if broken |
| **Modal form complexity causes UX issues** | Reuse `SharedEditorModal` (proven); test form submission flow end-to-end; error handling in modal |
| **Onboarding guard blocks legitimate users** | Test with "no accounts" scenario; verify guard properly detects ≥1 account; test account creation → unlock flow |
| **Performance degrades with large datasets** | Implement pagination (limit 50 items per query); monitor response times; optimize indexes if needed |

---

## Success Criteria

- ✅ All add buttons open correct modal forms
- ✅ Form submission creates new items via backend mutations
- ✅ New items appear in lists immediately
- ✅ Onboarding guard blocks access until 1+ account created
- ✅ Group scope works: personal and group accounts both functional
- ✅ Backend queries use indexes; no N+1 behavior
- ✅ Error messages displayed in modals
- ✅ All modals use SharedEditorModal pattern
- ✅ No migrations needed (clean slate)
- ✅ Load test: 500+ items per user, query latency < 200ms

---

## Timeline Estimate

| Phase | Tasks | Est. Duration |
|-------|-------|---|
| Phase 1 | Backend schema + mutations + queries | 4-6 hours |
| Phase 2 | Navigation restructure + Planificación screen | 2-3 hours |
| Phase 3 | Form hooks + modals + wiring | 3-4 hours |
| Phase 4 | Onboarding guard integration | 1-2 hours |
| Phase 5 | Testing + verification | 2-3 hours |
| **Total** | | **12-18 hours** |

---

## Post-Implementation

Once complete, consider:
1. **Extract shared form components:** `FinanceAmountField`, `PercentageField`, `DatePickerField` to `ui/components/` if other domains need them
2. **Batch operations:** If users need to create multiple items, add batch creation UI (multi-select, bulk add)
3. **Undo/Redo:** Soft deletes enable undo; consider UI for recovering deleted items
4. **Syncing:** If app goes offline, queue mutations locally; sync on reconnect (already handled by Convex if using hooks)
5. **Analytics:** Track which features users use (accounts created, budgets set, loans tracked) to inform future priorities

---

**Status:** Planning Complete. Ready for implementation review and approval.
