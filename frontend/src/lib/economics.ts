import type { EconomicsOverrides, FarmingSystem } from '@/api/types'
import { cropLabel } from '@/lib/crop-label'
import { formatWholeNumber } from '@/lib/field-domain'

export type CostCategory =
  | 'fertiliser'
  | 'otherFertilisers'
  | 'seed'
  | 'cropProtection'
  | 'fieldWork'
  | 'drying'
  | 'other'

export const COST_CATEGORIES: readonly { id: CostCategory; label: string }[] = [
  { id: 'fertiliser', label: 'Gødning' },
  { id: 'otherFertilisers', label: 'Andre gødningsstoffer' },
  { id: 'seed', label: 'Udsæd' },
  { id: 'cropProtection', label: 'Planteværn' },
  { id: 'fieldWork', label: 'Markarbejde' },
  { id: 'drying', label: 'Tørring/lagring' },
  { id: 'other', label: 'Andet' },
]

export type UnitPrice = {
  id: string
  label: string
  unit: string
  valueDkk: number
  source: string | null
}

export type EconomicsLine = {
  id: string
  label: string
  quantity: number
  quantityUnit: string
  quantityId: string | null
  priceId: string
  followsYield: boolean
}

export type CropEconomics = {
  cropCode: number
  cropName: string
  precedingCropValueKgNHa: number
  revenue: EconomicsLine[]
  subsidies: EconomicsLine[]
  costs: Record<CostCategory, EconomicsLine[]>
}

export type SoilVariant = { id: string; value: number }

// The husdyrgødning an økologisk budget without a simulation is fertilised
// with. It covers the whole N-norm, at `nKgPerTon` utilized N per tonne.
export type StandardManure = {
  name: string
  nKgPerTon: number
}

export type CrossCropPriceGroup =
  | 'catchCrops'
  | 'fieldWork'
  | 'irrigation'
  | 'fertiliser'

// A price-list price that a calculation adds on top of a crop's own budget.
export type CrossCropPrice = {
  priceId: string
  group: CrossCropPriceGroup
  canBeNegative: boolean
}

export type CrossCropPriceRow = CrossCropPrice & { price: UnitPrice }

export const CROSS_CROP_PRICES_LABEL = 'Priser på tværs af afgrøder'

export const CROSS_CROP_PRICE_GROUPS: readonly {
  id: CrossCropPriceGroup
  title: string
  note: string
  appliesTo: string
  guideStep: 2 | 5
}[] = [
  {
    id: 'catchCrops',
    title: 'Efterafgrøder, mellemafgrøder og tidlig såning',
    note: 'Lægges til i de år i en simulering, hvor marken har efterafgrøden, mellemafgrøden eller den tidlige såning. Tidlig såning er forskellen til almindelig såning, så en besparelse skrives med minus.',
    appliesTo: 'År med efterafgrøde, mellemafgrøde eller tidlig såning',
    guideStep: 5,
  },
  {
    id: 'fieldWork',
    title: 'Markarbejde',
    note: 'Lægges til i simuleringer med præcisionsjordbrug på de afgrøder, der tillader det.',
    appliesTo: 'Simuleringer med præcisionsjordbrug',
    guideStep: 5,
  },
  {
    id: 'irrigation',
    title: 'Vanding',
    note: 'Lægges til i de år i en simulering, hvor en vandingsmark har en vandet afgrøde, med afgrødebudgettets antal vandinger, flytninger og millimeter. Din pris gælder alle afgrøder, også dem SEGES giver en egen sats.',
    appliesTo: 'Vandede afgrøder på vandingsmarker',
    guideStep: 5,
  },
  {
    id: 'fertiliser',
    title: 'Gødning',
    note: 'Udbringning af handelsgødning gælder konventionel drift og regnes, når afgrødens eget budget ikke dækker den. Husdyrgødningens udbringning og købspris er pr. ton og gælder, når en simulering bruger husdyrgødning.',
    appliesTo: 'Konventionelle simuleringer med handelsgødning',
    guideStep: 2,
  },
]

export type EconomicsAssumptions = {
  soilTypeNumber: number | null
  farmingSystem: FarmingSystem
  // Whether the crop budgets hold the irrigation rows of SEGES' vandet sheet,
  // as a vandingsmark does. Only for JB 1-4, where the sheet exists.
  irrigated?: boolean
  prices: UnitPrice[]
  // The husdyrgødning prices per tonne, in `prices` on either farming system
  // even when no budget row uses them.
  manureSpreadingPriceId?: string | null
  manurePurchasePriceId?: string | null
  // The cross-crop prices, in `prices` on either farming system.
  crossCropPrices?: readonly CrossCropPrice[]
  standardManure?: StandardManure | null
  crops: CropEconomics[]
  soilVariants: Readonly<Record<string, readonly SoilVariant[]>>
}

export type { EconomicsOverrides }

export type OverridesChange = (
  current: EconomicsOverrides,
) => EconomicsOverrides

