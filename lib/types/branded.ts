export type Brand<T, B extends string> = T & { readonly __brand: B }

export type AccountId    = Brand<string, 'AccountId'>
export type CategoryId   = Brand<string, 'CategoryId'>
export type TransactionId = Brand<string, 'TransactionId'>
export type LoanId       = Brand<string, 'LoanId'>
export type RecurringId  = Brand<string, 'RecurringId'>
export type StoreId      = Brand<string, 'StoreId'>
export type BudgetId     = Brand<string, 'BudgetId'>
export type GoalId       = Brand<string, 'GoalId'>
export type SavingId     = Brand<string, 'SavingId'>
export type UserId       = Brand<string, 'UserId'>
export type TrackerId    = Brand<string, 'TrackerId'>
export type RoutineId    = Brand<string, 'RoutineId'>
export type ExerciseId   = Brand<string, 'ExerciseId'>
export type LoanRatePeriodId      = Brand<string, 'LoanRatePeriodId'>
export type LoanAmortizationEventId = Brand<string, 'LoanAmortizationEventId'>
export type BudgetRuleId          = Brand<string, 'BudgetRuleId'>
