import type {
  EconomicsStatement,
  FieldRecord,
  FieldYearValues,
  OptimizationConstraints,
  Simulation,
  SparseStatementFigures,
  StatementFigures,
  StatementLineKey,
} from '@/api/types'
import { COST_CATEGORIES, formatDbDkk, formatSignedDkk } from '@/lib/economics'
import {
  formatFieldCount,
  formatWholeNumber,
  groupFieldsByCatchment,
  isFieldCalculated,
  HISTORY_CALENDAR_YEARS,
  planningPeriod,
  perHa,
  perHaUnit,
  quotaPercent,
  quotaStatusLevel,
  summarizeCatchmentYearTotals,
  summarizeCropDistribution,
  type CatchmentTotalsByYear,
  type CatchmentYearTotals,
  type QuotaStatusLevel,
} from '@/lib/field-domain'
import {
  describeYears,
  partialCatchmentQuotas,
  summarizeCatchmentYearStatuses,
  tradedCatchmentYearStatus,
  type CatchmentYearStatus,
  type YearLimitFor,
} from '@/lib/simulation-overview'

export const MAX_COMPARED_SIMULATIONS = 3

// Runs share a start year. The longest saved calendar provides the axis;
// shorter runs have blank cells beyond their last harvest.
export const comparisonCalendar = (columns: { calendarYears: number[] }[]) =>
  columns.reduce<number[]>(
    (years, column) => column.calendarYears.length > years.length ? column.calendarYears : years,
    [],
  )

export const comparisonPeriod = (columns: { history: boolean; calendarYears: number[] }[]) => {
  const periods = columns
    .filter((column) => !column.history)
    .map((column) => planningPeriod(column.calendarYears))
  return [...new Set(periods)].sort().join(' og ') || 'de valgte perioder'
}

export const HISTORY_PERIOD = planningPeriod(HISTORY_CALENDAR_YEARS)

export const parseComparisonIds = (value: string | null): string[] =>
  (value ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '')

export const resolveComparisonIds = (
  requested: string[],
  selectable: ReadonlySet<string>,
): string[] => {
  const ids: string[] = []
  for (const id of requested) {
    if (ids.length === MAX_COMPARED_SIMULATIONS) break
    if (selectable.has(id) && !ids.includes(id)) ids.push(id)
  }
  return ids
}

const createdAtTime = (simulation: Pick<Simulation, 'createdAt'>): number =>
  Date.parse(simulation.createdAt) || 0

export const defaultComparisonIds = (
  simulations: Pick<Simulation, 'id' | 'createdAt'>[],
  selectable: ReadonlySet<string>,
): string[] =>
  simulations
    .filter((simulation) => selectable.has(simulation.id))
    .sort((left, right) => createdAtTime(right) - createdAtTime(left))
    .slice(0, MAX_COMPARED_SIMULATIONS)
    .map((simulation) => simulation.id)

export const toggleComparisonId = (ids: string[], id: string): string[] => {
  if (ids.includes(id)) return ids.filter((selected) => selected !== id)
  return ids.length < MAX_COMPARED_SIMULATIONS ? [...ids, id] : ids
}

export type ComparisonAvailability =
  | { kind: 'ready' }
  | { kind: 'uncalculated' }
  | { kind: 'partial'; missingCount: number }

export const comparisonAvailability = (
  fields: FieldRecord[],
): ComparisonAvailability => {
  const missingCount = fields.filter(
    (field) => !isFieldCalculated(field, true),
  ).length
  if (missingCount === fields.length) return { kind: 'uncalculated' }
  if (missingCount > 0) return { kind: 'partial', missingCount }
  return { kind: 'ready' }
}

export const describeComparisonAvailability = (
  availability: ComparisonAvailability,
): string | null => {
  if (availability.kind === 'uncalculated') return 'Ikke beregnet'
  if (availability.kind === 'partial') {
    return `${formatFieldCount(availability.missingCount)} ikke beregnet`
  }
  return null
}

