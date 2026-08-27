import {
  list,
  getById,
  create,
  update,
  deleteLoan,
} from './loanCrud'
import {
  listRatePeriods,
  addRatePeriod,
  applyRateReview,
} from './loanRateReview'
import {
  listAmortizationEvents,
  createAmortizationEvent,
  getDetail,
  getStatusList,
  getYearProjection,
  getListEffectiveBalances,
} from './loanAmortization'

export {
  listAmortizationEvents,
  createAmortizationEvent,
  getDetail,
  getStatusList,
  getYearProjection,
  getListEffectiveBalances,
} from './loanAmortization'
export { listRatePeriods, addRatePeriod, applyRateReview } from './loanRateReview'
export type { LoanEffectiveBalance, LoanStatusRow } from './loanAmortization'

export type { CreateLoanData } from './loanCrud'

export const loanRepository = {
  list,
  getById,
  create,
  update,
  deleteLoan,
  listRatePeriods,
  addRatePeriod,
  applyRateReview,
  listAmortizationEvents,
  createAmortizationEvent,
  getDetail,
  getStatusList,
  getYearProjection,
  getListEffectiveBalances,
  listEffectiveBalances: getListEffectiveBalances,
}