export type CropTotals = {
  revenueDkkHa: number
  subsidyDkkHa: number
  costsDkkHa: Record<CostCategory, number>
  // The afgrødekorrektion added to the dækningsbidrag; it lowers totalCostsDkkHa
  // by the same amount and belongs to no category.
  correctionDkkHa: number
  totalCostsDkkHa: number
  dbDkkHa: number
}

export type EconomicsGroupId =
  | 'revenue'
  | 'subsidy'
  | CostCategory
  | 'correction'

export type EconomicsInput = { value: number } | { error: string }

export const NO_OVERRIDES: EconomicsOverrides = {
  prices: {},
  quantities: {},
  yieldPct: {},
  cropCorrections: {},
}

const sameValues = (
  left: Readonly<Record<string, number>>,
  right: Readonly<Record<string, number>>,
) => {
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => left[key] === right[key])
  )
}

export const sameOverrides = (
  left: EconomicsOverrides,
  right: EconomicsOverrides,
): boolean =>
  sameValues(left.prices, right.prices) &&
  sameValues(left.quantities, right.quantities) &&
  sameValues(left.yieldPct, right.yieldPct) &&
  sameValues(left.cropCorrections, right.cropCorrections)

export const YIELD_ADJUSTMENT_ID = 'yieldPct'

const cropKey = (crop: CropEconomics) => String(crop.cropCode)

const withoutKeys = (
  record: Readonly<Record<string, number>>,
  keys: readonly string[],
) =>
  Object.fromEntries(
    Object.entries(record).filter(([entry]) => !keys.includes(entry)),
  )

const soilVariantsOf = (
  assumptions: EconomicsAssumptions,
  id: string,
  standard: number,
): readonly SoilVariant[] =>
  assumptions.soilVariants[id] ?? [{ id, value: standard }]

const variantIds = (assumptions: EconomicsAssumptions, id: string): string[] =>
  soilVariantsOf(assumptions, id, 0).map((variant) => variant.id)

const withValue = (
  record: Readonly<Record<string, number>>,
  variants: readonly SoilVariant[],
  value: number | null,
): Record<string, number> => {
  const rest = withoutKeys(
    record,
    variants.map((variant) => variant.id),
  )
  if (value === null) return rest
  return {
    ...rest,
    ...Object.fromEntries(
      variants
        .filter((variant) => variant.value !== value)
        .map((variant) => [variant.id, value]),
    ),
  }
}

const groupedLines = (
  crop: CropEconomics,
): { group: EconomicsGroupId; line: EconomicsLine }[] => [
  ...crop.revenue.map((line) => ({ group: 'revenue' as const, line })),
  ...crop.subsidies.map((line) => ({ group: 'subsidy' as const, line })),
  ...COST_CATEGORIES.flatMap((category) =>
    crop.costs[category.id].map((line) => ({ group: category.id, line })),
  ),
]

const cropLines = (crop: CropEconomics): EconomicsLine[] =>
  groupedLines(crop).map(({ line }) => line)

const findLine = (crop: CropEconomics, lineId: string) =>
  cropLines(crop).find((line) => line.id === lineId)

const STRAW_LINE_LABEL = 'Halm'

export const saleLine = (crop: CropEconomics): EconomicsLine | undefined =>
  crop.revenue[0]

// The harvested produce is the sale line plus, for potatoes, the culls sold at
// their own price; the straw is a by-product with its own yield.
export const yieldLines = (crop: CropEconomics): EconomicsLine[] =>
  crop.revenue.filter((line) => line.label !== STRAW_LINE_LABEL)

export const standardYield = (crop: CropEconomics): number =>
  yieldLines(crop).reduce((total, line) => total + line.quantity, 0)

export const findPrice = (
  assumptions: EconomicsAssumptions,
  priceId: string,
): UnitPrice | undefined =>
  assumptions.prices.find((price) => price.id === priceId)

export const priceValue = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  priceId: string,
): number =>
  overrides.prices[priceId] ?? findPrice(assumptions, priceId)?.valueDkk ?? 0

export const cropYieldPct = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): number => overrides.yieldPct[cropKey(crop)] ?? 0

export const CROP_CORRECTION_LABEL = 'Afgrødekorrektion'

// kr/ha added to the dækningsbidrag of one crop; minus lowers it.
export const cropCorrection = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): number => overrides.cropCorrections[cropKey(crop)] ?? 0

const yieldFactor = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  line: EconomicsLine,
): number => (line.followsYield ? 1 + cropYieldPct(overrides, crop) / 100 : 1)

export const lineQuantity = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  line: EconomicsLine,
): number =>
  ((line.quantityId === null
    ? undefined
    : overrides.quantities[line.quantityId]) ?? line.quantity) *
  yieldFactor(overrides, crop, line)

export const standardLineQuantity = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  line: EconomicsLine,
): number => line.quantity * yieldFactor(overrides, crop, line)

export const lineAmountDkkHa = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  line: EconomicsLine,
): number =>
  lineQuantity(overrides, crop, line) *
  priceValue(assumptions, overrides, line.priceId)

