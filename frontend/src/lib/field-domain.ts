import type {
  FieldYearValues,
  Crop,
  FieldMeasures,
  FieldRecord,
  Measure,
  NamedRotation,
  DisplayYearValue,
  RotationYear,
  SimulationViewData,
  YearlySummaryEntry,
} from '@/api/types'
import {
  cropGroupFor,
  cropShadeColor,
  shortCropName,
  type CropGroupDefinition,
} from '@/lib/crop-groups'
import { cropLabel, rotationYearLabel } from '@/lib/crop-label'

export const CROP_VALUES: Crop[] = [
  'CEREAL_WINTER',
  'CEREAL_SPRING',
  'CEREAL_LEGUME_MIX',
  'GRASS_CLOVER',
  'GRASS_SEED',
  'FALLOW',
  'BEET',
  'MAIZE_POTATO',
  'RAPE',
  'CEREAL_WINTER_AFTER_GRASS',
  'MAIZE_AFTER_GRASS',
  'CEREAL_SPRING_AFTER_GRASS',
  'CEREAL_VEG_BEAN',
]

const cropByRegistryId = new Map<number, Crop>([
  [1, 'CEREAL_WINTER'],
  [2, 'CEREAL_SPRING'],
  [3, 'CEREAL_LEGUME_MIX'],
  [4, 'GRASS_CLOVER'],
  [5, 'GRASS_SEED'],
  [6, 'FALLOW'],
  [7, 'BEET'],
  [8, 'MAIZE_POTATO'],
  [9, 'RAPE'],
  [10, 'CEREAL_WINTER_AFTER_GRASS'],
  [11, 'MAIZE_AFTER_GRASS'],
  [12, 'CEREAL_SPRING_AFTER_GRASS'],
  [13, 'CEREAL_VEG_BEAN'],
])

export const cropFromRegistryNumber = (value: number): Crop =>
  cropByRegistryId.get(value) ?? 'CEREAL_WINTER'

export const parseRegistryRotation = (value: string): Crop[] =>
  value
    .split('_')
    .map((part) => part.trim())
    .map((part) => {
      if (!part || !/^\d+$/.test(part)) return 'CEREAL_WINTER'
      return cropFromRegistryNumber(Number(part))
    })

export const formatCrop = (crop: Crop) => {
  const cropLabels: Record<Crop, string> = {
    CEREAL_WINTER: 'Vintersæd',
    CEREAL_SPRING: 'Vårsæd',
    CEREAL_LEGUME_MIX: 'Korn/bælgplante-blanding',
    GRASS_CLOVER: 'Græs/kløver',
    GRASS_SEED: 'Græsfrø',
    FALLOW: 'Brak',
    BEET: 'Roer',
    MAIZE_POTATO: 'Majs/kartofler',
    RAPE: 'Raps',
    CEREAL_WINTER_AFTER_GRASS: 'Vintersæd efter græs',
    MAIZE_AFTER_GRASS: 'Majs efter græs',
    CEREAL_SPRING_AFTER_GRASS: 'Vårsæd efter græs',
    CEREAL_VEG_BEAN: 'Korn, grøntsager, bønner',
  }

  return cropLabels[crop]
}

export const formatCropRotation = (rotation: Crop[]) =>
  rotation.length > 0 ? rotation.map(formatCrop).join(' - ') : 'Ukendt'

// Calendar for rotation setup, before a result supplies its own years.
// Matches START_CALENDAR_YEAR in the backend's domain/optimization.py.
export const ROTATION_START_CALENDAR_YEAR = 2027
export const NUM_ROTATION_YEARS = 8
export const ROTATION_CALENDAR_YEARS = Array.from(
  { length: NUM_ROTATION_YEARS },
  (_, index) => ROTATION_START_CALENDAR_YEAR + index,
)

export const planningPeriod = (years: number[]) =>
  years.length > 1 ? `${years[0]}-${years.at(-1)}` : years.join('')

export const simulationYears = (data?: SimulationViewData | null) =>
  data?.savedResult?.response.calendarYears ?? data?.yearlySummary.map(({ year }) => year) ?? []

export type SelectedYear = { index: number; calendarYear: number }

export const selectYear = (years: number[], index: number | null): SelectedYear | null =>
  index !== null && years[index] !== undefined ? { index, calendarYear: years[index] } : null

export const CURRENT_CALENDAR_YEAR = new Date().getFullYear()

export const yearNLoadKgHa = (
  leachingKgNHa: number,
  retention: number | null,
): number => leachingKgNHa * (1 - (retention ?? 0) / 100)

// The area every per-ha figure of a mark is multiplied by: the markareal
// without its fradragsareal, which is the area the kvote is given for (SGAV's
// A69). A mark stored before the fradragsareal was kept has none.
export const calculationAreaHa = (
  field: Pick<FieldRecord, 'areaHa' | 'deductionAreaHa'>,
): number => Math.max(field.areaHa - (field.deductionAreaHa ?? 0), 0)

// Starting calendar year for the actual history in the "Aktuel" field overview
// (must match field_history_evaluator.py::REAL_HISTORY_YEARS in the backend).
// The three positions are the field's actual 2024-2026 crops, not a
// forward-looking scenario rotation.
export const REAL_HISTORY_START_CALENDAR_YEAR = 2024
export const NUM_HISTORY_YEARS = 3
export const HISTORY_CALENDAR_YEARS = Array.from(
  { length: NUM_HISTORY_YEARS },
  (_, index) => REAL_HISTORY_START_CALENDAR_YEAR + index,
)

