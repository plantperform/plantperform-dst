export type User = {
  email: string
}

export type TokenResponse = {
  accessToken: string
  tokenType: string
  expiresIn: number
}

export type MembershipRole = 'editor' | 'viewer'

export type FarmMember = {
  email: string
  role: MembershipRole
  creator?: boolean
}

export type Farm = {
  id: string
  cvr: string | null
  name: string
  ownerName: string
  rotationLibrary: NamedRotation[]
}

export type CreateFarmInput = {
  name: string
  ownerName: string
  cvr: string | null
}

export type FarmCopyLookup = {
  cvr: '12345678'
  name: string
  ownerName: string
}

export type CopyFarmInput = FarmCopyLookup & {
  sourceFarmId: string
  requestId: string
}

export type FarmCopyPreview = {
  sourceFarm: Farm
  fieldCount: number
  areaHa: number
  simulationCount: number
  savedResultCount: number
  hasUnfinishedCalculations: boolean
}

export type CatchmentEmissions = {
  catchmentId: number | null
  totalNLoadQuotaKgN: number
  calculatedNLoadKgN: number
  withinQuota: boolean
}

export type GeoJSONPolygon = {
  type: 'Polygon'
  coordinates: [number, number][][]
}

export type GeoJSONMultiPolygon = {
  type: 'MultiPolygon'
  coordinates: [number, number][][][]
}

export type Crop =
  | 'CEREAL_WINTER'
  | 'CEREAL_SPRING'
  | 'CEREAL_LEGUME_MIX'
  | 'GRASS_CLOVER'
  | 'GRASS_SEED'
  | 'FALLOW'
  | 'BEET'
  | 'MAIZE_POTATO'
  | 'RAPE'
  | 'CEREAL_WINTER_AFTER_GRASS'
  | 'MAIZE_AFTER_GRASS'
  | 'CEREAL_SPRING_AFTER_GRASS'
  | 'CEREAL_VEG_BEAN'

export type NamedRotation = {
  id: string
  name: string
  crops: Crop[]
}

export type Measure = 'PRECISION_FARMING' | 'COVER_CROP' | 'EARLY_SOWING'

export type FieldMeasures = {
  precisionFarming: boolean
  coverCropYears: number[]
  earlySowingYears: number[]
}

export type FieldRecord = {
  alias?: string | null
  id: string
  farmId: string
  imkId: number | null
  catchmentId: number | null
  retention: number | null
  soilTypeNumber: number | null
  cropRotation: RotationYear[]
  rotationId: string | null
  measures: FieldMeasures
  allowedRotationIds: string[]
  db2: number
  // Every year of the rotation is an afgrøde without a cost budget that no
  // sædskifte grows, so db2 is 0 and means no figure.
  economicsMissing?: boolean
  nLoad: number
  leaching: number
  feedUnits: number
  name: string
  areaHa: number
  inTakeoutPlan: string
  nLoadLimitKgNHa: number
  nLoadQuotaKgN: number
  quotaEligible: boolean
  geometry: GeoJSONPolygon | GeoJSONMultiPolygon | null
}

export type FieldAliases = Record<string, string>

export type FieldAlias = { fieldKey: string; alias: string | null }

export type RegistryField = {
  imkId: number
  cvr: string | null
  fieldNumber: string | null
  fieldBlock: string | null
  journalNumber: string | null
  catchmentId: number | null
  retention: number | null
  soilTypeNumber: number | null
  areaHa: number
  cropRotation: string
  cropHistory: Record<string, number | null>
  inTakeoutPlan: string
  nLoadLimitKgNHa: number
  nLoadQuotaKgN: number
  quotaEligible: boolean
  geometry: GeoJSONPolygon | GeoJSONMultiPolygon
}

export type RegistryFieldSummary = {
  imkId: number
  cvr: string | null
  fieldNumber: string | null
  catchmentId: number | null
  retention: number | null
  areaHa: number
  cropRotation: string
  inTakeoutPlan: string
  nLoadLimitKgNHa: number
  nLoadQuotaKgN: number
}