export type BestDirection = 'highest' | 'lowest'

export const bestColumnIndex = (
  values: (number | null)[],
  direction: BestDirection,
  format: (value: number) => string,
): number | null => {
  const present = values.flatMap((value, index) =>
    value === null ? [] : [{ value, index }],
  )
  if (present.length < 2) return null
  const best = present.reduce((winner, candidate) => {
    const better =
      direction === 'highest'
        ? candidate.value > winner.value
        : candidate.value < winner.value
    return better ? candidate : winner
  })
  const bestText = format(best.value)
  const ties = present.filter((entry) => format(entry.value) === bestText)
  return ties.length === 1 ? best.index : null
}

export const formatKgN = (value: number): string =>
  `${formatWholeNumber(value)} kg N`

export const formatFeedUnits = (value: number): string =>
  `${formatWholeNumber(value)} FE`

export const describeFeedUnitRequirement = ({
  minFeedUnits,
  maxFeedUnits,
}: Pick<OptimizationConstraints, 'minFeedUnits' | 'maxFeedUnits'>):
  | string
  | null => {
  if (minFeedUnits !== null && maxFeedUnits !== null) {
    return `Krav ${formatWholeNumber(minFeedUnits)}-${formatFeedUnits(maxFeedUnits)}`
  }
  if (minFeedUnits !== null) {
    return `Krav mindst ${formatFeedUnits(minFeedUnits)}`
  }
  if (maxFeedUnits !== null) {
    return `Krav højst ${formatFeedUnits(maxFeedUnits)}`
  }
  return null
}

export type FeedUnitRequirementPlacement = {
  label: string | null
  cells: (string | null)[]
}

export const placeFeedUnitRequirements = (
  requirements: (string | null)[],
): FeedUnitRequirementPlacement => {
  const distinct = [
    ...new Set(
      requirements.filter(
        (requirement): requirement is string => requirement !== null,
      ),
    ),
  ]
  if (distinct.length > 1) return { label: null, cells: requirements }
  return {
    label: distinct.length === 1 ? distinct[0] : null,
    cells: requirements.map(() => null),
  }
}

export type CatchmentYearQuota = {
  year: number
  quotaPct: number | null
  level: QuotaStatusLevel
  limitPct?: number
}

export type CatchmentAverage = {
  nLoadKg: number
  quotaPct: number
}

export type CatchmentComparison = {
  status: CatchmentYearStatus
  complete: boolean
  average: CatchmentAverage | null
  years: CatchmentYearQuota[]
}

