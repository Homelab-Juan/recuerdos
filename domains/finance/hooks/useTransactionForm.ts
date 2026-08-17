import { t } from '@/i18n'
import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage'
import { useCallback, useEffect, useState } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { transactionRepository } from '@/lib/repositories/finance/transactionRepository'
import { wealthRepository } from '@/lib/repositories/finance/wealthRepository'
import type { WealthAllocationLine } from '@/lib/types/wealth'
import { toDayKey } from '@/shared/utils/dateUtils'
import type { Id } from '@/lib/convex/queries'

import { devFinanceLog } from '../devLog'
import type { FinanceTransactionKind, FinanceTransactionRowItem } from '../types/finance.types'

type FinanceKindFull = FinanceTransactionKind

// ── HH:mm (24h) helpers ────────────────────────────────────────────────────
//
// Mirrors the backend validator in convex/finance/validators.ts
// (HHMM_REGEX). Kept here (not imported from convex) because the form
// runs in the React Native bundle, not in the Convex runtime; sharing
// a constant across both would require a shared package.
const HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/

function isValidHHMM(value: string): boolean {
  return HHMM_REGEX.test(value)
}

/** Current device wall-clock time formatted as HH:mm (24h). */
function getCurrentDeviceHHMM(): string {
  const now = new Date()
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

type TransactionFormState = {
  editingId: Id<'finance_transactions'> | null
  dayKey: string
  kind: FinanceKindFull
  accountId: Id<'finance_accounts'> | undefined
  name: string
  categoryText: string
  categoryId: Id<'finance_categories'> | undefined
  amountText: string
  toAccountId: Id<'finance_accounts'> | undefined
  storeId: Id<'finance_stores'> | undefined
  recurringId: Id<'finance_recurring'> | undefined
  loanId: Id<'finance_loans'> | undefined
  // Wall-clock time-of-day (HH:mm in device tz). Empty string = user
  // cleared the field. On create, the empty string is sent as
  // `undefined`; on update, the empty string is sent as `null` to
  // clear the existing value.
  transactionTime: string
  receiptPath: string
  allocations: WealthAllocationLine[]
}

export type UseTransactionFormReturn = {
  // Form state
  editingId: Id<'finance_transactions'> | null
  dayKey: string
  kind: FinanceKindFull
  accountId: Id<'finance_accounts'> | undefined
  name: string
  categoryText: string
  categoryId: Id<'finance_categories'> | undefined
  amountText: string
  toAccountId: Id<'finance_accounts'> | undefined
  storeId: Id<'finance_stores'> | undefined
  splitGroupId: string
  // Wall-clock time-of-day (HH:mm). Empty string = user cleared.
  transactionTime: string
  receiptPath: string
  recurringId: Id<'finance_recurring'> | undefined
  loanId: Id<'finance_loans'> | undefined
  allocations: WealthAllocationLine[]
  showAllocation: boolean

  // Derived values
  selectedAccount: { id: Id<'finance_accounts'>; name: string } | undefined
  selectedCategory: { id: Id<'finance_categories'>; name: string } | undefined
  /**
   * Flattened category tree, depth-first. Each entry has a `depth`
   * field (0 = root) so the picker can indent subcategories. Includes
   * leaves as well as parents, so the user can pick either.
   */
  parentCategories: ({ id: Id<'finance_categories'>; name: string; color?: string } & {
    depth: number
  })[]
  accounts: { id: Id<'finance_accounts'>; name: string; userId: Id<'users'>; type: 'checking' | 'savings' | 'investment' | 'credit' }[]
  stores: { id: Id<'finance_stores'>; name: string }[]

  // Setters
  setEditingId: (id: Id<'finance_transactions'> | null) => void
  setDayKey: (dayKey: string) => void
  setKind: (kind: FinanceKindFull) => void
  setAccountId: (id: Id<'finance_accounts'> | undefined) => void
  setName: (name: string) => void
  setCategoryText: (id: Id<'finance_categories'> | undefined) => void
  setCategoryId: (id: Id<'finance_categories'> | undefined) => void
  setAmountText: (text: string) => void
  setToAccountId: (id: Id<'finance_accounts'> | undefined) => void
  setStoreId: (id: Id<'finance_stores'> | undefined) => void
  setTransactionTime: (value: string) => void
  setReceiptPath: (value: string) => void
  setRecurringId: (id: Id<'finance_recurring'> | undefined) => void
  setLoanId: (id: Id<'finance_loans'> | undefined) => void
  setAllocations: (lines: WealthAllocationLine[]) => void

  // Actions
  setEditingTransaction: (tx: FinanceTransactionRowItem) => void
  resetForm: () => void
  onSubmit: () => Promise<Id<'finance_transactions'> | null>
  handleDelete: () => Promise<Id<'finance_transactions'> | null>

  // State
  isSubmitting: boolean
  error: string | null
}

export function useTransactionForm(
  accounts: { id: Id<'finance_accounts'>; name: string; userId: Id<'users'>; type: 'checking' | 'savings' | 'investment' | 'credit' }[],
  parentCategories: ({ id: Id<'finance_categories'>; name: string; color?: string } & {
    depth: number
  })[],
  stores: { id: Id<'finance_stores'>; name: string }[] = [],
  onDelete?: (transactionId: Id<'finance_transactions'>) => Promise<void>,
): UseTransactionFormReturn {
  const userId = useCurrentUserId()

  // Pre-fill the time field with the current device HH:mm on first
  // mount. The lazy initializer means the value is captured at the
  // exact moment the form is created (not at module load), so a user
  // who opens the form at 17:00 sees "17:00" and not the module-load
  // time from earlier in the day.
  const [formState, setFormState] = useState<TransactionFormState>(() => ({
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
    transactionTime: getCurrentDeviceHHMM(),
    receiptPath: '',
    allocations: [],
  }))
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const setAllocations = useCallback((lines: WealthAllocationLine[]) => setFormState((prev) => ({ ...prev, allocations: lines })), [])

  const setEditingId = useCallback((id: Id<'finance_transactions'> | null) => {
    setFormState((prev) => ({ ...prev, editingId: id }))
  }, [])

  const setDayKey = useCallback((dayKey: string) => {
    setFormState((prev) => ({ ...prev, dayKey }))
  }, [])

  const setKind = useCallback((kind: FinanceKindFull) => {
    setFormState((prev) => kind === 'transfer'
      ? { ...prev, kind, categoryId: undefined, categoryText: '' }
      : { ...prev, kind })
  }, [])

  const setAccountId = useCallback((id: Id<'finance_accounts'> | undefined) => {
    setFormState((prev) => ({ ...prev, accountId: id }))
  }, [])

  const setCategoryId = useCallback((id: Id<'finance_categories'> | undefined) => {
    setFormState((prev) => ({ ...prev, categoryId: id }))
  }, [])

  const setName = useCallback((name: string) => {
    setFormState((prev) => ({ ...prev, name }))
  }, [])

  const setAmountText = useCallback((text: string) => {
    setFormState((prev) => ({ ...prev, amountText: text }))
  }, [])

  const setToAccountId = useCallback((id: Id<'finance_accounts'> | undefined) => {
    setFormState((prev) => ({ ...prev, toAccountId: id }))
  }, [])

  const setStoreId = useCallback((id: Id<'finance_stores'> | undefined) => {
    setFormState((prev) => ({ ...prev, storeId: id }))
  }, [])

  const setTransactionTime = useCallback((value: string) => {
    setFormState((prev) => ({ ...prev, transactionTime: value }))
  }, [])

  const setReceiptPath = useCallback((value: string) => {
    setFormState((prev) => ({ ...prev, receiptPath: value }))
  }, [])

  const setRecurringId = useCallback((id: Id<'finance_recurring'> | undefined) => {
    setFormState((prev) => ({ ...prev, recurringId: id }))
  }, [])

  const setLoanId = useCallback((id: Id<'finance_loans'> | undefined) => {
    setFormState((prev) => ({ ...prev, loanId: id }))
  }, [])

  useEffect(() => {
    if (!userId || !formState.editingId || formState.kind !== 'transfer') return
    // Source-side withdrawal bookkeeping is stored as a synthetic negative
    // "free" line appended at save time. Strip it on load so the editor
    // shows only the user-editable destination lines and the total
    // validation matches the transfer amount.
    void wealthRepository.listAllocations(userId, String(formState.editingId)).then((allocations) => setFormState((prev) => ({ ...prev, allocations: allocations.filter((line) => line.amount >= 0) })))
  }, [formState.editingId, formState.kind, userId])

  const resetForm = useCallback(() => {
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
      receiptPath: '',
      allocations: [],
    })
    setError(null)
  }, [])

  const selectedAccount = accounts.find((a) => a.id === formState.accountId)
  const selectedCategory = parentCategories.find((c) => c.id === formState.categoryId)

  const handleCategorySelect = useCallback(
    (categoryId: Id<'finance_categories'> | undefined) => {
      const cat = parentCategories.find((c) => c.id === categoryId)
      setFormState((prev) => ({
        ...prev,
        categoryId,
        categoryText: cat?.name ?? '',
      }))
    },
    [parentCategories],
  )

  const setEditingTransaction = useCallback((tx: FinanceTransactionRowItem) => {
    // For a split child row, the editor should target the parent
    // (children don't have their own editable transaction — the
    // parent is the row the user "tapped"). The composite `tx.tx.id`
    // is `${parentId}::${itemId}`; we resolve it back to the parent
    // id here so downstream code (form.editingId, useSplitItems,
    // updateTransaction) sees a real transaction id.
    const targetId = (tx.tx.isSplitChild && tx.tx.parentId ? tx.tx.parentId : tx.tx.id) as Id<'finance_transactions'>
    devFinanceLog('setEditingTransaction_called', {
      txId: tx.tx.id,
      parentId: tx.tx.parentId,
      targetId,
      amount: tx.tx.amount,
      amountType: typeof tx.tx.amount,
      amountString: String(tx.tx.amount),
      kind: tx.tx.kind,
      dayKey: tx.tx.dayKey,
    })
    setFormState({
      editingId: targetId,
      dayKey: tx.tx.dayKey,
      kind: tx.tx.kind,
      accountId: tx.tx.accountId,
      name: tx.tx.name ?? '',
      categoryText: tx.categoryName,
      categoryId: tx.tx.categoryId,
      amountText: String(tx.tx.amount),
      toAccountId: tx.tx.toAccountId,
      storeId: tx.tx.storeId,
      recurringId: tx.tx.recurringId,
      loanId: tx.tx.loanId,
      transactionTime: tx.tx.transactionTime ?? '',
      receiptPath: tx.tx.receiptPath ?? '',
      allocations: [],
    })
  }, [])

  const onSubmit = useCallback(async () => {
    const amount = Number.parseFloat(formState.amountText.replace(',', '.'))
    if (!formState.accountId || !Number.isFinite(amount) || amount <= 0) {
      setError(t('finance.validation_account_amount'))
      return null
    }
    if (formState.kind === 'transfer' && (!formState.toAccountId || formState.accountId === formState.toAccountId)) {
      setError(t('finance.validation_different_account'))
      return null
    }
    const sourceType = accounts.find((account) => account.id === formState.accountId)?.type
    const destinationType = accounts.find((account) => account.id === formState.toAccountId)?.type
    const sourceWealth = sourceType === 'savings' || sourceType === 'investment' ? sourceType : undefined
    const destinationWealth = destinationType === 'savings' || destinationType === 'investment' ? destinationType : undefined
    const needsAllocation = formState.kind === 'transfer' && sourceWealth !== destinationWealth && !!(sourceWealth || destinationWealth)
    if (needsAllocation && Math.abs(formState.allocations.reduce((sum, line) => sum + line.amount, 0) - amount) > 0.000001) {
      setError(t('finance.validation_allocation_total'))
      return null
    }
    // Validate the time-of-day field if the user typed something. An
    // empty string is allowed (treated as "no time set"). The regex
    // is identical to the backend's HHMM_REGEX in
    // convex/finance/validators.ts; if the field is non-empty and
    // fails the regex, fail fast with a clear message instead of
    // letting the backend reject the write.
    const trimmedTime = formState.transactionTime.trim()
    if (trimmedTime && !isValidHHMM(trimmedTime)) {
      setError(t('finance.validation_time_format'))
      return null
    }

    setIsSubmitting(true)
    setError(null)

    const t0 = Date.now()
    devFinanceLog('form_submit_start', {
      editingId: formState.editingId,
      dayKey: formState.dayKey,
      kind: formState.kind,
      accountId: formState.accountId,
      categoryId: formState.categoryId,
      amount,
      toAccountId: formState.kind === 'transfer' ? formState.toAccountId : undefined,
      transactionTime: trimmedTime || undefined,
    })

    try {
      let result: { id: Id<'finance_transactions'> } | null = null
      if (formState.editingId) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await transactionRepository.update(formState.editingId, {
          dayKey: formState.dayKey,
          accountId: formState.accountId,
          name: formState.name || undefined,
          amount,
           ...(formState.kind !== 'initial_balance' && formState.kind !== 'transfer' && formState.categoryId ? { categoryId: formState.categoryId } : {}),
          kind: formState.kind,
          ...(formState.kind === 'transfer' && formState.toAccountId ? { toAccountId: formState.toAccountId } : {}),
          ...(formState.storeId ? { storeId: formState.storeId } : {}),
          ...(formState.loanId ? { loanId: formState.loanId } : {}),
          transactionTime: trimmedTime ? trimmedTime : null,
        } as any)
        devFinanceLog('form_update_ok', { ms: Date.now() - t0 })
        result = { id: formState.editingId }
      } else {
        const transactionUserId = selectedAccount ? selectedAccount.userId : userId
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const createResult = await transactionRepository.create({
          userId: transactionUserId as string,
          accountId: formState.accountId,
          name: formState.name || undefined,
          amount,
           ...(formState.kind !== 'initial_balance' && formState.kind !== 'transfer' && formState.categoryId ? { categoryId: formState.categoryId } : {}),
          kind: formState.kind,
          ...(formState.kind === 'transfer' && formState.toAccountId ? { toAccountId: formState.toAccountId } : {}),
          ...(formState.storeId ? { storeId: formState.storeId } : {}),
          ...(formState.recurringId ? { recurringId: formState.recurringId } : {}),
          ...(formState.loanId ? { loanId: formState.loanId } : {}),
          ...(formState.receiptPath ? { receiptPath: formState.receiptPath } : {}),
          transactionTime: trimmedTime || undefined,
          dayKey: formState.dayKey,
          occurredAt: Date.now(),
        } as any)
        devFinanceLog('form_create_ok', { ms: Date.now() - t0, result: createResult })
        result = { id: createResult.id as Id<'finance_transactions'> }
      }
      if (formState.kind === 'transfer' && result?.id && userId) {
        const sourceType = accounts.find((account) => account.id === formState.accountId)?.type
        const destinationType = accounts.find((account) => account.id === formState.toAccountId)?.type
        const sourceWealth = sourceType === 'savings' || sourceType === 'investment' ? sourceType : undefined
        const destinationWealth = destinationType === 'savings' || destinationType === 'investment' ? destinationType : undefined
        // Drop any previously persisted synthetic source-side line before
        // appending a fresh one so a cross-bucket resave stays idempotent.
        const userLines = formState.allocations.filter((line) => line.amount >= 0)
        const persistedAllocations = needsAllocation
          ? [
              ...userLines,
              ...(sourceWealth && destinationWealth && sourceWealth !== destinationWealth
                ? [{ pillar: sourceWealth, purpose: 'free' as const, amount: -amount, order: userLines.length }]
                : []),
            ]
          : []
        await wealthRepository.replaceAllocations(userId, String(result.id), persistedAllocations)
      }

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
        receiptPath: '',
        allocations: [],
      }))
      devFinanceLog('form_submit_done', { ms: Date.now() - t0 })
      return result?.id ?? null
    } catch (e) {
      devFinanceLog('form_submit_fail', { ms: Date.now() - t0, error: String(e) })
      const errorMessage = resolveErrorMessage(e)
      const lowerMessage = errorMessage.toLowerCase()
      const userFriendlyMessage = lowerMessage.includes('mismo scope')
        ? t('finance.validation_scope_mismatch')
        : lowerMessage.includes('no encontrado')
          ? t('finance.validation_not_found')
          : errorMessage
      setError(userFriendlyMessage)
      return null
    } finally {
      setIsSubmitting(false)
    }
  }, [formState, userId])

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
        receiptPath: '',
        allocations: [],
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

  return {
    editingId: formState.editingId,
    dayKey: formState.dayKey,
    kind: formState.kind,
    accountId: formState.accountId,
    name: formState.name,
    categoryText: formState.categoryText,
    categoryId: formState.categoryId,
    amountText: formState.amountText,
    toAccountId: formState.toAccountId,
    storeId: formState.storeId,
    splitGroupId: '',
    transactionTime: formState.transactionTime,
    receiptPath: formState.receiptPath,
    recurringId: formState.recurringId,
    loanId: formState.loanId,
    allocations: formState.allocations,
    showAllocation: formState.kind === 'transfer' && (() => {
      const source = accounts.find((account) => account.id === formState.accountId)?.type
      const destination = accounts.find((account) => account.id === formState.toAccountId)?.type
      return source !== destination && (source === 'savings' || source === 'investment' || destination === 'savings' || destination === 'investment')
    })(),
    selectedAccount,
    selectedCategory,
    parentCategories,
    accounts,
    stores,
    setEditingId,
    setDayKey,
    setKind,
    setAccountId,
    setCategoryText: handleCategorySelect,
    setCategoryId,
    setName,
    setAmountText,
    setToAccountId,
    setStoreId,
    setTransactionTime,
    setReceiptPath,
    setRecurringId,
    setLoanId,
    setAllocations,
    setEditingTransaction,
    resetForm,
    onSubmit,
    handleDelete,
    isSubmitting,
    error,
  }
}
