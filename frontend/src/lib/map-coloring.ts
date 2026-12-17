import type { ExpressionSpecification } from 'maplibre-gl'

import { BRAND_COLORS, UI_COLORS } from '@/lib/brand-colors'
import { CROP_GROUP_INDEX, presentCropGroups } from '@/lib/crop-groups'
import {
  NO_ROTATION_COLOR,
  rotationKey,
  rotationLabel,
  type RotationShare,
} from '@/lib/rotation-overview'

export type ColorAttribute =
  | 'none'
  | 'retention'
  | 'soilTypeNumber'
  | 'leaching'
  | 'nLoad'
  | 'nLoadLimitKgNHa'
  | 'db2'
  | 'catchment'
  | 'rotation'
  | 'rotationChanged'
  | 'inTakeoutPlan'
  | 'quotaEligible'
  | 'fieldLocked'
  | 'yearNLoad'
  | 'yearCrop'

export const YEAR_COLOR_ATTRIBUTES: ReadonlySet<ColorAttribute> = new Set([
  'yearNLoad',
  'yearCrop',
])

export const isYearColorAttribute = (attribute: ColorAttribute) =>
  YEAR_COLOR_ATTRIBUTES.has(attribute)

// Udvaskning and Udledning colour by the selected year's values when a year is
// selected (see FieldYearProperties in geo.ts), so their legend names the year.
const YEAR_VALUE_ATTRIBUTES: ReadonlySet<ColorAttribute> = new Set([
  'leaching',
  'nLoad',
])

export const followsSelectedYear = (
  attribute: ColorAttribute,
  calendarYear: number | null,
): boolean => calendarYear !== null && YEAR_VALUE_ATTRIBUTES.has(attribute)

export const colorLegendLabel = (
  spec: ColorSpec,
  attribute: ColorAttribute,
  calendarYear: number | null,
): string =>
  followsSelectedYear(attribute, calendarYear)
    ? `${spec.label} ${calendarYear}`
    : spec.label

export type ColorSource = 'both' | 'farm'

type NumericBin = {
  max: number
  color: string
  label: string
}

type CategoryBin = {
  value: number | string
  color: string
  label: string
}

type NumericSpec = {
  kind: 'numeric'
  label: string
  unit: string
  source: ColorSource
  property: string
  bins: NumericBin[]
  aboveColor: string
  aboveLabel: string
  fallbackColor: string
  // Fields that are not kvotegivende get the fallback colour whatever their
  // value, as they are left out of the quota.
  quotaEligibleOnly?: boolean
}

type CategorySpec = {
  kind: 'category'
  label: string
  unit: string
  source: ColorSource
  property: string
  bins: CategoryBin[]
  fallbackColor: string
}

type HashedSpec = {
  kind: 'hashed'
  label: string
  unit: string
  source: ColorSource
  property: string
  fallbackColor: string
}

export type ColorSpec = NumericSpec | CategorySpec | HashedSpec

const formatNumber = new Intl.NumberFormat('da-DK', {
  maximumFractionDigits: 0,
})