// limitFor: the limit an opland is held to in a year, given its kvote; the
// status measures against it. A simulation that traded passes its kvote
// moved by the trade. The percentage is always of the kvote.
export const summarizeCatchmentComparison = (
  catchmentId: number,
  totalsByYear: CatchmentTotalsByYear,
  partialQuotaKgN?: number,
  limitFor?: YearLimitFor,
  traded = false,
  calendarYears?: number[],
): CatchmentComparison | null => {
  const byYear: Record<number, CatchmentYearTotals> =
    totalsByYear.get(catchmentId) ?? {}
  const yearQuotaKgN = (year: number): number =>
    byYear[year] === undefined ? 0 : (partialQuotaKgN ?? byYear[year].quotaKgN)
  const years = calendarYears ?? Object.keys(byYear).map(Number)
  const quotaYears = years.filter((year) => yearQuotaKgN(year) > 0)
  if (quotaYears.length === 0 && partialQuotaKgN === undefined) return null
  const single: CatchmentTotalsByYear = new Map([[catchmentId, byYear]])
  const [yearStatus] = summarizeCatchmentYearStatuses(
    single,
    partialQuotaKgN === undefined
      ? new Map()
      : new Map([[catchmentId, partialQuotaKgN]]),
    limitFor,
  )
  const status = traded ? tradedCatchmentYearStatus(yearStatus) : yearStatus
  // No kvote, no limit: a trade does not make one.
  const yearLimitKgN = (year: number): number =>
    limitFor && yearQuotaKgN(year) > 0
      ? limitFor(catchmentId, year, yearQuotaKgN(year))
      : yearQuotaKgN(year)
  const nLoadKg = quotaYears.reduce(
    (sum, year) => sum + byYear[year].nLoadKg,
    0,
  )
  const quotaKgN = quotaYears.reduce((sum, year) => sum + yearQuotaKgN(year), 0)
  return {
    status,
    complete: partialQuotaKgN === undefined,
    average:
      quotaYears.length === 0
        ? null
        : {
            nLoadKg: nLoadKg / quotaYears.length,
            quotaPct: quotaPercent(nLoadKg, quotaKgN) ?? 0,
          },
    years: years.map((year) => {
      const yearNLoadKg = byYear[year]?.nLoadKg ?? 0
      const level = quotaStatusLevel(yearNLoadKg, yearLimitKgN(year), true)
      const limitPct = traded
        ? quotaPercent(yearLimitKgN(year), yearQuotaKgN(year))
        : null
      return {
        year,
        quotaPct: quotaPercent(yearNLoadKg, yearQuotaKgN(year)),
        level: traded && level === 'near' ? 'ok' : level,
        ...(limitPct === null ? {} : { limitPct }),
      }
    }),
  }
}

export type ComparedCatchment = {
  catchmentId: number
  label: string
}

export const listComparedCatchments = (
  columns: {
    catchments: CatchmentTotalsByYear | undefined
    partialQuotas: ReadonlyMap<number, number>
  }[],
  labelOf: (catchmentId: number) => string,
): ComparedCatchment[] => {
  const catchmentIds = new Set<number>()
  for (const { catchments, partialQuotas } of columns) {
    for (const catchmentId of partialQuotas.keys())
      catchmentIds.add(catchmentId)
    if (!catchments) continue
    for (const [catchmentId, byYear] of catchments) {
      if (catchmentId === null) continue
      if (Object.values(byYear).some((totals) => totals.quotaKgN > 0)) {
        catchmentIds.add(catchmentId)
      }
    }
  }
  return [...catchmentIds]
    .map((catchmentId) => ({ catchmentId, label: labelOf(catchmentId) }))
    .sort((left, right) => left.label.localeCompare(right.label, 'da-DK'))
}

export const hasMissingYearValues = (
  fields: FieldRecord[],
  yearsByFieldId: FieldYearValues,
  history: boolean,
): boolean =>
  fields.some(
    (field) =>
      isFieldCalculated(field, !history) && !(field.id in yearsByFieldId),
  )

export const comparisonFigures = (
  fields: FieldRecord[],
  values: FieldYearValues | undefined,
  calendarYears: number[],
  history: boolean,
) => {
  const complete = values && !hasMissingYearValues(fields, values, history)
  return {
    fields,
    history,
    calendarYears,
    partialQuotas: partialCatchmentQuotas(fields, !history),
    catchments: complete ? summarizeCatchmentYearTotals(fields, values, calendarYears) : undefined,
    cropShares: complete ? summarizeCropDistribution(fields, values, null, 'group') : undefined,
  }
}

export type ColumnQuotaSummary = {
  yearsOver: number
  catchmentsOver: number
}

export const summarizeColumnQuota = (
  catchmentIds: number[],
  totalsByYear: CatchmentTotalsByYear,
  partialQuotas: ReadonlyMap<number, number>,
  limitFor?: YearLimitFor,
): ColumnQuotaSummary => {
  let yearsOver = 0
  let catchmentsOver = 0
  for (const catchmentId of catchmentIds) {
    const over =
      summarizeCatchmentComparison(
        catchmentId,
        totalsByYear,
        partialQuotas.get(catchmentId),
        limitFor,
      )?.status.overYears.length ?? 0
    yearsOver += over
    if (over > 0) catchmentsOver += 1
  }
  return { yearsOver, catchmentsOver }
}

