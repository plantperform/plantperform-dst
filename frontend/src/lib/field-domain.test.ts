import { describe, expect, it } from 'vitest'

import type { FieldRecord, FieldYearValue, RotationCandidateYearResult } from '@/api/types'
import { fromWire } from '@/api/wire'
import { fieldFertiliser } from '@/lib/fertiliser-overview'
import {
  changedFieldIds,
  computeFieldTotals,
  emptyMeasures,
  fieldFigure,
  fieldNNormPct,
  nNormTargetKgNHa,
  yieldResponse,
  formatCompactDkk,
  formatHectares,
  formatNumber,
  formatPerHa,
  formatSigned,
  formatWholeNumber,
  quotaLineHeightPct,
  summarizeCropDistribution,
  totalsFigure,
  totalsPerHa,
  isFieldCalculated,
  withoutCalculation,
  applyFieldYearValues,
  formatLockTooltip,
  rotationEconomicsMissing,
  summarizeCatchmentYearTotals,
  summarizeFieldYears,
  yearFeedUnitsPerHa,
} from '@/lib/field-domain'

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

const fields = [
  field({
    id: 'a',
    areaHa: 2,
    db2: 2000,
    nLoad: 10,
    leaching: 20,
    feedUnits: 100,
  }),
  field({
    id: 'b',
    areaHa: 3,
    db2: 3000,
    nLoad: 30,
    feedUnits: 0,
    quotaEligible: false,
  }),
  field({ id: 'c', areaHa: 5, db2: 999, nLoad: 999, rotationId: null }),
]

describe('stored compact field years', () => {
  it('uses stored FEN and fertilizer inputs without calculation reports', () => {
    const year = fromWire<FieldYearValue>({
      year: { afgrodeKode: 252, afgrodeNavn: 'Græs' },
      leachingKgNHa: 20, dbKrHa: 1000, fenFeHa: 125,
      forfrugtsvaerdiKgnHa: 10, tildeltHusdyrgodningUdnyttetKgnHa: 30,
      tildeltHandelsgodningKgnHa: 60, husdyrgodningOrganiskBundetKgnHa: 15,
      husdyrgodningTonPrHa: 5, afgrodeNormKgnHa: 100, nNormPct: 100,
      winterCover: { W: 1, EEA: 1 },
    })
    expect(yearFeedUnitsPerHa(year)).toBe(125)
    expect(year).not.toHaveProperty('dbDetail')
    expect(year.winterCover).toEqual({ W: 1, EEA: 1 })
    const selected = field({ areaHa: 2, retention: 50 })
    expect(applyFieldYearValues([selected], { field: [year] }, 0)[0])
      .toMatchObject({ db2: 2000, nLoad: 20, leaching: 40, feedUnits: 250 })
    expect(summarizeFieldYears([selected], { field: [year] }, [2035])[0])
      .toMatchObject({ year: 2035, totalDb2: 2000, totalNLoadKg: 20, totalFeedUnits: 250 })
    expect(fieldFertiliser([year], 0)).toEqual({
      cropNormKgNHa: 100, precedingCropValueKgNHa: 10, mineralFertiliserKgNHa: 60,
      manureUtilisedKgNHa: 30, manureOrganicBoundKgNHa: 15, autumnAllocatedKgNHa: 0,
      manureTonsPerHa: 5,
    })
  })
})

describe('formatLockTooltip', () => {
  it('shows the crops of a locked rotation with their codes', () => {
    const locked = field({
      cropRotation: [
        {
          cropCode: 210,
          cropName: 'Vårbyg, helsæd',
          undersownCropCode: null,
          undersownCropName: null,
        },
      ],
    })
    expect(formatLockTooltip(locked)).toContain('210 - Vårbyg, helsæd')
  })
})

describe('computeFieldTotals', () => {
  it('keeps the area each total is summed over', () => {
    expect(computeFieldTotals(fields, true)).toMatchObject({
      areaHa: 10,
      calculatedAreaHa: 5,
      nLoadAreaHa: 2,
    })
  })
})

