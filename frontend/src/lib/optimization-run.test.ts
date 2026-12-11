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
    const progress = { netDb2DkkPerYear: 1245000, optimalityGapPct: 2.31 }
    expect(optimizationProgressLabel(progress)).toContain('1.245.000 kr./år. Afstand til den øvre grænse: højst 2,4 %')
    expect(optimizationProgressLabel({ ...progress, optimalityGapPct: 0 })).toContain('højst 0 %')
  })
})

describe('optimizationStatusLabel', () => {
  it('rounds a time-limited plan’s gap upward in Danish', () => {
    const label = optimizationStatusLabel({ status: 'FEASIBLE', optimalityGapPct: 2.31 })

    expect(label).toContain('højst 2,4 %')
  })

  it('shows the measured gap for an early success', () => {
    const label = optimizationStatusLabel({ status: 'OPTIMAL', optimalityGapPct: 0.15 })

    expect(label).toContain('højst 0,2 %')
  })

  it('keeps the original status text for a saved plan without a gap', () => {
    const label = optimizationStatusLabel({ status: 'FEASIBLE' })

    expect(label).toBe('brugbar løsning, tidsgrænsen blev nået')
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