export type BalanceCandidate = {
  db2PerHa: number | null
  yearsOver: number | null
}

const db2ForRanking = (candidate: BalanceCandidate): number =>
  candidate.db2PerHa ?? Number.MIN_SAFE_INTEGER

export const rankByBalance = <T extends BalanceCandidate>(
  candidates: T[],
): T[] =>
  [...candidates].sort((left, right) => {
    if (left.yearsOver === null || right.yearsOver === null) {
      return Number(left.yearsOver === null) - Number(right.yearsOver === null)
    }
    return (
      left.yearsOver - right.yearsOver ||
      db2ForRanking(right) - db2ForRanking(left)
    )
  })

export type ComparisonSort = 'balance' | 'db2' | 'nLoad' | 'yearsOver'

export const COMPARISON_SORT_LABELS: Record<ComparisonSort, string> = {
  balance: 'bedste balance',
  db2: 'dækningsbidrag',
  nLoad: 'udledning',
  yearsOver: 'år over kvoten',
}

export type SortCandidate = BalanceCandidate & { nLoadPerHa: number | null }

const nullsLast = (left: number | null, right: number | null): number =>
  Number(left === null) - Number(right === null)

export const sortComparison = <T extends SortCandidate>(
  candidates: T[],
  sort: ComparisonSort,
): T[] => {
  const ranked = rankByBalance(candidates)
  if (sort === 'db2') {
    return ranked.sort(
      (left, right) =>
        nullsLast(left.db2PerHa, right.db2PerHa) ||
        (right.db2PerHa ?? 0) - (left.db2PerHa ?? 0),
    )
  }
  if (sort === 'nLoad') {
    return ranked.sort(
      (left, right) =>
        nullsLast(left.nLoadPerHa, right.nLoadPerHa) ||
        (left.nLoadPerHa ?? 0) - (right.nLoadPerHa ?? 0),
    )
  }
  return ranked
}

export const formatYears = (count: number): string => `${count} år`

export type ComparisonVerdictInput = {
  best: {
    title: string
    yearsOver: number | null
    quotaTrades?: readonly { tradeKgByYear: Record<number, number> }[]
  }
  compliantCount: number
  simulationCount: number
}

const COUNTING_BOUGHT = 'uden år over kvoten, når købt kvote tælles med'

export const describeComparisonVerdict = ({
  best,
  compliantCount,
  simulationCount,
}: ComparisonVerdictInput): string | null => {
  if (best.yearsOver === null || simulationCount === 0) return null
  if (best.yearsOver > 0) {
    return simulationCount === 1
      ? `${best.title} holder ikke kvoten i alle år: ${formatYears(best.yearsOver)} over kvoten.`
      : `Ingen simulering holder kvoten i alle år. ${best.title} kommer tættest på med ${formatYears(best.yearsOver)} over kvoten.`
  }
  const bought = (best.quotaTrades ?? []).some((trade) =>
    Object.values(trade.tradeKgByYear).some((kg) => kg > 0),
  )
  if (simulationCount === 1) {
    return bought
      ? `${best.title} er ${COUNTING_BOUGHT}.`
      : `${best.title} holder kvoten i alle år og alle oplande.`
  }
  const reason =
    compliantCount === 1
      ? bought
        ? `eneste simulering ${COUNTING_BOUGHT}`
        : 'eneste simulering under kvoten i alle år og alle oplande'
      : bought
        ? `højeste dækningsbidrag af dem ${COUNTING_BOUGHT}`
        : 'højeste dækningsbidrag af dem, der er under kvoten i alle år og alle oplande'
  return `${best.title} giver den bedste balance: ${reason}.`
}

