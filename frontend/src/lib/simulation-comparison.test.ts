import { describe, expect, it } from 'vitest'

import type { EconomicsStatement, FieldRecord } from '@/api/types'
import {
  emptyMeasures,
  formatCompactDkk,
  ROTATION_CALENDAR_YEARS,
  type CatchmentTotalsByYear,
} from '@/lib/field-domain'
import {
  bestColumnIndex,
  catchmentQuotas,
  comparisonAvailability,
  comparisonCalendar,
  comparisonPeriod,
  curveCeilingPct,
  curveLeftPct,
  curveSegments,
  curveTopPct,
  defaultComparisonIds,
  coveredYearCount,
  describeCatchmentYearsOver,
  describeComparisonAvailability,
  describeComparisonVerdict,
  describeCurveLegend,
  describeEconomicsVerdict,
  describeFeedUnitRequirement,
  formatFeedUnits,
  formatKgN,
  formatStatementAmount,
  formatStatementLine,
  hasMissingYearValues,
  hasStatementPeriods,
  haveSameFieldPlans,
  listComparedCatchments,
  overlayCurveTone,
  parseComparisonIds,
  placeFeedUnitRequirements,
  rankByBalance,
  resolveComparisonIds,
  shareOfMax,
  sortComparison,
  STATEMENT_AVERAGE_PERIOD,
  STATEMENT_GROUPS,
  STATEMENT_RESULT,
  statementCropRows,
  statementFigures,
  statementPeriodLabel,
  statementPeriods,
  statementPostRows,
  summarizeCatchmentComparison,
  summarizeColumnQuota,
  toggleComparisonId,
  type CatchmentYearQuota,
  type ComparisonSort,
  type StatementUnit,
} from '@/lib/simulation-comparison'

const field = (id: string, rotationId: string | null): FieldRecord => ({
  id,
  farmId: 'farm',
  imkId: null,
  catchmentId: 7,
  retention: null,
  soilTypeNumber: null,
  cropRotation: [],
  rotationId,
  measures: emptyMeasures(),
  allowedRotationIds: [],
  db2: 0,
  nLoad: 0,
  leaching: 0,
  feedUnits: 0,
  name: id,
  areaHa: 1,
  inTakeoutPlan: '',
  nLoadLimitKgNHa: 0,
  nLoadQuotaKgN: 0,
  quotaEligible: true,
  geometry: null,
})

describe('parseComparisonIds', () => {
  it('reads comma separated ids and skips empty entries', () => {
    expect(parseComparisonIds(' a,b,,c ')).toEqual(['a', 'b', 'c'])
  })

  it('reads a missing parameter as no ids', () => {
    expect(parseComparisonIds(null)).toEqual([])
  })
})

describe('resolveComparisonIds', () => {
  it('keeps selectable ids in order without duplicates, at most three', () => {
    expect(
      resolveComparisonIds(
        ['unknown', 'a', 'a', 'b', 'c', 'd'],
        new Set(['a', 'b', 'c', 'd']),
      ),
    ).toEqual(['a', 'b', 'c'])
  })
})

describe('defaultComparisonIds', () => {
  it('picks the newest selectable simulations, at most three', () => {
    const simulations = [
      { id: 'oldest', createdAt: '2026-09-01T08:00:00Z' },
      { id: 'newest', createdAt: '2026-09-24T08:00:00Z' },
      { id: 'not-calculated', createdAt: '2026-09-25T08:00:00Z' },
      { id: 'middle', createdAt: '2026-09-10T08:00:00Z' },
      { id: 'newer', createdAt: '2026-09-20T08:00:00Z' },
    ]
    expect(
      defaultComparisonIds(
        simulations,
        new Set(['oldest', 'newest', 'middle', 'newer']),
      ),
    ).toEqual(['newest', 'newer', 'middle'])
  })
})

describe('toggleComparisonId', () => {
  it('adds an id at the end', () => {
    expect(toggleComparisonId(['a'], 'b')).toEqual(['a', 'b'])
  })

  it('removes a chosen id', () => {
    expect(toggleComparisonId(['a', 'b'], 'a')).toEqual(['b'])
  })

  it('adds nothing when three are chosen', () => {
    expect(toggleComparisonId(['a', 'b', 'c'], 'd')).toEqual(['a', 'b', 'c'])
  })
})

describe('comparisonAvailability', () => {
  it('is ready when every field is calculated', () => {
    expect(
      comparisonAvailability([field('1', 'r1'), field('2', 'r2')]),
    ).toEqual({ kind: 'ready' })
  })

  it('counts the fields that are not calculated', () => {
    expect(
      comparisonAvailability([
        field('1', 'r1'),
        field('2', null),
        field('3', null),
      ]),
    ).toEqual({ kind: 'partial', missingCount: 2 })
  })

  it('is not calculated when no field is', () => {
    expect(comparisonAvailability([field('1', null)])).toEqual({
      kind: 'uncalculated',
    })
    expect(comparisonAvailability([])).toEqual({ kind: 'uncalculated' })
  })
})