export type RegistryBounds = {
  west: number
  south: number
  east: number
  north: number
}

export type CreateFieldInput = {
  imkId: number | null
  catchmentId?: number | null
  retention: number | null
  cropRotation?: RotationYear[]
  measures?: FieldMeasures
  allowedRotationIds?: string[]
  name: string
  areaHa: number
  inTakeoutPlan?: string
  nLoadLimitKgNHa?: number
  nLoadQuotaKgN?: number
  geometry: GeoJSONPolygon | GeoJSONMultiPolygon | null
}

export type UpdateFieldInput = Partial<CreateFieldInput>

export type CropPercentageConstraint = {
  crop: Crop
  minimumPercentage: number
}

export type CatchmentNLoadCap = {
  catchmentId: number | null
  maxNLoadKg: number | null
}

export type CropAreaLimit = {
  cropCode: number
  minAreaHa: number | null
  maxAreaHa: number | null
}

export type CropAreaRange = {
  cropCode: number
  minAverageHa: number
  maxAverageHa: number
  minHaByYear: number[]
  maxHaByYear: number[]
  yearlyMaxAverageHa: number
}

// Named as the backend's values for the three choices under Dyrkningspraksis.
export type MeasureType = 'efterafgrode' | 'mellemafgrode' | 'tidlig_saaning'

export type MeasureAreaLimit = {
  measureType: MeasureType
  minAreaHa: number | null
  maxAreaHa: number | null
}

export type OptimizationConstraints = {
  maxNLoadByCatchment: CatchmentNLoadCap[]
  minFeedUnits: number | null
  maxFeedUnits: number | null
  // Tonnes of husdyrgødning on the whole farm in a year.
  minManureTons: number | null
  maxManureTons: number | null
  maxFieldsWithNewRotation: number | null
  maxDistinctRotations: number | null
  cropPercentages: CropPercentageConstraint[]
  cropAreaLimits: CropAreaLimit[]
  measureAreaLimits: MeasureAreaLimit[]
  globallyAllowedRotationIds: string[] | null
}

export type AutumnFertiliser = 'mineral' | 'manure'

export type AutumnAllocation = {
  cropCode: number
  kgNHa: number
  fertiliserType: AutumnFertiliser
}

export type AutumnCropOption = {
  cropCode: number
  name: string
  group: string
  normMinKgNHa: number
  normMaxKgNHa: number
}

// The økologisk arealstøtte's ceilings on the farm's average utilised N, in kg
// per ha harmoniareal: 107 with the basic støtte, 65 with the tillæg for
// reduceret N-tilførsel on top.
export type OrganicNCeiling = 107 | 65

export type FertiliserSettings = {
  farmingSystem: 'Konventionel' | 'Økologisk'
  orgMineralN: number
  mineralSharePct: number
  onlyOrganic: boolean
  nContentKgPerTon: number
  autumnAllocations?: AutumnAllocation[]
  // Held by the optimization for økologisk only; konventionel ignores it.
  organicNCeiling: OrganicNCeiling
}

export type FertiliserPresetOption = {
  name: string
  fertiliser: FertiliserSettings
}

export type Simulation = {
  fieldsInitialized?: boolean
  optimizationSettings?: OptimizationSettings
  creationStatus?: CreationStatus
  economicsRecalculationFailed?: boolean
  revision: number
  result: SimulationResultSummary
  id: string
  farmId: string
  name: string
  createdAt: string
  constraints: OptimizationConstraints
  rotationVariants: string[]
  rotationGroups?: Record<string, RotationGroupSnapshot>
  nNormPercentages: string[]
  fertiliser: FertiliserSettings
  catchCropSowingDate: string
  catchCropDailyBasis: boolean
  maizeHarvestDate: string
  precisionFarming: boolean
  earlySowing: boolean
  intermediateCrop: boolean
  catchCrop: boolean
  irrigation?: Irrigation
  comparisonAvailability?:
    | { kind: 'ready' | 'uncalculated' }
    | { kind: 'partial'; missingCount: number }
    | null
  includePrecedingCropValue?: boolean
  economicsModuleId?: string
  economicsSnapshot?: EconomicsSnapshot
}