export const coveredYearCount = (years: CatchmentYearQuota[]): number =>
  years.filter(
    ({ quotaPct, level, limitPct }) =>
      limitPct !== undefined &&
      quotaPct !== null &&
      quotaPct > 100 &&
      level !== 'over',
  ).length

export const describeCatchmentYearsOver = (
  status: CatchmentYearStatus,
  afterTrade = '',
  coveredCount = 0,
): string => {
  if (status.level === 'over') {
    return `over kvoten i ${describeYears(status.overYears)}`
  }
  if (status.level === 'partial') return 'delvist beregnet'
  if (status.level === 'noData') return 'ingen kvote'
  if (coveredCount > 0) {
    return `${formatYears(coveredCount)} dækket af købt kvote`
  }
  return afterTrade
    ? `under kvoten alle år ${afterTrade}`
    : 'under kvoten alle år'
}

export const shareOfMax = (value: number, max: number): number =>
  max > 0 ? (Math.max(value, 0) / max) * 100 : 0

export const curveCeilingPct = (values: (number | null)[]): number => {
  const highest = Math.max(
    0,
    ...values.filter((value): value is number => value !== null),
  )
  return Math.max(150, Math.ceil(highest / 10) * 10 + 10)
}

export const curveTopPct = (quotaPct: number, ceilingPct: number): number =>
  8 + (1 - quotaPct / ceilingPct) * 84

export const curveLeftPct = (index: number, count: number): number =>
  ((index + 0.5) / count) * 100

export const curveSegments = (
  values: (number | null)[],
  ceilingPct: number,
): string[] => {
  const segments: string[] = []
  let points: string[] = []
  values.forEach((value, index) => {
    if (value === null) {
      if (points.length > 0) segments.push(points.join(' '))
      points = []
      return
    }
    points.push(
      `${curveLeftPct(index, values.length)},${curveTopPct(value, ceilingPct)}`,
    )
  })
  if (points.length > 0) segments.push(points.join(' '))
  return segments
}

export const catchmentQuotas = (fields: FieldRecord[]): Map<number, number> =>
  new Map(
    groupFieldsByCatchment(fields, false).flatMap(({ catchmentId, totals }) =>
      catchmentId !== null && totals.nLoadQuotaKgN > 0
        ? [[catchmentId, totals.nLoadQuotaKgN] as const]
        : [],
    ),
  )

export type CurveTone = 'plain' | 'history' | 'best' | 'highlighted' | 'dimmed'

export const overlayCurveTone = (
  row: { key: string; history: boolean },
  bestKey: string | null,
  highlightedKey: string | null,
): CurveTone => {
  if (highlightedKey !== null) {
    return row.key === highlightedKey ? 'highlighted' : 'dimmed'
  }
  if (row.history) return 'history'
  return row.key === bestKey ? 'best' : 'plain'
}

export type CurveLegend = {
  text: string
  level: QuotaStatusLevel | null
}

export const describeCurveLegend = (
  years: CatchmentYearQuota[] | null,
  averagePct: number | null,
  hoveredYear: number | null,
): CurveLegend => {
  if (years === null) return { text: 'Ingen tal', level: null }
  if (hoveredYear === null) {
    return {
      text:
        averagePct === null
          ? 'Ingen tal'
          : `Gns. ${formatWholeNumber(averagePct)} % af kvoten`,
      level: null,
    }
  }
  const { year, quotaPct, level } = years[hoveredYear]
  return quotaPct === null
    ? { text: `${year} · ingen tal`, level: null }
    : { text: `${year} · ${formatWholeNumber(quotaPct)} %`, level }
}

export const haveSameFieldPlans = (
  left: FieldRecord[],
  right: FieldRecord[],
): boolean => {
  if (left.length === 0 || left.length !== right.length) return false
  const rotationByImkId = new Map(
    right.map((field) => [field.imkId, field.rotationId]),
  )
  return left.every(
    (field) =>
      field.imkId !== null &&
      field.rotationId !== null &&
      rotationByImkId.get(field.imkId) === field.rotationId,
  )
}