describe('describeComparisonAvailability', () => {
  it('says why a simulation cannot be chosen', () => {
    expect(describeComparisonAvailability({ kind: 'uncalculated' })).toBe(
      'Ikke beregnet',
    )
    expect(
      describeComparisonAvailability({ kind: 'partial', missingCount: 1 }),
    ).toBe('1 mark ikke beregnet')
    expect(
      describeComparisonAvailability({ kind: 'partial', missingCount: 3 }),
    ).toBe('3 marker ikke beregnet')
    expect(describeComparisonAvailability({ kind: 'ready' })).toBeNull()
  })
})

describe('bestColumnIndex', () => {
  it('finds the highest value', () => {
    expect(bestColumnIndex([100, 300, 200], 'highest', formatKgN)).toBe(1)
  })

  it('finds the lowest value', () => {
    expect(bestColumnIndex([100, 300, 200], 'lowest', formatKgN)).toBe(0)
  })

  it('marks nothing when the best values look the same', () => {
    expect(
      bestColumnIndex(
        [1_240_000, 1_210_000, 900_000],
        'highest',
        formatCompactDkk,
      ),
    ).toBeNull()
  })

  it('leaves out columns without a value', () => {
    expect(bestColumnIndex([null, 5, 7], 'lowest', formatKgN)).toBe(1)
  })

  it('marks nothing with fewer than two values', () => {
    expect(bestColumnIndex([null, 5], 'lowest', formatKgN)).toBeNull()
  })
})

describe('describeFeedUnitRequirement', () => {
  it('describes a minimum, a maximum and both', () => {
    expect(
      describeFeedUnitRequirement({
        minFeedUnits: 230_000,
        maxFeedUnits: null,
      }),
    ).toBe('Krav mindst 230.000 FE')
    expect(
      describeFeedUnitRequirement({
        minFeedUnits: null,
        maxFeedUnits: 250_000,
      }),
    ).toBe('Krav højst 250.000 FE')
    expect(
      describeFeedUnitRequirement({
        minFeedUnits: 200_000,
        maxFeedUnits: 250_000,
      }),
    ).toBe('Krav 200.000-250.000 FE')
  })

  it('has no text without a requirement', () => {
    expect(
      describeFeedUnitRequirement({ minFeedUnits: null, maxFeedUnits: null }),
    ).toBeNull()
  })
})

describe('placeFeedUnitRequirements', () => {
  it('puts a shared requirement under the row name', () => {
    const requirement = 'Krav mindst 230.000 FE'
    expect(
      placeFeedUnitRequirements([null, requirement, null, requirement]),
    ).toEqual({ label: requirement, cells: [null, null, null, null] })
  })

  it('puts different requirements under each cell', () => {
    expect(placeFeedUnitRequirements([null, 'A', 'B'])).toEqual({
      label: null,
      cells: [null, 'A', 'B'],
    })
  })

  it('has no text when no column has a requirement', () => {
    expect(placeFeedUnitRequirements([null, null])).toEqual({
      label: null,
      cells: [null, null],
    })
  })
})

describe('formatKgN and formatFeedUnits', () => {
  it('round to whole units with Danish thousands separators', () => {
    expect(formatKgN(1234.4)).toBe('1.234 kg N')
    expect(formatFeedUnits(230_000)).toBe('230.000 FE')
  })
})

const years = (entries: Record<number, [nLoadKg: number, quotaKgN: number]>) =>
  Object.fromEntries(
    Object.entries(entries).map(([year, [nLoadKg, quotaKgN]]) => [
      Number(year),
      { nLoadKg, quotaKgN, fieldCount: 1 },
    ]),
  )

describe('comparison calendar', () => {
  it('labels mixed saved periods without attributing differences to profiles alone', () => {
    const short = { history: false, calendarYears: [2027, 2028, 2029, 2030] }
    const legacy = { history: false, calendarYears: ROTATION_CALENDAR_YEARS }
    expect(comparisonPeriod([{ ...legacy, history: true }, short, short])).toBe('2027-2030')
    expect(comparisonPeriod([legacy, short])).toBe('2027-2030 og 2027-2034')
    const fields = [{ imkId: 1, rotationId: 'R' }] as FieldRecord[]
    expect(describeEconomicsVerdict([
      { title: 'A', fields, ownProfileName: 'A', calendarYears: short.calendarYears },
      { title: 'B', fields, ownProfileName: 'B', calendarYears: legacy.calendarYears },
    ])).toBeNull()
  })

  it('uses the returned calendar and leaves missing years blank on the shared axis', () => {
    const a = { calendarYears: [2035, 2036] }
    const b = { calendarYears: [2035, 2036, 2037] }
    const totals = new Map([[7, years({ 2035: [50, 100], 2036: [70, 100] })]])
    const row = summarizeCatchmentComparison(
      7, totals, undefined, undefined, false, comparisonCalendar([b, a]),
    )
    expect(row?.years.map(({ year, quotaPct }) => [year, quotaPct])).toEqual([
      [2035, 50], [2036, 70], [2037, null],
    ])
    expect(row?.average?.nLoadKg).toBe(60)
  })
})

