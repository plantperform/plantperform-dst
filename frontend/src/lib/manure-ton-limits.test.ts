import { describe, expect, it } from 'vitest'

import {
  manureContentText,
  manureLimitNText,
  manureN,
  manureTonLimitsError,
  storableManureTonLimits,
  usesManure,
} from '@/lib/manure-ton-limits'

const slurry = { nContentKgPerTon: 6, mineralSharePct: 75 }

describe('usesManure', () => {
  it('is true for konventionel only when organic N is allowed', () => {
    expect(usesManure({ farmingSystem: 'Konventionel', orgMineralN: 150 })).toBe(
      true,
    )
    expect(usesManure({ farmingSystem: 'Konventionel', orgMineralN: 0 })).toBe(
      false,
    )
  })

  it('is true for økologisk, which sends no allowed organic N', () => {
    expect(usesManure({ farmingSystem: 'Økologisk', orgMineralN: 0 })).toBe(
      true,
    )
  })
})

describe('manureN', () => {
  it('gives utilised N from the content and total N from the mineral share', () => {
    expect(manureN(5000, slurry)).toEqual({
      utilisedKgN: 30_000,
      totalKgN: 40_000,
    })
  })

  it('leaves out what the filled-in content cannot give', () => {
    expect(manureN(100, { ...slurry, nContentKgPerTon: 0 })).toEqual({
      utilisedKgN: null,
      totalKgN: null,
    })
    expect(manureN(100, { ...slurry, mineralSharePct: 0 })).toEqual({
      utilisedKgN: 600,
      totalKgN: null,
    })
  })
})

describe('manureLimitNText', () => {
  it('names both amounts of N', () => {
    expect(manureLimitNText(5000, slurry)).toBe(
      'Svarer til 30.000 kg udnyttet N og 40.000 kg total-N',
    )
  })

  it('has no text for an empty or negative limit', () => {
    expect(manureLimitNText(null, slurry)).toBeNull()
    expect(manureLimitNText(-1, slurry)).toBeNull()
  })

  it('keeps utilised N when total N cannot be worked out', () => {
    expect(manureLimitNText(10, { ...slurry, mineralSharePct: 0 })).toBe(
      'Svarer til 60 kg udnyttet N',
    )
  })
})

describe('manureContentText', () => {
  it('describes one tonne with a decimal where needed', () => {
    expect(
      manureContentText({ nContentKgPerTon: 3.5, mineralSharePct: 70 }),
    ).toBe('Et ton indeholder 3,5 kg udnyttet N og 5 kg total-N.')
  })

  it('has no text without a content', () => {
    expect(manureContentText({ ...slurry, nContentKgPerTon: 0 })).toBeNull()
  })
})

describe('manureTonLimitsError', () => {
  it('accepts empty, single and ordered limits', () => {
    for (const [minManureTons, maxManureTons] of [
      [null, null],
      [100, null],
      [null, 0],
      [100, 100],
    ]) {
      expect(
        manureTonLimitsError({ minManureTons, maxManureTons }),
      ).toBeNull()
    }
  })

  it('rejects a minimum above the maximum', () => {
    expect(
      manureTonLimitsError({ minManureTons: 200, maxManureTons: 100 }),
    ).toBe('Min. ton gylle er større end maks.')
  })

  it('rejects negative and non-numeric limits', () => {
    for (const minManureTons of [-1, Number.NaN]) {
      expect(
        manureTonLimitsError({ minManureTons, maxManureTons: null }),
      ).toBe('Grænserne skal være tal på mindst 0.')
    }
  })
})

describe('storableManureTonLimits', () => {
  it('keeps valid limits and only those two values', () => {
    const constraints = {
      minManureTons: 100,
      maxManureTons: 200,
      minFeedUnits: 1,
    }
    expect(storableManureTonLimits(constraints)).toEqual({
      minManureTons: 100,
      maxManureTons: 200,
    })
  })

  it('drops limits the backend would reject', () => {
    expect(
      storableManureTonLimits({ minManureTons: 200, maxManureTons: 100 }),
    ).toEqual({ minManureTons: null, maxManureTons: null })
  })
})