const sumLines = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  lines: EconomicsLine[],
) =>
  lines.reduce(
    (total, line) =>
      total + lineAmountDkkHa(assumptions, overrides, crop, line),
    0,
  )

export const cropTotals = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): CropTotals => {
  const costsDkkHa = Object.fromEntries(
    COST_CATEGORIES.map((category) => [
      category.id,
      sumLines(assumptions, overrides, crop, crop.costs[category.id]),
    ]),
  ) as Record<CostCategory, number>
  const revenueDkkHa = sumLines(assumptions, overrides, crop, crop.revenue)
  const subsidyDkkHa = sumLines(assumptions, overrides, crop, crop.subsidies)
  const correctionDkkHa = cropCorrection(overrides, crop)
  const totalCostsDkkHa = COST_CATEGORIES.reduce(
    (total, category) => total + costsDkkHa[category.id],
    -correctionDkkHa,
  )
  return {
    revenueDkkHa,
    subsidyDkkHa,
    costsDkkHa,
    correctionDkkHa,
    totalCostsDkkHa,
    dbDkkHa: revenueDkkHa + subsidyDkkHa - totalCostsDkkHa,
  }
}

const wholeDbDkkHa = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): number => Math.round(cropTotals(assumptions, overrides, crop).dbDkkHa)

export const cropDbChange = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): number =>
  wholeDbDkkHa(assumptions, overrides, crop) -
  wholeDbDkkHa(assumptions, NO_OVERRIDES, crop)

export type CropDbEffect = {
  cropCode: number
  cropName: string
  dbDkkHa: number
  deltaDkkHa: number
}

export const profileDbEffect = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
): CropDbEffect[] =>
  assumptions.crops.map((crop) => ({
    cropCode: crop.cropCode,
    cropName: crop.cropName,
    dbDkkHa: wholeDbDkkHa(assumptions, overrides, crop),
    deltaDkkHa: cropDbChange(assumptions, overrides, crop),
  }))

export type DbDeltaScale = {
  down: number
  up: number
}

export const dbDeltaScale = (deltas: number[]): DbDeltaScale => ({
  down: Math.max(0, ...deltas.map((delta) => -delta)),
  up: Math.max(0, ...deltas),
})

export const dbDeltaBar = (
  delta: number,
  scale: DbDeltaScale,
): { axis: number; width: number } => {
  const span = scale.down + scale.up
  return span === 0
    ? { axis: 0, width: 0 }
    : { axis: scale.down / span, width: Math.abs(delta) / span }
}

export const lineGroupId = (
  crop: CropEconomics,
  lineId: string,
): EconomicsGroupId | null =>
  lineId === YIELD_ADJUSTMENT_ID
    ? 'revenue'
    : (groupedLines(crop).find(({ line }) => line.id === lineId)?.group ?? null)

export const cropSources = (
  assumptions: EconomicsAssumptions,
  crop: CropEconomics,
): string[] => [
  ...new Set(
    cropLines(crop).flatMap(
      (line) => findPrice(assumptions, line.priceId)?.source ?? [],
    ),
  ),
]

export const withPriceOverride = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  priceId: string,
  value: number | null,
): EconomicsOverrides => {
  const standard = findPrice(assumptions, priceId)?.valueDkk ?? 0
  return {
    ...overrides,
    prices: withValue(
      overrides.prices,
      soilVariantsOf(assumptions, priceId, standard),
      value === standard ? null : value,
    ),
  }
}

export const withQuantityOverride = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  lineId: string,
  value: number | null,
): EconomicsOverrides => {
  const line = findLine(crop, lineId)
  if (!line?.quantityId) return overrides
  return {
    ...overrides,
    quantities: withValue(
      overrides.quantities,
      soilVariantsOf(assumptions, line.quantityId, line.quantity),
      value === line.quantity ? null : value,
    ),
  }
}

export const withShownQuantity = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  line: EconomicsLine,
  shown: number,
): EconomicsOverrides => {
  const quantity = shown / yieldFactor(overrides, crop, line)
  return withQuantityOverride(
    assumptions,
    overrides,
    crop,
    line.id,
    Math.abs(quantity - line.quantity) < 1e-6 ? null : quantity,
  )
}

export const withYieldPct = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  value: number | null,
): EconomicsOverrides => ({
  ...overrides,
  yieldPct: withValue(
    overrides.yieldPct,
    [{ id: cropKey(crop), value: 0 }],
    value,
  ),
})

export const withCropCorrection = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  value: number | null,
): EconomicsOverrides => ({
  ...overrides,
  cropCorrections: withValue(
    overrides.cropCorrections,
    [{ id: cropKey(crop), value: 0 }],
    value,
  ),
})

export const isPriceCustomised = (
  overrides: EconomicsOverrides,
  priceId: string,
): boolean => overrides.prices[priceId] !== undefined

export const isQuantityCustomised = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  lineId: string,
): boolean => {
  const quantityId = findLine(crop, lineId)?.quantityId
  return (
    typeof quantityId === 'string' &&
    overrides.quantities[quantityId] !== undefined
  )
}

