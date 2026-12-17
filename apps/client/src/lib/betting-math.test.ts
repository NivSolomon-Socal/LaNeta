import { describe, expect, it } from 'vitest'
import { calcParlay, calcSimpleBet } from '@/lib/betting-math'

describe('calcSimpleBet', () => {
  it('computes payout, profit and implied probability', () => {
    const r = calcSimpleBet('100', '2.50')!
    expect(r.payout).toBeCloseTo(250)
    expect(r.profit).toBeCloseTo(150)
    expect(r.impliedProbability).toBeCloseTo(40)
  })

  it('rejects odds below 1.01, blank or non-numeric input', () => {
    expect(calcSimpleBet('100', '0.5')).toBeNull()
    expect(calcSimpleBet('100', '1')).toBeNull()
    expect(calcSimpleBet('100', '')).toBeNull()
    expect(calcSimpleBet('100', 'abc')).toBeNull()
  })

  it('rejects a zero, negative or blank stake', () => {
    expect(calcSimpleBet('0', '2')).toBeNull()
    expect(calcSimpleBet('-50', '2')).toBeNull()
    expect(calcSimpleBet('', '2')).toBeNull()
  })

  it('never reports an implied probability above 100%', () => {
    expect(calcSimpleBet('100', '1.01')!.impliedProbability).toBeLessThan(100)
  })
})

describe('calcParlay', () => {
  it('multiplies the legs and ignores blank ones', () => {
    const r = calcParlay('100', ['1.50', '2.00', ''])!
    expect(r.combinedOdds).toBeCloseTo(3)
    expect(r.payout).toBeCloseTo(300)
    expect(r.profit).toBeCloseTo(200)
  })

  it('is invalid with all legs blank, instead of odds of 1.00', () => {
    expect(calcParlay('100', ['', '', ''])).toBeNull()
  })

  it('needs at least two legs', () => {
    expect(calcParlay('100', ['2.00', '', ''])).toBeNull()
  })

  it('is invalid when any typed leg is below 1.01', () => {
    expect(calcParlay('100', ['2.00', '0.5'])).toBeNull()
    expect(calcParlay('100', ['2.00', 'x'])).toBeNull()
  })

  it('is invalid when the result overflows', () => {
    expect(calcParlay('1', Array(10).fill('1e40'))).toBeNull()
    expect(calcSimpleBet('1e308', '2.5')).toBeNull()
  })

  it('is invalid without a positive stake', () => {
    expect(calcParlay('0', ['2', '2'])).toBeNull()
    expect(calcParlay('-1', ['2', '2'])).toBeNull()
  })
})
