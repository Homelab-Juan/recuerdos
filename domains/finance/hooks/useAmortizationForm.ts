import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage'
import { useCallback, useState } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { loanRepository } from '@/lib/repositories/finance/loanRepository'
import type { Id } from '@/lib/convex/queries'
import { toDayKey } from '@/shared/utils/dateUtils'

export type AmortizationType = 'partial' | 'full'
export type AmortizationStrategy = 'reduce_installment' | 'reduce_term'
export type AmortizationFeeType = 'fixed' | 'percentage'

export type UseAmortizationFormReturn = {
  dayKey: string
  setDayKey: (v: string) => void
  amount: string
  setAmount: (v: string) => void
  type: AmortizationType
  setType: (v: AmortizationType) => void
  strategy: AmortizationStrategy
  setStrategy: (v: AmortizationStrategy) => void
  feeType: AmortizationFeeType
  setFeeType: (v: AmortizationFeeType) => void
  feeValue: string
  setFeeValue: (v: string) => void
  accountId: Id<'finance_accounts'> | undefined
  setAccountId: (v: Id<'finance_accounts'> | undefined) => void
  error: string | null
  isSubmitting: boolean
  resetForm: () => void
  handleSubmit: () => Promise<boolean>
}

const INITIAL = {
  dayKey: toDayKey(new Date()),
  amount: '',
  type: 'partial' as AmortizationType,
  strategy: 'reduce_installment' as AmortizationStrategy,
  feeType: 'fixed' as AmortizationFeeType,
  feeValue: '0',
  accountId: undefined as Id<'finance_accounts'> | undefined,
}

export function useAmortizationForm(
  loanId: Id<'finance_loans'>,
  defaultAccountId?: Id<'finance_accounts'>,
): UseAmortizationFormReturn {
  const userId = useCurrentUserId()

  const [dayKey, setDayKey] = useState(INITIAL.dayKey)
  const [amount, setAmount] = useState(INITIAL.amount)
  const [type, setType] = useState<AmortizationType>(INITIAL.type)
  const [strategy, setStrategy] = useState<AmortizationStrategy>(INITIAL.strategy)
  const [feeType, setFeeType] = useState<AmortizationFeeType>(INITIAL.feeType)
  const [feeValue, setFeeValue] = useState(INITIAL.feeValue)
  const [accountId, setAccountId] = useState<Id<'finance_accounts'> | undefined>(
    defaultAccountId ?? INITIAL.accountId,
  )
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const resetForm = useCallback(() => {
    setDayKey(INITIAL.dayKey)
    setAmount(INITIAL.amount)
    setType(INITIAL.type)
    setStrategy(INITIAL.strategy)
    setFeeType(INITIAL.feeType)
    setFeeValue(INITIAL.feeValue)
    setAccountId(defaultAccountId ?? INITIAL.accountId)
    setError(null)
  }, [defaultAccountId])

  const handleSubmit = useCallback(async (): Promise<boolean> => {
    const parsedAmount = Number.parseFloat(amount.replace(',', '.'))
    const parsedFeeValue = Number.parseFloat(feeValue.replace(',', '.'))

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('El importe no es válido')
      return false
    }
    if (!Number.isFinite(parsedFeeValue) || parsedFeeValue < 0) {
      setError('La comisión no es válida')
      return false
    }
    if (!accountId) {
      setError('Selecciona una cuenta')
      return false
    }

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
  }, [
    userId,
    loanId,
    dayKey,
    amount,
    type,
    strategy,
    feeType,
    feeValue,
    accountId,
    resetForm,
  ])

  return {
    dayKey,
    setDayKey,
    amount,
    setAmount,
    type,
    setType,
    strategy,
    setStrategy,
    feeType,
    setFeeType,
    feeValue,
    setFeeValue,
    accountId,
    setAccountId,
    error,
    isSubmitting,
    resetForm,
    handleSubmit,
  }
}
