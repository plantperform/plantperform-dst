import { Lock } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import {
  preloadRotationCandidateCatalog,
  rotationCandidatesKey,
} from '@/api/hooks'
import type {
  FieldRecord,
  DisplayYearValue,
  Simulation,
} from '@/api/types'
import { GlossaryInfo, type GlossaryTerm } from '@/components/GlossaryInfo'
import { useCatchmentLabels } from '@/components/farm/catchment-options'
import { TEXT_LINK_CLASS } from '@/components/farm/economics-ui'
import { useFarmReadOnly } from '@/components/farm/farm-access-context'
import {
  FieldEconomicsContext,
  useFieldEconomics,
} from '@/components/farm/field-economics'
import { FieldYearStrip } from '@/components/farm/FieldYearStrip'
import { FieldNameEditor } from '@/components/farm/FieldNameEditor'
import { HistoricalDetailPanel } from '@/components/farm/HistoricalDetailPanel'
import { ManualRotationEditor } from '@/components/farm/ManualRotationEditor'
import { QuotaStatusIndicator } from '@/components/farm/QuotaStatusIndicator'
import { RotationDetailPanel } from '@/components/farm/RotationDetailPanel'
import { AppTooltip } from '@/components/ui/app-tooltip'
import { Button } from '@/components/ui/button'
import { DisclosureButton } from '@/components/ui/disclosure-button'
import {
  EXCLUDED_FROM_CALCULATION,
  fieldFigure,
  firstCalendarYear,
  formatNumber,
  formatQuotaAmount,
  fieldDisplayName,
  getFieldQuotaStatus,
  isFieldCalculated,
  isFieldLocked,
  QUOTA_STATUS_STYLES,
  type PerHaFigure,
  type QuotaStatus,
  type SelectedYear,
} from '@/lib/field-domain'
import { cn } from '@/lib/utils'

const buildStatusMessage = (
  status: QuotaStatus,
  isSimulationView: boolean,
): string => {
  if (status.level === 'uncalculated') {
    return isSimulationView
      ? 'Ikke beregnet endnu - kør Optimér'
      : 'Ingen beregnet udledning for markens historik'
  }
  if (status.level === 'noData') return 'Ingen kvote sat for denne mark'
  if (status.level === 'excluded') return EXCLUDED_FROM_CALCULATION

  const amount = formatQuotaAmount(status.nLoad, status.quotaKgn)
  const pct =
    status.quotaKgn > 0 ? Math.round((status.nLoad / status.quotaKgn) * 100) : 0

  if (status.level === 'near')
    return `${amount} - tæt på markens kvote (${pct}%)`
  if (status.level === 'over') return `${amount} - over markens kvote (${pct}%)`
  return `${amount} - ${pct}% af markens kvote`
}

const QuotaStatusPill = ({
  status,
  isSimulationView,
  className,
}: {
  status: QuotaStatus
  isSimulationView: boolean
  className?: string
}) => {
  const style = QUOTA_STATUS_STYLES[status.level]
  return (
    <QuotaStatusIndicator
      level={status.level}
      className={cn(
        'rounded-full border px-3.5 py-2.5 text-xs font-medium @2xl:px-4 @2xl:py-2',
        style.surface,
        style.text,
        className,
      )}
    >
      {buildStatusMessage(status, isSimulationView)}
    </QuotaStatusIndicator>
  )
}

const MetricCard = ({
  label,
  term,
  value,
  detail,
  detailItalic = false,
  muted = false,
}: {
  label: string
  term?: GlossaryTerm
  value: string
  detail?: string
  detailItalic?: boolean
  muted?: boolean
}) => (
  <div className="rounded-lg border bg-card p-3 @2xl:border-2 @2xl:border-primary/20 @2xl:p-4">
    <div className="flex min-h-5 items-center gap-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground @2xl:text-primary">
      {label}
      {term ? <GlossaryInfo term={term} /> : null}
    </div>
    <div
      className={cn(
        'mt-1 leading-tight tabular-nums',
        muted
          ? 'text-sm font-medium text-muted-foreground'
          : 'text-lg font-bold text-foreground @2xl:text-2xl',
      )}
    >
      {value}
    </div>
    {detail ? (
      <div
        className={cn(
          'mt-0.5 text-xs text-muted-foreground',
          detailItalic && 'italic',
        )}
      >
        {detail}
      </div>
    ) : null}
  </div>
)