export type EconomicsOverrides = {
  prices: Readonly<Record<string, number>>
  quantities: Readonly<Record<string, number>>
  yieldPct: Readonly<Record<string, number>>
  // kr/ha added to one crop's dækningsbidrag, by afgrødekode.
  cropCorrections: Readonly<Record<string, number>>
}

export type EconomicsSnapshot = {
  sourceId: string
  name: string
  revision: number
  overrides: EconomicsOverrides
}

export type EconomicsModule = {
  id: string
  name: string
  revision: number
  overrides: EconomicsOverrides
  effectiveRole?: MembershipRole
}

export type IrrigationException = {
  imkId: number
  addedCropCodes: number[]
  removedCropCodes: number[]
}

export type Irrigation = {
  imkIds: number[]
  cropCodes: number[]
  exceptions: IrrigationException[]
}

export type CreateSimulationInput = {
  optimizationSettings?: OptimizationSettings
  economicsModuleId?: string
  requestId?: string
  optimizeOnCreate?: boolean
  constraints?: OptimizationConstraints
  name: string
  allowedRotationVariants?: string[]
  allowedNNormPercentages?: string[]
  fertiliser?: FertiliserSettings
  catchCropSowingDate?: string
  catchCropDailyBasis?: boolean
  maizeHarvestDate?: string
  precisionFarming?: boolean
  earlySowing?: boolean
  intermediateCrop?: boolean
  catchCrop?: boolean
  irrigation?: Irrigation
  includePrecedingCropValue?: boolean
  // A simulation of the same farm whose fields, with their locks and manual
  // rotations, and saved result the new one starts from.
  copyFrom?: string
}

export type OptimizationSettings = {
  kind: 'optimize' | 'yearly'
  longSimulation: boolean
  excludedCropCodes: number[]
  maxNLoadByCatchment: CatchmentYearlyNLoadCaps[]
  db2SwingPct: number | null
  // Kvotehandel; only the yearly optimization uses it.
  quotaTrades: QuotaTrade[]
  fieldCropRules?: FieldCropRules
  smallFieldRule?: SmallFieldRule | null
}

export type FieldCropRule = {
  mode: 'blacklist' | 'whitelist'
  cropCodes: number[]
  allowedRotationVariants?: string[] | null
  exemptFromSmallFieldRule?: boolean
}

export type FieldCropRules = Record<string, FieldCropRule>

export type SmallFieldRule = Omit<FieldCropRule, 'exemptFromSmallFieldRule'> & {
  areaBelowHa: number
}

// The prices of a kvotehandel, per kg N per year. The sell price is never
// above the buy price.
export type QuotaTradePrices = {
  buyPriceDkkPerKg: number
  sellPriceDkkPerKg: number
}

// Kvotehandel at fixed prices: the yearly optimization may buy kvote in the
// catchment at the buy price or sell it at the sell price, an amount it
// chooses for each year, or one amount for every year with sameEachYear.
export type QuotaTrade = QuotaTradePrices & {
  catchmentId: number
  // Trades saved before this setting existed are the same each year.
  sameEachYear?: boolean
}

export type UpdateSimulationInput = Partial<CreateSimulationInput> & {
  expectedRevision: number
}

export type CreationStatus = 'queued' | 'running' | 'done' | 'failed'

export type OptimizationStatus = 'OPTIMAL' | 'FEASIBLE'

export type OptimizeSimulationInput = {
  expectedRevision?: number
  runId?: string
  excludedCropCodes?: number[]
}

export type RotationAssignment = {
  fieldId: string
  rotationId: string
}