describe('summarizeCatchmentComparison', () => {
  it('averages the years with a quota and gives each year in percent of the quota', () => {
    const totals: CatchmentTotalsByYear = new Map([
      [7, years({ 2027: [90, 100], 2028: [110, 100], 2029: [0, 0] })],
    ])
    expect(summarizeCatchmentComparison(7, totals, undefined, undefined, false, ROTATION_CALENDAR_YEARS)).toEqual({
      status: { catchmentId: 7, level: 'over', overYears: [2028] },
      complete: true,
      average: { nLoadKg: 100, quotaPct: 100 },
      years: [
        { year: 2027, quotaPct: 90, level: 'near' },
        { year: 2028, quotaPct: (110 / 100) * 100, level: 'over' },
        { year: 2029, quotaPct: null, level: 'noData' },
        { year: 2030, quotaPct: null, level: 'noData' },
        { year: 2031, quotaPct: null, level: 'noData' },
        { year: 2032, quotaPct: null, level: 'noData' },
        { year: 2033, quotaPct: null, level: 'noData' },
        { year: 2034, quotaPct: null, level: 'noData' },
      ],
    })
  })

  it('rates each year against its quota like the quota status', () => {
    const totals: CatchmentTotalsByYear = new Map([
      [
        7,
        years({
          2027: [89, 100],
          2028: [90, 100],
          2029: [100, 100],
          2030: [101, 100],
        }),
      ],
    ])
    expect(
      summarizeCatchmentComparison(7, totals)
        ?.years.slice(0, 4)
        .map(({ level }) => level),
    ).toEqual(['ok', 'near', 'near', 'over'])
    const traded = summarizeCatchmentComparison(
      7,
      totals,
      undefined,
      undefined,
      true,
    )
    expect(traded?.years.slice(0, 4).map(({ level }) => level)).toEqual([
      'ok',
      'ok',
      'ok',
      'over',
    ])
  })

  it('rates an opland that trades as within its limit when close to it', () => {
    const totals: CatchmentTotalsByYear = new Map([
      [7, years({ 2027: [95, 100], 2028: [90, 100] })],
    ])
    expect(summarizeCatchmentComparison(7, totals)?.status.level).toBe('near')
    expect(
      summarizeCatchmentComparison(7, totals, undefined, undefined, true)
        ?.status.level,
    ).toBe('ok')
    const limitFor = () => 130
    expect(
      summarizeCatchmentComparison(7, totals, undefined, limitFor, true)
        ?.years[0],
    ).toEqual({ year: 2027, quotaPct: 95, level: 'ok', limitPct: 130 })
    expect(
      summarizeCatchmentComparison(7, totals, undefined, limitFor)?.years[0]
        .limitPct,
    ).toBeUndefined()
  })

  it('has nothing to compare when the catchment has no quota', () => {
    const totals: CatchmentTotalsByYear = new Map([
      [7, years({ 2027: [40, 0] })],
    ])
    expect(summarizeCatchmentComparison(7, totals)).toBeNull()
    expect(summarizeCatchmentComparison(9, totals)).toBeNull()
  })

  it('measures a partly calculated catchment against its full quota', () => {
    const totals: CatchmentTotalsByYear = new Map([
      [7, years({ 2027: [60, 50], 2028: [40, 50] })],
    ])
    const comparison = summarizeCatchmentComparison(7, totals, 150)
    expect(comparison).toMatchObject({
      status: { catchmentId: 7, level: 'partial', overYears: [] },
      complete: false,
      average: { nLoadKg: 50, quotaPct: (100 / 300) * 100 },
    })
    expect(comparison?.years[0]).toEqual({
      year: 2027,
      quotaPct: (60 / 150) * 100,
      level: 'ok',
    })
  })

  it('has only the status when no field in the catchment has figures', () => {
    expect(summarizeCatchmentComparison(7, new Map(), 150)).toMatchObject({
      status: { catchmentId: 7, level: 'partial', overYears: [] },
      complete: false,
      average: null,
    })
  })

  it('measures each year against the kvote moved by a trade', () => {
    const totals: CatchmentTotalsByYear = new Map([
      [7, years({ 2027: [120, 100], 2028: [140, 100], 2029: [80, 100] })],
    ])
    // Bought 30 kg N each year, but sold 30 kg N in 2029.
    const trades: Record<number, number> = { 2027: 30, 2028: 30, 2029: -30 }
    const comparison = summarizeCatchmentComparison(
      7,
      totals,
      undefined,
      (_, year, quotaKgN) => quotaKgN + trades[year],
    )
    // 2027 is covered; 2028 is still over, and 2029 is over after the sale.
    expect(comparison?.status).toEqual({
      catchmentId: 7,
      level: 'over',
      overYears: [2028, 2029],
    })
    // The percentage stays of the kvote, the level follows the limit.
    expect(comparison?.years.slice(0, 3)).toEqual([
      { year: 2027, quotaPct: 120, level: 'near' },
      { year: 2028, quotaPct: 140, level: 'over' },
      { year: 2029, quotaPct: 80, level: 'over' },
    ])
  })

  it('keeps a year over the full quota when the catchment is partly calculated', () => {
    const totals: CatchmentTotalsByYear = new Map([
      [7, years({ 2027: [160, 100], 2028: [70, 100] })],
    ])
    expect(summarizeCatchmentComparison(7, totals, 150)).toMatchObject({
      status: { catchmentId: 7, level: 'over', overYears: [2027] },
      complete: false,
    })
  })
})