describe('changedFieldIds', () => {
  const rotation = (...cropCodes: number[]) =>
    cropCodes.map((cropCode) => ({
      cropCode,
      cropName: '',
      undersownCropCode: null,
      undersownCropName: null,
    }))

  it('keeps a rotation that repeats the shorter crop history unchanged', () => {
    const history = [field({ imkId: 1, cropRotation: rotation(252, 252, 252) })]
    const simulation = [
      field({
        id: 'same',
        imkId: 1,
        cropRotation: rotation(...Array(8).fill(252)),
      }),
      field({
        id: 'other',
        imkId: 1,
        cropRotation: rotation(252, 1, 252, 252),
      }),
    ]
    expect(changedFieldIds(simulation, history)).toEqual(new Set(['other']))
  })

  it('compares a saved history without a rotation on its last years', () => {
    const history = [field({ imkId: 1, cropRotation: rotation(1, 11, 22) })]
    const savedHistory = rotation(5, 6, 7, 8, 9, 1, 11, 22)
    const simulation = [
      field({
        id: 'unoptimized',
        imkId: 1,
        rotationId: null,
        cropRotation: savedHistory,
      }),
      field({ id: 'rotation', imkId: 1, cropRotation: savedHistory }),
    ]
    expect(changedFieldIds(simulation, history)).toEqual(new Set(['rotation']))
  })
})

describe('quotaLineHeightPct', () => {
  it('lets the highest bar reach the top', () => {
    expect(quotaLineHeightPct([0.8, 2])).toBe(50)
    expect(quotaLineHeightPct([1, 4])).toBe(25)
  })

  it('tops the scale at 115 % of the kvote when every bar is under it', () => {
    expect(quotaLineHeightPct([0.6, 0.9])).toBeCloseTo(86.96, 2)
    expect(quotaLineHeightPct([1])).toBeCloseTo(86.96, 2)
    expect(quotaLineHeightPct([])).toBeCloseTo(86.96, 2)
  })
})

describe('totalsPerHa', () => {
  it('divides each total by the area it covers', () => {
    const totals = computeFieldTotals(fields, true)
    expect(totalsPerHa(totals, 'db2')).toBe(1000)
    expect(totalsPerHa(totals, 'feedUnits')).toBe(20)
    expect(totalsPerHa(totals, 'nLoad')).toBe(5)
    expect(totalsPerHa(totals, 'leaching')).toBe(10)
  })

  it('has no value without an area', () => {
    const totals = computeFieldTotals([field({ rotationId: null })], true)
    expect(totalsPerHa(totals, 'db2')).toBeNull()
    expect(totalsPerHa(totals, 'nLoad')).toBeNull()
  })
})

describe('fieldFigure', () => {
  it('shows the value per hectare with the total under it', () => {
    expect(fieldFigure(field({ areaHa: 5.38, db2: 9614.1 }), 'db2')).toEqual({
      value: '1.787 kr/ha',
      total: '9.614 kr i alt',
    })
    expect(fieldFigure(field({ areaHa: 5.38, nLoad: 3.82 }), 'nLoad')).toEqual({
      value: '0,7 kg N/ha',
      total: '3,8 kg N i alt',
    })
  })

  it('shows only the total without an area', () => {
    expect(fieldFigure(field({ areaHa: 0, db2: 120 }), 'db2')).toEqual({
      value: '120 kr',
    })
  })
})

describe('totalsFigure', () => {
  it('shows the farm per hectare with the total under it', () => {
    expect(totalsFigure(computeFieldTotals(fields, true), 'nLoad')).toEqual({
      value: '5 kg N/ha',
      total: '10 kg N i alt',
    })
  })
})

describe('a field without economics', () => {
  const locked = field({
    id: 'locked',
    areaHa: 4,
    db2: 0,
    nLoad: 8,
    economicsMissing: true,
  })

  it('leaves its area out of the DB2 average and keeps it in the others', () => {
    const totals = computeFieldTotals([fields[0], locked], true)
    expect(totals).toMatchObject({
      calculatedAreaHa: 6,
      economicsAreaHa: 2,
      db2: 2000,
    })
    expect(totalsPerHa(totals, 'db2')).toBe(1000)
    expect(totalsPerHa(totals, 'feedUnits')).toBeCloseTo(100 / 6)
  })

  it('shows no DB2 figure, but the other figures as usual', () => {
    expect(fieldFigure(locked, 'db2')).toEqual({ value: 'Ingen økonomi' })
    expect(fieldFigure(locked, 'nLoad')).toEqual({
      value: '2 kg N/ha',
      total: '8 kg N i alt',
    })
  })

  it('shows no DB2 total when no calculated field has economics', () => {
    expect(totalsFigure(computeFieldTotals([locked], true), 'db2')).toEqual({
      value: 'Ingen økonomi',
    })
  })

  const year = (dbDkkHa: number, economicsMissing = false) =>
    ({
      year: { cropCode: 1 },
      dbDkkHa,
      economicsMissing,
      leachingKgNHa: 20,
      feedUnitsPerHa: 0,
      winterCover: {},
    }) as FieldYearValue

  it('treats one year without economics as no figure for that year', () => {
    const applied = applyFieldYearValues(
      [field({ id: 'wheat', areaHa: 2 }), field({ id: 'carrot', areaHa: 2 })],
      { wheat: [year(6000)], carrot: [year(0, true)] },
      0,
    )
    expect(fieldFigure(applied[1], 'db2')).toEqual({ value: 'Ingen økonomi' })
    expect(totalsPerHa(computeFieldTotals(applied, true), 'db2')).toBe(6000)
  })

  it('takes every year to call a rotation without economics', () => {
    expect(rotationEconomicsMissing([])).toBe(false)
    expect(rotationEconomicsMissing([year(6000), year(0, true)])).toBe(false)
    expect(rotationEconomicsMissing([year(0, true), year(0, true)])).toBe(true)
    expect(
      rotationEconomicsMissing([
        {
          dbDetail: { economicsMissing: true },
        } as unknown as RotationCandidateYearResult,
      ]),
    ).toBe(true)
  })
})