export type OptimizeSimulationResponse = {
  status: OptimizationStatus
  calendarYears: number[]
  stoppedEarly?: boolean
  gapLimitPct?: number
  optimalityGapPct?: number | null
  // The crops' DB2 alone, without the quotaTrades' payments.
  objectiveDb2: number
  totalNLoadKg: number
  totalLeachingKg: number
  totalFeedUnits: number
  fields: FieldRecord[]
  assignments: RotationAssignment[]
  // Runs from before kvotehandel have none.
  quotaTrades?: SimulationQuotaTrade[]
}

// A kvotehandel a yearly run chose, per calendar year: > 0 buys at the buy
// price, < 0 sells at the sell price. The payment is the average per year,
// negative when the trade sells more than it buys.
export type SimulationQuotaTrade = QuotaTradePrices & {
  catchmentId: number
  tradeKgByYear: Record<number, number>
  sameEachYear: boolean
  paymentDkkPerYear: number
}

export type CatchmentYearlyNLoadCaps = {
  catchmentId: number | null
  maxNLoadByYear: Record<number, number>
}

export type YearlyOptimizeSimulationInput = {
  expectedRevision?: number
  runId?: string
  maxNLoadByCatchment?: CatchmentYearlyNLoadCaps[]
  db2SwingPct?: number | null
  quotaTrades?: QuotaTrade[]
  excludedCropCodes?: number[]
}

export type YearlyOptimizationRotationOption = {
  rotationVariant: string
  variant: string
  cropSequence: string[]
  activeLen: number
}

export type YearlyOptimizationCategoryOption = {
  category: string
  rotations: YearlyOptimizationRotationOption[]
}

export type YearlyOptimizeSimulationResponse = {
  status: OptimizationStatus
  stoppedEarly?: boolean
  gapLimitPct?: number
  optimalityGapPct?: number | null
  objectiveDb2: number
  totalNLoadKg: number
  totalLeachingKg: number
  totalFeedUnits: number
  totalDb2ByYear: Record<number, number>
  totalNLoadByYear: Record<number, number>
  fields: FieldRecord[]
  assignments: RotationAssignment[]
}

export type YearlySummaryEntry = {
  year: number
  totalNLoadKg: number
  totalDb2: number
  totalFeedUnits: number
  fieldCount: number
}

export type RotationCandidateRef = {
  rotationVariant: string
  variant: string
  nNormPct: string
}

export type RotationCandidateOption = {
  ref: RotationCandidateRef
  activeLen: number
  cropSequence: string[]
}

export type RotationYear = {
  cropCode: number
  cropName: string
  undersownCropCode: number | null
  undersownCropName: string | null
}

export type RotationCandidateYearResult = {
  year: RotationYear
  leachingKgNHa: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  leachingDetail: Record<string, any>
  dbDkkHa: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dbDetail: Record<string, any>
  precedingCropValueKgNHa: number
  appliedManureUtilisedKgNHa: number
  appliedMineralFertiliserKgNHa: number
  manureOrganicBoundKgNHa: number
  autumnAllocatedKgNHa?: number
  manureTonsPerHa: number
  cropNormKgNHa: number | null
  nNormPct: number
}

export type FieldYearValue = Pick<
  RotationCandidateYearResult,
  | 'year'
  | 'leachingKgNHa'
  | 'dbDkkHa'
  | 'precedingCropValueKgNHa'
  | 'appliedManureUtilisedKgNHa'
  | 'appliedMineralFertiliserKgNHa'
  | 'manureOrganicBoundKgNHa'
  | 'autumnAllocatedKgNHa'
  | 'manureTonsPerHa'
  | 'cropNormKgNHa'
  | 'nNormPct'
> & {
  feedUnitsPerHa: number
  winterCover: Record<string, unknown>
  economicsMissing?: boolean
  // Missing in read models prepared before the backend sent it.
  hasYieldResponse?: boolean | null
}

// Detailed calculations also satisfy the display inputs used by older fixtures.
export type DisplayYearValue = FieldYearValue | RotationCandidateYearResult
export type FieldYearValues = Record<string, DisplayYearValue[]>

