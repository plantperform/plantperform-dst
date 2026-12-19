import { describe, expect, it } from 'vitest'

import type { FieldRecord, FieldYearValue, RotationOption } from '@/api/types'
import { fromWire } from '@/api/wire'
import { currentCropAreaHa, totalFieldAreaHa } from '@/lib/crop-area-limits'
import {
  totalFertiliser,
  type FertiliserFigures,
} from '@/lib/fertiliser-overview'
import {
  applyFieldYearValues,
  calculationAreaHa,
  computeFieldTotals,
  emptyMeasures,
  fieldFigure,
  formatDeductionAreaHa,
  summarizeFieldYears,
  totalsPerHa,
} from '@/lib/field-domain'
import { compareFields } from '@/lib/field-sort'
import { summarizeRotationDistribution } from '@/lib/rotation-overview'

const field = (overrides: Partial<FieldRecord>): FieldRecord => ({
  id: 'field',
  farmId: 'farm',
  imkId: null,
  catchmentId: 7,
  retention: null,
  soilTypeNumber: null,
  cropRotation: [],
  rotationId: 'r1',
  measures: emptyMeasures(),
  allowedRotationIds: [],
  db2: 0,
  nLoad: 0,
  leaching: 0,
  feedUnits: 0,
  name: 'field',
  areaHa: 1,
  inTakeoutPlan: '',
  nLoadLimitKgNHa: 0,
  nLoadQuotaKgN: 0,
  quotaEligible: true,
  geometry: null,
  ...overrides,
})

const barley = {
  cropCode: 1,
  cropName: 'Vårbyg',
  undersownCropCode: null,
  undersownCropName: null,
}

// 4 ha with 0.5 ha fradragsareal: every figure is on 3.5 ha.
const withDeduction = (overrides: Partial<FieldRecord> = {}) =>
  field({ id: 'a', areaHa: 4, deductionAreaHa: 0.5, ...overrides })
const whole = (overrides: Partial<FieldRecord> = {}) =>
  field({ id: 'b', areaHa: 2, ...overrides })

describe('calculationAreaHa', () => {
  it('is the markareal without the fradragsareal', () => {
    expect(calculationAreaHa({ areaHa: 12.5, deductionAreaHa: 0.25 })).toBe(
      12.25,
    )
  })

  it('is the whole markareal for a mark stored without a fradragsareal', () => {
    expect(calculationAreaHa({ areaHa: 12.5 })).toBe(12.5)
    expect(calculationAreaHa({ areaHa: 12.5, deductionAreaHa: null })).toBe(
      12.5,
    )
  })

  it('never goes below 0', () => {
    expect(calculationAreaHa({ areaHa: 1, deductionAreaHa: 1.5 })).toBe(0)
  })

  it('reads the fradragsareal from the backend field', () => {
    expect(fromWire({ areaHa: 4, fradragsarealHa: 0.5 })).toEqual({
      areaHa: 4,
      deductionAreaHa: 0.5,
    })
  })

  it('shows a fradragsareal with two decimals', () => {
    expect(formatDeductionAreaHa(0.5)).toBe('0,50')
  })
})

describe('a year of a mark with a fradragsareal', () => {
  const year = {
    year: barley,
    dbDkkHa: 1000,
    leachingKgNHa: 20,
    feedUnitsPerHa: 100,
    winterCover: {},
  } as FieldYearValue
  const selected = withDeduction({ retention: 50 })

  it('is multiplied by the calculation area', () => {
    expect(
      applyFieldYearValues([selected], { a: [year] }, 0)[0],
    ).toMatchObject({
      areaHa: 4,
      db2: 3500,
      leaching: 70,
      nLoad: 35,
      feedUnits: 350,
    })
  })

  it('counts in the yearly summary by the calculation area', () => {
    expect(summarizeFieldYears([selected], { a: [year] }, [2027])).toEqual([
      {
        year: 2027,
        totalNLoadKg: 35,
        totalDb2: 3500,
        totalFeedUnits: 350,
        fieldCount: 1,
      },
    ])
  })
})

describe('totals of marker with a fradragsareal', () => {
  const fields = [
    withDeduction({ db2: 3500, nLoad: 35, leaching: 70, feedUnits: 350 }),
    whole({ db2: 2000, nLoad: 20, leaching: 40, feedUnits: 200 }),
  ]
  const totals = computeFieldTotals(fields, true)

  it('keeps the markareal and the calculation area apart', () => {
    expect(totals.areaHa).toBe(6)
    expect(totals.calculationAreaHa).toBe(5.5)
    expect(totals.calculatedAreaHa).toBe(5.5)
    expect(totals.nLoadAreaHa).toBe(5.5)
    expect(totals.economicsAreaHa).toBe(5.5)
  })

  it('averages per ha over the calculation area', () => {
    expect(totalsPerHa(totals, 'db2')).toBe(1000)
    expect(totalsPerHa(totals, 'nLoad')).toBe(10)
    expect(totalsPerHa(totals, 'leaching')).toBe(20)
    expect(totalsPerHa(totals, 'feedUnits')).toBe(100)
  })

  it('shows a mark per ha of its calculation area', () => {
    expect(fieldFigure(fields[0], 'db2')).toEqual({
      value: '1.000 kr/ha',
      total: '3.500 kr i alt',
    })
  })

  it('sorts per ha of the calculation area', () => {
    // 3500 kr on 3.5 ha is 1000 kr/ha; on the whole 4 ha it would be 875.
    const other = field({ id: 'c', areaHa: 4, db2: 3600 })
    expect(
      compareFields(fields[0], other, { key: 'db2', direction: 'desc' }),
    ).toBeLessThan(0)
  })
})

describe('areas summed over marker with a fradragsareal', () => {
  const fields = [
    withDeduction({ cropRotation: [barley], rotationId: '315:4:80' }),
    whole({ rotationId: '315:7:100' }),
  ]

  it('sums the gødning over the calculation area', () => {
    const figures = { mineralFertiliserKgNHa: 100 } as FertiliserFigures
    const byFieldId = new Map([
      ['a', figures],
      ['b', figures],
    ])
    expect(
      totalFertiliser(fields, byFieldId, (row) => row.mineralFertiliserKgNHa),
    ).toEqual({ amount: 550, areaHa: 5.5 })
  })

  it('counts an afgrøde in calculation area for the afgrødearealkrav', () => {
    expect(totalFieldAreaHa(fields)).toBe(5.5)
    expect(currentCropAreaHa(fields, barley.cropCode)).toBe(3.5)
  })

  it('distributes the sædskifter by calculation area', () => {
    const rotations: RotationOption[] = []
    expect(summarizeRotationDistribution(fields, rotations)).toMatchObject([
      { rotationVariant: '315', areaHa: 5.5, share: 1, fieldCount: 2 },
    ])
  })
})