export const isYieldCustomised = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): boolean => overrides.yieldPct[cropKey(crop)] !== undefined

export const isCorrectionCustomised = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): boolean => overrides.cropCorrections[cropKey(crop)] !== undefined

export const isLineCustomised = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  line: EconomicsLine,
): boolean =>
  isPriceCustomised(overrides, line.priceId) ||
  isQuantityCustomised(overrides, crop, line.id)

export const isCropCustomised = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): boolean =>
  isYieldCustomised(overrides, crop) ||
  isCorrectionCustomised(overrides, crop) ||
  cropLines(crop).some((line) => isLineCustomised(overrides, crop, line))

export type BreakdownRow =
  | { kind: 'yield' }
  | { kind: 'salePrice' }
  | { kind: 'revenue' }
  | { kind: 'subsidy' }
  | { kind: 'cost'; category: string; treatment: string }

export type BreakdownTarget = Pick<EconomicsLine, 'id'>

export const customisedBreakdownLine = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  cropCode: number,
  row: BreakdownRow,
): BreakdownTarget | null => {
  const crop = assumptions.crops.find((entry) => entry.cropCode === cropCode)
  if (!crop) return null
  const customised = (line: EconomicsLine) =>
    isLineCustomised(overrides, crop, line)
  const yieldLine = saleLine(crop)
  switch (row.kind) {
    case 'yield':
      return isYieldCustomised(overrides, crop)
        ? { id: YIELD_ADJUSTMENT_ID }
        : null
    case 'salePrice':
      return yieldLine && isPriceCustomised(overrides, yieldLine.priceId)
        ? yieldLine
        : null
    case 'revenue':
      return (
        crop.revenue.find((line) => line !== yieldLine && customised(line)) ??
        null
      )
    case 'subsidy':
      return crop.subsidies.find(customised) ?? null
    case 'cost': {
      const category = COST_CATEGORIES.find(
        (entry) => entry.label === row.category,
      )
      const treatment = row.treatment.replace(/ \(\d+ kg\/ha\)$/, '')
      const line = category
        ? crop.costs[category.id].find((entry) => entry.label === treatment)
        : undefined
      return line && customised(line) ? line : null
    }
  }
}

export const withoutCropChanges = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): EconomicsOverrides =>
  cropLines(crop).reduce(
    (current, line) =>
      withPriceOverride(
        assumptions,
        withQuantityOverride(assumptions, current, crop, line.id, null),
        line.priceId,
        null,
      ),
    withCropCorrection(withYieldPct(overrides, crop, null), crop, null),
  )

const GROUPED_THOUSANDS = /^[+-]?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/

const roundToHundredths = (plain: string): number => {
  const rounded = Math.round(Number(`${plain.replace(/^[+-]/, '')}e2`)) / 100
  return plain.startsWith('-') ? -rounded : rounded
}

const parseEconomicsNumber = (text: string): number => {
  const compact = text.replace(/\s/g, '').replace(/−/g, '-')
  const plain = (
    GROUPED_THOUSANDS.test(compact) ? compact.replace(/\./g, '') : compact
  ).replace(',', '.')
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(plain)
    ? roundToHundredths(plain)
    : Number.NaN
}

export const parseEconomicsInput = (text: string): EconomicsInput => {
  const value = parseEconomicsNumber(text)
  if (!Number.isFinite(value)) return { error: 'Skriv et tal.' }
  if (value < 0) return { error: 'Tallet kan ikke være negativt.' }
  return { value }
}

// For a price that is a net amount, where a saving is negative.
export const parseNetPriceInput = (text: string): EconomicsInput => {
  const value = parseEconomicsNumber(text)
  return Number.isFinite(value) ? { value } : { error: 'Skriv et tal.' }
}

export const parseCorrectionInput = (text: string): EconomicsInput => {
  const value = parseEconomicsNumber(text)
  if (!Number.isFinite(value)) return { error: 'Skriv et tal.' }
  if (Math.abs(value) > 100_000) {
    return { error: 'Skriv et tal mellem −100.000 og 100.000.' }
  }
  return { value }
}

export const parseYieldPctInput = (text: string): EconomicsInput => {
  const value = parseEconomicsNumber(text)
  if (!Number.isFinite(value)) return { error: 'Skriv et tal.' }
  if (value <= -100) return { error: 'Skriv et tal over −100.' }
  return { value }
}

const economicsNumberFormat = new Intl.NumberFormat('da-DK', {
  maximumFractionDigits: 2,
})

export const formatEconomicsNumber = (value: number): string =>
  economicsNumberFormat.format(value)

export const formatYieldPct = (value: number): string => {
  if (value > 0) return `+${formatEconomicsNumber(value)}`
  if (value < 0) return `−${formatEconomicsNumber(-value)}`
  return '0'
}

export const formatCorrection = formatYieldPct

export const CROP_CORRECTION_STEP = 100
const CROP_CORRECTION_LIMIT = 100_000