export type ViewState = {
  inputRevision: number
  viewVersion: number
  status: 'queued' | 'running' | 'done' | 'failed' | 'missing'
  error: { code?: string; message?: string } | null
}

export type FarmViewData = {
  fields: FieldRecord[]
  fieldYears: FieldYearValues
  yearlySummary: YearlySummaryEntry[]
}

export type StatementFigures = {
  areaHa: number
  revenue: number
  subsidy: number
  fertiliserCost: number
  otherFertilisers: number
  seed: number
  cropProtection: number
  fieldWork: number
  drying: number
  other: number
  totalCosts: number
  db: number
}

// The backend leaves out a line that is 0.
export type SparseStatementFigures = Partial<StatementFigures>

export type StatementCrop = {
  cropCode: number
  cropName: string
  average: SparseStatementFigures
  years: SparseStatementFigures[]
}

// One regnskabspost of a line, in whole kr.
export type StatementPost = {
  name: string
  average: number
  years: number[]
}

export type StatementLineKey = Exclude<keyof StatementFigures, 'areaHa' | 'db'>

// The average year, with the breakdown behind it. A result saved before the
// breakdown existed has none of it.
export type EconomicsStatement = StatementFigures & {
  years?: SparseStatementFigures[]
  crops?: StatementCrop[]
  posts?: Partial<Record<StatementLineKey, StatementPost[]>>
}

export type SavedResultView = {
  rotationGroups?: Record<string, RotationGroupSnapshot>
  runId: string
  resultRevision: number
  response: OptimizeSimulationResponse
  fieldsBefore: FieldRecord[]
  fieldYears: FieldYearValues
  economicsSnapshot?: EconomicsSnapshot
  economicsStatement?: EconomicsStatement | null
}

export type RotationOptionsError = { code: string; message: string }

export type SimulationViewData = FarmViewData & {
  cropAreaRanges: CropAreaRange[]
  yearlyOptimizationCandidates: YearlyOptimizationCategoryOption[]
  rotationOptionsError?: RotationOptionsError | null
  savedResult: SavedResultView | null
}

export type FarmView = ViewState & { farm: Farm; data: FarmViewData | null }
export type SimulationView = ViewState & {
  simulation: Simulation
  data: SimulationViewData | null
}

export type RotationPositionOverride = {
  position: number
  cropCode: number
  undersownCropCode?: number | null
  undersownCropName?: string | null
  undersownCropSet?: boolean
}

export type RotationCandidateEvaluation = {
  ref: RotationCandidateRef
  activeLen: number
  followingCrop?: RotationYear | null
  years: RotationCandidateYearResult[]
  avgLeachingKgNHa: number
  avgDbDkkHa: number
  avgFeedUnits: number
  baseRef?: RotationCandidateRef | null
  overrides: RotationPositionOverride[]
  startYear: number
}

export type RecomputeFieldRotationInput = {
  baseRef: RotationCandidateRef
  overrides: RotationPositionOverride[]
  startYear?: number
}

export type CropCodeOption = {
  code: number
  name: string
  permanent: boolean
  // The W of bilag 2, tabel 7 the crop keeps whatever udlæg, efterafgrøde or
  // next crop follows; null when the vinterdække after it decides.
  fixedWinterCoverCategory: number | null
}

// An udlæg or virkemiddel offered for a position of an eget sædskifte, with
// what it does there: the W the position gets with it, and its full reduction
// of the udvaskning in percent, scaled by a date of the simulation for an
// efterafgrøde (the F-dato, or the høstdato of the majs it is sown in). All
// null when the position's crop was not given.
// Why an udlæg cannot be chosen on a position, as the backend sees it: the
// crop it would go in (græs, frøgræs, brak, a permanent afgrøde, a række- or
// specialafgrøde for an udlæg, one harvested in September or later, or
// kartofler, for an efterafgrøde), next year's crop (an efterafgrøde must be followed
// by a spring-sown crop, so nothing sown in autumn and no frøgræs, which is
// undersown the year before) or a code that only exists after frøgræs.
export type UndersownWarning =
  | 'efterafgroede_foer_efteraarssaaet'
  | 'efterafgroede_foer_froegraes'
  | 'majsudlaeg_foer_efteraarssaaet'
  | 'udlaeg_foer_efteraarssaaet'
  | 'udlaeg_i_permanent_afgroede'
  | 'udlaeg_i_brak'
  | 'udlaeg_i_graes'
  | 'udlaeg_i_froegraes'
  | 'udlaeg_i_raekkeafgroede'
  | 'efterafgroede_efter_sen_hoest'
  | 'kun_efter_froegraes'