describe('formatPerHa', () => {
  it('writes kroner and feed units whole and kg N with one decimal', () => {
    expect(formatPerHa(1787.3, 'db2')).toBe('1.787 kr/ha')
    expect(formatPerHa(6123.4, 'feedUnits')).toBe('6.123 FE/ha')
    expect(formatPerHa(0.71, 'nLoad')).toBe('0,7 kg N/ha')
    expect(formatPerHa(3.64, 'leaching')).toBe('3,6 kg N/ha')
  })
})

describe('summarizeCropDistribution', () => {
  const yearResult = (
    leachingKgNHa: number,
    cropCode = 1,
    cropName = 'Vårbyg',
  ): RotationCandidateYearResult => ({
    year: {
      cropCode,
      cropName,
      undersownCropCode: null,
      undersownCropName: null,
    },
    leachingKgNHa,
    leachingDetail: {},
    dbDkkHa: 0,
    dbDetail: {},
    precedingCropValueKgNHa: 0,
    appliedManureUtilisedKgNHa: 0,
    appliedMineralFertiliserKgNHa: 0,
    manureOrganicBoundKgNHa: 0,
    manureTonsPerHa: 0,
    cropNormKgNHa: null,
    nNormPct: 0,
  })

  it('excludes a non-kvotegivende mark from the udledning shown per crop', () => {
    const quotaField = field({ id: 'a', areaHa: 2, retention: 0 })
    const excludedField = field({
      id: 'b',
      areaHa: 3,
      retention: 0,
      quotaEligible: false,
    })
    const yearsByFieldId = {
      a: [yearResult(10)],
      b: [yearResult(10)],
    }
    const result = summarizeCropDistribution(
      [quotaField, excludedField],
      yearsByFieldId,
      null,
      'crop',
    )
    expect(result).toHaveLength(1)
    // Both marks count towards the crop's area, but only the quota-eligible
    // mark counts towards its udledning, in total and per hectare.
    expect(result[0].areaHa).toBe(5)
    expect(result[0].nLoadKg).toBe(20)
    expect(result[0].nLoadKgHa).toBe(10)
  })

  it('has no udledning per hectare for a crop only on non-kvotegivende marker', () => {
    const excludedField = field({
      id: 'b',
      areaHa: 3,
      retention: 0,
      quotaEligible: false,
    })
    const [share] = summarizeCropDistribution(
      [excludedField],
      { b: [yearResult(10)] },
      null,
      'crop',
    )
    expect(share.nLoadKg).toBe(0)
    expect(share.nLoadKgHa).toBeNull()
  })

  it('keeps crops that share a short name apart, under their codes and full names', () => {
    const shares = summarizeCropDistribution(
      [field({ id: 'a', areaHa: 2 }), field({ id: 'b', areaHa: 3 })],
      {
        a: [yearResult(10, 151, 'Kartofler, stivelses-')],
        b: [yearResult(10, 153, 'Kartofler, andre')],
      },
      null,
      'crop',
    )
    expect(shares.map(({ id, label, areaHa }) => ({ id, label, areaHa }))).toEqual([
      { id: '153', label: '153 - Kartofler, andre', areaHa: 3 },
      { id: '151', label: '151 - Kartofler, stivelses-', areaHa: 2 },
    ])
  })

  it('keeps the short name when no other crop shares it', () => {
    const shares = summarizeCropDistribution(
      [field({ id: 'a', areaHa: 2 }), field({ id: 'b', areaHa: 3 })],
      {
        a: [yearResult(10, 151, 'Kartofler, stivelses-')],
        b: [yearResult(10, 1, 'Vårbyg')],
      },
      null,
      'crop',
    )
    expect(shares.map(({ label }) => label).sort()).toEqual([
      'Kartofler',
      'Vårbyg',
    ])
  })

  it('adds the same crop code across marks into one share', () => {
    const shares = summarizeCropDistribution(
      [field({ id: 'a', areaHa: 2 }), field({ id: 'b', areaHa: 3 })],
      {
        a: [yearResult(10, 151, 'Kartofler, stivelses-')],
        b: [yearResult(10, 151, 'Kartofler, stivelses-')],
      },
      null,
      'crop',
    )
    expect(shares).toHaveLength(1)
    expect(shares[0].areaHa).toBe(5)
  })
})