export const stepCorrection = (current: number, direction: 1 | -1): number => {
  const next = current + direction * CROP_CORRECTION_STEP
  return Math.abs(next) <= CROP_CORRECTION_LIMIT ? next : current
}

export const YIELD_PCT_STEP = 5

export const stepYieldPct = (current: number, direction: 1 | -1): number => {
  const next = current + direction * YIELD_PCT_STEP
  return next > -100 ? next : current
}

export const formatDbDkk = (value: number): string => {
  const rounded = Math.round(value)
  return rounded < 0
    ? `−${formatWholeNumber(-rounded)}`
    : formatWholeNumber(rounded || 0)
}

export const formatSignedDkk = (value: number): string => {
  const rounded = Math.round(value)
  return rounded > 0 ? `+${formatDbDkk(rounded)}` : formatDbDkk(rounded)
}

export const nameListFormat = new Intl.ListFormat('da-DK', {
  style: 'long',
  type: 'conjunction',
})

export const formatNameList = (names: string[]): string =>
  nameListFormat.format(names)

export const describeNames = (
  names: string[],
  none: string,
  shown = 1,
): string => {
  if (names.length === 0) return none
  if (names.length <= shown + 1) return formatNameList(names)
  return `${names.slice(0, shown).join(', ')} og ${names.length - shown} mere`
}

export const FARMING_SYSTEMS: { value: FarmingSystem; label: string }[] = [
  { value: 'Konventionel', label: 'Konventionel' },
  { value: 'Økologisk', label: 'Økologisk' },
]

// The budgets hold irrigation rows for JB 1-4 only: SEGES' irrigated sheet
// covers the soil types a vandingsmark can have.
export const MAX_IRRIGATED_SOIL_TYPE = 4

export const hasIrrigatedBudget = (soilTypeNumber: number | null): boolean =>
  soilTypeNumber !== null &&
  soilTypeNumber >= 1 &&
  soilTypeNumber <= MAX_IRRIGATED_SOIL_TYPE

export type IrrigationChoice = 'dry' | 'irrigated'

export const IRRIGATION_OPTIONS: { value: IrrigationChoice; label: string }[] =
  [
    { value: 'dry', label: 'Uden vanding' },
    { value: 'irrigated', label: 'Med vanding' },
  ]

export const IRRIGATION_UNAVAILABLE_NOTE =
  'Budgetterne har kun vanding på JB 1-4, hvor en vandingsmark kan ligge.'

export const quantityUnitLabel = (unit: string, quantity: number): string =>
  unit === 'gange' && quantity === 1 ? 'gang' : unit

export const priceCrops = (
  assumptions: EconomicsAssumptions,
  priceId: string,
): CropEconomics[] => {
  const ids = variantIds(assumptions, priceId)
  return assumptions.crops.filter((crop) =>
    cropLines(crop).some((line) => ids.includes(line.priceId)),
  )
}

export const categoryPrices = (
  assumptions: EconomicsAssumptions,
  category: CostCategory,
): UnitPrice[] => {
  const priceIds = new Set(
    assumptions.crops.flatMap((crop) =>
      crop.costs[category].map((line) => line.priceId),
    ),
  )
  return assumptions.prices.filter((price) => priceIds.has(price.id))
}

// Spreading and buying husdyrgødning, per tonne. They are there on either
// farming system, since a simulation that spreads husdyrgødning uses them.
export const manurePrices = (assumptions: EconomicsAssumptions): UnitPrice[] =>
  [
    assumptions.manureSpreadingPriceId,
    assumptions.manurePurchasePriceId,
  ].flatMap((id) => {
    const price = id ? findPrice(assumptions, id) : undefined
    return price ? [price] : []
  })

export const mineralFertiliserPrices = (
  assumptions: EconomicsAssumptions,
): UnitPrice[] => {
  const manureIds = new Set(manurePrices(assumptions).map((price) => price.id))
  return categoryPrices(assumptions, 'fertiliser').filter(
    (price) => !manureIds.has(price.id),
  )
}

export const crossCropPriceRows = (
  assumptions: EconomicsAssumptions,
): CrossCropPriceRow[] =>
  (assumptions.crossCropPrices ?? []).flatMap((entry) => {
    const price = findPrice(assumptions, entry.priceId)
    return price ? [{ ...entry, price }] : []
  })

// The guide's Gødning step: the N price and the other fertiliser rows of the
// crop budgets, and the cross-crop fertiliser prices whether or not a crop has
// a row for them.
export const guideFertiliserPrices = (
  assumptions: EconomicsAssumptions,
): UnitPrice[] => {
  const prices = [
    ...mineralFertiliserPrices(assumptions),
    ...crossCropPriceRows(assumptions)
      .filter((row) => row.group === 'fertiliser')
      .map((row) => row.price),
    ...manurePrices(assumptions),
  ]
  return [...new Map(prices.map((price) => [price.id, price])).values()]
}

export type CropDbDelta = {
  cropCode: number
  cropName: string
  deltaDkkHa: number
  // The crop's figures before and after the change, as in the overview table.
  before: CropTotals
  after: CropTotals
}

