import { describe, expect, it } from 'vitest'

import {
  optimizationProgressLabel,
  optimizationRunName,
  optimizationStatusLabel,
} from '@/lib/optimization-run'

describe('optimizationProgressLabel', () => {
  it('shows the search state until the first feasible solution', () => {
    expect(optimizationProgressLabel(null)).toBe('Søger efter første løsning…')
  })

  it('shows annual net DB2 without implying a bound before one is known', () => {
    expect(optimizationProgressLabel({ netDb2DkkPerYear: -12345, optimalityGapPct: null }))
      .toBe('Bedste netto-DB2 hidtil: -12.345 kr./år.')
  })

  it('rounds the upper bound upward and includes a known zero gap', () => {
    const progress = { netDb2DkkPerYear: 1245000, optimalityGapPct: 2.311 }
    expect(optimizationProgressLabel(progress)).toContain('1.245.000 kr./år. Afstand til den øvre grænse: højst 2,32 %')
    expect(optimizationProgressLabel({ ...progress, optimalityGapPct: 0 })).toContain('højst 0,00 %')
  })
})

describe('optimizationStatusLabel', () => {
  it('rounds a time-limited plan’s gap upward in Danish', () => {
    const label = optimizationStatusLabel({ status: 'FEASIBLE', optimalityGapPct: 2.311 })

    expect(label).toContain('højst 2,32 %')
  })

  it('compares the raw gap to the saved tolerance before rounding', () => {
    const result = { status: 'OPTIMAL' as const, gapLimitPct: 1 }
    expect(optimizationStatusLabel({ ...result, optimalityGapPct: 0.999 })).toBe('Optimal løsning')
    expect(optimizationStatusLabel({ ...result, optimalityGapPct: 1 })).toBe('Optimal løsning')
    expect(optimizationStatusLabel({ ...result, gapLimitPct: 0.1, optimalityGapPct: 0.101 })).toContain('højst 0,11 %')
    expect(optimizationStatusLabel({ status: 'OPTIMAL', optimalityGapPct: 0.299 })).toBe('Optimal løsning')
  })

  it('distinguishes a manual stop and leaves an unknown gap unknown', () => {
    const result = { status: 'FEASIBLE' as const, stoppedEarly: true }
    expect(optimizationStatusLabel(result)).toBe('Stoppet tidligt – bedste fundne løsning er gemt. Afstand til optimum ukendt')
    expect(optimizationStatusLabel({ ...result, optimalityGapPct: 0.2 })).toBe('Stoppet tidligt – bedste fundne løsning er gemt. Afstand til den øvre grænse for DB2 er højst 0,20 %')
    expect(optimizationStatusLabel({ status: 'OPTIMAL' })).toBe('Afstand til optimum ukendt')
  })

  it('shows the saved upper bound beside the field search after an early stop', () => {
    const result = { status: 'FEASIBLE' as const, stoppedEarly: true, gapLimitPct: 0.5 }
    const label = (optimalityGapPct: number | null) =>
      optimizationStatusLabel({ ...result, optimalityGapPct }, 'compact')

    expect(label(1.21)).toBe('Stoppet tidligt · Højst 1,21 % fra optimum')
    expect(label(0.5)).toBe('Stoppet tidligt · Højst 0,50 % fra optimum')
    expect(label(0.499)).toBe('Stoppet tidligt · Højst 0,50 % fra optimum')
    expect(label(0)).toBe('Stoppet tidligt · Højst 0,00 % fra optimum')
    expect(label(null)).toBe('Stoppet tidligt · Afstand til optimum ukendt')
    expect(optimizationStatusLabel({ status: 'OPTIMAL' }, 'compact')).toBe('Afstand til optimum ukendt')
  })
})

describe('optimizationRunName', () => {
  it('names the run after the type chosen in the dialog', () => {
    expect(optimizationRunName('optimize')).toBe(
      'Optimering (gennemsnit for perioden)',
    )
    expect(optimizationRunName('yearly')).toBe('Optimering (loft hvert år)')
  })
})