const yearValue = (leachingKgNHa: number, cropCode = 1): FieldYearValue => ({
  year: {
    cropCode,
    cropName: 'Afgrøde',
    undersownCropCode: null,
    undersownCropName: null,
  },
  leachingKgNHa,
  dbDkkHa: 0,
  feedUnitsPerHa: 0,
  precedingCropValueKgNHa: 0,
  appliedManureUtilisedKgNHa: 0,
  appliedMineralFertiliserKgNHa: 0,
  manureOrganicBoundKgNHa: 0,
  manureTonsPerHa: 0,
  cropNormKgNHa: null,
  nNormPct: 100,
  winterCover: {},
})

describe('summarizeCatchmentYearTotals', () => {
  it('measures every year against the kvote of all kvotegivende marker', () => {
    const fields = [
      field({ id: 'barley', areaHa: 2, retention: 0, nLoadQuotaKgN: 100 }),
      // Permanent græs without a norm: no udvaskning and no economics, so
      // every figure of the year is 0.
      field({ id: 'grass', areaHa: 3, retention: 0, nLoadQuotaKgN: 50 }),
      field({ id: 'unassigned', rotationId: null, nLoadQuotaKgN: 25 }),
      field({ id: 'excluded', nLoadQuotaKgN: 10, quotaEligible: false }),
      field({ id: 'elsewhere', catchmentId: 9, nLoadQuotaKgN: 40 }),
    ]
    const totals = summarizeCatchmentYearTotals(
      fields,
      {
        barley: [yearValue(10), yearValue(20)],
        grass: [yearValue(0, 276), yearValue(0, 276)],
        excluded: [yearValue(30), yearValue(30)],
        elsewhere: [yearValue(5)],
      },
      [2035, 2036],
    )
    expect(totals.get(7)).toMatchObject({
      2035: { nLoadKg: 20, quotaKgN: 175 },
      2036: { nLoadKg: 40, quotaKgN: 175 },
    })
    expect(totals.get(9)).toMatchObject({ 2035: { nLoadKg: 5, quotaKgN: 40 } })
  })

  it('aligns the crop history to the comparison calendar without closing gaps', () => {
    const totals = summarizeCatchmentYearTotals(
      [field({ id: 'a', areaHa: 1 })],
      { a: [yearValue(10), yearValue(0, 0), yearValue(20)] },
      [2027, 2028, 2029, 2030],
    )
    expect(Object.keys(totals.get(7)!)).toEqual(['2027', '2029'])
  })
})