describe('listComparedCatchments', () => {
  it('lists catchments with a quota in any column, sorted by name', () => {
    const labels: Record<number, string> = {
      3: 'Øresund',
      4: 'Lillebælt',
      5: 'Limfjorden',
      9: 'Als Fjord',
    }
    const first: CatchmentTotalsByYear = new Map([
      [3, years({ 2027: [10, 100] })],
      [5, years({ 2027: [10, 0] })],
      [null, years({ 2027: [10, 0] })],
    ])
    const second: CatchmentTotalsByYear = new Map([
      [9, years({ 2027: [10, 100] })],
    ])
    expect(
      listComparedCatchments(
        [
          { catchments: first, partialQuotas: new Map([[4, 80]]) },
          { catchments: undefined, partialQuotas: new Map() },
          { catchments: second, partialQuotas: new Map() },
        ],
        (catchmentId) => labels[catchmentId],
      ),
    ).toEqual([
      { catchmentId: 9, label: 'Als Fjord' },
      { catchmentId: 4, label: 'Lillebælt' },
      { catchmentId: 3, label: 'Øresund' },
    ])
  })
})

describe('hasMissingYearValues', () => {
  it('needs values for every simulation field with a rotation', () => {
    const fields = [field('1', 'r1'), field('2', 'r2'), field('3', null)]
    expect(hasMissingYearValues(fields, { 1: [], 2: [] }, false)).toBe(false)
    expect(hasMissingYearValues(fields, { 1: [] }, false)).toBe(true)
  })

  it('needs values for every history field with numbers', () => {
    const withNumbers = { ...field('1', null), db2: 100 }
    const withoutNumbers = field('2', null)
    expect(
      hasMissingYearValues([withNumbers, withoutNumbers], { 1: [] }, true),
    ).toBe(false)
    expect(hasMissingYearValues([withNumbers, withoutNumbers], {}, true)).toBe(
      true,
    )
  })
})

describe('summarizeColumnQuota', () => {
  it('counts the years over the quota across catchments and the catchments with any', () => {
    const totals: CatchmentTotalsByYear = new Map([
      [3, years({ 2027: [110, 100], 2028: [120, 100], 2029: [90, 100] })],
      [7, years({ 2027: [50, 100] })],
    ])
    expect(summarizeColumnQuota([3, 7, 9], totals, new Map())).toEqual({
      yearsOver: 2,
      catchmentsOver: 1,
    })
  })

  it('counts a year covered by bought kvote as not over', () => {
    const totals: CatchmentTotalsByYear = new Map([
      [3, years({ 2027: [110, 100], 2028: [120, 100] })],
    ])
    // 15 kg N bought each year covers 2027 but not 2028.
    expect(
      summarizeColumnQuota(
        [3],
        totals,
        new Map(),
        (_, __, quota) => quota + 15,
      ),
    ).toEqual({ yearsOver: 1, catchmentsOver: 1 })
    expect(
      summarizeColumnQuota(
        [3],
        totals,
        new Map(),
        (_, __, quota) => quota + 20,
      ),
    ).toEqual({ yearsOver: 0, catchmentsOver: 0 })
  })
})

describe('rankByBalance', () => {
  it('puts the fewest years over the quota first and the highest DB2 among equals', () => {
    const ranked = rankByBalance([
      { key: 'a', db2PerHa: 500, yearsOver: 2 },
      { key: 'b', db2PerHa: 300, yearsOver: 0 },
      { key: 'c', db2PerHa: 900, yearsOver: 2 },
      { key: 'd', db2PerHa: 400, yearsOver: 0 },
      { key: 'e', db2PerHa: 1000, yearsOver: null },
    ])
    expect(ranked.map(({ key }) => key)).toEqual(['d', 'b', 'c', 'a', 'e'])
  })
})

describe('sortComparison', () => {
  const candidates = [
    { key: 'a', db2PerHa: 500, nLoadPerHa: 30, yearsOver: 2 },
    { key: 'b', db2PerHa: 300, nLoadPerHa: 10, yearsOver: 0 },
    { key: 'c', db2PerHa: 900, nLoadPerHa: 20, yearsOver: 2 },
    { key: 'd', db2PerHa: 400, nLoadPerHa: 40, yearsOver: 0 },
    { key: 'e', db2PerHa: null, nLoadPerHa: null, yearsOver: null },
  ]
  const keys = (sort: ComparisonSort) =>
    sortComparison(candidates, sort).map(({ key }) => key)

  it('orders by balance and by years over the quota the same way', () => {
    expect(keys('balance')).toEqual(['d', 'b', 'c', 'a', 'e'])
    expect(keys('yearsOver')).toEqual(['d', 'b', 'c', 'a', 'e'])
  })

  it('puts the highest DB2 or the lowest N load first and no figures last', () => {
    expect(keys('db2')).toEqual(['c', 'a', 'd', 'b', 'e'])
    expect(keys('nLoad')).toEqual(['b', 'c', 'a', 'd', 'e'])
  })
})

