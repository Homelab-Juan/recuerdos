## Goal

Extract the repeated `try { fn() } catch { setError(resolveErrorMessage(e)) } finally { setIsSubmitting(false) }` pattern from all 11 form hooks into a single `runMutation` utility function. This pattern appears in every `handleSubmit` and `handleDelete` across the codebase (17+ occurrences).

## Context

The pattern is uniform across all form hooks:

```ts
setIsSubmitting(true)
setError(null)
try {
  const result = await fn()
  // optional: resetForm()
  return result
} catch (err) {
  setError(resolveErrorMessage(err))
  return null        // or false
} finally {
  setIsSubmitting(false)
}
```

The only variations are:
- Which setter is used (`setIsSubmitting` vs `setIsDeleting`)
- Return type (`T | null` for submit, `boolean` for delete)
- `useTransactionForm.ts` has custom error message parsing in `handleSubmit` only
- `useEditBudgetRuleForm.ts` uses `handleArchive` instead of `handleDelete`

## Invariants

- Every hook's `handleSubmit` and `handleDelete` must work identically before and after
- `useTransactionForm.ts`'s custom error handling in `handleSubmit` is preserved (it will NOT use `runMutation` for submit, only for delete)
- No hook's return type changes
- No hook's exported type changes

## Steps

### Step 1: Create `domains/finance/utils/runMutation.ts`

Write:

```ts
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage'

/**
 * Wraps the standard try/catch/resolveErrorMessage/setSubmitting/finally
 * pattern used by all finance form hooks.
 *
 * Calls `fn()`, sets `setSubmitting(false)` in finally, and on error
 * calls `setError(resolveErrorMessage(err))`.
 *
 * @param fn — the async operation to execute
 * @param setSubmitting — state setter for the submitting/deleting flag
 * @param setError — state setter for the error message
 * @param options.onError — optional custom error handler. If it returns
 *   a non-null string, that string is used as the error message instead
 *   of `resolveErrorMessage(err)`.
 * @returns the result of `fn()` on success, or `null` on error
 */
export async function runMutation<T>(
  fn: () => Promise<T>,
  setSubmitting: (v: boolean) => void,
  setError: (v: string | null) => void,
  options?: {
    onError?: (err: unknown) => string | null
  },
): Promise<T | null> {
  setSubmitting(true)
  setError(null)
  try {
    return await fn()
  } catch (err) {
    const customMessage = options?.onError?.(err)
    setError(customMessage ?? resolveErrorMessage(err))
    return null
  } finally {
    setSubmitting(false)
  }
}
```

### Step 2: Update `useTransactionForm.ts`

Only `handleDelete` uses the standard pattern. `handleSubmit` has custom error parsing — leave it as-is.

**In the import block** (top of file), add:

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleDelete`** (lines 375-406). Replace the entire function body.

Old lines 375-406:

```ts
  const handleDelete = useCallback(async () => {
    if (!formState.editingId || !onDelete) return null
    setIsSubmitting(true)
    setError(null)
    try {
      await onDelete(formState.editingId)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      setFormState((prev: any) => ({ ...prev,
        editingId: null,
        dayKey: toDayKey(new Date()),
        kind: 'expense',
        accountId: undefined,
        name: '',
        categoryText: '',
        categoryId: undefined,
        amountText: '',
        toAccountId: undefined,
        storeId: undefined,
        recurringId: undefined,
        loanId: undefined,
        transactionTime: '',
      }))
      return formState.editingId
    } catch (e) {
      devFinanceLog('form_delete_fail', { error: String(e) })
      const errorMessage = resolveErrorMessage(e)
      setError(errorMessage)
      return null
    } finally {
      setIsSubmitting(false)
    }
  }, [formState.editingId, onDelete])
```

New lines:

```ts
  const handleDelete = useCallback(async () => {
    if (!formState.editingId || !onDelete) return null
    const result = await runMutation(
      async () => {
        await onDelete(formState.editingId!)
        return formState.editingId!
      },
      setIsSubmitting,
      setError,
    )
    if (result !== null) {
      setFormState({
        editingId: null,
        dayKey: toDayKey(new Date()),
        kind: 'expense',
        accountId: undefined,
        name: '',
        categoryText: '',
        categoryId: undefined,
        amountText: '',
        toAccountId: undefined,
        storeId: undefined,
        recurringId: undefined,
        loanId: undefined,
        transactionTime: '',
      })
    }
    return result
  }, [formState.editingId, onDelete])