type EconomicsVerdictColumn = {
  title: string
  calendarYears: number[]
  ownProfileName: string | null
  fields: FieldRecord[]
}

export const describeEconomicsVerdict = (
  columns: EconomicsVerdictColumn[],
): string | null => {
  for (const [index, left] of columns.entries()) {
    const twin = columns
      .slice(index + 1)
      .find(
        (right) =>
          right.ownProfileName !== left.ownProfileName &&
          right.calendarYears.join() === left.calendarYears.join() &&
          haveSameFieldPlans(left.fields, right.fields),
      )
    if (twin) {
      return `${left.title} og ${twin.title} har samme sædskifter på alle marker, men regner med hver sin økonomiprofil, så forskellen i dækningsbidrag kommer fra profilerne.`
    }
  }
  return null
}

export type StatementUnit = 'perHa' | 'total'

export const STATEMENT_UNIT_LABELS: Record<StatementUnit, string> = {
  perHa: perHaUnit('db2'),
  total: 'kr i alt',
}

export type StatementLine = {
  label: string
  amount: (statement: StatementFigures) => number
  format?: (value: number) => string
  // The line can be opened to show which crops it comes from.
  byCrop?: boolean
  // The statement line whose regnskabsposter can be shown under it, and the
  // sign it has in the table (costs are shown as negative).
  postsKey?: StatementLineKey
  sign?: -1
}

type StatementGroup = {
  label: string
  lines: StatementLine[]
  total: StatementLine
}

export const STATEMENT_GROUPS: StatementGroup[] = [
  {
    label: 'Indtægter',
    lines: [
      {
        label: 'Indtægt',
        amount: (statement) => statement.revenue,
        byCrop: true,
        postsKey: 'revenue',
      },
      {
        label: 'Tilskud',
        amount: (statement) => statement.subsidy,
        format: formatSignedDkk,
        byCrop: true,
        postsKey: 'subsidy',
      },
    ],
    total: {
      label: 'Indtægter i alt',
      amount: (statement) => statement.revenue + statement.subsidy,
    },
  },
  {
    label: 'Omkostninger',
    lines: COST_CATEGORIES.map(({ id, label }): StatementLine => {
      const postsKey = id === 'fertiliser' ? 'fertiliserCost' : id
      return {
        label,
        amount: (statement) => -statement[postsKey],
        byCrop: true,
        postsKey,
        sign: -1,
      }
    }),
    total: {
      label: 'Omkostninger i alt',
      amount: (statement) => -statement.totalCosts,
      byCrop: true,
    },
  },
]

export const STATEMENT_RESULT: StatementLine = {
  label: 'Dækningsbidrag',
  amount: (statement) => statement.db,
}

// An amount per year in the statement's unit: per ha of its area, or in total.
export const formatStatementAmount = (
  statement: StatementFigures,
  amount: number,
  unit: StatementUnit,
  format: (value: number) => string = formatDbDkk,
): string | null => {
  const value = unit === 'perHa' ? perHa(amount, statement.areaHa) : amount
  return value === null ? null : format(value)
}

export const formatStatementLine = (
  statement: StatementFigures,
  line: StatementLine,
  unit: StatementUnit,
): string | null =>
  formatStatementAmount(statement, line.amount(statement), unit, line.format)

export type StatementPeriod = 'average' | `${number}`

export const STATEMENT_AVERAGE_PERIOD: StatementPeriod = 'average'

export const statementPeriodYear = (period: StatementPeriod, calendarYears: number[]): number | null =>
  period === STATEMENT_AVERAGE_PERIOD
    ? null
    : calendarYears[Number(period)]

export const statementPeriodLabel = (period: StatementPeriod, calendarYears: number[]): string =>
  String(statementPeriodYear(period, calendarYears) ?? 'Gennemsnit pr. år')