const dbDeltas = (
  assumptions: EconomicsAssumptions,
  before: EconomicsOverrides,
  after: EconomicsOverrides,
  crops: CropEconomics[],
): CropDbDelta[] =>
  crops.map((crop) => ({
    cropCode: crop.cropCode,
    cropName: crop.cropName,
    deltaDkkHa:
      wholeDbDkkHa(assumptions, after, crop) -
      wholeDbDkkHa(assumptions, before, crop),
    before: cropTotals(assumptions, before, crop),
    after: cropTotals(assumptions, after, crop),
  }))

export const sharedPriceEffect = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  priceId: string,
  value: number,
): CropDbDelta[] =>
  dbDeltas(
    assumptions,
    overrides,
    withPriceOverride(assumptions, overrides, priceId, value),
    priceCrops(assumptions, priceId),
  )

export const sharedCustomisedPrices = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): UnitPrice[] =>
  assumptions.prices.filter(
    (price) =>
      isPriceCustomised(overrides, price.id) &&
      cropLines(crop).some((line) => line.priceId === price.id) &&
      priceCrops(assumptions, price.id).length > 1,
  )

export const cropRestoreEffect = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): CropDbDelta[] => {
  const shared = new Set(
    sharedCustomisedPrices(assumptions, overrides, crop).flatMap((price) =>
      variantIds(assumptions, price.id),
    ),
  )
  return dbDeltas(
    assumptions,
    overrides,
    withoutCropChanges(assumptions, overrides, crop),
    assumptions.crops.filter(
      (entry) =>
        entry === crop ||
        cropLines(entry).some((line) => shared.has(line.priceId)),
    ),
  )
}

export const yieldHint = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): string => {
  const grain = saleLine(crop)
  if (!grain) return ''
  const straw = crop.revenue.find((line) => line.label === STRAW_LINE_LABEL)
  const amount = (quantity: number, line: EconomicsLine) =>
    `${formatEconomicsNumber(quantity)} ${line.quantityUnit.replace('/ha', '')}`
  const harvest = amount(
    yieldLines(crop).reduce(
      (total, line) => total + lineQuantity(overrides, crop, line),
      0,
    ),
    grain,
  )
  const quantities = straw
    ? `${harvest} kerne og ${amount(lineQuantity(overrides, crop, straw), straw)} halm`
    : harvest
  const pct = cropYieldPct(overrides, crop)
  const costsFollow = COST_CATEGORIES.some(({ id }) =>
    crop.costs[id].some((line) => line.followsYield),
  )
  return pct === 0
    ? `Normen er ${quantities} pr. ha. Procenten ændrer ${straw ? 'begge' : 'mængden'}${costsFollow ? ` og de omkostninger, der afhænger af ${straw ? 'dem' : 'den'}` : ''}, men ikke ${costsFollow ? 'de andre omkostninger' : 'omkostningerne'}.`
    : `${formatYieldPct(pct)} % giver ${quantities} pr. ha. ${costsFollow ? 'De omkostninger, der afhænger af mængden, følger med, de andre ændrer sig ikke.' : 'Omkostningerne ændrer sig ikke.'}`
}

export type ProfileChange = {
  key: string
  kind: 'yield' | 'price' | 'quantity' | 'correction'
  label: string
  cropLabels: string[]
  // What a price without crop rows applies to, such as the husdyrgødning prices.
  appliesTo?: string
  from: string
  to: string
  guideStep: 1 | 2 | 3 | 4 | 5 | 6 | null
}

const economicsCropLabel = (crop: CropEconomics): string =>
  cropLabel(crop.cropCode, crop.cropName)

const COST_GUIDE_STEPS: Partial<Record<EconomicsGroupId, 2 | 4>> = {
  fertiliser: 2,
  fieldWork: 4,
}

export const YIELD_ADJUSTMENT_LABEL = 'Udbytte i forhold til normen'

const yieldChange = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): ProfileChange => ({
  key: `yield:${cropKey(crop)}`,
  kind: 'yield',
  label: YIELD_ADJUSTMENT_LABEL,
  cropLabels: [economicsCropLabel(crop)],
  from: '0 %',
  to: `${formatYieldPct(cropYieldPct(overrides, crop))} %`,
  guideStep: 3,
})

const correctionChange = (
  overrides: EconomicsOverrides,
  crop: CropEconomics,
): ProfileChange => ({
  key: `correction:${cropKey(crop)}`,
  kind: 'correction',
  label: CROP_CORRECTION_LABEL,
  cropLabels: [economicsCropLabel(crop)],
  from: '0 kr/ha',
  to: `${formatCorrection(cropCorrection(overrides, crop))} kr/ha`,
  guideStep: 6,
})