```

### Step 3: Update `useLoanForm.ts`

**Add import:**

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleSubmit`** (lines 305-361 in original, or after previous edits). Replace the try/catch block body.

Old pattern (lines 305-361):

```ts
    setIsSubmitting(true);
    setError(null);
    try {
      if (editingLoanId) {
        await loanRepository.update(editingLoanId, {
          // ... update payload
        });
      } else {
        await loanRepository.create({
          // ... create payload
        });
      }
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsSubmitting(false);
    }
```

New pattern:

```ts
    const ok = await runMutation(async () => {
      if (editingLoanId) {
        await loanRepository.update(editingLoanId, {
          name: name.trim(),
          originalPrincipal: parsedPrincipal,
          startDate,
          termMonths: parsedTerm,
          paymentDay: parsedPaymentDay,
          rateType,
          initialRate: parsedRate,
          accountId,
          categoryId,
          ...(rateType === 'mixed' && parsedMixed !== undefined ? { mixedFixedMonths: parsedMixed } : {}),
          firstInstallmentOverride: parsedOverride ?? undefined,
          ...(hasProrating ? { hasProrating: true } : {}),
        });
      } else {
        await loanRepository.create({
          userId: currentUserId!,
          name: name.trim(),
          accountId,
          principal: parsedPrincipal,
          startDate,
          termMonths: parsedTerm,
          paymentDay: parsedPaymentDay,
          rateType,
          initialRate: parsedRate,
          ...(rateType === 'mixed' && parsedMixed !== undefined ? { mixedFixedMonths: parsedMixed } : {}),
          ...(parsedOverride !== undefined && parsedOverride !== null ? { firstInstallmentOverride: parsedOverride } : {}),
          ...(hasProrating ? { hasProrating: true } : {}),
          ...(isImport
            ? {
                isImport: true,
                remainingPrincipalImport: Number.parseFloat(
                  remainingPrincipalImport.replace(',', '.'),
                ),
                ...(installmentsAlreadyPaid.trim() !== ''
                  ? {
                      installmentsAlreadyPaid: Number.parseInt(
                        installmentsAlreadyPaid,
                        10,
                      ),
                    }
                  : {}),
              }
            : {}),
        });
      }
      resetForm();
    }, setIsSubmitting, setError);
    return ok !== null;
```

Note: The return type changes slightly — `handleSubmit` returns a boolean via `ok !== null`. Since `runMutation` returns `null` on error and `undefined` on success (the `resetForm()` return), `ok !== null` is equivalent to the original `return true` / `return false` logic.

**Modify `handleDelete`** (lines 212-226):

Old:

```ts
  const handleDelete = useCallback(async (): Promise<boolean> => {
    if (!editingLoanId) return false;
    setIsDeleting(true);
    setError(null);
    try {
      await loanRepository.softDelete(editingLoanId);
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [editingLoanId, resetForm]);
```

New:

```ts
  const handleDelete = useCallback(async (): Promise<boolean> => {
    if (!editingLoanId) return false;
    const ok = await runMutation(
      async () => {
        await loanRepository.softDelete(editingLoanId);
        resetForm();
      },
      setIsDeleting,
      setError,
    );
    return ok !== null;
  }, [editingLoanId, resetForm]);
```

### Step 4: Update `useRecurringForm.ts`