describe('overlayCurveTone', () => {
  it('draws the crop history, the best simulation and the rest in their own tone', () => {
    expect(overlayCurveTone({ key: 'history', history: true }, 'b', null)).toBe(
      'history',
    )
    expect(overlayCurveTone({ key: 'b', history: false }, 'b', null)).toBe(
      'best',
    )
    expect(overlayCurveTone({ key: 'c', history: false }, 'b', null)).toBe(
      'plain',
    )
  })

  it('dims every curve but the highlighted one', () => {
    expect(overlayCurveTone({ key: 'c', history: false }, 'b', 'c')).toBe(
      'highlighted',
    )
    expect(overlayCurveTone({ key: 'b', history: false }, 'b', 'c')).toBe(
      'dimmed',
    )
    expect(overlayCurveTone({ key: 'history', history: true }, 'b', 'c')).toBe(
      'dimmed',
    )
  })
})

describe('describeCurveLegend', () => {
  const years: CatchmentYearQuota[] = [
    { year: 2027, quotaPct: 138, level: 'over' },
    { year: 2028, quotaPct: null, level: 'noData' },
  ]

  it('shows the average until a year is hovered', () => {
    expect(describeCurveLegend(years, 76, null)).toEqual({
      text: 'Gns. 76 % af kvoten',
      level: null,
    })
  })

  it('shows the hovered year with its status', () => {
    expect(describeCurveLegend(years, 76, 0)).toEqual({
      text: '2027 · 138 %',
      level: 'over',
    })
    expect(describeCurveLegend(years, 76, 1)).toEqual({
      text: '2028 · ingen tal',
      level: null,
    })
  })

  it('has no figures without years', () => {
    expect(describeCurveLegend(null, null, 0)).toEqual({
      text: 'Ingen tal',
      level: null,
    })
  })
})

describe('describeComparisonVerdict', () => {
  const test3 = { title: 'Test3', yearsOver: 0 }

  it('names the only simulation under the quota', () => {
    expect(
      describeComparisonVerdict({
        best: test3,
        compliantCount: 1,
        simulationCount: 3,
      }),
    ).toBe(
      'Test3 giver den bedste balance: eneste simulering under kvoten i alle år og alle oplande.',
    )
  })

  it('picks the highest DB2 when several are under the quota', () => {
    expect(
      describeComparisonVerdict({
        best: test3,
        compliantCount: 2,
        simulationCount: 3,
      }),
    ).toBe(
      'Test3 giver den bedste balance: højeste dækningsbidrag af dem, der er under kvoten i alle år og alle oplande.',
    )
  })

  it('counts bought kvote in when the best one bought kvote', () => {
    const bought = {
      ...test3,
      quotaTrades: [{ tradeKgByYear: { 2027: -10, 2028: 30 } }],
    }
    expect(
      describeComparisonVerdict({
        best: bought,
        compliantCount: 1,
        simulationCount: 3,
      }),
    ).toBe(
      'Test3 giver den bedste balance: eneste simulering uden år over kvoten, når købt kvote tælles med.',
    )
    expect(
      describeComparisonVerdict({
        best: bought,
        compliantCount: 1,
        simulationCount: 1,
      }),
    ).toBe('Test3 er uden år over kvoten, når købt kvote tælles med.')

    expect(
      describeComparisonVerdict({
        best: { ...test3, quotaTrades: [{ tradeKgByYear: { 2027: -10 } }] },
        compliantCount: 2,
        simulationCount: 3,
      }),
    ).toBe(
      'Test3 giver den bedste balance: højeste dækningsbidrag af dem, der er under kvoten i alle år og alle oplande.',
    )
  })

  it('names the one closest to the quota when none keeps it', () => {
    expect(
      describeComparisonVerdict({
        best: { title: 'Test2', yearsOver: 4 },
        compliantCount: 0,
        simulationCount: 3,
      }),
    ).toBe(
      'Ingen simulering holder kvoten i alle år. Test2 kommer tættest på med 4 år over kvoten.',
    )
  })

  it('describes a single simulation on its own', () => {
    expect(
      describeComparisonVerdict({
        best: test3,
        compliantCount: 1,
        simulationCount: 1,
      }),
    ).toBe('Test3 holder kvoten i alle år og alle oplande.')
    expect(
      describeComparisonVerdict({
        best: { ...test3, yearsOver: 3 },
        compliantCount: 0,
        simulationCount: 1,
      }),
    ).toBe('Test3 holder ikke kvoten i alle år: 3 år over kvoten.')
  })

  it('has nothing to say without simulations or years', () => {
    expect(
      describeComparisonVerdict({
        best: { ...test3, yearsOver: null },
        compliantCount: 0,
        simulationCount: 1,
      }),
    ).toBeNull()
  })
})

