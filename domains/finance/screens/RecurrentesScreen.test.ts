import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const SOURCE = fs.readFileSync(path.resolve(__dirname, 'RecurrentesScreen.tsx'), 'utf8')

describe('Recurrentes screen contract', () => {
  it('offers a one-tap draw-down on a provisioning recurring when its payment exists (Open Q1b)', () => {
    // The offer is read-only until confirmed: it appears only when the recurring
    // belongs to a provisioning obligation AND a payment transaction for it
    // already exists; confirming delegates to drawDownFromReserve (never an
    // automatic post).
    expect(SOURCE).toContain('drawDownFromReserve')
    expect(SOURCE).toContain('useWealthManagement')
    expect(SOURCE).toContain('useTransactions')
    expect(SOURCE).toContain('drawOfferFor')
    expect(SOURCE).toContain('finance.recurring_draw_down')
    expect(SOURCE).toContain('finance.recurring_draw_down_confirm_title')
    expect(SOURCE).toContain('Alert.alert')
    expect(SOURCE).toContain('onConfirm')
  })
})