describe('a year where every figure is 0', () => {
  // Permanent græs without a norm: no udvaskning and no economics. The crop
  // history has years without a registered afgrøde, which is code 0.
  const PERMANENT_GRASS = 276
  const NO_CROP = 0
  const barley = field({ id: 'barley', areaHa: 2, retention: 0 })
  const grass = field({
    id: 'grass',
    areaHa: 3,
    retention: 0,
    rotationId: 'permanent:276:100',
    nLoadQuotaKgN: 4,
  })
  const yearsByFieldId = {
    barley: [yearValue(10), yearValue(10)],
    grass: [yearValue(0, PERMANENT_GRASS), yearValue(0, NO_CROP)],
  }

  it('counts the mark among the marker with figures for the year', () => {
    const totals = summarizeCatchmentYearTotals(
      [barley, grass],
      yearsByFieldId,
      [2027, 2028],
    )
    expect(totals.get(7)).toMatchObject({
      2027: { nLoadKg: 20, fieldCount: 2 },
      2028: { nLoadKg: 20, fieldCount: 1 },
    })
    expect(
      summarizeFieldYears([barley, grass], yearsByFieldId, [2027, 2028]).map(
        ({ fieldCount }) => fieldCount,
      ),
    ).toEqual([2, 1])
  })

  it('shows the mark as calculated in the year, with 0 kg N', () => {
    const [, withCrop] = applyFieldYearValues([barley, grass], yearsByFieldId, 0)
    expect(withCrop).toMatchObject({ rotationId: 'permanent:276:100', nLoad: 0 })
    expect(isFieldCalculated(withCrop, true)).toBe(true)
    expect(fieldFigure(withCrop, 'nLoad')).toEqual({
      value: '0 kg N/ha',
      total: '0 kg N i alt',
    })
  })

  it('shows the mark as not calculated in a year without an afgrøde', () => {
    const [, withoutCrop] = applyFieldYearValues(
      [barley, grass],
      yearsByFieldId,
      1,
    )
    expect(isFieldCalculated(withoutCrop, true)).toBe(false)
  })

  it('keeps the area of the afgrøde in the crop distribution', () => {
    const shares = summarizeCropDistribution(
      [barley, grass],
      yearsByFieldId,
      0,
      'crop',
    )
    expect(
      shares.map(({ id, areaHa }) => ({ id, areaHa })),
    ).toEqual(
      expect.arrayContaining([
        { id: '1', areaHa: 2 },
        { id: String(PERMANENT_GRASS), areaHa: 3 },
      ]),
    )
    expect(
      summarizeCropDistribution([barley, grass], yearsByFieldId, 1, 'crop').map(
        ({ id }) => id,
      ),
    ).toEqual(['1'])
  })
})

describe('formatSigned', () => {
  it('signs only a change that shows', () => {
    const kronerPerHa = (value: number) => formatPerHa(value, 'db2')
    expect(formatSigned(45.2, kronerPerHa)).toBe('+45 kr/ha')
    expect(formatSigned(-45.2, kronerPerHa)).toBe('−45 kr/ha')
    expect(formatSigned(0.3, kronerPerHa)).toBe('±0 kr/ha')
    expect(formatSigned(-0.3, kronerPerHa)).toBe('±0 kr/ha')
  })
})

describe('yield response in the walkthrough', () => {
  it('derives the normudbytte from the reduced yield', () => {
    const response = yieldResponse(85.5, 0.95)
    expect(response?.factor).toBe(0.95)
    expect(response?.normYield).toBeCloseTo(90)
  })

  it('has no response at full yield or without a factor', () => {
    expect(yieldResponse(90, 1)).toBeNull()
    expect(yieldResponse(90, undefined)).toBeNull()
  })

  it('caps the N at the N-norm level', () => {
    expect(nNormTargetKgNHa(206, 80)).toBeCloseTo(164.8)
  })
})

describe('number formatting', () => {
  it('shows at most one decimal with Danish separators', () => {
    expect(formatNumber(1234.56)).toBe('1.234,6')
    expect(formatNumber(3)).toBe('3')
  })

  it('rounds to a whole number', () => {
    expect(formatWholeNumber(1234.5)).toBe('1.235')
  })

  it('always shows one decimal for hectares', () => {
    expect(formatHectares(3)).toBe('3,0')
    expect(formatHectares(12.34)).toBe('12,3')
  })

  it('shortens kroner to t.kr and mio. kr', () => {
    expect(formatCompactDkk(850)).toBe('850 kr')
    expect(formatCompactDkk(12_400)).toBe('12 t.kr')
    expect(formatCompactDkk(1_250_000)).toBe('1,3 mio. kr')
  })
})

describe('N-norm level per mark', () => {
  it('reads the level from the candidate ID', () => {
    expect(fieldNNormPct(field({ rotationId: '315:4:80' }))).toBe(80)
    expect(fieldNNormPct(field({ rotationId: null }))).toBeNull()
  })
})

describe('withoutCalculation', () => {
  it('clears the farm figures so the marker show as not calculated', () => {
    const [cleared] = withoutCalculation([
      field({
        id: 'a',
        cropRotation: [
          {
            cropCode: 11,
            cropName: 'Vinterhvede',
            undersownCropCode: null,
            undersownCropName: null,
          },
        ],
        db2: 500,
        nLoad: 40,
        leaching: 30,
        feedUnits: 900,
      }),
    ])
    expect(cleared).toMatchObject({
      id: 'a',
      cropRotation: [],
      rotationId: null,
      db2: 0,
      nLoad: 0,
      leaching: 0,
      feedUnits: 0,
    })
    expect(isFieldCalculated(cleared, true)).toBe(false)
  })
})