describe('describeCatchmentYearsOver', () => {
  it('lists the years over the quota and says when there are none', () => {
    expect(
      describeCatchmentYearsOver({
        catchmentId: 7,
        level: 'over',
        overYears: [2029, 2031, 2032],
      }),
    ).toBe('over kvoten i 2029, 2031 og 2032')
    expect(
      describeCatchmentYearsOver({
        catchmentId: 7,
        level: 'near',
        overYears: [],
      }),
    ).toBe('under kvoten alle år')
    expect(
      describeCatchmentYearsOver(
        { catchmentId: 7, level: 'ok', overYears: [] },
        'efter kvotehandel',
      ),
    ).toBe('under kvoten alle år efter kvotehandel')
    expect(
      describeCatchmentYearsOver(
        { catchmentId: 7, level: 'ok', overYears: [] },
        'efter køb',
        4,
      ),
    ).toBe('4 år dækket af købt kvote')
    expect(
      coveredYearCount([
        { year: 2027, quotaPct: 120, level: 'ok', limitPct: 130 },
        { year: 2028, quotaPct: 90, level: 'ok', limitPct: 80 },
        { year: 2029, quotaPct: 140, level: 'over', limitPct: 130 },
        { year: 2030, quotaPct: 120, level: 'over' },
      ]),
    ).toBe(1)
    expect(
      describeCatchmentYearsOver(
        { catchmentId: 7, level: 'over', overYears: [2030] },
        'efter køb',
      ),
    ).toBe('over kvoten i 2030')
    expect(
      describeCatchmentYearsOver({
        catchmentId: 7,
        level: 'partial',
        overYears: [],
      }),
    ).toBe('delvist beregnet')
  })
})

describe('shareOfMax', () => {
  it('gives a value as a share of the largest one', () => {
    expect(shareOfMax(50, 200)).toBe(25)
    expect(shareOfMax(-10, 200)).toBe(0)
    expect(shareOfMax(10, 0)).toBe(0)
  })
})

describe('curve geometry', () => {
  it('leaves room above the quota and the highest year', () => {
    expect(curveCeilingPct([140, null, 5])).toBe(150)
    expect(curveCeilingPct([138, 133, 160])).toBe(170)
  })

  it('places a year in the middle of its column and 100 % on the quota line', () => {
    expect(curveLeftPct(0, 8)).toBe(6.25)
    expect(curveLeftPct(7, 8)).toBe(93.75)
    expect(curveTopPct(100, 150)).toBeCloseTo(36)
    expect(curveTopPct(150, 150)).toBe(8)
  })

  it('breaks the curve where a year has no value', () => {
    expect(curveSegments([150, 150, null, 150], 150)).toEqual([
      '12.5,8 37.5,8',
      '87.5,8',
    ])
  })
})

describe('catchmentQuotas', () => {
  it('sums the quota of the kvotegivende fields per catchment', () => {
    const fields = [
      { ...field('1', null), catchmentId: 3, nLoadQuotaKgN: 100 },
      { ...field('2', null), catchmentId: 3, nLoadQuotaKgN: 50 },
      {
        ...field('3', null),
        catchmentId: 3,
        nLoadQuotaKgN: 70,
        quotaEligible: false,
      },
      { ...field('4', null), catchmentId: null, nLoadQuotaKgN: 40 },
      { ...field('5', null), catchmentId: 9, nLoadQuotaKgN: 0 },
    ]
    expect(catchmentQuotas(fields)).toEqual(new Map([[3, 150]]))
  })
})

const plannedField = (
  imkId: number,
  rotationId: string | null,
): FieldRecord => ({
  ...field(`field-${imkId}`, rotationId),
  imkId,
})

describe('haveSameFieldPlans', () => {
  const plan = [plannedField(1, '11:1:100'), plannedField(2, '4:2:90')]

  it('recognises a copy with the same rotation on every field', () => {
    expect(
      haveSameFieldPlans(plan, [
        plannedField(2, '4:2:90'),
        plannedField(1, '11:1:100'),
      ]),
    ).toBe(true)
  })

  it('tells simulations apart when a rotation or a field differs', () => {
    expect(
      haveSameFieldPlans(plan, [
        plannedField(1, '11:1:100'),
        plannedField(2, '4:2:100'),
      ]),
    ).toBe(false)
    expect(haveSameFieldPlans(plan, [plannedField(1, '11:1:100')])).toBe(false)
    expect(
      haveSameFieldPlans(plan, [
        plannedField(1, '11:1:100'),
        plannedField(2, null),
      ]),
    ).toBe(false)
    expect(haveSameFieldPlans([], [])).toBe(false)
  })
})