const numericLegend = (
  bins: NumericBin[],
  aboveLabel: string,
  aboveColor: string,
) => {
  const entries = [
    ...bins.map((bin) => ({ color: bin.color, label: bin.label })),
    { color: aboveColor, label: aboveLabel },
  ]
  const seen = new Set<string>()
  return entries.filter((entry) => {
    const key = `${entry.color}:${entry.label}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const NEUTRAL_FALLBACK = UI_COLORS.sandBorder

export const HOVER_FIELD_FILL_COLOR = UI_COLORS.ink
export const HOVER_FIELD_LINE_COLOR = UI_COLORS.inkSoft

export const DIMMED_FIELD_FILL_OPACITY = 0.12

const CATCHMENT_PROPERTY = 'catchmentId'

export const buildCatchmentFillOpacity = (
  baseOpacity: number,
  highlightedCatchmentKey: string | null,
  noneKey: string,
): ExpressionSpecification | number => {
  if (highlightedCatchmentKey === null) return baseOpacity
  const matchValue =
    highlightedCatchmentKey === noneKey ? '' : highlightedCatchmentKey
  return [
    'case',
    ['==', ['to-string', ['get', CATCHMENT_PROPERTY]], matchValue],
    baseOpacity,
    DIMMED_FIELD_FILL_OPACITY,
  ] as ExpressionSpecification
}

const RETENTION: NumericSpec = {
  kind: 'numeric',
  label: 'Retention',
  unit: '%',
  source: 'both',
  property: 'retention',
  bins: [
    { max: 10, color: '#1b36e6', label: '< 10 %' },
    { max: 20, color: '#2e5eea', label: '10–20 %' },
    { max: 30, color: '#4185ee', label: '20–30 %' },
    { max: 40, color: '#37b0f0', label: '30–40 %' },
    { max: 50, color: '#24ddf2', label: '40–50 %' },
    { max: 60, color: '#24efdd', label: '50–60 %' },
    { max: 70, color: '#37e7b0', label: '60–70 %' },
    { max: 80, color: '#43df83', label: '70–80 %' },
    { max: 90, color: '#3dd855', label: '80–90 %' },
    { max: Number.POSITIVE_INFINITY, color: '#36d127', label: '> 90 %' },
  ],
  aboveColor: '#36d127',
  aboveLabel: '> 90 %',
  fallbackColor: NEUTRAL_FALLBACK,
}

// Official JB-number colours (Bilag 1 classification), not a calculated gradient.
const JB_LABELS: Record<number, string> = {
  1: 'Grovsandet jord',
  2: 'Finsandet jord',
  3: 'Grov lerblandet sandjord',
  4: 'Fin lerblandet sandjord',
  5: 'Grov sandblandet lerjord',
  6: 'Fin sandblandet lerjord',
  7: 'Lerjord',
  8: 'Svær lerjord',
  9: 'Meget svær lerjord',
  10: 'Siltjord',
  11: 'Humus',
  12: 'Specielle jordtyper',
}

export const soilTypeLabel = (soilTypeNumber: number): string | null =>
  JB_LABELS[soilTypeNumber] ?? null

const JB_COLORS: Record<number, string> = {
  1: '#FFEEA6',
  2: '#FFCCB3',
  3: '#FFBE5C',
  4: '#FFA600',
  5: '#CDA35C',
  6: '#A66B00',
  7: '#896000',
  8: '#5AA13A',
  9: '#467500',
  10: '#3F5100',
  11: '#B9E83D',
  12: '#8C8C8C',
}

const JB_NUMBER: CategorySpec = {
  kind: 'category',
  label: 'JB nr.',
  unit: '',
  source: 'both',
  property: 'soilTypeNumber',
  bins: Array.from({ length: 12 }, (_, i) => {
    const soilTypeNumber = i + 1
    return {
      value: soilTypeNumber,
      color: JB_COLORS[soilTypeNumber],
      label: `JB ${soilTypeNumber} — ${JB_LABELS[soilTypeNumber]}`,
    }
  }),
  fallbackColor: NEUTRAL_FALLBACK,
}

const N_LOAD_LIMIT: NumericSpec = {
  kind: 'numeric',
  label: 'Udledningsgrænse',
  unit: 'kg N/ha',
  source: 'both',
  property: 'nLoadLimitKgNHa',
  quotaEligibleOnly: true,
  bins: [
    { max: 5, color: '#440154', label: '< 5' },
    { max: 10, color: '#482878', label: '5–10' },
    { max: 15, color: '#3e4a89', label: '10–15' },
    { max: 20, color: '#31688e', label: '15–20' },
    { max: 25, color: '#26828e', label: '20–25' },
    { max: 30, color: '#1f9e89', label: '25–30' },
    { max: 35, color: '#35b779', label: '30–35' },
    { max: 40, color: '#6dcd59', label: '35–40' },
    { max: Number.POSITIVE_INFINITY, color: '#fde725', label: '> 40' },
  ],
  aboveColor: '#fde725',
  aboveLabel: '> 40',
  fallbackColor: NEUTRAL_FALLBACK,
}

const LEACHING: NumericSpec = {
  kind: 'numeric',
  label: 'Udvaskning',
  unit: 'kg N/ha',
  source: 'farm',
  property: 'leaching',
  bins: [
    { max: 20, color: '#fee2e2', label: '< 20' },
    { max: 40, color: '#fca5a5', label: '20–40' },
    { max: 60, color: '#f87171', label: '40–60' },
    { max: 80, color: '#dc2626', label: '60–80' },
    { max: Number.POSITIVE_INFINITY, color: '#7f1d1d', label: '≥ 80' },
  ],
  aboveColor: '#7f1d1d',
  aboveLabel: '≥ 80',
  fallbackColor: NEUTRAL_FALLBACK,
}

const N_LOAD: NumericSpec = {
  kind: 'numeric',
  label: 'Udledning',
  unit: 'kg N/ha',
  source: 'farm',
  property: 'nLoad',
  bins: [
    { max: 20, color: '#ffedd5', label: '< 20' },
    { max: 40, color: '#fdba74', label: '20–40' },
    { max: 60, color: '#fb923c', label: '40–60' },
    { max: 80, color: '#ea580c', label: '60–80' },
    { max: Number.POSITIVE_INFINITY, color: '#9a3412', label: '≥ 80' },
  ],
  aboveColor: '#9a3412',
  aboveLabel: '≥ 80',
  fallbackColor: NEUTRAL_FALLBACK,
}

// DB2 in practice is non-negative; gradient red(low) → green(high).
const DB2: NumericSpec = {
  kind: 'numeric',
  label: 'DB2',
  unit: 'kr/ha',
  source: 'farm',
  property: 'db2',
  bins: [
    { max: 2000, color: '#dc2626', label: '< 2.000' },
    { max: 5000, color: '#f97316', label: '2.000–5.000' },
    { max: 8000, color: '#facc15', label: '5.000–8.000' },
    { max: 12000, color: '#84cc16', label: '8.000–12.000' },
    { max: Number.POSITIVE_INFINITY, color: '#15803d', label: '≥ 12.000' },
  ],
  aboveColor: '#15803d',
  aboveLabel: '≥ 12.000',
  fallbackColor: NEUTRAL_FALLBACK,
}

// Catchment is a categorical id with ~108 unique values. Every id gets its
// own colour, and the hue is chosen from the opland's colour class, so two
// oplande that touch are always far apart in hue.
const CATCHMENT: HashedSpec = {
  kind: 'hashed',
  label: 'Vandopland',
  unit: '',
  source: 'both',
  property: 'catchmentId',
  fallbackColor: NEUTRAL_FALLBACK,
}

// Highlights fields whose simulation rotation differs from the live ("Aktuel")
// rotation. Farm-only: registry tiles carry no simulation context. Unchanged
// fields keep the default farm colour so the Aktuel view looks normal; only
// changed fields light up in the app-wide ændret colour.
const ROTATION_CHANGED: CategorySpec = {
  kind: 'category',
  label: 'Ændret sædskifte',
  unit: '',
  source: 'farm',
  property: 'rotationChanged',
  bins: [
    { value: 1, color: BRAND_COLORS.sun, label: 'Ændret' },
    { value: 0, color: BRAND_COLORS.forest, label: 'Uændret' },
  ],
  fallbackColor: BRAND_COLORS.forest,
}

// Whether a field is part of the takeout/conversion plan ("i omlægning"). Works
// on both layers: the farm GeoJSON emits inTakeoutPlan as 1/0, and the registry
// MVT exposes in_takeout_plan::int (mapped via REGISTRY_PROPERTY_NAMES).
const TAKEOUT: CategorySpec = {
  kind: 'category',
  label: 'Omlægning',
  unit: '',
  source: 'both',
  property: 'inTakeoutPlan',
  bins: [
    { value: 1, color: '#9333ea', label: 'I omlægning' },
    { value: 0, color: NEUTRAL_FALLBACK, label: 'Ikke i omlægning' },
  ],
  fallbackColor: NEUTRAL_FALLBACK,
}

// Whether the field's 2026 crop code is quota-eligible area (Bilag 1,
// table 1). Uses the same pattern as TAKEOUT: categorical 1/0 on both layers.
// Farm GeoJSON emits quotaEligible as 1/0, while registry MVT exposes the column
// directly as kvotegivende::int.
const QUOTA_ELIGIBLE: CategorySpec = {
  kind: 'category',
  label: 'Kvotegivende areal',
  unit: '',
  source: 'both',
  property: 'quotaEligible',
  bins: [
    { value: 1, color: '#0d9488', label: 'Kvotegivende' },
    { value: 0, color: NEUTRAL_FALLBACK, label: 'Ikke kvotegivende' },
  ],
  fallbackColor: NEUTRAL_FALLBACK,
}

const FIELD_LOCKED: CategorySpec = {
  kind: 'category',
  label: 'Låst sædskifte',
  unit: '',
  source: 'farm',
  property: 'fieldLocked',
  bins: [
    {
      value: 1,
      color: BRAND_COLORS.soil,
      label: 'Låst - Optimér må ikke ændre',
    },
    { value: 0, color: NEUTRAL_FALLBACK, label: 'Fri - Optimér vælger' },
  ],
  fallbackColor: NEUTRAL_FALLBACK,
}

export const YEAR_QUOTA_STATUS_VALUES = { ok: 1, near: 2, over: 3 } as const

const YEAR_N_LOAD: CategorySpec = {
  kind: 'category',
  label: 'Udledning (valgt år)',
  unit: '',
  source: 'farm',
  property: 'yearQuotaStatus',
  bins: [
    {
      value: YEAR_QUOTA_STATUS_VALUES.ok,
      color: BRAND_COLORS.freshGreen,
      label: 'Under markens kvote',
    },
    {
      value: YEAR_QUOTA_STATUS_VALUES.near,
      color: BRAND_COLORS.carrot,
      label: 'Tæt på markens kvote',
    },
    {
      value: YEAR_QUOTA_STATUS_VALUES.over,
      color: UI_COLORS.destructive,
      label: 'Over markens kvote',
    },
  ],
  fallbackColor: NEUTRAL_FALLBACK,
}

export const yearQuotaStatusLabel = (status: number | null): string | null =>
  YEAR_N_LOAD.bins.find((bin) => bin.value === status)?.label ?? null

export const buildYearCropSpec = (
  crops: { cropCode: number; cropName: string }[],
): CategorySpec => {
  const bins: CategoryBin[] = presentCropGroups(crops).map((group) => ({
    value: CROP_GROUP_INDEX[group.id],
    color: group.color,
    label: group.label,
  }))
  return {
    kind: 'category',
    label: 'Afgrøde (valgt år)',
    unit: '',
    source: 'farm',
    property: 'yearCropGroup',
    bins,
    fallbackColor: NEUTRAL_FALLBACK,
  }
}

// One colour per sædskifte, the same as in the Sædskifter tab. The shares and
// colours are the whole farm's, so a field keeps its colour whatever the scope.
export const buildRotationSpec = (
  shares: RotationShare[],
  colors: Map<string, string>,
): CategorySpec => ({
  kind: 'category',
  label: 'Sædskifte',
  unit: '',
  source: 'farm',
  property: 'rotationVariant',
  bins: shares.map((share) => {
    const key = rotationKey(share.rotationVariant)
    return {
      value: key,
      color: colors.get(key) ?? NO_ROTATION_COLOR,
      label: rotationLabel(share.rotationVariant, share.name),
    }
  }),
  fallbackColor: NO_ROTATION_COLOR,
})

export const COLOR_SPECS: Record<
  Exclude<ColorAttribute, 'none' | 'yearCrop' | 'rotation'>,
  ColorSpec
> = {
  retention: RETENTION,
  soilTypeNumber: JB_NUMBER,
  nLoadLimitKgNHa: N_LOAD_LIMIT,
  leaching: LEACHING,
  nLoad: N_LOAD,
  db2: DB2,
  catchment: CATCHMENT,
  rotationChanged: ROTATION_CHANGED,
  inTakeoutPlan: TAKEOUT,
  quotaEligible: QUOTA_ELIGIBLE,
  fieldLocked: FIELD_LOCKED,
  yearNLoad: YEAR_N_LOAD,
}

export const ATTRIBUTE_OPTIONS: { value: ColorAttribute; label: string }[] = [
  { value: 'none', label: 'Ingen' },
  { value: 'retention', label: 'Retention' },
  { value: 'soilTypeNumber', label: 'JB nr.' },
  { value: 'nLoadLimitKgNHa', label: 'Udledningsgrænse' },
  { value: 'leaching', label: 'Udvaskning' },
  { value: 'nLoad', label: 'Udledning' },
  { value: 'db2', label: 'DB2' },
  { value: 'catchment', label: 'Vandopland' },
  { value: 'rotation', label: 'Sædskifte' },
  { value: 'rotationChanged', label: 'Ændret sædskifte' },
  { value: 'inTakeoutPlan', label: 'Omlægning' },
  { value: 'quotaEligible', label: 'Kvotegivende areal' },
  { value: 'fieldLocked', label: 'Låst sædskifte' },
  { value: 'yearNLoad', label: 'Udledning (valgt år)' },
  { value: 'yearCrop', label: 'Afgrøde (valgt år)' },
]

// Farm GeoJSON properties use camelCase (matching FieldRecord).
// Registry MVT properties use snake_case (matching SQL column names).
const REGISTRY_PROPERTY_NAMES: Record<string, string> = {
  retention: 'retention',
  soilTypeNumber: 'jbnr',
  nLoadLimitKgNHa: 'udledningsgraense_kgn_ha',
  catchmentId: 'kystvand_id',
  inTakeoutPlan: 'in_takeout_plan',
  quotaEligible: 'kvotegivende',
}

export const registryPropertyFor = (spec: ColorSpec): string | null => {
  const mapped = REGISTRY_PROPERTY_NAMES[spec.property]
  return mapped ?? null
}

// The kystvandoplande by colour class, 0-4. Two oplande that touch, or lie
// within about 100 m of each other across a narrow water, are never in the
// same class. The classes are the farve_nr column of the kystvandopland table,
// which backend/database/scripts/load_kystvandopland_graenser.py computes
// from the opland polygons; paste them in again when that file changes. An
// id not listed here renders in the neutral fallback colour.
const CATCHMENT_IDS_BY_COLOR_CLASS: readonly (readonly number[])[] = [
  [
    2, 28, 44, 47, 56, 57, 68, 84, 86, 89, 93, 104, 108, 111, 121, 124, 136,
    139, 141, 154, 160, 206, 208, 216, 219, 221, 231, 233, 238,
  ],
  [
    6, 16, 17, 24, 29, 34, 35, 48, 59, 87, 96, 103, 114, 120, 122, 127, 132,
    140, 142, 147, 158, 214, 217, 222, 232, 234,
  ],
  [
    1, 37, 38, 46, 62, 72, 82, 90, 92, 101, 105, 106, 110, 119, 123, 125, 130,
    137, 145, 146, 157, 204, 207, 212, 224, 225, 235, 236,
  ],
  [
    18, 25, 36, 45, 49, 74, 80, 83, 85, 95, 102, 107, 109, 113, 128, 131, 133,
    138, 144, 159, 165, 200, 201, 209,
  ],
  [129],
]

const hslToHex = (h: number, s: number, l: number): string => {
  const sN = s / 100
  const lN = l / 100
  const k = (n: number) => (n + h / 30) % 12
  const a = sN * Math.min(lN, 1 - lN)
  const f = (n: number) =>
    lN - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  const toHex = (x: number) =>
    Math.round(255 * x)
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`
}

// Base hue of each colour class, 72° apart: blue, red, green, purple,
// yellow-green.
const CATCHMENT_CLASS_HUES = [216, 0, 144, 288, 72]
// The ids of a class spread this far to either side of its base hue, so the
// oplande of one class differ too while staying well clear of the next class.
const CATCHMENT_HUE_SPREAD = 20

// Deterministic per-id colour built once at module load: the hue comes from
// the colour class, with a small offset by the id's rank within the class;
// lightness cycles with the rank so ids close in hue still differ in
// luminance.
const buildCatchmentColors = (): Map<number, string> => {
  const colors = new Map<number, string>()
  const lightnessByRank = [42, 58, 72]
  CATCHMENT_IDS_BY_COLOR_CLASS.forEach((ids, colorClass) => {
    const sorted = [...ids].sort((a, b) => a - b)
    sorted.forEach((id, rank) => {
      const position =
        sorted.length > 1 ? (rank / (sorted.length - 1)) * 2 - 1 : 0
      const hue =
        (CATCHMENT_CLASS_HUES[colorClass] +
          position * CATCHMENT_HUE_SPREAD +
          360) %
        360
      colors.set(id, hslToHex(hue, 65, lightnessByRank[rank % 3]))
    })
  })
  return colors
}

const HASHED_COLORS_BY_PROPERTY: Record<
  string,
  Map<number, string> | undefined
> = {
  catchmentId: buildCatchmentColors(),
  kystvand_id: buildCatchmentColors(),
}

export const buildFillColor = (
  spec: ColorSpec,
  propertyOverride?: string,
): ExpressionSpecification | string => {
  const property = propertyOverride ?? spec.property
  if (spec.kind === 'category') {
    if (spec.bins.length === 0) return spec.fallbackColor
    const matchExpr: unknown[] = ['match', ['get', property]]
    spec.bins.forEach((bin) => {
      matchExpr.push(bin.value, bin.color)
    })
    matchExpr.push(spec.fallbackColor)
    return matchExpr as ExpressionSpecification
  }

  if (spec.kind === 'hashed') {
    // Precomputed per-id colour lookup. Maplibre expressions cannot construct
    // HSL at runtime (no 'hsl' operator), so we bake a `match` expression from
    // the known id set. Unknown ids fall through to the neutral fallback.
    const matchExpr: unknown[] = ['match', ['to-number', ['get', property]]]
    HASHED_COLORS_BY_PROPERTY[property]?.forEach((color, id) => {
      matchExpr.push(id, color)
    })
    matchExpr.push(spec.fallbackColor)
    return matchExpr as ExpressionSpecification
  }

  // Numeric "step" expression. Maplibre's step requires strictly increasing stops.
  // A value below 0 takes the fallback colour.
  const value = ['to-number', ['coalesce', ['get', property], -1], -1]
  // The property override is the registry layer's column, so the quota flag
  // is the registry's column as well.
  const quotaProperty =
    propertyOverride === undefined
      ? 'quotaEligible'
      : REGISTRY_PROPERTY_NAMES.quotaEligible
  const sortedBins = [...spec.bins].sort((a, b) => a.max - b.max)
  const stepExpr: unknown[] = [
    'step',
    spec.quotaEligibleOnly
      ? ['case', ['==', ['to-number', ['get', quotaProperty], 1], 0], -1, value]
      : value,
    spec.fallbackColor,
    0,
    sortedBins[0].color,
  ]

  for (let i = 1; i < sortedBins.length; i += 1) {
    stepExpr.push(sortedBins[i - 1].max, sortedBins[i].color)
  }

  return stepExpr as ExpressionSpecification
}

export const legendEntries = (
  spec: ColorSpec,
): { color: string; label: string }[] => {
  if (spec.kind === 'category') {
    const seen = new Set<string>()
    return spec.bins.filter((bin) => {
      if (seen.has(bin.label)) return false
      seen.add(bin.label)
      return true
    })
  }
  if (spec.kind === 'hashed') {
    return [{ color: NEUTRAL_FALLBACK, label: 'Én farve pr. vandopland' }]
  }
  return numericLegend(spec.bins, spec.aboveLabel, spec.aboveColor)
}

export const formatLegendUnit = (spec: ColorSpec) => spec.unit

export const toFiniteNumber = (raw: unknown): number | null => {
  const value =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : null
  return value !== null && Number.isFinite(value) ? value : null
}

// A bin matches the raw value as it is, or as a number: a property such as the
// sædskifte is a string, the others are numbers that may arrive as strings.
const categoryBinFor = (
  spec: CategorySpec,
  raw: unknown,
): CategoryBin | undefined => {
  const value = toFiniteNumber(raw)
  return spec.bins.find(
    (bin) => bin.value === raw || (value !== null && bin.value === value),
  )
}

export const describeSpecValue = (
  spec: ColorSpec,
  raw: unknown,
): string | null => {
  if (spec.kind === 'hashed') {
    return raw === null || raw === undefined || raw === '' ? null : String(raw)
  }
  if (spec.kind === 'category') return categoryBinFor(spec, raw)?.label ?? null
  const value = toFiniteNumber(raw)
  if (value === null) return null
  const formatted = formatNumber.format(value)
  return spec.unit ? `${formatted} ${spec.unit}` : formatted
}

export { formatNumber as formatLegendNumber }

// Whether a scheme leaves the field out because it is not kvotegivende (see
// quotaEligibleOnly). The map then shows the field in the fallback colour.
export const excludedFromSpec = (
  spec: ColorSpec,
  quotaEligible: unknown,
): boolean =>
  spec.kind === 'numeric' &&
  spec.quotaEligibleOnly === true &&
  toFiniteNumber(quotaEligible) === 0

export const specColorFor = (spec: ColorSpec, raw: unknown): string | null => {
  const value = toFiniteNumber(raw)
  if (spec.kind === 'hashed') {
    return value === null
      ? null
      : (HASHED_COLORS_BY_PROPERTY[spec.property]?.get(value) ??
          spec.fallbackColor)
  }
  if (spec.kind === 'category') {
    return categoryBinFor(spec, raw)?.color ?? spec.fallbackColor
  }
  if (value === null || value < 0) return spec.fallbackColor
  const sortedBins = [...spec.bins].sort((a, b) => a.max - b.max)
  return sortedBins.find((bin) => value < bin.max)?.color ?? spec.aboveColor
}