export const firstCalendarYear = (history: boolean): number =>
  history ? REAL_HISTORY_START_CALENDAR_YEAR : ROTATION_START_CALENDAR_YEAR

// One year's crop: the crop name followed by the undersown/catch crop name in
// parentheses when that year has one.
export const formatRotationYear = (year: RotationYear): string =>
  year.undersownCropName
    ? `${year.cropName} (${year.undersownCropName})`
    : year.cropName

// Actual rotation (based on crop codes), formatted as one continuous string.
// Replaces both the old formatCropRotation usage and the separate
// "Virkemidler: ..." line for fields with a calculated rotation (from
// "Optimér").
export const formatRealRotation = (rotation: RotationYear[]): string => {
  if (rotation.length === 0) return 'Intet sædskifte endnu - opret en simulering og kør Optimér'

  return rotation.map(formatRotationYear).join(' - ')
}

export const isFieldLocked = (field: FieldRecord): boolean =>
  field.allowedRotationIds.length === 1 &&
  field.rotationId !== null &&
  field.allowedRotationIds[0] === field.rotationId

const numberFormat = new Intl.NumberFormat('da-DK', {
  maximumFractionDigits: 1,
})
const wholeNumberFormat = new Intl.NumberFormat('da-DK', {
  maximumFractionDigits: 0,
})
const oneDecimalFormat = new Intl.NumberFormat('da-DK', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})
const twoDecimalFormat = new Intl.NumberFormat('da-DK', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export const formatNumber = (value: number) => numberFormat.format(value)

export const formatWholeNumber = (value: number) =>
  wholeNumberFormat.format(value)

export const formatHectares = (areaHa: number) =>
  oneDecimalFormat.format(areaHa)

// A fradragsareal is often a few hundredths of a hectare, which one decimal
// would show as 0.
export const formatDeductionAreaHa = (areaHa: number) =>
  twoDecimalFormat.format(areaHa)

export const formatShare = (share: number) => {
  const percent = share * 100
  if (percent > 0 && percent < 0.05) return '< 0,1 %'
  const text =
    percent > 0 && percent < 1
      ? formatNumber(percent)
      : formatWholeNumber(percent)
  return `${text} %`
}

export const formatFieldCount = (count: number) =>
  `${count} ${count === 1 ? 'mark' : 'marker'}`

export const fieldOwnerName = (isSimulationView: boolean) =>
  isSimulationView ? 'simuleringen' : 'bedriften'

export const fieldDisplayName = (field: Pick<FieldRecord, 'name' | 'alias'>): string =>
  field.alias ?? field.name

export const fieldMatchesQuery = (
  field: Pick<FieldRecord, 'name' | 'alias'>,
  query: string,
): boolean => {
  const needle = query.trim().toLocaleLowerCase('da')
  return [fieldDisplayName(field), field.name].some((name) =>
    name.toLocaleLowerCase('da').includes(needle),
  )
}

export const fieldTitle = (field: Pick<FieldRecord, 'name' | 'alias'>): string =>
  field.alias ??
  (field.name.startsWith('Mark ') ? field.name : `Mark ${field.name}`)

export const formatCompactDkk = (value: number): string => {
  const magnitude = Math.abs(value)
  if (magnitude >= 999_500) {
    return `${oneDecimalFormat.format(value / 1_000_000)} mio. kr`
  }
  if (magnitude >= 999.5) return `${formatWholeNumber(value / 1_000)} t.kr`
  return `${formatWholeNumber(value)} kr`
}

export const formatSigned = (
  value: number,
  format: (value: number) => string,
): string => {
  const magnitude = format(Math.abs(value))
  if (magnitude === format(0)) return `±${magnitude}`
  return `${value > 0 ? '+' : '−'}${magnitude}`
}

export const formatLockTooltip = (field: FieldRecord): string => {
  const lines = [`${fieldDisplayName(field)} - låst sædskifte`]

  if (field.cropRotation.length > 0) {
    lines.push(field.cropRotation.map(rotationYearLabel).join(' - '))
  }

  const areaHa = calculationAreaHa(field)
  if (areaHa > 0) {
    const figures = [
      field.economicsMissing
        ? null
        : `DB2 ${formatPerHa(field.db2 / areaHa, 'db2')}`,
      `Udledning ${formatPerHa(field.nLoad / areaHa, 'nLoad')}`,
      `Udvaskning ${formatPerHa(field.leaching / areaHa, 'leaching')}`,
    ]
    lines.push(figures.filter((figure) => figure !== null).join(' · '))
  }

  lines.push('Optimér ændrer den ikke. Lås op under Regler.')

  return lines.join('\n')
}

export const compactCropSequenceLabel = (cropSequence: string[]): string => {
  const parts: string[] = []
  let index = 0
  while (index < cropSequence.length) {
    const name = cropSequence[index]
    let count = 1
    while (
      index + count < cropSequence.length &&
      cropSequence[index + count] === name
    ) {
      count += 1
    }
    parts.push(count > 1 ? `${name} ×${count}` : name)
    index += count
  }
  return parts.join(' · ')
}

export const emptyMeasures = (): FieldMeasures => ({
  precisionFarming: false,
  coverCropYears: [],
  earlySowingYears: [],
})

export const measureLabels: Record<Measure, string> = {
  PRECISION_FARMING: 'Præcisionslandbrug',
  COVER_CROP: 'Efterafgrøde',
  EARLY_SOWING: 'Tidlig såning',
}

export const cropAllowsEarlySowing = (crop: Crop) =>
  crop === 'CEREAL_WINTER' || crop === 'CEREAL_WINTER_AFTER_GRASS'

export const cropAllowsCoverCrop = (rotation: Crop[], index: number) => {
  if (rotation.length === 0) return false
  const nextCrop = rotation[(index + 1) % rotation.length]
  return !cropAllowsEarlySowing(nextCrop)
}

export const normalizeMeasuresForRotation = (
  measures: FieldMeasures,
  rotation: Crop[],
): FieldMeasures => ({
  precisionFarming: measures.precisionFarming,
  coverCropYears: measures.coverCropYears.filter(
    (index) => index < rotation.length && cropAllowsCoverCrop(rotation, index),
  ),
  earlySowingYears: measures.earlySowingYears.filter(
    (index) =>
      index < rotation.length && cropAllowsEarlySowing(rotation[index]),
  ),
})

export const measuresEqual = (left: FieldMeasures, right: FieldMeasures) =>
  left.precisionFarming === right.precisionFarming &&
  left.coverCropYears.length === right.coverCropYears.length &&
  left.coverCropYears.every(
    (year, index) => year === right.coverCropYears[index],
  ) &&
  left.earlySowingYears.length === right.earlySowingYears.length &&
  left.earlySowingYears.every(
    (year, index) => year === right.earlySowingYears[index],
  )

export const formatMeasures = (measures: FieldMeasures) => {
  const labels: string[] = []
  if (measures.precisionFarming) labels.push(measureLabels.PRECISION_FARMING)
  if (measures.coverCropYears.length > 0) {
    labels.push(
      `${measureLabels.COVER_CROP}: år ${measures.coverCropYears.map((year) => year + 1).join(', ')}`,
    )
  }
  if (measures.earlySowingYears.length > 0) {
    labels.push(
      `${measureLabels.EARLY_SOWING}: år ${measures.earlySowingYears.map((year) => year + 1).join(', ')}`,
    )
  }
  return labels.length > 0 ? labels.join(' · ') : 'Ingen'
}

export const rotationCategory = (name: string): string => {
  const match = name.match(/^(.+?)\s+\d+$/)
  return match ? match[1] : name
}

export type RotationCategoryGroup = {
  category: string
  rotations: NamedRotation[]
}

export const groupRotationsByCategory = (
  rotations: NamedRotation[],
): RotationCategoryGroup[] => {
  const groups: RotationCategoryGroup[] = []
  const byCategory = new Map<string, RotationCategoryGroup>()

  for (const rotation of rotations) {
    const category = rotationCategory(rotation.name)
    let group = byCategory.get(category)
    if (!group) {
      group = { category, rotations: [] }
      byCategory.set(category, group)
      groups.push(group)
    }
    group.rotations.push(rotation)
  }

  return groups
}

const sameRotationYear = (left: RotationYear, right: RotationYear) =>
  left.cropCode === right.cropCode &&
  left.undersownCropCode === right.undersownCropCode

export const rotationsEqual = (left: RotationYear[], right: RotationYear[]) =>
  left.length === right.length &&
  left.every((year, index) => sameRotationYear(year, right[index]))

const repeatsHistory = (rotation: RotationYear[], history: RotationYear[]) =>
  rotation.length === 0 || history.length === 0
    ? rotation.length === history.length
    : rotation.every((year, index) =>
        sameRotationYear(year, history[index % history.length]),
      )

export const changedFieldIds = (
  viewFields: FieldRecord[],
  liveFields: FieldRecord[],
): Set<string> => {
  const liveRotationByImk = new Map<number, RotationYear[]>()
  for (const field of liveFields) {
    if (field.imkId !== null) {
      liveRotationByImk.set(field.imkId, field.cropRotation)
    }
  }

  const changed = new Set<string>()
  for (const field of viewFields) {
    if (field.imkId === null) continue
    const liveRotation = liveRotationByImk.get(field.imkId)
    if (!liveRotation) continue
    const rotation =
      field.rotationId === null
        ? field.cropRotation.slice(-liveRotation.length)
        : field.cropRotation
    if (
      !repeatsHistory(rotation, liveRotation) ||
      !measuresEqual(field.measures, emptyMeasures())
    ) {
      changed.add(field.id)
    }
  }

  return changed
}

// A simulation that has not been optimized yet has no field snapshot of its
// own, so the farm's current marker stand in for it. The farm's figures are not
// the simulation's, so they are cleared and the marker show as not calculated.
export const withoutCalculation = (fields: FieldRecord[]): FieldRecord[] =>
  fields.map((field) => ({
    ...field,
    cropRotation: [],
    rotationId: null,
    db2: 0,
    nLoad: 0,
    leaching: 0,
    feedUnits: 0,
  }))

export const isFieldCalculated = (
  field: FieldRecord,
  isSimulationView: boolean,
): boolean => {
  if (isSimulationView) return field.rotationId !== null
  return (
    field.db2 !== 0 ||
    field.nLoad !== 0 ||
    field.leaching !== 0 ||
    field.feedUnits !== 0
  )
}

// The N-norm level the optimizer chose for a mark, the last part of its
// candidate ID ("315:4:80" -> 80). Null until the mark is optimized.
export const fieldNNormPct = (field: FieldRecord): number | null => {
  if (field.rotationId === null) return null
  const value = Number(field.rotationId.slice(field.rotationId.lastIndexOf(':') + 1))
  return Number.isFinite(value) ? value : null
}

export type YieldResponse = { normYield: number; factor: number }

// The normudbytte and the share of it reached, when available N below the
// N-norm lowered the yield. Null when the yield is the full normudbytte.
export const yieldResponse = (
  yieldAmount: number,
  yieldFactor: unknown,
): YieldResponse | null => {
  const factor = typeof yieldFactor === 'number' ? yieldFactor : 1
  if (factor >= 1 || factor <= 0) return null
  return { normYield: yieldAmount / factor, factor }
}

// The N a crop may have in total at an N-norm level, forfrugt included.
export const nNormTargetKgNHa = (cropNorm: number, nNormPct: number): number =>
  cropNorm * (nNormPct / 100)

export const QUOTA_STATUS_NEAR_THRESHOLD = 0.9

export type QuotaStatusLevel =
  | 'ok'
  | 'near'
  | 'over'
  | 'uncalculated'
  | 'noData'
  | 'partial'
  | 'excluded'

export const quotaStatusLevel = (
  nLoad: number,
  quotaKgn: number,
  isCalculated: boolean,
): QuotaStatusLevel => {
  if (!isCalculated) return 'uncalculated'
  if (quotaKgn === 0) return 'noData'
  const ratio = nLoad / quotaKgn
  if (ratio > 1) return 'over'
  if (ratio >= QUOTA_STATUS_NEAR_THRESHOLD) return 'near'
  return 'ok'
}

const SCALE_TOP_UNDER_QUOTA = 1.15

export const quotaLineHeightPct = (quotaRatios: number[]): number => {
  const highest = Math.max(0, ...quotaRatios)
  return 100 / (highest > 1 ? highest : SCALE_TOP_UNDER_QUOTA)
}

export const aggregateQuotaStatusLevel = (
  nLoad: number,
  quotaKgn: number,
  calculatedCount: number,
  totalCount: number,
): QuotaStatusLevel => {
  if (calculatedCount === 0) return 'uncalculated'
  if (quotaKgn === 0) return 'noData'
  if (calculatedCount < totalCount) {
    return nLoad > quotaKgn ? 'over' : 'partial'
  }
  return quotaStatusLevel(nLoad, quotaKgn, true)
}

export type QuotaStatus = {
  level: QuotaStatusLevel
  nLoad: number
  quotaKgn: number
}

export const EXCLUDED_FROM_CALCULATION = 'Indgår ikke i beregningen'

export const NO_ECONOMICS = 'Ingen økonomi'

export const getFieldQuotaStatus = (
  field: FieldRecord,
  isSimulationView: boolean,
): QuotaStatus => ({
  level: field.quotaEligible
    ? quotaStatusLevel(
        field.nLoad,
        field.nLoadQuotaKgN,
        isFieldCalculated(field, isSimulationView),
      )
    : 'excluded',
  nLoad: field.nLoad,
  quotaKgn: field.nLoadQuotaKgN,
})

export const formatQuotaAmount = (
  nLoad: number,
  quotaKgn: number,
  format: (value: number) => string = formatNumber,
): string =>
  quotaKgn > 0
    ? `${format(nLoad)} af ${format(quotaKgn)} kg N`
    : `${format(nLoad)} kg N`

export const quotaPercent = (nLoad: number, quotaKgN: number): number | null =>
  quotaKgN > 0 ? (nLoad / quotaKgN) * 100 : null

export const formatQuotaPercent = (nLoad: number, quotaKgN: number): string => {
  const percent = quotaPercent(nLoad, quotaKgN)
  return percent === null ? '-' : `${formatWholeNumber(percent)} %`
}

export type QuotaStatusStyle = {
  dot: string
  accent: string
  rowAccent: string | null
  surface: string
  text: string
}

const QUOTA_STATUS_STYLE_UNKNOWN: QuotaStatusStyle = {
  dot: 'bg-muted-foreground/60',
  accent: 'border-l-muted-foreground/60',
  rowAccent: null,
  surface: 'border-border bg-muted/50',
  text: 'text-muted-foreground',
}

export const QUOTA_STATUS_STYLES: Record<QuotaStatusLevel, QuotaStatusStyle> = {
  ok: {
    dot: 'bg-success',
    accent: 'border-l-success',
    rowAccent: null,
    surface: 'border-success/30 bg-success/10',
    text: 'text-success-strong',
  },
  near: {
    dot: 'bg-warning',
    accent: 'border-l-warning',
    rowAccent: 'before:bg-warning',
    surface: 'border-warning/30 bg-warning/10',
    text: 'text-warning-strong',
  },
  over: {
    dot: 'bg-destructive',
    accent: 'border-l-destructive',
    rowAccent: 'before:bg-destructive',
    surface: 'border-destructive/30 bg-destructive/10',
    text: 'text-destructive',
  },
  uncalculated: QUOTA_STATUS_STYLE_UNKNOWN,
  noData: QUOTA_STATUS_STYLE_UNKNOWN,
  partial: QUOTA_STATUS_STYLE_UNKNOWN,
  excluded: QUOTA_STATUS_STYLE_UNKNOWN,
}

export const QUOTA_STATUS_LABELS: Record<QuotaStatusLevel, string> = {
  ok: 'Under kvote',
  near: 'Tæt på kvote',
  over: 'Over kvote',
  uncalculated: 'Ikke beregnet',
  noData: 'Ingen kvote',
  partial: 'Delvist beregnet',
  excluded: 'Ikke kvotegivende',
}

export type FieldTotals = {
  fieldCount: number
  calculatedCount: number
  uncalculatedCount: number
  excludedCount: number
  areaHa: number
  // areaHa without the fradragsarealer: the hectares the figures cover.
  calculationAreaHa: number
  calculatedAreaHa: number
  nLoadAreaHa: number
  // The calculated area that has economics: an afgrøde without a cost budget
  // has no DB2 to average.
  economicsAreaHa: number
  db2: number
  nLoad: number
  leaching: number
  feedUnits: number
  nLoadQuotaKgN: number
}

export const computeFieldTotals = (
  fields: FieldRecord[],
  isSimulationView: boolean,
): FieldTotals => {
  const totals: FieldTotals = {
    fieldCount: fields.length,
    calculatedCount: 0,
    uncalculatedCount: 0,
    excludedCount: 0,
    areaHa: 0,
    calculationAreaHa: 0,
    calculatedAreaHa: 0,
    nLoadAreaHa: 0,
    economicsAreaHa: 0,
    db2: 0,
    nLoad: 0,
    leaching: 0,
    feedUnits: 0,
    nLoadQuotaKgN: 0,
  }

  for (const field of fields) {
    // The per-ha averages divide by the area the figures are calculated on.
    const calculationArea = calculationAreaHa(field)
    totals.areaHa += field.areaHa
    totals.calculationAreaHa += calculationArea
    // The quota is a property of the mark/kystvandopland, not of whether a
    // rotation has been assigned to it yet - an unoptimised mark still draws
    // on the catchment's quota, so this must not wait for isFieldCalculated.
    if (field.quotaEligible) {
      totals.nLoadQuotaKgN += field.nLoadQuotaKgN
    } else {
      totals.excludedCount += 1
    }
    if (!isFieldCalculated(field, isSimulationView)) continue
    totals.calculatedCount += 1
    totals.calculatedAreaHa += calculationArea
    if (!field.economicsMissing) {
      totals.economicsAreaHa += calculationArea
      totals.db2 += field.db2
    }
    totals.feedUnits += field.feedUnits
    // A mark that is not quota eligible draws down no quota and must not
    // contribute to the N load it is compared against either - see
    // getFieldQuotaStatus.
    if (field.quotaEligible) {
      totals.nLoadAreaHa += calculationArea
      totals.nLoad += field.nLoad
      totals.leaching += field.leaching
    }
  }

  totals.uncalculatedCount = fields.length - totals.calculatedCount
  return totals
}

export type PerHaMetric = 'db2' | 'nLoad' | 'leaching' | 'feedUnits'

const METRIC_UNITS: Record<PerHaMetric, string> = {
  db2: 'kr',
  nLoad: 'kg N',
  leaching: 'kg N',
  feedUnits: 'FE',
}

export const perHaUnit = (metric: PerHaMetric): string =>
  `${METRIC_UNITS[metric]}/ha`

export const perHa = (value: number, areaHa: number): number | null =>
  areaHa > 0 ? value / areaHa : null

export const totalsPerHa = (
  totals: FieldTotals,
  metric: PerHaMetric,
): number | null =>
  perHa(
    totals[metric],
    metric === 'db2'
      ? totals.economicsAreaHa
      : metric === 'feedUnits'
        ? totals.calculatedAreaHa
        : totals.nLoadAreaHa,
  )

const formatMetricValue = (value: number, metric: PerHaMetric): string =>
  metric === 'db2' || metric === 'feedUnits'
    ? formatWholeNumber(value)
    : formatNumber(value)

export const formatPerHa = (value: number, metric: PerHaMetric): string =>
  `${formatMetricValue(value, metric)} ${perHaUnit(metric)}`

const formatMetricTotal = (value: number, metric: PerHaMetric): string =>
  `${formatMetricValue(value, metric)} ${METRIC_UNITS[metric]}`

export type PerHaFigure = {
  value: string
  total?: string
}

export const perHaFigure = (
  valuePerHa: number | null,
  metric: PerHaMetric,
  total: string,
): PerHaFigure =>
  valuePerHa === null
    ? { value: total }
    : { value: formatPerHa(valuePerHa, metric), total: `${total} i alt` }

export const fieldFigure = (
  field: FieldRecord,
  metric: PerHaMetric,
): PerHaFigure =>
  metric === 'db2' && field.economicsMissing
    ? { value: NO_ECONOMICS }
    : perHaFigure(
        perHa(field[metric], calculationAreaHa(field)),
        metric,
        formatMetricTotal(field[metric], metric),
      )

export const totalsFigure = (
  totals: FieldTotals,
  metric: PerHaMetric,
): PerHaFigure =>
  metric === 'db2' && totals.calculatedCount > 0 && totals.economicsAreaHa === 0
    ? { value: NO_ECONOMICS }
    : perHaFigure(
        totalsPerHa(totals, metric),
        metric,
        formatMetricTotal(totals[metric], metric),
      )

export const totalsQuotaStatusLevel = (totals: FieldTotals): QuotaStatusLevel =>
  aggregateQuotaStatusLevel(
    totals.nLoad,
    totals.nLoadQuotaKgN,
    totals.calculatedCount,
    totals.fieldCount,
  )

export const describeUncalculatedCount = (
  totals: FieldTotals,
): string | null =>
  totals.calculatedCount > 0 && totals.uncalculatedCount > 0
    ? `${totals.uncalculatedCount} ikke beregnet`
    : null

export type CatchmentTotals = {
  catchmentId: number | null
  totals: FieldTotals
}

const combineQuotaStatusLevels = (
  levels: QuotaStatusLevel[],
): QuotaStatusLevel => {
  if (levels.includes('over')) return 'over'
  if (levels.length > 0 && levels.every((level) => level === 'uncalculated')) {
    return 'uncalculated'
  }
  if (levels.some((level) => level === 'uncalculated' || level === 'partial')) {
    return 'partial'
  }
  if (levels.includes('near')) return 'near'
  if (levels.includes('ok')) return 'ok'
  return 'noData'
}

export type CatchmentQuota = {
  catchmentId: number
  totals: FieldTotals
  level: QuotaStatusLevel
}

export type FarmQuota = {
  totals: FieldTotals
  level: QuotaStatusLevel
  quotaKgN: number | null
  catchments: CatchmentQuota[]
  overCount: number
}

// limitFor: the limit an opland is held to per year, given its kvote per
// year; the status measures against it. Without one, the kvote is the limit.
export const resolveFarmQuota = (
  fields: FieldRecord[],
  isSimulationView: boolean,
  limitFor?: (catchmentId: number, quotaKgN: number) => number,
  tradedCatchmentIds: ReadonlySet<number> = new Set(),
): FarmQuota => {
  const totals = computeFieldTotals(fields, isSimulationView)
  // The totals with each opland's kvote replaced by its limit, for the level.
  const limited = (catchmentId: number, catchmentTotals: FieldTotals) =>
    limitFor
      ? {
          ...catchmentTotals,
          nLoadQuotaKgN: limitFor(catchmentId, catchmentTotals.nLoadQuotaKgN),
        }
      : catchmentTotals
  const withinTrade = (level: QuotaStatusLevel, traded: boolean) =>
    traded && level === 'near' ? 'ok' : level
  const catchments = groupFieldsByCatchment(fields, isSimulationView).flatMap(
    ({ catchmentId, totals: catchmentTotals }) =>
      catchmentId !== null &&
      catchmentTotals.fieldCount > catchmentTotals.excludedCount
        ? [
            {
              catchmentId,
              totals: catchmentTotals,
              level: withinTrade(
                totalsQuotaStatusLevel(limited(catchmentId, catchmentTotals)),
                tradedCatchmentIds.has(catchmentId),
              ),
            },
          ]
        : [],
  )
  const separate = catchments.length > 1
  const levels = catchments.map((catchment) => catchment.level)
  const overCount = catchments.filter(
    (catchment) => catchment.level === 'over',
  ).length
  const farmLimitKgN = catchments.reduce(
    (sum, { catchmentId, totals: catchmentTotals }) =>
      sum +
      limited(catchmentId, catchmentTotals).nLoadQuotaKgN -
      catchmentTotals.nLoadQuotaKgN,
    totals.nLoadQuotaKgN,
  )
  return {
    totals,
    level: separate
      ? combineQuotaStatusLevels(levels)
      : withinTrade(
          totalsQuotaStatusLevel({ ...totals, nLoadQuotaKgN: farmLimitKgN }),
          catchments.some(({ catchmentId }) =>
            tradedCatchmentIds.has(catchmentId),
          ),
        ),
    quotaKgN: separate ? null : totals.nLoadQuotaKgN,
    catchments,
    overCount,
  }
}

export const describeSeparateQuotas = (quota: FarmQuota): string => {
  const count = quota.catchments.length
  if (quota.overCount > 0) {
    return `${quota.overCount} af ${count} oplande over grænsen`
  }
  if (quota.level === 'ok' || quota.level === 'near') {
    return `alle ${count} oplande under grænsen`
  }
  return `${count} oplande med hver sin kvote`
}

export const groupFieldsByCatchment = (
  fields: FieldRecord[],
  isSimulationView: boolean,
): CatchmentTotals[] => {
  const fieldsByCatchment = new Map<number | null, FieldRecord[]>()
  for (const field of fields) {
    const group = fieldsByCatchment.get(field.catchmentId)
    if (group) group.push(field)
    else fieldsByCatchment.set(field.catchmentId, [field])
  }

  return Array.from(fieldsByCatchment, ([catchmentId, group]) => ({
    catchmentId,
    totals: computeFieldTotals(group, isSimulationView),
  }))
}

export const formatCatchmentAmount = (totals: FieldTotals): string => {
  if (totals.calculatedCount === 0) return 'ikke beregnet'
  if (totals.nLoadQuotaKgN === 0) {
    return `${formatNumber(totals.nLoad)} kg N, ingen kvote`
  }
  return `${formatNumber(totals.nLoad)} / ${formatNumber(totals.nLoadQuotaKgN)} kg N`
}

export const orderFieldsByCatchment = (
  fields: FieldRecord[],
  catchmentLabel: (catchmentId: number | null) => string,
): FieldRecord[] => {
  const groups = new Map<number | null, FieldRecord[]>()
  for (const field of fields) {
    const group = groups.get(field.catchmentId)
    if (group) group.push(field)
    else groups.set(field.catchmentId, [field])
  }
  return Array.from(groups.entries())
    .sort(([left], [right]) => {
      if (left === null) return 1
      if (right === null) return -1
      return catchmentLabel(left).localeCompare(catchmentLabel(right), 'da')
    })
    .flatMap(([, group]) => group)
}

export type CatchmentRun = {
  firstFieldId: string
  catchmentId: number | null
  totals: FieldTotals
}

export const catchmentRuns = (
  orderedFields: FieldRecord[],
  isSimulationView: boolean,
): CatchmentRun[] => {
  const runs: CatchmentRun[] = []
  let current: FieldRecord[] = []
  const closeRun = () => {
    if (current.length === 0) return
    runs.push({
      firstFieldId: current[0].id,
      catchmentId: current[0].catchmentId,
      totals: computeFieldTotals(current, isSimulationView),
    })
    current = []
  }
  for (const field of orderedFields) {
    if (current.length > 0 && current[0].catchmentId !== field.catchmentId) {
      closeRun()
    }
    current.push(field)
  }
  closeRun()
  return runs
}

export const yearFeedUnitsPerHa = (year: DisplayYearValue): number =>
  'feedUnitsPerHa' in year
    ? year.feedUnitsPerHa
    : year.dbDetail.yieldUnit === 'FE/ha' ? Number(year.dbDetail.yieldAmount) || 0 : 0

export const yearEconomicsMissing = (year: DisplayYearValue): boolean =>
  'feedUnitsPerHa' in year
    ? year.economicsMissing === true
    : year.dbDetail.economicsMissing === true

export const rotationEconomicsMissing = (
  years: readonly DisplayYearValue[],
): boolean => years.length > 0 && years.every(yearEconomicsMissing)

// A year with an afgrøde has values, also when every figure is 0: permanent
// græs without a norm has no udvaskning and no cost budget, and that is a
// result, not a gap. Only a year of the crop history without a registered
// afgrøde (code 0) has nothing to show.
export const yearResultHasValues = (year: DisplayYearValue): boolean =>
  year.year.cropCode > 0

const yearResultNLoadKg = (
  field: FieldRecord,
  yearResult: DisplayYearValue,
): number =>
  yearResult.leachingKgNHa *
  calculationAreaHa(field) *
  (1 - (field.retention ?? 0) / 100)

export const summarizeFieldYears = (
  fields: FieldRecord[],
  yearsByFieldId: FieldYearValues | undefined,
  calendarYears: number[],
): YearlySummaryEntry[] => {
  const buckets = new Map<number, YearlySummaryEntry>()
  for (const field of fields) {
    const years = yearsByFieldId?.[field.id]
    if (!years) continue
    years.forEach((yearResult, index) => {
      const year = calendarYears[index]
      if (year === undefined || !yearResultHasValues(yearResult)) return
      const bucket = buckets.get(year) ?? {
        year,
        totalNLoadKg: 0,
        totalDb2: 0,
        totalFeedUnits: 0,
        fieldCount: 0,
      }
      if (field.quotaEligible) {
        bucket.totalNLoadKg += yearResultNLoadKg(field, yearResult)
      }
      bucket.totalDb2 += yearResult.dbDkkHa * calculationAreaHa(field)
      bucket.totalFeedUnits +=
        yearFeedUnitsPerHa(yearResult) * calculationAreaHa(field)
      bucket.fieldCount += 1
      buckets.set(year, bucket)
    })
  }
  return [...buckets.values()].sort((left, right) => left.year - right.year)
}

export const applyFieldYearValues = (
  fields: FieldRecord[],
  yearsByFieldId: FieldYearValues,
  yearIndex: number,
): FieldRecord[] =>
  fields.map((field) => {
    const yearResult = yearsByFieldId[field.id]?.[yearIndex]
    if (!yearResult || !yearResultHasValues(yearResult)) {
      return {
        ...field,
        rotationId: null,
        db2: 0,
        nLoad: 0,
        leaching: 0,
        feedUnits: 0,
      }
    }
    const areaHa = calculationAreaHa(field)
    return {
      ...field,
      db2: yearResult.dbDkkHa * areaHa,
      economicsMissing: yearEconomicsMissing(yearResult),
      nLoad: yearNLoadKgHa(yearResult.leachingKgNHa, field.retention) * areaHa,
      leaching: yearResult.leachingKgNHa * areaHa,
      feedUnits: yearFeedUnitsPerHa(yearResult) * areaHa,
    }
  })

export type CatchmentYearTotals = {
  nLoadKg: number
  quotaKgN: number
  fieldCount: number
}

export type CatchmentTotalsByYear = Map<
  number | null,
  Record<number, CatchmentYearTotals>
>

// An opland's kvote is the same every year: every kvotegivende mark adds to
// it, also one without figures for the year, which is the rule
// computeFieldTotals uses for the average. The udledning and the count are of
// the marker with figures for the year.
export const summarizeCatchmentYearTotals = (
  fields: FieldRecord[],
  yearsByFieldId: FieldYearValues | undefined,
  calendarYears: number[],
): CatchmentTotalsByYear => {
  const quotaByCatchment = new Map<number | null, number>()
  for (const field of fields) {
    if (!field.quotaEligible) continue
    quotaByCatchment.set(
      field.catchmentId,
      (quotaByCatchment.get(field.catchmentId) ?? 0) + field.nLoadQuotaKgN,
    )
  }
  const byCatchment: CatchmentTotalsByYear = new Map()
  for (const field of fields) {
    const years = yearsByFieldId?.[field.id]
    if (!years) continue
    const byYear = byCatchment.get(field.catchmentId) ?? {}
    byCatchment.set(field.catchmentId, byYear)
    years.forEach((yearResult, index) => {
      const year = calendarYears[index]
      if (year === undefined || !yearResultHasValues(yearResult)) return
      const totals =
        byYear[year] ??
        (byYear[year] = {
          nLoadKg: 0,
          quotaKgN: quotaByCatchment.get(field.catchmentId) ?? 0,
          fieldCount: 0,
        })
      if (field.quotaEligible) {
        totals.nLoadKg += yearResultNLoadKg(field, yearResult)
      }
      totals.fieldCount += 1
    })
  }
  return byCatchment
}

export type CropShareLevel = 'group' | 'crop'

export type CropShare = {
  id: string
  label: string
  group: CropGroupDefinition
  color: string
  areaHa: number
  share: number
  nLoadKg: number
  nLoadKgHa: number | null
}

type CropShareTotals = {
  fullName: string
  group: CropGroupDefinition
  areaHa: number
  nLoadAreaHa: number
  nLoadKg: number
}

export const summarizeCropDistribution = (
  fields: FieldRecord[],
  yearsByFieldId: FieldYearValues | undefined,
  yearIndex: number | null,
  level: CropShareLevel,
): CropShare[] => {
  const totalsById = new Map<string, CropShareTotals>()
  let totalHa = 0
  for (const field of fields) {
    const years = yearsByFieldId?.[field.id]
    if (!years) continue
    const candidates =
      yearIndex === null ? years : years.slice(yearIndex, yearIndex + 1)
    const counted = candidates.filter(yearResultHasValues)
    if (counted.length === 0) continue
    const areaHa = calculationAreaHa(field)
    const areaPerYear = areaHa / counted.length
    totalHa += areaHa
    for (const yearResult of counted) {
      const { cropCode, cropName } = yearResult.year
      const group = cropGroupFor(cropCode, cropName)
      const id = level === 'group' ? group.id : String(cropCode)
      const totals = totalsById.get(id) ?? {
        fullName: level === 'group' ? group.label : cropName,
        group,
        areaHa: 0,
        nLoadAreaHa: 0,
        nLoadKg: 0,
      }
      totals.areaHa += areaPerYear
      // A non-kvotegivende mark's udledning is excluded from every other
      // aggregate (see buildFieldTotals, byYear/byCatchment above) - keep
      // this breakdown consistent rather than quietly counting it back in.
      if (field.quotaEligible) {
        const yearNLoad = yearNLoadKgHa(
          yearResult.leachingKgNHa,
          field.retention,
        )
        totals.nLoadAreaHa += areaPerYear
        totals.nLoadKg += yearNLoad * areaPerYear
      }
      totalsById.set(id, totals)
    }
  }
  if (totalHa === 0) return []
  // Crops are told apart by code. The short name is only ambiguous when
  // several codes share it (Kartofler, stivelses- / Kartofler, andre), and
  // then the full name is shown so they can be told apart.
  const codesByShortName = new Map<string, number>()
  if (level === 'crop') {
    for (const { fullName } of totalsById.values()) {
      const shortName = shortCropName(fullName)
      codesByShortName.set(shortName, (codesByShortName.get(shortName) ?? 0) + 1)
    }
  }
  const labelFor = (id: string, { fullName }: CropShareTotals) => {
    if (level === 'group') return fullName
    const shortName = shortCropName(fullName)
    return (codesByShortName.get(shortName) ?? 0) > 1
      ? cropLabel(Number(id), fullName)
      : shortName
  }
  const shadeIndexByGroup = new Map<string, number>()
  return [...totalsById.entries()]
    .sort(([, left], [, right]) => right.areaHa - left.areaHa)
    .map(([id, totals]) => {
      const shadeIndex = shadeIndexByGroup.get(totals.group.id) ?? 0
      shadeIndexByGroup.set(totals.group.id, shadeIndex + 1)
      return {
        id,
        label: labelFor(id, totals),
        group: totals.group,
        color: cropShadeColor(totals.group.color, shadeIndex),
        areaHa: totals.areaHa,
        share: totals.areaHa / totalHa,
        nLoadKg: totals.nLoadKg,
        nLoadKgHa: perHa(totals.nLoadKg, totals.nLoadAreaHa),
      }
    })
}