describe('describeEconomicsVerdict', () => {
  const plan = [plannedField(1, '11:1:100')]
  const otherPlan = [plannedField(1, '4:2:90')]

  const column = (
    title: string,
    ownProfileName: string | null,
    fields = plan,
  ) => ({ title, ownProfileName, fields, calendarYears: ROTATION_CALENDAR_YEARS })

  it('points out two simulations with the same rotations and different profiles', () => {
    expect(
      describeEconomicsVerdict([
        column('Afgrødehistorik', null, otherPlan),
        column('Reduceret kvælstof', 'Bakkegården 2027'),
        column('Kopi', 'Forsigtig 2027'),
      ]),
    ).toBe(
      'Reduceret kvælstof og Kopi har samme sædskifter på alle marker, men regner med hver sin økonomiprofil, så forskellen i dækningsbidrag kommer fra profilerne.',
    )
  })

  it('says nothing when the rotations differ or the profiles are the same', () => {
    expect(
      describeEconomicsVerdict([
        column('Afgrødehistorik', null, otherPlan),
        column('Reduceret kvælstof', 'Bakkegården 2027'),
      ]),
    ).toBeNull()
    expect(
      describeEconomicsVerdict([
        column('Afgrødehistorik', null),
        column('Mere vintersæd', null),
      ]),
    ).toBeNull()
  })
})

describe('formatStatementLine', () => {
  const statement: EconomicsStatement = {
    areaHa: 40,
    revenue: 600_000,
    subsidy: 40_000,
    fertiliserCost: 100_000,
    otherFertilisers: 0,
    seed: 30_000,
    cropProtection: 50_000,
    fieldWork: 120_000,
    drying: 10_000,
    other: 0,
    totalCosts: 310_000,
    db: 330_000,
  }
  const figure = (label: string, unit: StatementUnit, from = statement) => {
    const line = [
      ...STATEMENT_GROUPS.flatMap(({ lines, total }) => [...lines, total]),
      STATEMENT_RESULT,
    ].find((candidate) => candidate.label === label)!
    return formatStatementLine(from, line, unit)
  }

  it('shows each line per hectare or for the whole simulation', () => {
    expect(figure('Indtægt', 'perHa')).toBe('15.000')
    expect(figure('Tilskud', 'perHa')).toBe('+1.000')
    expect(figure('Indtægter i alt', 'perHa')).toBe('16.000')
    expect(figure('Gødning', 'total')).toBe('−100.000')
    expect(figure('Markarbejde', 'total')).toBe('−120.000')
    expect(figure('Omkostninger i alt', 'total')).toBe('−310.000')
    expect(figure('Dækningsbidrag', 'total')).toBe('330.000')
  })

  it('shows a line without costs as 0 and a deficit with a minus', () => {
    expect(figure('Andre gødningsstoffer', 'perHa')).toBe('0')
    expect(
      figure('Dækningsbidrag', 'perHa', { ...statement, db: -2_000 }),
    ).toBe('−50')
  })

  it('shows any amount in the statement’s unit', () => {
    // A kvote payment of 8.000 kr a year on 40 ha.
    expect(formatStatementAmount(statement, -8_000, 'perHa')).toBe('−200')
    expect(formatStatementAmount(statement, -8_000, 'total')).toBe('−8.000')
    expect(
      formatStatementAmount({ ...statement, areaHa: 0 }, -8_000, 'perHa'),
    ).toBeNull()
  })

  it('has no figure per hectare without a calculated area', () => {
    expect(
      figure('Dækningsbidrag', 'perHa', { ...statement, areaHa: 0 }),
    ).toBeNull()
  })
})

const statementOf = (
  figures: Partial<EconomicsStatement> = {},
): EconomicsStatement => ({
  areaHa: 0,
  revenue: 0,
  subsidy: 0,
  fertiliserCost: 0,
  otherFertilisers: 0,
  seed: 0,
  cropProtection: 0,
  fieldWork: 0,
  drying: 0,
  other: 0,
  totalCosts: 0,
  db: 0,
  ...figures,
})

describe('statementFigures', () => {
  const statement = statementOf({
    areaHa: 40,
    revenue: 600_000,
    totalCosts: 310_000,
    db: 290_000,
    years: [
      { areaHa: 40, revenue: 700_000, totalCosts: 300_000, db: 400_000 },
      { areaHa: 40, revenue: 500_000, totalCosts: 320_000, db: 180_000 },
    ],
  })

  it('shows the average year as the statement itself', () => {
    expect(statementFigures(statement, STATEMENT_AVERAGE_PERIOD)).toBe(
      statement,
    )
  })

  it('fills in the lines a calendar year leaves out as 0', () => {
    expect(statementFigures(statement, '1')).toEqual(
      statementOf({
        areaHa: 40,
        revenue: 500_000,
        totalCosts: 320_000,
        db: 180_000,
      }),
    )
  })

  it('has no figures for a year the statement does not have', () => {
    expect(statementFigures(statement, '5')).toBeNull()
    expect(statementFigures(null, '0')).toBeNull()
    expect(statementFigures(undefined, STATEMENT_AVERAGE_PERIOD)).toBeNull()
  })

  it('can show a single year only of a statement that has the years', () => {
    expect(hasStatementPeriods(statement)).toBe(true)
    expect(hasStatementPeriods(statementOf({ areaHa: 40 }))).toBe(false)
    expect(hasStatementPeriods(null)).toBe(false)
  })

  it('names the average and each calendar year', () => {
    expect(statementPeriods(ROTATION_CALENDAR_YEARS)).toEqual([
      'average',
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
    ])
    expect(statementPeriodLabel(STATEMENT_AVERAGE_PERIOD, ROTATION_CALENDAR_YEARS)).toBe(
      'Gennemsnit pr. år',
    )
    expect(statementPeriodLabel('0', ROTATION_CALENDAR_YEARS)).toBe('2027')
    expect(statementPeriodLabel('7', ROTATION_CALENDAR_YEARS)).toBe('2034')
  })
})