type FieldPanelProps = {
  farmId: string
  startCalendarYear?: number
  field: FieldRecord
  isSimulationView: boolean
  simulationId?: string
  simulation?: Simulation
  selectedYear: SelectedYear | null
  onSelectedYearIndexChange?: (index: number | null) => void
  yearValues?: DisplayYearValue[]
  yearValuesLoading?: boolean
  isDetaching: boolean
  onRequestDetach?: () => void
  // Unlocks a locked field of the simulation at once, like Lås op under
  // Regler.
  locking?: boolean
  onToggleLock?: (field: FieldRecord) => void
  onCalcOpenChange?: (open: boolean) => void
  onError: (message: string | null) => void
}

export const FieldPanel = ({
  farmId,
  startCalendarYear,
  field,
  isSimulationView,
  simulationId,
  simulation,
  selectedYear,
  onSelectedYearIndexChange,
  yearValues,
  yearValuesLoading = false,
  isDetaching,
  onRequestDetach,
  locking = false,
  onToggleLock,
  onCalcOpenChange,
  onError,
}: FieldPanelProps) => {
  const fieldEconomics = useFieldEconomics(field, simulation)
  const { catchmentLabel } = useCatchmentLabels()
  const [calcOpen, setCalcOpen] = useState(
    fieldEconomics.openAtYearIndex !== undefined,
  )
  const [manualEditorOpen, setManualEditorOpen] = useState(false)
  const readOnly = useFarmReadOnly()

  useEffect(() => {
    onCalcOpenChange?.(calcOpen)
    return () => onCalcOpenChange?.(false)
  }, [calcOpen, onCalcOpenChange])

  const candidatesKey = simulation
    ? rotationCandidatesKey(
        farmId,
        simulation.rotationVariants,
        simulation.nNormPercentages,
      )
    : null

  useEffect(() => {
    if (!isSimulationView || !simulationId) return
    preloadRotationCandidateCatalog(farmId, candidatesKey)
  }, [farmId, isSimulationView, simulationId, candidatesKey])

  const calculated = isFieldCalculated(field, isSimulationView)
  const db2Figure = fieldFigure(field, 'db2')
  const nLoadFigure = fieldFigure(field, 'nLoad')
  const leachingFigure = fieldFigure(field, 'leaching')
  const feedUnitsFigure = fieldFigure(field, 'feedUnits')
  const quotaMetric = (figure: PerHaFigure) =>
    !field.quotaEligible
      ? { value: EXCLUDED_FROM_CALCULATION, muted: true }
      : calculated
        ? { value: figure.value, detail: figure.total }
        : { value: 'Ikke beregnet', muted: true }
  const rotationStartYear = startCalendarYear ?? firstCalendarYear(!isSimulationView)
  const quotaStatus = getFieldQuotaStatus(field, isSimulationView)
  const canShowCalcSection =
    !isSimulationView || (Boolean(simulationId) && field.rotationId !== null)
  const canEditRotation = isSimulationView && Boolean(simulationId)
  const rotationYearCount = yearValues?.length ?? field.cropRotation.length
  const highlightIndex =
    selectedYear && selectedYear.index < rotationYearCount ? selectedYear.index : null
  const hasYearValues = yearValues !== undefined && yearValues.length > 0
  const selectedCalendarYear = selectedYear?.calendarYear ?? null
  const yearOutsideRotation =
    selectedCalendarYear !== null && highlightIndex === null

  const metaParts = [
    `${formatNumber(field.areaHa)} ha`,
    field.soilTypeNumber !== null ? `JB ${field.soilTypeNumber}` : 'JB ukendt',
    field.retention !== null
      ? `Retention ${formatNumber(field.retention)}`
      : 'Retention ukendt',
    catchmentLabel(field.catchmentId),
  ]

  return (
    <div className="@container flex min-h-0 flex-1 flex-col motion-safe:animate-rise-in">
      <div className="flex-1 space-y-4 overflow-y-auto p-4 @2xl:space-y-5 @2xl:p-6">
        <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-start @2xl:justify-between @2xl:gap-4 @2xl:border-b @2xl:pb-3">
          <div className="min-w-0">
            <FieldNameEditor
              farmId={farmId}
              field={field}
              simulationId={
                isSimulationView && simulation?.fieldsInitialized !== false
                  ? simulationId
                  : undefined
              }
            />
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              {metaParts.map((part, index) => (
                <span key={index} className="flex items-center gap-x-2">
                  {index > 0 ? (
                    <span
                      className="size-1 rounded-full bg-border"
                      aria-hidden="true"
                    />
                  ) : null}
                  {part}
                </span>
              ))}
            </div>
            {isSimulationView && isFieldLocked(field) ? (
              <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <Lock
                  className="size-3 shrink-0 text-locked"
                  aria-hidden="true"
                />
                <span>Låst til sædskiftet, så Optimér ændrer det ikke.</span>
                {onToggleLock && !readOnly ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="text-xs font-semibold text-rules hover:bg-rules/10 hover:text-rules"
                    loading={locking}
                    aria-label={`Lås op ${fieldDisplayName(field)}`}
                    onClick={() => onToggleLock(field)}
                  >
                    Lås op
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
          <QuotaStatusPill
            status={quotaStatus}
            isSimulationView={isSimulationView}
            className="@2xl:shrink-0"
          />
        </div>

        <div
          className={cn(
            'grid grid-cols-2 gap-2 @2xl:gap-3',
            isSimulationView ? '@2xl:grid-cols-4' : '@2xl:grid-cols-3',
          )}
        >
          {isSimulationView ? (
            <MetricCard
              label="DB2"
              term="db2"
              value={calculated ? db2Figure.value : 'Ikke beregnet'}
              detail={calculated ? db2Figure.total : undefined}
              muted={!calculated}
            />
          ) : null}
          <MetricCard
            label="Udledning"
            term="nLoad"
            {...quotaMetric(nLoadFigure)}
          />
          <MetricCard label="Udvaskning" {...quotaMetric(leachingFigure)} />
          <MetricCard
            label="Foderenheder"
            term="feedUnits"
            value={
              !calculated
                ? 'Ikke beregnet'
                : field.feedUnits === 0
                  ? '-'
                  : feedUnitsFigure.value
            }
            detail={
              !calculated
                ? undefined
                : field.feedUnits === 0
                  ? 'ingen grovfoder i sædskiftet'
                  : feedUnitsFigure.total
            }
            detailItalic={calculated && field.feedUnits === 0}
            muted={!calculated || field.feedUnits === 0}
          />
        </div>

        {calculated && isSimulationView ? (
          <p className="-mt-2 text-xs text-muted-foreground">
            Økonomiprofil:{' '}
            {fieldEconomics.profilePath ? (
              <Link
                to={fieldEconomics.profilePath}
                state={{ returnTo: fieldEconomics.returnTo }}
                onClick={fieldEconomics.onOpenProfile}
                className={TEXT_LINK_CLASS}
              >
                {fieldEconomics.profile.name}
              </Link>
            ) : (
              fieldEconomics.profile.name
            )}
          </p>
        ) : null}

        <div className="@container rounded-lg border bg-card p-3.5 @2xl:p-4">
          <div className="border-b pb-2">
            <h3 className="flex items-center gap-1 text-sm font-semibold">
              {isSimulationView
                ? 'Sædskifte år for år'
                : 'Afgrødehistorik år for år'}
              {isSimulationView ? <GlossaryInfo term="rotation" /> : null}
            </h3>
            {field.cropRotation.length > 0 ? (
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {isSimulationView
                  ? 'Markens tal er gennemsnittet for de viste år.'
                  : 'Markens registrerede afgrøder de seneste år, fra markregistret.'}
              </p>
            ) : null}
          </div>
          {field.cropRotation.length === 0 ? (
            <p className="pt-2 text-sm text-muted-foreground">
              {isSimulationView
                ? 'Intet sædskifte endnu'
                : 'Ingen afgrødehistorik endnu'}
            </p>
          ) : (
            <>
              <FieldYearStrip
                field={field}
                yearValues={yearValues}
                startYear={rotationStartYear}
                selectedIndex={highlightIndex}
                onSelect={onSelectedYearIndexChange}
                hideEconomics={!isSimulationView}
              />
              {yearOutsideRotation ? (
                <p className="pt-2 text-xs text-muted-foreground">
                  Der er ingen beregning for marken i {selectedCalendarYear}.
                </p>
              ) : null}
              {!hasYearValues && !yearValuesLoading ? (
                <p className="pt-2 text-xs text-muted-foreground">
                  {isSimulationView
                    ? 'Ikke beregnet endnu - kør Optimér for tal pr. år'
                    : 'Ingen beregnet udledning for markens historik'}
                </p>
              ) : null}
            </>
          )}
        </div>

        {canShowCalcSection ? (
          <div className="rounded-lg border bg-card">
            <div
              className={cn(calcOpen && 'rounded-t-lg border-b bg-background')}
            >
              <DisclosureButton
                open={calcOpen}
                onToggle={() => setCalcOpen((current) => !current)}
                label="Sådan er tallene beregnet"
                hint="Vis detaljer"
                hintAlign="end"
                className={cn(
                  'w-full px-3.5 py-2.5 @2xl:px-4',
                  calcOpen ? 'rounded-t-lg @2xl:py-3' : 'rounded-lg',
                )}
              />
            </div>
            {calcOpen ? (
              <div className="motion-safe:animate-rise-in">
                <FieldEconomicsContext.Provider value={fieldEconomics}>
                  {isSimulationView ? (
                    <RotationDetailPanel
                      farmId={farmId}
                      startCalendarYear={rotationStartYear}
                      simulationId={simulationId as string}
                      fieldId={field.id}
                      assignmentKey={`${field.rotationId}:${field.cropRotation.length}`}
                      areaHa={field.areaHa}
                      retention={field.retention}
                      selectedYearIndex={highlightIndex ?? undefined}
                      onSelectedYearIndexChange={
                        selectedCalendarYear !== null &&
                        onSelectedYearIndexChange
                          ? onSelectedYearIndexChange
                          : undefined
                      }
                    />
                  ) : (
                    <HistoricalDetailPanel
                      farmId={farmId}
                      fieldId={field.id}
                      areaHa={field.areaHa}
                      retention={field.retention}
                    />
                  )}
                </FieldEconomicsContext.Provider>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {readOnly ? null : (
        <div className="flex flex-col gap-2 border-t bg-background p-4 @2xl:flex-row @2xl:justify-end @2xl:px-6">
          {onRequestDetach ? (
            <Button
              variant="destructive"
              size="sm"
              className={cn(
                'w-full @2xl:w-auto @2xl:px-5',
                isSimulationView && '@2xl:mr-auto',
              )}
              onClick={onRequestDetach}
              loading={isDetaching}
            >
              {isDetaching ? 'Fjerner...' : 'Fjern mark'}
            </Button>
          ) : null}
          {isSimulationView ? (
            <AppTooltip
              content={
                !canEditRotation
                  ? 'Opret en simulering for at redigere sædskifter.'
                  : field.rotationId === null
                    ? 'Kør Optimér for denne mark, før du kan redigere manuelt.'
                    : 'Rediger sædskifte manuelt'
              }
            >
              <span className="block w-full @2xl:w-auto">
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full @2xl:w-auto @2xl:px-5"
                  disabled={!canEditRotation || field.rotationId === null}
                  onClick={() => setManualEditorOpen(true)}
                >
                  Rediger sædskifte
                </Button>
              </span>
            </AppTooltip>
          ) : null}
        </div>
      )}

      {isSimulationView && simulationId && simulation && manualEditorOpen ? (
        <ManualRotationEditor
          farmId={farmId}
          simulationId={simulationId}
          simulation={simulation}
          field={field}
          open
          onOpenChange={setManualEditorOpen}
          onError={onError}
        />
      ) : null}
    </div>
  )
}