const priceChange = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  crop: CropEconomics,
  group: EconomicsGroupId,
  line: EconomicsLine,
): ProfileChange => {
  const price = findPrice(assumptions, line.priceId)
  const withUnit = (value: number) =>
    `${formatEconomicsNumber(value)} ${price?.unit ?? ''}`.trim()
  return {
    key: `price:${line.priceId}`,
    kind: 'price',
    label: price?.label ?? line.label,
    cropLabels: priceCrops(assumptions, line.priceId).map(economicsCropLabel),
    from: withUnit(price?.valueDkk ?? 0),
    to: withUnit(priceValue(assumptions, overrides, line.priceId)),
    guideStep: yieldLines(crop).includes(line)
      ? 1
      : (COST_GUIDE_STEPS[group] ?? null),
  }
}

const quantityChange = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  line: EconomicsLine & { quantityId: string },
): ProfileChange => {
  const withUnit = (value: number) =>
    `${formatEconomicsNumber(value)} ${quantityUnitLabel(line.quantityUnit, value)}`
  const ids = variantIds(assumptions, line.quantityId)
  return {
    key: `quantity:${line.quantityId}`,
    kind: 'quantity',
    label: `${line.label}, mængde`,
    cropLabels: assumptions.crops
      .filter((entry) =>
        cropLines(entry).some(
          (candidate) =>
            candidate.quantityId !== null && ids.includes(candidate.quantityId),
        ),
      )
      .map(economicsCropLabel),
    from: withUnit(line.quantity),
    to: withUnit(overrides.quantities[line.quantityId] ?? line.quantity),
    guideStep: null,
  }
}

const MANURE_APPLIES_TO = 'Simuleringer med husdyrgødning'

// A cross-crop price that no crop row in the budget uses is listed on its own,
// with what it applies to.
const crossCropChanges = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  listed: ReadonlySet<string>,
): ProfileChange[] => {
  const entries = new Map<
    string,
    { price: UnitPrice; appliesTo: string; guideStep: 2 | 5 }
  >()
  for (const { price, group } of crossCropPriceRows(assumptions)) {
    for (const info of CROSS_CROP_PRICE_GROUPS) {
      if (info.id === group) entries.set(price.id, { price, ...info })
    }
  }
  for (const price of manurePrices(assumptions)) {
    entries.set(price.id, { price, appliesTo: MANURE_APPLIES_TO, guideStep: 2 })
  }
  return [...entries.values()]
    .filter(
      ({ price }) =>
        isPriceCustomised(overrides, price.id) && !listed.has(price.id),
    )
    .map(({ price, appliesTo, guideStep }): ProfileChange => {
      const withUnit = (value: number) =>
        `${formatEconomicsNumber(value)} ${price.unit}`
      return {
        key: `price:${price.id}`,
        kind: 'price',
        label: price.label,
        cropLabels: [],
        appliesTo,
        from: withUnit(price.valueDkk),
        to: withUnit(priceValue(assumptions, overrides, price.id)),
        guideStep,
      }
    })
}

// A changed cross-crop price without a crop row changes no crop's figures here.
export const priceChangesOutsideCrops = (
  changes: ProfileChange[],
): ProfileChange[] =>
  changes.filter(
    (change) => change.kind === 'price' && change.cropLabels.length === 0,
  )

export const profileChanges = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
): ProfileChange[] => {
  const yields = assumptions.crops
    .filter((crop) => isYieldCustomised(overrides, crop))
    .map((crop) => yieldChange(overrides, crop))
  const corrections = assumptions.crops
    .filter((crop) => isCorrectionCustomised(overrides, crop))
    .map((crop) => correctionChange(overrides, crop))
  const listed = new Set<string>()
  const lines = assumptions.crops.flatMap((crop) =>
    groupedLines(crop).flatMap(({ group, line }) => {
      const changes: ProfileChange[] = []
      const { quantityId } = line
      const list = (id: string) => {
        for (const variant of variantIds(assumptions, id)) {
          listed.add(variant)
        }
      }
      if (
        isPriceCustomised(overrides, line.priceId) &&
        !listed.has(line.priceId)
      ) {
        list(line.priceId)
        changes.push(priceChange(assumptions, overrides, crop, group, line))
      }
      if (
        quantityId !== null &&
        overrides.quantities[quantityId] !== undefined &&
        !listed.has(quantityId)
      ) {
        list(quantityId)
        changes.push(
          quantityChange(assumptions, overrides, { ...line, quantityId }),
        )
      }
      return changes
    }),
  )
  return [
    ...yields,
    ...corrections,
    ...lines,
    ...crossCropChanges(assumptions, overrides, listed),
  ]
}

export const formatCount = (
  count: number,
  one: string,
  several: string,
): string => `${count} ${count === 1 ? one : several}`

export const formatChangeCount = (count: number): string =>
  count === 0 ? 'Ingen ændringer' : formatCount(count, 'ændring', 'ændringer')

export const profileChangesTitle = (count: number): string =>
  `${formatChangeCount(count)} i forhold til Standard`

export const formatCropCount = (count: number): string =>
  formatCount(count, 'afgrøde', 'afgrøder')

export const formatCropLabels = (labels: string[]): string =>
  labels.length > 3 ? formatCropCount(labels.length) : formatNameList(labels)