export type UndersownCropOption = CropCodeOption & {
  warning: UndersownWarning | null
  winterCoverCategory: number | null
  effectPct: number | null
  effectScaledBy: 'fdato' | 'majs_hoestdato' | null
}

// The W a position gets without an udlæg: the crop's fixed W, else next
// year's crop's W when it is sown in autumn, else W5 (stub).
export type DefaultWinterCover = {
  winterCoverCategory: number
  fixedWinterCover: boolean
  // The W next year's crop would leave when it is sown in autumn (vintersæd
  // W1, vinterraps W6), null when it is not.
  nextAutumnSownWinterCoverCategory: number | null
}

export type FieldRotationCandidates = {
  fieldId: string
  soilTypeNumber: number
  candidates: RotationCandidateEvaluation[]
}

export type FarmingSystem = 'Konventionel' | 'Økologisk'

export type RotationDefinitionPosition = {
  cropCode: number
  allowedUndersownCropCodes: number[]
}

export type RotationDefinitionVariant = {
  id: string
  positions: RotationDefinitionPosition[]
}

export type RotationDefinition = {
  id: string
  name: string
  farmingSystem: FarmingSystem | null
  variants: RotationDefinitionVariant[]
  revision: number
  isStandard: boolean
  canCopy: boolean
  effectiveRole?: MembershipRole
  createdAt: string | null
  updatedAt: string | null
}

export type RotationGroupSnapshot = Pick<
  RotationDefinition,
  'id' | 'name' | 'revision' | 'farmingSystem' | 'variants'
>

export type RotationDefinitionInput = {
  name: string
  farmingSystem: FarmingSystem | null
  variants: {
    id?: string
    positions: RotationDefinitionPosition[]
  }[]
}

export type EvaluateRotationCandidatesInput = {
  fieldIds: string[]
  category: string
  candidateRefs: RotationCandidateRef[]
  startYear?: number
  irrigated?: boolean
}

export type RotationOption = {
  rotationVariant: string
  cropSequence: string[]
  crops?: string[]
  activeLen: number
  name?: string | null
}

export type RotationCategoryOption = {
  category: string
  croppingSystem: FarmingSystem | null
  rotationCount: number
  rotations: RotationOption[]
  // Rotations that have left the library, only offered where already used.
  retired?: boolean
}

export type SimulationResultSummary = {
  stopRequested?: boolean
  savedKind?: 'optimize' | 'yearly' | null
  savedRunId?: string | null
  resultOutdated?: boolean
  status:
    | 'not_started'
    | 'queued'
    | 'in_progress'
    | 'completed'
    | 'failed'
    | 'infeasible'
    | 'stopped'
    | 'outdated'
  runId: string | null
  kind: 'optimize' | 'yearly' | null
  inputRevision: number | null
  resultRevision: number | null
  queuedAt: string | null
  startedAt: string | null
  finishedAt: string | null
  error: { code: string; message: string; detail?: unknown } | null
}

export type OptimizationProgress = {
  netDb2DkkPerYear: number
  optimalityGapPct: number | null
}

export type SimulationResult = SimulationResultSummary & {
  progress?: OptimizationProgress | null
  parameters: OptimizeSimulationInput | YearlyOptimizeSimulationInput
  response: OptimizeSimulationResponse | null
  fieldsBefore: FieldRecord[]
  selectedCandidates: Record<string, RotationCandidateEvaluation>
}

