import { AlertTriangle } from 'lucide-react'
import type { ReactNode } from 'react'

import { GlossaryInfo, type GlossaryTerm } from '@/components/GlossaryInfo'
import type {
  FieldRecord,
  FertiliserPresetOption,
  OptimizationConstraints,
  OptimizationSettings,
  RotationCategoryOption,
} from '@/api/types'
import { useCropCodes } from '@/api/hooks'
import {
  catchmentKey,
  effectiveMaxNLoadByCatchment,
  useCatchmentLabels,
  useCatchmentOptions,
} from '@/components/farm/catchment-options'
import { NotInCalculationNote } from '@/components/farm/economics-ui'
import type { EconomicsProfile } from '@/lib/economics-profiles'
import {
  fieldDisplayName,
  formatFieldCount,
  formatNumber,
  planningPeriod,
} from '@/lib/field-domain'
import { configuredCalendarYears } from '@/lib/simulation-settings'
import {
  cropIntervalRuleTitle,
  intervalLabel,
  ruleCropsNote,
} from '@/lib/crop-intervals'
import { cropLabelByCode, cropLabelByName } from '@/lib/crop-label'
import { effectiveRules, formatAreaLimit } from '@/lib/field-crop-rules'
import { usesManure } from '@/lib/manure-ton-limits'
import {
  activeMeasureAreaLimits,
  measureLabel,
} from '@/lib/measure-area-limits'
import { libraryRotationNumber } from '@/lib/rotation-overview'
import { OPTIMIZATION_KIND_LABELS } from '@/lib/optimization-run'
import {
  DEFAULT_MAIZE_HARVEST_DATE,
  maizeHarvestLabel,
  sowingDateEffectPercent,
} from '@/lib/nles5-detail-labels'
import { describeTradePrices } from '@/lib/quota-trade-result'
import {
  CUSTOM_FERTILISER,
  NO_FERTILISER,
  SIMULATION_FORM_STEPS,
  catchCropSowingLabel,
  farmingSystemMismatchCount,
  farmingSystemMismatchMessage,
  irrigableSoilTypes,
  irrigatedFields,
  isPresetModified,
  nNormPercentagesLabel,
  organicFertiliserNLabel,
  organicNCeilingLabel,
  precedingCropValueLabel,
  selectedCountsByCategory,
  selectedRotations,
  stepIndexOf,
  autumnAllocationLabel,
  toCreateSimulationInput,
  yesNo,
  type SimulationFormStepId,
  type SimulationFormValues,
} from '@/lib/simulation-form'

type SimulationSummaryProps = {
  farmId: string
  fields: FieldRecord[]
  values: SimulationFormValues
  categories: RotationCategoryOption[]
  fertiliserPresets: FertiliserPresetOption[]
  settings: OptimizationSettings
  constraints: OptimizationConstraints
  economicsProfile: EconomicsProfile
  // Indexes of the steps each section links back to.
  onEditStep: (stepIndex: number) => void
}

const Section = ({
  step,
  term,
  onEditStep,
  children,
}: {
  step: SimulationFormStepId
  term?: GlossaryTerm
  onEditStep: (stepIndex: number) => void
  children: ReactNode
}) => {
  const stepIndex = stepIndexOf(step)
  const title = SIMULATION_FORM_STEPS[stepIndex].label
  return (
    <section className="space-y-1.5 py-3 first:pt-0">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-1 text-sm font-medium">
          {title}
          {term ? <GlossaryInfo term={term} /> : null}
        </h3>
        <button
          type="button"
          className="rounded-sm text-xs font-medium text-primary underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Ret ${title}`}
          onClick={() => onEditStep(stepIndex)}
        >
          Ret
        </button>
      </div>
      <div className="space-y-1 text-xs text-muted-foreground">{children}</div>
    </section>
  )
}