**Add import:**

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleDelete`** (lines 158-174) — same pattern as loan form. Replace the function body.

Old:

```ts
  const handleDelete = useCallback(async () => {
    if (!editingRecurringId) return false;

    setIsDeleting(true);
    setError(null);

    try {
      await recurringRepository.softDelete(editingRecurringId);
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [editingRecurringId, resetForm]);
```

New:

```ts
  const handleDelete = useCallback(async () => {
    if (!editingRecurringId) return false;
    const ok = await runMutation(
      async () => {
        await recurringRepository.softDelete(editingRecurringId);
        resetForm();
      },
      setIsDeleting,
      setError,
    );
    return ok !== null;
  }, [editingRecurringId, resetForm]);
```

**Modify `handleSubmit`** — replace the try/catch block (lines 234-280). Same approach as loan form. Send the try body as `fn`, keep validation logic outside.

Old (lines 234-280):

```ts
    setIsSubmitting(true);
    setError(null);

    try {
      if (editingRecurringId) {
        await recurringRepository.update(editingRecurringId, {
          // ...
        });
        resetForm();
        return true;
      }

      await recurringRepository.create({
        // ...
      });
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsSubmitting(false);
    }
```

New:

```ts
    const ok = await runMutation(async () => {
      if (editingRecurringId) {
        await recurringRepository.update(editingRecurringId, {
          name: name.trim(),
          amount: parsedAmount,
          kind,
          frequency,
          dayOfMonth: parsedDay,
          hour: parsedHour,
          accountId,
          categoryId,
          ...(frequency === 'weekly' ? { dayOfWeek: parsedDayOfWeek } : {}),
          ...(frequency === 'semiMonthly' ? { daysOfMonth: parsedDaysOfMonth } : {}),
          ...(frequency === 'intervalMonths' || frequency === 'intervalYears' ? { interval: parsedInterval } : {}),
          ...(frequency === 'yearly' || frequency === 'intervalYears' ? { monthOfYear: parsedMonthOfYear } : {}),
        });
        resetForm();
        return true;
      }

      await recurringRepository.create({
        userId: currentUserId!,
        name: name.trim(),
        amount: parsedAmount,
        kind,
        frequency,
        dayOfMonth: parsedDay,
        hour: parsedHour,
        accountId,
        categoryId,
        isActive: true,
        isDeleted: false,
        ...(frequency === 'weekly' ? { dayOfWeek: parsedDayOfWeek } : {}),
        ...(frequency === 'semiMonthly' ? { daysOfMonth: parsedDaysOfMonth } : {}),
        ...(frequency === 'intervalMonths' || frequency === 'intervalYears' ? { interval: parsedInterval } : {}),
        ...(frequency === 'yearly' || frequency === 'intervalYears' ? { monthOfYear: parsedMonthOfYear } : {}),
      });
      resetForm();
      return true;
    }, setIsSubmitting, setError);
    return ok !== null;
```

### Step 5: Update `useAccountForm.ts`

**Add import:**

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleSubmit`** — replace the `setIsSubmitting(true)` through `finally` block (lines 246-301). Same approach: wrap the try body in `runMutation`.

Old (lines 246-301):

```ts
    setIsSubmitting(true)
    setError(null)

    try {
      if (editingAccountId) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await accountRepository.update(editingAccountId, {
          name: name.trim(),
          type,
          currency,
          parentAccountId,
          creditLimit: parsedCreditLimit,
          paymentDay: parsedPaymentDay,
          resetDay: parsedResetDay,
          installmentMonths: parsedInstallmentMonths,
          interestRate: parsedInterestRate,
          closingTime: resolvedClosingTime || undefined,
          timezone: resolvedTimezone,
        } as any)
        return { id: editingAccountId }
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await accountRepository.create({
        userId: currentUserId,
        name: name.trim(),
        type,
        currency,
        initialBalance: parsedBalance,
        isDeleted: false,
        currentBalance: parsedBalance,
        parentAccountId,
        creditLimit: parsedCreditLimit,
        paymentDay: parsedPaymentDay,
        resetDay: parsedResetDay,
        installmentMonths: parsedInstallmentMonths,
        interestRate: parsedInterestRate,
        closingTime: resolvedClosingTime || undefined,
        timezone: resolvedTimezone,
      } as any)

      resetForm()
      return { id: result.id as Id<'finance_accounts'> }
    } catch (err) {
      setError(resolveErrorMessage(err))
      return null
    } finally {
      setIsSubmitting(false)
    }
```

New:

```ts
    const result = await runMutation(async (): Promise<{ id: Id<'finance_accounts'> } | null> => {
      if (editingAccountId) {
        await accountRepository.update(editingAccountId, {
          name: name.trim(),
          type,
          currency,
          parentAccountId,
          creditLimit: parsedCreditLimit,
          paymentDay: parsedPaymentDay,
          resetDay: parsedResetDay,
          installmentMonths: parsedInstallmentMonths,
          interestRate: parsedInterestRate,
          closingTime: resolvedClosingTime || undefined,
          timezone: resolvedTimezone,
        } as any)
        return { id: editingAccountId }
      }

      const result = await accountRepository.create({
        userId: currentUserId,
        name: name.trim(),
        type,
        currency,
        initialBalance: parsedBalance,
        isDeleted: false,
        currentBalance: parsedBalance,
        parentAccountId,
        creditLimit: parsedCreditLimit,
        paymentDay: parsedPaymentDay,
        resetDay: parsedResetDay,
        installmentMonths: parsedInstallmentMonths,
        interestRate: parsedInterestRate,
        closingTime: resolvedClosingTime || undefined,
        timezone: resolvedTimezone,
      } as any)

      resetForm()
      return { id: result.id as Id<'finance_accounts'> }
    }, setIsSubmitting, setError)
    return result
```

**Note:** The return type of `handleSubmit` is `Promise<{ id: Id<'finance_accounts'> } | false | null>`. `runMutation` returns `null` on error, so the `false` case (validation error) must still happen before the `runMutation` call. This is already the case since validation errors (lines 202-243) return `false` early before reaching the `runMutation` call.

**Modify `handleDelete`** (lines 175-191):

Old:

```ts
  const handleDelete = useCallback(async () => {
    if (!editingAccountId) return false

    setIsDeleting(true)
    setError(null)

    try {
      await accountRepository.softDelete(editingAccountId)
      resetForm()
      return true
    } catch (err) {
      setError(resolveErrorMessage(err))
      return false
    } finally {
      setIsDeleting(false)
    }
  }, [editingAccountId, resetForm])
```

New:

```ts
  const handleDelete = useCallback(async () => {
    if (!editingAccountId) return false
    const ok = await runMutation(
      async () => {
        await accountRepository.softDelete(editingAccountId)
        resetForm()
      },
      setIsDeleting,
      setError,
    )
    return ok !== null
  }, [editingAccountId, resetForm])
```

### Step 6: Update `useCategoryForm.ts`

**Add import:**

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleSubmit`** (lines 79-107) — replace the try/catch block.

Old (lines 79-107):

```ts
    setIsSubmitting(true);
    setError(null);

    try {
      if (editingCategoryId) {
        await categoryRepository.update(editingCategoryId, {
          name: name.trim(),
          parentIds: parentIds.length > 0 ? parentIds : undefined,
          color: color ?? undefined,
        });
        resetForm();
        return { id: editingCategoryId };
      }

      const result = await categoryRepository.create({
        userId: currentUserId!,
        name: name.trim(),
        parentIds: parentIds.length > 0 ? parentIds : undefined,
        color: color ?? undefined,
        isDeleted: false,
      });
      resetForm();
      return { id: result.recordId as CategoryId };
    } catch (err) {
      setError(resolveErrorMessage(err));
      return null;
    } finally {
      setIsSubmitting(false);
    }
```

New:

```ts
    const result = await runMutation(async (): Promise<{ id: CategoryId } | null> => {
      if (editingCategoryId) {
        await categoryRepository.update(editingCategoryId, {
          name: name.trim(),
          parentIds: parentIds.length > 0 ? parentIds : undefined,
          color: color ?? undefined,
        });
        resetForm();
        return { id: editingCategoryId };
      }

      const result = await categoryRepository.create({
        userId: currentUserId!,
        name: name.trim(),
        parentIds: parentIds.length > 0 ? parentIds : undefined,
        color: color ?? undefined,
        isDeleted: false,
      });
      resetForm();
      return { id: result.recordId as CategoryId };
    }, setIsSubmitting, setError);
    return result;
```

**Modify `handleDelete`** (lines 110-124):

Old:

```ts
  const handleDelete = useCallback(async () => {
    if (!editingCategoryId) return false;
    setIsDeleting(true);
    setError(null);
    try {
      await categoryRepository.softDelete(editingCategoryId);
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [editingCategoryId, resetForm]);
```

New:

```ts
  const handleDelete = useCallback(async () => {
    if (!editingCategoryId) return false;
    const ok = await runMutation(
      async () => {
        await categoryRepository.softDelete(editingCategoryId);
        resetForm();
      },
      setIsDeleting,
      setError,
    );
    return ok !== null;
  }, [editingCategoryId, resetForm]);
```

### Step 7: Update `useStoreForm.ts`

**Add import:**

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleSubmit`** (lines 65-88):

Old:

```ts
    setIsSubmitting(true);
    setError(null);

    try {
      if (editingStoreId) {
        await storeRepository.update(editingStoreId, {
          name: name.trim(),
        });
        resetForm();
        return { id: editingStoreId };
      }

      const result = await storeRepository.create({
        userId: currentUserId!,
        name: name.trim(),
        isDeleted: false,
      });
      resetForm();
      return { id: result.recordId as StoreId };
    } catch (err) {
      setError(resolveErrorMessage(err));
      return null;
    } finally {
      setIsSubmitting(false);
    }
```

New:

```ts
    const result = await runMutation(async (): Promise<{ id: StoreId } | null> => {
      if (editingStoreId) {
        await storeRepository.update(editingStoreId, {
          name: name.trim(),
        });
        resetForm();
        return { id: editingStoreId };
      }

      const result = await storeRepository.create({
        userId: currentUserId!,
        name: name.trim(),
        isDeleted: false,
      });
      resetForm();
      return { id: result.recordId as StoreId };
    }, setIsSubmitting, setError);
    return result;
```

**Modify `handleDelete`** (lines 92-106):

Old:

```ts
  const handleDelete = useCallback(async () => {
    if (!editingStoreId) return false;
    setIsDeleting(true);
    setError(null);
    try {
      await storeRepository.softDelete(editingStoreId);
      resetForm();
      return true;
    } catch (err) {
      setError(resolveErrorMessage(err));
      return false;
    } finally {
      setIsDeleting(false);
    }
  }, [editingStoreId, resetForm]);
```

New:

```ts
  const handleDelete = useCallback(async () => {
    if (!editingStoreId) return false;
    const ok = await runMutation(
      async () => {
        await storeRepository.softDelete(editingStoreId);
        resetForm();
      },
      setIsDeleting,
      setError,
    );
    return ok !== null;
  }, [editingStoreId, resetForm]);
```

### Step 8: Update `useBudgetRuleForm.ts`

**Add import:**

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleSubmit`** — replace the try/catch block (lines 106-144):

Old:

```ts
    setIsSubmitting(true)
    setError(null)
    try {
      if (kind === "one_month") {
        await budgetRuleRepository.create({
          userId: userId as string,
          categoryId: categoryId as string,
          pillar,
          kind: "one_month",
          amount: parsed,
          isActive: true,
          isDeleted: false,
        } as any)
      } else {
        const monthOfYear =
          frequency === "yearly" ? dayKeyToMonth(monthOfYearDayKey) : undefined
        await budgetRuleRepository.create({
          userId: userId as string,
          categoryId: categoryId as string,
          pillar,
          kind: "fixed",
          amount: parsed,
          frequency,
          ...(monthOfYear !== undefined ? { monthOfYear } : {}),
          isActive: true,
          isDeleted: false,
        } as any)
      }
      resetForm()
      return true
    } catch (e) {
      const message = resolveErrorMessage(e)
      setError(message)
      return false
    } finally {
      setIsSubmitting(false)
    }
```

New:

```ts
    const ok = await runMutation(async () => {
      if (kind === "one_month") {
        await budgetRuleRepository.create({
          userId: userId as string,
          categoryId: categoryId as string,
          pillar,
          kind: "one_month",
          amount: parsed,
          isActive: true,
          isDeleted: false,
        } as any)
      } else {
        const monthOfYear =
          frequency === "yearly" ? dayKeyToMonth(monthOfYearDayKey) : undefined
        await budgetRuleRepository.create({
          userId: userId as string,
          categoryId: categoryId as string,
          pillar,
          kind: "fixed",
          amount: parsed,
          frequency,
          ...(monthOfYear !== undefined ? { monthOfYear } : {}),
          isActive: true,
          isDeleted: false,
        } as any)
      }
      resetForm()
    }, setIsSubmitting, setError)
    return ok !== null
```

### Step 9: Update `useGoalForm.ts`

**Add import:**

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleSubmit`** — replace the try/catch block (lines 72-95):

Old:

```ts
    setIsSubmitting(true);
    setError(null);
    try {
      const trimmedDeadline = deadline.trim();
      await goalRepository.create({
        userId: currentUserId!,
        name: name.trim(),
        pillar,
        targetAmount: target,
        startDayKey: toDayKey(new Date()),
        ...(trimmedDeadline ? { estimatedGoalDayKey: trimmedDeadline } : {}),
        ...(pace
          ? { userMonthlyPace: Number.parseFloat(pace.replace(",", ".")) }
          : {}),
        isActive: true,
        isDeleted: false,
      });
      resetForm();
      return true;
    } catch (e) {
      setError(resolveErrorMessage(e));
      return false;
    } finally {
      setIsSubmitting(false);
    }
```

New:

```ts
    const ok = await runMutation(async () => {
      const trimmedDeadline = deadline.trim();
      await goalRepository.create({
        userId: currentUserId!,
        name: name.trim(),
        pillar,
        targetAmount: target,
        startDayKey: toDayKey(new Date()),
        ...(trimmedDeadline ? { estimatedGoalDayKey: trimmedDeadline } : {}),
        ...(pace
          ? { userMonthlyPace: Number.parseFloat(pace.replace(",", ".")) }
          : {}),
        isActive: true,
        isDeleted: false,
      });
      resetForm();
    }, setIsSubmitting, setError);
    return ok !== null;
```

### Step 10: Update `useAmortizationForm.ts`

**Add import:**

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleSubmit`** — replace the try/catch block (lines 90-109):

Old:

```ts
    setIsSubmitting(true)
    setError(null)
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await loanRepository.createAmortizationEvent({
        userId: userId as string,
        loanId: loanId as string,
        dayKey,
        amount: parsedAmount,
        type,
        strategy,
        fee: { type: feeType, value: parsedFeeValue },
      } as any)
      resetForm()
      return true
    } catch (err) {
      setError(resolveErrorMessage(err))
      return false
    } finally {
      setIsSubmitting(false)
    }
```

New:

```ts
    const ok = await runMutation(async () => {
      await loanRepository.createAmortizationEvent({
        userId: userId as string,
        loanId: loanId as string,
        dayKey,
        amount: parsedAmount,
        type,
        strategy,
        fee: { type: feeType, value: parsedFeeValue },
      } as any)
      resetForm()
    }, setIsSubmitting, setError)
    return ok !== null
```

### Step 11: Update `useRateReviewForm.ts`

**Add import:**

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleSubmit`** — replace the try/catch block (lines 50-66):

Old:

```ts
    setIsSubmitting(true)
    setError(null)
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await loanRepository.addRatePeriod(loanId as string, {
        userId: userId as string,
        startDate: reviewDayKey,
        rate: parsedRate,
        origin: 'review',
      } as any)
      resetForm()
      return true
    } catch (err) {
      setError(resolveErrorMessage(err))
      return false
    } finally {
      setIsSubmitting(false)
    }
```

New:

```ts
    const ok = await runMutation(async () => {
      await loanRepository.addRatePeriod(loanId as string, {
        userId: userId as string,
        startDate: reviewDayKey,
        rate: parsedRate,
        origin: 'review',
      } as any)
      resetForm()
    }, setIsSubmitting, setError)
    return ok !== null
```

### Step 12: Update `useEditBudgetRuleForm.ts`

**Add import:**

```ts
import { runMutation } from '../utils/runMutation'
```

**Modify `handleSubmit`** — replace the try/catch block (lines 218-250):

Old:

```ts
    setIsSubmitting(true)
    setError(null)
    try {
      if (kind === "one_month") {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await budgetRuleRepository.update(ruleId as string, {
          amount: parsed,
        } as any)
      } else {
        // Only send monthOfYear when the picked month
        // actually differs from the rule's current value, so
        // an edit of an unrelated field doesn't wipe the
        // stored month.
        const pickedMonth = dayKeyToMonth(monthOfYearDayKey)
        const monthChanged =
          frequency === "yearly" && pickedMonth !== rule.monthOfYear
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await budgetRuleRepository.update(ruleId as string, {
          amount: parsed,
          frequency,
          ...(monthChanged && pickedMonth !== undefined
            ? { monthOfYear: pickedMonth }
            : {}),
        } as any)
      }
      return true
    } catch (e) {
      const message = resolveErrorMessage(e)
      setError(message)
      return false
    } finally {
      setIsSubmitting(false)
    }
```

New:

```ts
    const ok = await runMutation(async () => {
      if (kind === "one_month") {
        await budgetRuleRepository.update(ruleId as string, {
          amount: parsed,
        } as any)
      } else {
        const pickedMonth = dayKeyToMonth(monthOfYearDayKey)
        const monthChanged =
          frequency === "yearly" && pickedMonth !== rule.monthOfYear
        await budgetRuleRepository.update(ruleId as string, {
          amount: parsed,
          frequency,
          ...(monthChanged && pickedMonth !== undefined
            ? { monthOfYear: pickedMonth }
            : {}),
        } as any)
      }
    }, setIsSubmitting, setError)
    return ok !== null
```

**Modify `handleArchive`** (lines 253-267):

Old:

```ts
  const handleArchive = useCallback(async () => {
    if (!rule) return false
    setIsSubmitting(true)
    setError(null)
    try {
      await budgetRuleRepository.softDelete(ruleId as string)
      return true
    } catch (e) {
      const message = resolveErrorMessage(e)
      setError(message)
      return false
    } finally {
      setIsSubmitting(false)
    }
  }, [rule, ruleId])
```

New:

```ts
  const handleArchive = useCallback(async () => {
    if (!rule) return false
    const ok = await runMutation(
      async () => {
        await budgetRuleRepository.softDelete(ruleId as string)
      },
      setIsSubmitting,
      setError,
    )
    return ok !== null
  }, [rule, ruleId])
```

### Step 13: Verify

```bash
npx tsc --noEmit
npm run test -- --run
grep -rn 'setIsSubmitting\|setIsDeleting\|resolveErrorMessage' domains/finance/hooks/useTransactionForm.ts domains/finance/hooks/useLoanForm.ts domains/finance/hooks/useRecurringForm.ts domains/finance/hooks/useAccountForm.ts domains/finance/hooks/useCategoryForm.ts domains/finance/hooks/useStoreForm.ts domains/finance/hooks/useBudgetRuleForm.ts domains/finance/hooks/useGoalForm.ts domains/finance/hooks/useAmortizationForm.ts domains/finance/hooks/useRateReviewForm.ts domains/finance/hooks/useEditBudgetRuleForm.ts
```

## Files to create

- `domains/finance/utils/runMutation.ts`

## Files to modify

- `domains/finance/hooks/useTransactionForm.ts`
- `domains/finance/hooks/useLoanForm.ts`
- `domains/finance/hooks/useRecurringForm.ts`
- `domains/finance/hooks/useAccountForm.ts`
- `domains/finance/hooks/useCategoryForm.ts`
- `domains/finance/hooks/useStoreForm.ts`
- `domains/finance/hooks/useBudgetRuleForm.ts`
- `domains/finance/hooks/useGoalForm.ts`
- `domains/finance/hooks/useAmortizationForm.ts`
- `domains/finance/hooks/useRateReviewForm.ts`
- `domains/finance/hooks/useEditBudgetRuleForm.ts`

## Acceptance criteria

1. `npx tsc --noEmit` passes
2. `npm run test -- --run` baseline passes (no new failures)
3. `grep` across all modified hooks shows zero occurrences of `setIsSubmitting(true)` or `setIsDeleting(true)` followed by `try` in the same function body (all moved to `runMutation`)
4. `resolveErrorMessage` only appears in `useTransactionForm.ts` among the modified hooks (for the custom error path that was left unchanged). `useSimpleEntityForm.ts` also imports it — this is expected and out of scope for this task.

## Notes for agent

- `useTransactionForm.ts` handleSubmit is intentionally left unchanged because it has custom error parsing (lines 361-367 matching Spanish substrings). Only its handleDelete is updated.
- The `async () => { ... }` function passed to `runMutation` often captures many closure variables. This is correct — the closure captures them at the time `handleSubmit` is called, matching the original behavior where the try block was inline.
- For hooks that call `resetForm()` inside the mutation callback AND return `true`/the result, the return value of `runMutation` is `null` (error) or `T` (success, where `T` is `void` for callbacks that only call `resetForm()`). `ok !== null` converts this to boolean correctly.
- If a hook's `handleSubmit` body can return `false` (validation failure before reaching `runMutation`), that path is preserved — `runMutation` is only called after validation passes.
- The `onError` option in `runMutation` is available but not used by any current hook. `useTransactionForm` would be the natural consumer when its custom error handling is eventually standardized.
- TASK-03 rewrites useCategoryForm.ts and useStoreForm.ts completely. This task (TASK-04) must run BEFORE TASK-03. The diffs in Steps 6 and 7 target the original file content. If TASK-03 has already run, those diffs will not match — stop and report rather than guessing.