const statementLine = (label: string) =>
  [
    ...STATEMENT_GROUPS.flatMap(({ lines, total }) => [...lines, total]),
    STATEMENT_RESULT,
  ].find((candidate) => candidate.label === label)!

describe('statementCropRows', () => {
  const revenue = statementLine('Indtægt')
  const wheat = {
    cropCode: 11,
    cropName: 'Vinterhvede',
    average: { areaHa: 10, revenue: 500_000 },
    years: [{ areaHa: 10, revenue: 800_000 }, { areaHa: 10 }],
  }
  const barley = {
    cropCode: 1,
    cropName: 'Vårbyg',
    average: { areaHa: 5, revenue: 100_000 },
    years: [
      { areaHa: 5, revenue: 100_000 },
      { areaHa: 5, revenue: 100_000 },
    ],
  }
  const statements = [
    statementOf({ crops: [barley, wheat] }),
    statementOf({ crops: [wheat] }),
    null,
  ]
  const revenues = (rows: ReturnType<typeof statementCropRows>) =>
    rows.map((row) => [
      row.cropCode,
      row.figures.map((figures) => figures?.revenue ?? null),
    ])

  it('lists the crops behind a line, the biggest first', () => {
    expect(
      revenues(
        statementCropRows(statements, revenue, STATEMENT_AVERAGE_PERIOD),
      ),
    ).toEqual([
      [11, [500_000, 500_000, null]],
      [1, [100_000, null, null]],
    ])
  })

  it('follows the chosen year and leaves out a crop with nothing on the line', () => {
    expect(revenues(statementCropRows(statements, revenue, '0'))).toEqual([
      [11, [800_000, 800_000, null]],
      [1, [100_000, null, null]],
    ])
    expect(revenues(statementCropRows(statements, revenue, '1'))).toEqual([
      [1, [100_000, null, null]],
    ])
  })

  it('has no rows for statements without the breakdown', () => {
    expect(
      statementCropRows(
        [statementOf(), null, undefined],
        revenue,
        STATEMENT_AVERAGE_PERIOD,
      ),
    ).toEqual([])
  })
})

describe('statementPostRows', () => {
  const statements = [
    statementOf({
      areaHa: 10,
      years: [{ areaHa: 10 }, { areaHa: 10 }],
      posts: {
        revenue: [
          { name: 'Udbytte', average: 400_000, years: [500_000, 300_000] },
        ],
        fertiliserCost: [
          {
            name: 'Handelsgødning, N',
            average: 50_000,
            years: [60_000, 40_000],
          },
          { name: 'Svovl', average: 5_000, years: [0, 10_000] },
        ],
      },
    }),
    statementOf({
      areaHa: 20,
      years: [{ areaHa: 20 }, { areaHa: 20 }],
      posts: {
        fertiliserCost: [
          {
            name: 'Handelsgødning, N',
            average: 80_000,
            years: [80_000, 80_000],
          },
        ],
      },
    }),
    null,
  ]
  const fertiliser = statementLine('Gødning')

  it('lists the posts of a line as the table shows the line, the biggest first', () => {
    expect(
      statementPostRows(
        statements,
        fertiliser,
        STATEMENT_AVERAGE_PERIOD,
        'total',
      ),
    ).toEqual([
      { name: 'Handelsgødning, N', cells: ['−50.000', '−80.000', null] },
      { name: 'Svovl', cells: ['−5.000', null, null] },
    ])
    expect(
      statementPostRows(
        statements,
        statementLine('Indtægt'),
        STATEMENT_AVERAGE_PERIOD,
        'total',
      ),
    ).toEqual([{ name: 'Udbytte', cells: ['400.000', null, null] }])
  })

  it('shows the posts per hectare of each statement', () => {
    expect(
      statementPostRows(
        statements,
        fertiliser,
        STATEMENT_AVERAGE_PERIOD,
        'perHa',
      )[0].cells,
    ).toEqual(['−5.000', '−4.000', null])
  })

  it('follows the chosen year and leaves out a post that is 0 in it', () => {
    expect(statementPostRows(statements, fertiliser, '0', 'total')).toEqual([
      { name: 'Handelsgødning, N', cells: ['−60.000', '−80.000', null] },
    ])
  })

  it('has no posts for a line without any', () => {
    for (const label of ['Tørring/lagring', 'Omkostninger i alt']) {
      expect(
        statementPostRows(
          statements,
          statementLine(label),
          STATEMENT_AVERAGE_PERIOD,
          'total',
        ),
      ).toEqual([])
    }
  })
})