export const SimulationSummary = ({
  farmId,
  fields,
  values,
  categories,
  fertiliserPresets,
  settings,
  constraints,
  economicsProfile,
  onEditStep,
}: SimulationSummaryProps) => {
  const fieldCount = fields.length
  const catchments = useCatchmentOptions(fields)
  const { catchmentLabel } = useCatchmentLabels()
  const crops = useCropCodes(farmId)
  const cropRules = effectiveRules(
    fields,
    settings.fieldCropRules ?? {},
    settings.smallFieldRule,
    crops.data ?? [],
  )
  const restrictedFields = fields.filter((field) => field.id in cropRules)
  const cropLabelFor = (code: number) => cropLabelByCode(code, crops.data ?? [])
  const irrigated = irrigatedFields(fields, values.irrigatedImkIds)
  const ownIrrigation = irrigated.filter((field) =>
    values.irrigationExceptions.some(
      (exception) => exception.imkId === field.imkId,
    ),
  )
  const cropLabelByChosenName = (name: string) =>
    cropLabelByName(name, crops.data ?? [])
  const quotas = effectiveMaxNLoadByCatchment(fields, [])
  const averageCaps = effectiveMaxNLoadByCatchment(
    fields,
    constraints.maxNLoadByCatchment,
  )
  const capLabel = (cap: number | null | undefined, unit: string) =>
    cap === null || cap === undefined
      ? 'Ingen grænse'
      : `${formatNumber(cap)} ${unit}`
  const measureLimits = activeMeasureAreaLimits(
    constraints.measureAreaLimits,
    values,
  )
  // Summarise what will be sent, not the raw draft, so the two cannot differ.
  const input = toCreateSimulationInput(values)
  const fertiliser = input.fertiliser!
  const manureTonLimits = usesManure(fertiliser)
    ? constraints
    : { minManureTons: null, maxManureTons: null }
  const rotationVariants = input.allowedRotationVariants ?? []
  // The rules name only the crops the chosen sædskifter grow.
  const rotationCropNames = new Set(
    selectedRotations(categories, rotationVariants).flatMap(
      (rotation) => rotation.cropSequence,
    ),
  )
  const rotationCrops = (crops.data ?? []).filter((crop) =>
    rotationCropNames.has(crop.name),
  )
  const nNormPercentages = input.allowedNNormPercentages ?? []
  const includePrecedingCropValue = input.includePrecedingCropValue !== false
  const organicNCeiling = organicNCeilingLabel(fertiliser)

  const mismatchCount = farmingSystemMismatchCount(
    categories,
    rotationVariants,
    values.farmingSystem,
  )
  const fertiliserLabel =
    values.fertiliserChoice === CUSTOM_FERTILISER
      ? 'Brugerdefineret'
      : `${values.fertiliserChoice}${
          isPresetModified(values, fertiliserPresets) ? ' (tilpasset)' : ''
        }`
  const calendarYears = configuredCalendarYears(settings)

  return (
    <div className="space-y-4">
      <div className="divide-y">
        <Section step="basics" term="simulation" onEditStep={onEditStep}>
          <p className="text-foreground">{input.name}</p>
          <p>
            {values.farmingSystem} · {formatFieldCount(fieldCount)}
          </p>
          {organicNCeiling === null ? null : (
            <p>Økologisk N-loft: {organicNCeiling}</p>
          )}
          <p>Udledningskvote: {OPTIMIZATION_KIND_LABELS[settings.kind]}</p>
          <p>
            Simuleringsperiode: {planningPeriod(calendarYears)} (
            {calendarYears.length} år)
          </p>
          <p>Økonomiprofil: {economicsProfile.name}</p>
        </Section>

        <Section step="crops" onEditStep={onEditStep}>
          <p className="text-foreground">
            {values.chosenCrops.map(cropLabelByChosenName).join(' · ')}
          </p>
        </Section>

        <Section step="rotations" term="rotation" onEditStep={onEditStep}>
          <p>
            <span className="text-foreground">
              {rotationVariants.length} valgt
            </span>
            {' - '}
            {selectedCountsByCategory(categories, rotationVariants)
              .map(({ category, count }) => `${category} ${count}`)
              .join(' · ')}
          </p>
          {mismatchCount > 0 ? (
            <p className="flex gap-1.5 text-warning-strong">
              <AlertTriangle
                className="mt-0.5 size-3.5 shrink-0"
                aria-hidden="true"
              />
              {farmingSystemMismatchMessage(
                mismatchCount,
                values.farmingSystem,
              )}
            </p>
          ) : null}
          <details className="group">
            <summary className="cursor-pointer text-primary">
              Vis alle {rotationVariants.length}
            </summary>
            <ul className="mt-1.5 space-y-0.5 border-l pl-3">
              {selectedRotations(categories, rotationVariants).map(
                (rotation) => (
                  <li
                    key={rotation.rotationVariant}
                    className="flex gap-2 break-words"
                  >
                    <span className="w-8 shrink-0 text-right text-muted-foreground tabular-nums">
                      {libraryRotationNumber(rotation.rotationVariant)}
                    </span>
                    <span className="min-w-0 flex-1">
                      {rotation.cropSequence.join(' · ')}
                    </span>
                  </li>
                ),
              )}
            </ul>
          </details>
        </Section>

        <Section step="cropIntervals" onEditStep={onEditStep}>
          {constraints.cropIntervalRules.length === 0 ? (
            <p>Ingen regler</p>
          ) : (
            constraints.cropIntervalRules.map((rule, index) => (
              <p key={index}>
                <span className="text-foreground">
                  {cropIntervalRuleTitle(rule, crops.data ?? [])}:{' '}
                  {intervalLabel(rule.minYears)}
                </span>
                {' - '}
                {ruleCropsNote(rule, rotationCrops, crops.data ?? [])}
              </p>
            ))
          )}
        </Section>

        <Section step="nitrogen" onEditStep={onEditStep}>
          {values.fertiliserChoice === NO_FERTILISER ? (
            <p>Ingen organisk gødning (ren handelsgødning)</p>
          ) : (
            <p>
              <span className="text-foreground">{fertiliserLabel}</span> ·{' '}
              {organicFertiliserNLabel(fertiliser)} ·{' '}
              {formatNumber(fertiliser.mineralSharePct)} % mineralsk ·{' '}
              {formatNumber(fertiliser.nContentKgPerTon)} kg N/ton
            </p>
          )}
          <p>Kun organisk gødning: {yesNo(fertiliser.onlyOrganic)}</p>
          <p>
            N-norm <GlossaryInfo term="nNorm" />:{' '}
            {nNormPercentagesLabel(nNormPercentages)}
          </p>
          <p>
            Forfrugtsværdi: {precedingCropValueLabel(includePrecedingCropValue)}
            {includePrecedingCropValue ? null : <NotInCalculationNote />}
          </p>
          <p>
            Efterårstildeling:{' '}
            {autumnAllocationLabel(
              fertiliser.autumnAllocations ?? [],
              cropLabelFor,
            )}
          </p>
        </Section>

        <Section step="practice" onEditStep={onEditStep}>
          <p>
            Efterafgrøde <GlossaryInfo term="catchCrop" />:{' '}
            {input.catchCrop === false ? (
              'Nej'
            ) : (
              <>
                {catchCropSowingLabel(
                  input.catchCropSowingDate ?? '',
                  Boolean(input.catchCropDailyBasis),
                )}{' '}
                · EEA-effekt{' '}
                {formatNumber(
                  sowingDateEffectPercent(
                    input.catchCropSowingDate ?? '',
                    Boolean(input.catchCropDailyBasis),
                  ),
                )}{' '}
                %
              </>
            )}
          </p>
          <p>
            Høstdato for majs:{' '}
            {maizeHarvestLabel(
              input.maizeHarvestDate ?? DEFAULT_MAIZE_HARVEST_DATE,
            )}
          </p>
          <p>
            Præcisionsjordbrug: {yesNo(Boolean(input.precisionFarming))} ·
            Tidlig såning: {yesNo(Boolean(input.earlySowing))} · Mellemafgrøde:{' '}
            {yesNo(Boolean(input.intermediateCrop))}
          </p>
        </Section>
        <Section step="irrigation" onEditStep={onEditStep}>
          {irrigated.length === 0 ? (
            <p>Ingen vandingsmarker</p>
          ) : (
            <>
              <p className="text-foreground">
                {formatFieldCount(irrigated.length)} på{' '}
                {irrigableSoilTypes(irrigated)
                  .map(({ soilTypeNumber }) => `JB ${soilTypeNumber}`)
                  .join(', ')}
              </p>
              <p>
                Afgrøder der vandes:{' '}
                {values.irrigatedCropCodes.map(cropLabelFor).join(' · ') ||
                  'Ingen'}
              </p>
              {ownIrrigation.length > 0 ? (
                <p>
                  Egne afgrøder på{' '}
                  {ownIrrigation.map(fieldDisplayName).join(', ')}
                </p>
              ) : null}
            </>
          )}
        </Section>
        <Section step="limits" onEditStep={onEditStep}>
          {catchments.map((catchment) => {
            const cap = settings.maxNLoadByCatchment.find(
              (entry) => entry.catchmentId === catchment.catchmentId,
            )
            return settings.kind === 'yearly' &&
              settings.quotaTrades.some(
                (trade) => trade.catchmentId === catchment.catchmentId,
              ) ? (
              <p key={catchmentKey(catchment.catchmentId)}>
                {catchment.label} · Loft hvert år: gælder ikke ved kvotehandel
              </p>
            ) : settings.kind === 'yearly' ? (
              <p key={catchmentKey(catchment.catchmentId)}>
                {catchment.label} · Loft hvert år:{' '}
                {calendarYears
                  .map(
                    (year) =>
                      `${year}: ${capLabel(cap ? cap.maxNLoadByYear[year] : quotas.get(catchmentKey(catchment.catchmentId)), 'kg N')}`,
                  )
                  .join(' · ')}
              </p>
            ) : (
              <p key={catchmentKey(catchment.catchmentId)}>
                {catchment.label} · Maks. gennemsnitlig udledning:{' '}
                {capLabel(
                  averageCaps.get(catchmentKey(catchment.catchmentId)),
                  'kg N',
                )}
              </p>
            )
          })}
          {settings.kind === 'yearly' ? (
            <p>
              Maks. udsving i DB2 mellem år:{' '}
              {capLabel(settings.db2SwingPct, '%')}
            </p>
          ) : null}
          <p>
            Min. foderenheder: {capLabel(constraints.minFeedUnits, 'FE')} ·
            Maks. foderenheder: {capLabel(constraints.maxFeedUnits, 'FE')}
          </p>
          <p>
            Min. ton gylle: {capLabel(manureTonLimits.minManureTons, 'ton')} ·
            Maks. ton gylle: {capLabel(manureTonLimits.maxManureTons, 'ton')}
          </p>
          <p>
            Maks. antal forskellige sædskifter:{' '}
            {constraints.maxDistinctRotations ?? 'Ingen grænse'}
          </p>
          {constraints.cropAreaLimits.length === 0 ? (
            <p>Arealgrænser for afgrøder: Ingen grænser</p>
          ) : (
            constraints.cropAreaLimits.map((limit) => (
              <p key={limit.cropCode}>
                {cropLabelFor(limit.cropCode)} · Min.:{' '}
                {capLabel(limit.minAreaHa, 'ha')} · Maks.:{' '}
                {capLabel(limit.maxAreaHa, 'ha')}
              </p>
            ))
          )}
          {measureLimits.length === 0 ? (
            <p>
              Arealgrænser for efterafgrøder, mellemafgrøder og tidlig såning:
              Ingen grænser
            </p>
          ) : (
            measureLimits.map((limit) => (
              <p key={limit.measureType}>
                {measureLabel(limit.measureType)} · Min.:{' '}
                {capLabel(limit.minAreaHa, 'ha')} · Maks.:{' '}
                {capLabel(limit.maxAreaHa, 'ha')}
              </p>
            ))
          )}
          <p>
            Udelukkede afgrøder:{' '}
            {settings.excludedCropCodes.length > 0
              ? settings.excludedCropCodes.map(cropLabelFor).join(' · ')
              : 'Ingen'}
          </p>
        </Section>
        <Section step="fieldRestrictions" onEditStep={onEditStep}>
          <p>
            {restrictedFields.length === 0
              ? 'Ingen marker har begrænsninger'
              : `${formatFieldCount(restrictedFields.length)} har begrænsninger`}
          </p>
          {settings.smallFieldRule ? (
            <p>
              Regel for marker under{' '}
              {formatAreaLimit(settings.smallFieldRule.areaBelowHa)} ha
            </p>
          ) : null}
        </Section>
        <Section step="quotaTrade" onEditStep={onEditStep}>
          {settings.quotaTrades.length === 0 ? (
            <p>Ingen kvotehandel</p>
          ) : (
            <>
              {settings.quotaTrades.map((trade) => (
                <p key={trade.catchmentId}>
                  <span className="text-foreground">
                    {catchmentLabel(trade.catchmentId)}
                  </span>{' '}
                  · {describeTradePrices(trade)} pr. år
                </p>
              ))}
              <p>
                Optimeringen vælger, hvor meget kvote der købes eller sælges.
                {settings.quotaTrades.every(
                  (trade) => trade.sameEachYear !== false,
                )
                  ? ' Mængden er den samme i alle år.'
                  : ' Mængden kan være forskellig fra år til år.'}
              </p>
            </>
          )}
        </Section>
      </div>
    </div>
  )
}