export type QuotaPointStatus = 'OPTIMAL' | 'FEASIBLE' | 'INFEASIBLE' | 'UNKNOWN'

export type QuotaFieldChange = {
  fieldId: string
  fieldName: string
  fromRotationId: string
  toRotationId: string
  fromCrops: string[]
  toCrops: string[]
}

// One solved trade amount: tradeKg is kg N per year bought (positive) or
// sold (negative) in every year, so the catchment may let out its kvote plus
// tradeKg.
export type QuotaValuePoint = {
  tradeKg: number
  status: QuotaPointStatus
  // Best yearly DB2 with the traded kvote, V(t); null when infeasible.
  db2: number | null
  // Proven upper bound on V(t): the best possible DB2 lies between db2 and
  // this. Null when nothing bounds it.
  db2UpperBound: number | null
  // Set when the solver found nothing better within its time limit than this
  // smaller trade's solution, which also meets the larger kvote: a lower bound.
  solutionFromTradeKg: number | null
  nLoadByYear: Record<string, number>
  feedUnitsByYear: Record<string, number>
  changedFields: QuotaFieldChange[]
  // Every mark's rotation in this point's plan, used to create it as a
  // simulation; empty when infeasible.
  rotations: QuotaFieldRotation[]
}

export type QuotaFieldRotation = {
  fieldId: string
  baseRef: RotationCandidateRef
  overrides: RotationPositionOverride[]
  startYear: number
}

// "Opret som simulering": one point of a curve as its own simulation.
export type QuotaTradeSimulationInput = {
  catchmentId: number
  tradeKg: number
  name: string
  // The new simulation's kvotehandel buys and sells at this price.
  priceKrPerKg: number
}

export type QuotaTradeSimulationResult = {
  // Its saved settings trade the catchment's kvote at the price, so its run
  // is started like any other simulation's.
  simulation: Simulation
  // Fields that could not be given the plan's rotation.
  unmatchedFields: string[]
}

export type QuotaValueCurve = {
  catchmentId: number
  quotaKgN: number
  unconstrainedTradeKg: number
  points: QuotaValuePoint[]
  // The least the catchment must buy to keep its kvote; the points start here.
  minimumPurchaseKg: number
}

export type QuotaValueOutput = {
  baseDb2: number
  baseFeedUnitsByYear: Record<string, number>
  minFeedUnits: number | null
  maxFeedUnits: number | null
  curve: QuotaValueCurve
}

// One catchment's curve.
export type QuotaValueResult = {
  catchmentId: number
  status: 'queued' | 'in_progress' | 'completed' | 'failed'
  runId: string | null
  baseRunId: string | null
  inputRevision: number | null
  outdated: boolean
  priceKrPerKg: number | null
  // The chosen range the curve was computed for; null for the default window.
  tradeRange: QuotaTradeRange | null
  queuedAt: string | null
  startedAt: string | null
  finishedAt: string | null
  error: { code: string; message: string; detail?: unknown } | null
  output: QuotaValueOutput | null
  // Steps of a running curve, in the order they are solved; null before the
  // first one starts.
  progress: QuotaProgressStep[] | null
}

export type QuotaProgressStep = {
  key:
    | 'base'
    | 'uncapped'
    | 'buying'
    | 'selling'
    | 'selling_limit'
    | 'refinement'
  state: 'pending' | 'running' | 'done' | 'skipped'
  done: number
  // Solves the step needs; null while that is not yet known.
  total: number | null
}

// Trades to solve instead of the default window: multiples of stepKg from no
// trade, plus both ends.
export type QuotaTradeRange = {
  minKg: number
  maxKg: number
  stepKg: number
}

export type QuotaValueInput = {
  expectedRevision: number
  runId: string
  catchmentId: number
  priceKrPerKg: number
  // Null solves the default window around no trade.
  tradeRange: QuotaTradeRange | null
}
