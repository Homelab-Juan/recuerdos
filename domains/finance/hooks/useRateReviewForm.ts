import { resolveErrorMessage } from '@/shared/utils/resolveErrorMessage'
import { useCallback, useState } from 'react'

import { useCurrentUserId } from '@/lib/auth'
import { loanRepository } from '@/lib/repositories/finance/loanRepository'
import type { Id } from '@/lib/convex/queries'
import { toDayKey } from '@/shared/utils/dateUtils'

export type UseRateReviewFormReturn = {
  reviewDayKey: string
  setReviewDayKey: (v: string) => void
  newRate: string
  setNewRate: (v: string) => void
  nextReviewDate: string
  setNextReviewDate: (v: string) => void
  error: string | null
  isSubmitting: boolean
  resetForm: () => void
  handleSubmit: () => Promise<boolean>
}

const INITIAL = {
  reviewDayKey: toDayKey(new Date()),
  newRate: '',
  nextReviewDate: '',
}

export function useRateReviewForm(loanId: Id<'finance_loans'>): UseRateReviewFormReturn {
  const userId = useCurrentUserId()

  const [reviewDayKey, setReviewDayKey] = useState(INITIAL.reviewDayKey)
  const [newRate, setNewRate] = useState(INITIAL.newRate)
  const [nextReviewDate, setNextReviewDate] = useState(INITIAL.nextReviewDate)
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const resetForm = useCallback(() => {
    setReviewDayKey(INITIAL.reviewDayKey)
    setNewRate(INITIAL.newRate)
    setNextReviewDate(INITIAL.nextReviewDate)
    setError(null)
  }, [])

  const handleSubmit = useCallback(async (): Promise<boolean> => {
    const parsedRate = Number.parseFloat(newRate.replace(',', '.'))
    if (!Number.isFinite(parsedRate) || parsedRate < 0) {
      setError('El tipo de interés no es válido')
      return false
    }
    setIsSubmitting(true)
    setError(null)
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await loanRepository.applyRateReview(loanId as string, {
        userId: userId as string,
        reviewDayKey,
        newRate: parsedRate,
        ...(nextReviewDate.trim() !== '' ? { newNextReviewDate: nextReviewDate } : {}),
      } as any)
      resetForm()
      return true
    } catch (err) {
      setError(resolveErrorMessage(err))
      return false
    } finally {
      setIsSubmitting(false)
    }
  }, [userId, loanId, newRate, reviewDayKey, nextReviewDate, resetForm])

  return {
    reviewDayKey,
    setReviewDayKey,
    newRate,
    setNewRate,
    nextReviewDate,
    setNextReviewDate,
    error,
    isSubmitting,
    resetForm,
    handleSubmit,
  }
}