export const describePriceCrops = (
  assumptions: EconomicsAssumptions,
  priceId: string,
): string => {
  const crops = priceCrops(assumptions, priceId)
  return crops.length === assumptions.crops.length
    ? `Alle ${formatCropCount(crops.length)}`
    : formatCropLabels(crops.map(economicsCropLabel))
}

export const describeProfileChanges = (changes: ProfileChange[]): string => {
  const ofKind = (kind: ProfileChange['kind']) =>
    changes.filter((change) => change.kind === kind)
  const yields = ofKind('yield')
  const prices = ofKind('price').length
  const quantities = ofKind('quantity').length
  const corrections = ofKind('correction').length
  const parts = [
    yields.length === 1 ? `Udbytte for ${yields[0].cropLabels[0]}` : null,
    yields.length > 1 ? `Udbytte for ${formatCropCount(yields.length)}` : null,
    prices > 0 ? formatCount(prices, 'pris', 'priser') : null,
    quantities > 0 ? formatCount(quantities, 'mængde', 'mængder') : null,
    corrections > 0
      ? formatCount(corrections, 'afgrødekorrektion', 'afgrødekorrektioner')
      : null,
  ].filter((part): part is string => part !== null)
  return parts.length > 0 ? formatNameList(parts) : 'Samme tal som Standard'
}

const OVERRIDE_FIELD = {
  yield: 'yieldPct',
  price: 'prices',
  quantity: 'quantities',
  correction: 'cropCorrections',
} as const

export const withoutProfileChange = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
  change: ProfileChange,
): EconomicsOverrides => {
  const field = OVERRIDE_FIELD[change.kind]
  const key = change.key.slice(change.kind.length + 1)
  return {
    ...overrides,
    [field]: withoutKeys(
      overrides[field],
      change.kind === 'yield' || change.kind === 'correction'
        ? [key]
        : variantIds(assumptions, key),
    ),
  }
}

export const withoutProfileChanges = (
  assumptions: EconomicsAssumptions,
  overrides: EconomicsOverrides,
): EconomicsOverrides =>
  profileChanges(assumptions, overrides).reduce(
    (current, change) => withoutProfileChange(assumptions, current, change),
    overrides,
  )

export const applyOverrideEdits = (
  current: EconomicsOverrides,
  before: EconomicsOverrides,
  after: EconomicsOverrides,
): EconomicsOverrides => {
  const merge = (field: keyof EconomicsOverrides) => {
    const edited = Object.keys({ ...before[field], ...after[field] }).filter(
      (key) => before[field][key] !== after[field][key],
    )
    return {
      ...withoutKeys(current[field], edited),
      ...Object.fromEntries(
        edited.flatMap((key) =>
          after[field][key] === undefined ? [] : [[key, after[field][key]]],
        ),
      ),
    }
  }
  return {
    prices: merge('prices'),
    quantities: merge('quantities'),
    yieldPct: merge('yieldPct'),
    cropCorrections: merge('cropCorrections'),
  }
}

export const fertiliserNote = ({
  standardManure,
}: Pick<EconomicsAssumptions, 'standardManure'>): string => {
  const source = standardManure
    ? `Gødningen er regnet som ${standardManure.name.toLocaleLowerCase('da-DK')}, der dækker hele kvælstofnormen med ${formatEconomicsNumber(standardManure.nKgPerTon)} kg udnyttet N pr. ton, og med udbringning og køb pr. ton. På en konventionel bedrift er den handelsgødning efter kvælstofnormen.`
    : 'Gødningen er regnet som handelsgødning efter kvælstofnormen. På en økologisk bedrift er den regnet som svinegylle.'
  return `${source} I en simulering følger mængderne simuleringens gødningsvalg. Husdyrgødningens udbringning og købspris regnes pr. ton og gælder, når en simulering bruger husdyrgødning.`
}

export const budgetSoilType = ({
  soilTypeNumber,
}: Pick<EconomicsAssumptions, 'soilTypeNumber'>): string =>
  soilTypeNumber === null ? 'ukendt jordtype' : `JB ${soilTypeNumber}`

export const describeBudgetBasis = (
  assumptions: EconomicsAssumptions,
): string =>
  `${budgetSoilType(assumptions)}, ${assumptions.farmingSystem.toLocaleLowerCase('da-DK')} drift`

export const SOIL_VARIANTS_NOTE =
  'Retter du en pris eller mængde, der afhænger af jordtypen, gælder rettelsen for alle jordtyper.'

export const NO_SOIL_TYPE_NOTE =
  'Bedriftens marker har ingen jordtype, så der er ingen tal at vise.'

export const describeBudgetSoil = (
  assumptions: EconomicsAssumptions,
): string =>
  assumptions.soilTypeNumber === null
    ? NO_SOIL_TYPE_NOTE
    : `Tal i kr/ha for ${assumptions.farmingSystem.toLocaleLowerCase('da-DK')} drift på ${budgetSoilType(assumptions)}, bedriftens mest udbredte jordtype, ${assumptions.irrigated ? 'med' : 'uden'} vanding.`