export const statementPeriods = (calendarYears: number[]): StatementPeriod[] => [
  STATEMENT_AVERAGE_PERIOD,
  ...calendarYears.map((_, index): StatementPeriod => `${index}`),
]

const EMPTY_FIGURES: StatementFigures = {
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
}

const fullFigures = (figures: SparseStatementFigures): StatementFigures => ({
  ...EMPTY_FIGURES,
  ...figures,
})

// A result saved before the breakdown existed has the average only.
export const hasStatementPeriods = (
  statement: EconomicsStatement | null | undefined,
): boolean => (statement?.years?.length ?? 0) > 0

export const statementFigures = (
  statement: EconomicsStatement | null | undefined,
  period: StatementPeriod,
): StatementFigures | null => {
  if (!statement) return null
  if (period === STATEMENT_AVERAGE_PERIOD) return statement
  const figures = statement.years?.[Number(period)]
  return figures ? fullFigures(figures) : null
}

export type StatementCropRow = {
  cropCode: number
  cropName: string
  // One entry per compared simulation, null where it does not grow the crop.
  figures: (StatementFigures | null)[]
}

// The crops behind a line in the period, over all compared simulations. A
// crop that no simulation earns or spends anything on in the period is left
// out, and the biggest comes first.
export const statementCropRows = (
  statements: (EconomicsStatement | null | undefined)[],
  line: StatementLine,
  period: StatementPeriod,
): StatementCropRow[] => {
  const rows = new Map<number, StatementCropRow>()
  const weights = new Map<number, number>()
  statements.forEach((statement, column) => {
    for (const crop of statement?.crops ?? []) {
      const sparse =
        period === STATEMENT_AVERAGE_PERIOD
          ? crop.average
          : crop.years[Number(period)]
      if (!sparse) continue
      const figures = fullFigures(sparse)
      const amount = line.amount(figures)
      if (amount === 0) continue
      const row = rows.get(crop.cropCode) ?? {
        cropCode: crop.cropCode,
        cropName: crop.cropName,
        figures: statements.map(() => null),
      }
      row.figures[column] = figures
      rows.set(crop.cropCode, row)
      weights.set(
        crop.cropCode,
        (weights.get(crop.cropCode) ?? 0) + Math.abs(amount),
      )
    }
  })
  return [...rows.values()].sort(
    (left, right) =>
      (weights.get(right.cropCode) ?? 0) - (weights.get(left.cropCode) ?? 0),
  )
}

export type StatementPostRow = {
  name: string
  // One entry per compared simulation, null where it has no such post.
  cells: (string | null)[]
}

// The regnskabsposter behind a line in the period, over all compared
// simulations. A post that is 0 in every simulation is left out, and the
// biggest comes first.
export const statementPostRows = (
  statements: (EconomicsStatement | null | undefined)[],
  line: StatementLine,
  period: StatementPeriod,
  unit: StatementUnit,
): StatementPostRow[] => {
  const { postsKey, sign = 1 } = line
  if (!postsKey) return []
  const rows = new Map<string, StatementPostRow>()
  const weights = new Map<string, number>()
  statements.forEach((statement, column) => {
    const figures = statementFigures(statement, period)
    if (!figures) return
    for (const post of statement?.posts?.[postsKey] ?? []) {
      const value =
        period === STATEMENT_AVERAGE_PERIOD
          ? post.average
          : post.years[Number(period)]
      if (value === undefined || value === 0) continue
      const row = rows.get(post.name) ?? {
        name: post.name,
        cells: statements.map(() => null),
      }
      row.cells[column] = formatStatementAmount(
        figures,
        value * sign,
        unit,
        line.format,
      )
      rows.set(post.name, row)
      weights.set(post.name, (weights.get(post.name) ?? 0) + Math.abs(value))
    }
  })
  return [...rows.values()].sort(
    (left, right) =>
      (weights.get(right.name) ?? 0) - (weights.get(left.name) ?? 0),
  )
}
