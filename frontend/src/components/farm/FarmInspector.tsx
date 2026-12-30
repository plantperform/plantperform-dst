import { useId, useMemo, useState } from 'react'
import { mutate } from 'swr'

import {
  simulationViewKey,
  useFarmView,
  useRotationCategories,
  useSimulationView,
} from '@/api/hooks'
import { updateSimulationField } from '@/api/mutations'
import {
  useOptimizationRun,
  useOptimizationRunActions,
} from '@/api/optimization-runs'
import { useOwnRotationDefinitions } from '@/api/own-rotations'
import type { Farm, FieldRecord, Simulation } from '@/api/types'
import { useRefreshWhenChanged } from '@/api/views'
import { CatchmentPicker } from '@/components/farm/CatchmentPicker'
import {
  catchmentKey,
  fieldInCatchment,
  useCatchmentColor,
  useCatchmentLabels,
} from '@/components/farm/catchment-options'
import { useDetachFields } from '@/components/farm/detach-fields'
import { DetachFieldsDialog } from '@/components/farm/DetachFieldsDialog'
import { useFarmReadOnly } from '@/components/farm/farm-access-context'
import { FarmFieldsList } from '@/components/farm/FarmFieldsList'
import {
  DEFAULT_FIELDS_SORT,
  type FieldsSortState,
} from '@/components/farm/field-list-state'
import { FarmFieldsMap } from '@/components/farm/FarmFieldsMap'
import { FarmFieldsSkeleton } from '@/components/farm/FarmFieldsSkeleton'
import { FarmSplitView } from '@/components/farm/FarmSplitView'
import { FieldDetailPanel } from '@/components/farm/FieldDetailPanel'
import { FieldSearch } from '@/components/farm/FieldSearch'
import { ManualRotationEditor } from '@/components/farm/ManualRotationEditor'
import { OptimizeDialog } from '@/components/farm/OptimizeDialog'
import { EconomicsNudge } from '@/components/farm/EconomicsNudge'
import { SimulationRulesPanel } from '@/components/farm/SimulationRulesPanel'
import { SimulationSummaryMissing } from '@/components/farm/SimulationSummaryMissing'
import { RULES_PANEL_WIDTH } from '@/components/farm/split-layout'
import type {
  FarmInspectorMode,
  FarmView,
  FarmViewSelection,
} from '@/components/farm/types'
import { OptimizationBanner } from '@/components/farm/OptimizationRunStatus'
import { displayedOptimizationGap } from '@/lib/optimization-run'
import { QuotaTradePanel } from '@/components/farm/QuotaTradePanel'
import { useOverviewCollapsed } from '@/components/farm/overview-layout'
import { OverviewCollapseToggle } from '@/components/farm/OverviewCollapseToggle'
import { YearWalkthrough } from '@/components/farm/YearWalkthrough'
import { AppTooltip } from '@/components/ui/app-tooltip'
import { Badge } from '@/components/ui/badge'
import { LoadError } from '@/components/ui/load-error'
import {
  applyFieldYearValues,
  HISTORY_CALENDAR_YEARS,
  isFieldLocked,
  orderFieldsByCatchment,
  selectYear,
  simulationYears,
  summarizeCatchmentYearTotals,
  summarizeFieldYears,
} from '@/lib/field-domain'
import { compareFields, type CatchmentLabel } from '@/lib/field-sort'
import { nNormLevelByFieldId, type NNormLevel } from '@/lib/n-norm-level'
import { latestQuotaTrades } from '@/lib/quota-trade-result'
import { useEscapeKey } from '@/hooks/use-escape-key'
import {
  rotationColorsOf,
  rotationNamesOf,
  rotationOptionsOf,
  summarizeRotationDistribution,
} from '@/lib/rotation-overview'
import { cn } from '@/lib/utils'

type FarmInspectorProps = {
  farm: Farm
  fields: FieldRecord[]
  selection: FarmViewSelection
  selectedSimulation?: Simulation
  simulations: Simulation[]
  fieldsLoading?: boolean
  summaryMissing?: boolean
  fieldsError?: boolean
  fieldsRetrying?: boolean
  onRetryFields?: () => void
  mode: FarmInspectorMode
  onModeChange: (mode: FarmInspectorMode) => void
  view: FarmView
  effectiveView: FarmView
  onViewChange: (view: FarmView) => void
  onSplitAvailableChange: (available: boolean) => void
  onAddModeChange: (active: boolean) => void
  listSlack: number
  onListSlackChange: (slack: number) => void
  selectedFieldId: string | null
  onSelectedFieldChange: (fieldId: string | null) => void
  onSelectField: (fieldId: string) => void
  selectedYearIndex: number | null
  onSelectedYearIndexChange: (index: number | null) => void
  optimizeDialogOpen: boolean
  onOptimizeDialogOpenChange: (open: boolean) => void
  onEditBasis: (simulation: Simulation) => void
  // Selects another simulation, e.g. one created from a Kvotehandel trade.
  onOpenSimulation: (simulationId: string) => void
  onError: (message: string | null) => void
}

const onlyCatchmentKey = (fields: FieldRecord[]) => {
  const keys = new Set(fields.map((field) => catchmentKey(field.catchmentId)))
  return keys.size === 1 && !keys.has(catchmentKey(null)) ? [...keys][0] : null
}

const sortListFields = (
  fields: FieldRecord[],
  sort: FieldsSortState,
  catchmentLabel: CatchmentLabel,
  highlightedCatchmentKey: string | null,
  selectedYearIndex: number | null,
  nNormLevels: Map<string, NNormLevel> | undefined,
  rotationNames: Map<string, string>,
) => {
  const sorted = [...fields].sort((left, right) =>
    compareFields(
      left,
      right,
      sort,
      catchmentLabel,
      selectedYearIndex,
      nNormLevels,
      rotationNames,
    ),
  )
  const ordered = orderFieldsByCatchment(sorted, catchmentLabel)
  if (highlightedCatchmentKey === null) return ordered
  const inCatchment = (field: FieldRecord) =>
    fieldInCatchment(field, highlightedCatchmentKey)
  return [
    ...ordered.filter(inCatchment),
    ...ordered.filter((field) => !inCatchment(field)),
  ]
}

export const FarmInspector = ({
  farm,
  fields,
  selection,
  selectedSimulation,
  simulations,
  fieldsLoading = false,
  summaryMissing = false,
  fieldsError = false,
  fieldsRetrying = false,
  onRetryFields,
  mode,
  onModeChange,
  view,
  effectiveView,
  onViewChange,
  onSplitAvailableChange,
  onAddModeChange,
  listSlack,
  onListSlackChange,
  selectedFieldId,
  onSelectedFieldChange,
  onSelectField,
  selectedYearIndex,
  onSelectedYearIndexChange,
  optimizeDialogOpen,
  onOptimizeDialogOpenChange,
  onEditBasis,
  onOpenSimulation,
  onError,
}: FarmInspectorProps) => {
  const optimizationRun = useOptimizationRun(selectedSimulation?.id)
  const { markStale } = useOptimizationRunActions()
  const readOnly = useFarmReadOnly()
  const [fieldsSort, setFieldsSort] =
    useState<FieldsSortState>(DEFAULT_FIELDS_SORT)
  const [listRequiredWidth, setListRequiredWidth] = useState<number | null>(
    null,
  )
  const [panelCalcOpen, setPanelCalcOpen] = useState(false)
  const [lockingFieldId, setLockingFieldId] = useState<string | null>(null)
  const [bindFieldId, setBindFieldId] = useState<string | null>(null)
  const [hoveredFieldId, setHoveredFieldId] = useState<string | null>(null)
  const [highlightedCatchmentKey, setHighlightedCatchmentKey] = useState<
    string | null
  >(null)
  const [zoomRequest, setZoomRequest] = useState<{
    fieldId: string
    nonce: number
  } | null>(null)
  const [rowFocusRequest, setRowFocusRequest] = useState<{
    fieldId: string
    nonce: number
  } | null>(null)
  const isSimulationView = selection.kind === 'simulation'
  const selectedSimulationId = selectedSimulation?.id
  const [detachRequest, setDetachRequest] = useState<FieldRecord[]>([])
  const { detachingFieldIds, detachFields } = useDetachFields(
    farm.id,
    onError,
    selectedSimulationId,
  )
  const requestDetach = (field: FieldRecord) => setDetachRequest([field])
  const selectionKey =
    selection.kind === 'simulation'
      ? `${farm.id}:simulation-${selection.id}`
      : `${farm.id}:current`
  const [hoveredSelectionKey, setHoveredSelectionKey] = useState(selectionKey)
  if (hoveredSelectionKey !== selectionKey) {
    setHoveredSelectionKey(selectionKey)
    setHoveredFieldId(null)
    setHighlightedCatchmentKey(null)
  }

  const requestZoomToField = (fieldId: string) =>
    setZoomRequest((current) => ({
      fieldId,
      nonce: (current?.nonce ?? 0) + 1,
    }))

  const requestRowFocus = (fieldId: string) =>
    setRowFocusRequest((current) => ({
      fieldId,
      nonce: (current?.nonce ?? 0) + 1,
    }))

  const confirmDetach = () => {
    const fieldIds = detachRequest.map((field) => field.id)
    setDetachRequest([])
    void detachFields(fieldIds)
  }

  const canSwitchMode = isSimulationView && Boolean(selectedSimulation)
  const effectiveMode: FarmInspectorMode = canSwitchMode ? mode : 'values'
  const isRules = effectiveMode === 'rules'
  const canEditFields =
    !readOnly &&
    !isRules &&
    (!isSimulationView ||
      (selectedSimulation !== undefined &&
        selectedSimulation.fieldsInitialized !== false &&
        optimizationRun?.status !== 'running'))
  const showQuotaTrade = effectiveMode === 'quota'
  const [highlightedMode, setHighlightedMode] = useState(effectiveMode)
  if (highlightedMode !== effectiveMode) {
    setHighlightedMode(effectiveMode)
    setHighlightedCatchmentKey(null)
  }
  const loadingMessage = selectedSimulation
    ? `Indlæser marker for simuleringen ${selectedSimulation.name}...`
    : 'Indlæser marker...'

  const singleCatchmentKey = onlyCatchmentKey(fields)
  const effectiveHighlightedCatchmentKey =
    singleCatchmentKey === null &&
    highlightedCatchmentKey !== null &&
    fields.some((field) => fieldInCatchment(field, highlightedCatchmentKey))
      ? highlightedCatchmentKey
      : null

  const { catchmentLabel } = useCatchmentLabels()
  const highlightedFields =
    effectiveHighlightedCatchmentKey === null
      ? fields
      : fields.filter((field) =>
          fieldInCatchment(field, effectiveHighlightedCatchmentKey),
        )
  const panelField = isRules
    ? null
    : (fields.find((field) => field.id === selectedFieldId) ?? null)
  const bindField = fields.find((field) => field.id === bindFieldId) ?? null

  const toggleFieldLock = async (field: FieldRecord) => {
    if (!selectedSimulationId || field.rotationId === null) return

    const unlocking = isFieldLocked(field)
    const target = unlocking ? [] : [field.rotationId]
    setLockingFieldId(field.id)
    try {
      await updateSimulationField(farm.id, selectedSimulationId, field.id, {
        allowedRotationIds: target,
      })
      await mutate(simulationViewKey(farm.id, selectedSimulationId))
      if (unlocking) markStale(selectedSimulationId)
      onError(null)
    } catch {
      onError('Kunne ikke ændre låsningen af marken.')
    }
    setLockingFieldId(null)
  }
  const onToggleLock = (field: FieldRecord) => void toggleFieldLock(field)
  const onBindRotation = (field: FieldRecord) => setBindFieldId(field.id)

  const selectFieldFromMap = (fieldId: string | null) => {
    onSelectedFieldChange(fieldId)
    if (isRules && fieldId !== null) requestRowFocus(fieldId)
  }

  const handleEscape = () => {
    if (panelField !== null) {
      onSelectedFieldChange(null)
      return true
    }
    if (effectiveHighlightedCatchmentKey !== null) {
      setHighlightedCatchmentKey(null)
      return true
    }
    return false
  }
  useEscapeKey(handleEscape)

  const showYearWalkthrough = !fieldsError && !summaryMissing
  const {
    collapsed: overviewCollapsed,
    changeCollapsed: changeOverviewCollapsed,
  } = useOverviewCollapsed()
  const overviewId = useId()
  // The afgrødehistorik has no sædskifter, so only a simulation needs these.
  const { data: rotationCategories } = useRotationCategories(
    isSimulationView ? farm.id : undefined,
  )
  const simulationView = useSimulationView(farm.id, selectedSimulation?.id)
  const farmView = useFarmView(isSimulationView ? undefined : farm.id)
  const result = isSimulationView ? simulationView : farmView
  const yearValues = result.data?.data?.fieldYears
  const simulationData = simulationView.data?.data
  const savedResult = simulationData?.savedResult
  const calendarYears = isSimulationView
    ? simulationYears(simulationData)
    : HISTORY_CALENDAR_YEARS
  const selectedYear = showYearWalkthrough ? selectYear(calendarYears, selectedYearIndex) : null
  const yearIndex = selectedYear?.index ?? null
  const gap = selectedSimulation
    ? displayedOptimizationGap(selectedSimulation, optimizationRun, savedResult, 'compact')
    : null
  const ownRotations = useOwnRotationDefinitions()
  useRefreshWhenChanged(
    ownRotations.data
      ?.map((definition) => `${definition.id}:${definition.revision}`)
      .join() ?? null,
    simulationView.mutate,
  )
  const rotationOptions = useMemo(
    () => rotationOptionsOf(rotationCategories ?? []),
    [rotationCategories],
  )
  const rotationNames = useMemo(
    () =>
      rotationNamesOf(rotationOptions, [
        savedResult?.rotationGroups,
        simulationView.data?.simulation.rotationGroups,
      ]),
    [rotationOptions, savedResult, simulationView.data],
  )
  // Of the whole farm, so a sædskifte has the same colour in the Sædskifter tab
  // (also with an opland chosen) and on the map.
  const rotationShares = useMemo(
    () => summarizeRotationDistribution(fields, rotationOptions, rotationNames),
    [fields, rotationOptions, rotationNames],
  )
  const rotationColors = useMemo(
    () => rotationColorsOf(rotationShares),
    [rotationShares],
  )
  const listFields =
    yearIndex !== null && yearValues
      ? applyFieldYearValues(fields, yearValues, yearIndex)
      : fields
  const sortedFields = sortListFields(
    listFields,
    fieldsSort,
    catchmentLabel,
    effectiveHighlightedCatchmentKey,
    yearIndex,
    // The N-norm% column sorts by what it shows, so the list needs the years.
    fieldsSort.key === 'nNormPct'
      ? nNormLevelByFieldId(listFields, yearValues, yearIndex)
      : undefined,
    rotationNames,
  )
  const quotaTrades =
    isSimulationView && selectedSimulation
      ? latestQuotaTrades(selectedSimulation, savedResult)
      : undefined
  // Each year's own limit under Grænser, which the trades move. Only
  // Års-optimering holds oplande to them.
  const quotaCaps =
    isSimulationView &&
    selectedSimulation?.optimizationSettings?.kind === 'yearly'
      ? selectedSimulation.optimizationSettings.maxNLoadByCatchment
      : undefined
  const isCatchmentScoped =
    showYearWalkthrough && effectiveHighlightedCatchmentKey !== null
  const yearlySummary = isCatchmentScoped
    ? summarizeFieldYears(highlightedFields, yearValues, calendarYears)
    : result.data?.data?.yearlySummary
  const catchmentColor = useCatchmentColor(fields)
  const catchmentTotalsByYear = summarizeCatchmentYearTotals(
    fields,
    yearValues,
    calendarYears,
  )
  const scopeLabel = isCatchmentScoped
    ? catchmentLabel(highlightedFields[0]?.catchmentId ?? null)
    : singleCatchmentKey !== null
      ? catchmentLabel(fields[0]?.catchmentId ?? null)
      : null

  const openRules = () => {
    onOptimizeDialogOpenChange(false)
    onModeChange('rules')
  }

  const rulesPanel =
    isRules && selectedSimulation && !fieldsLoading ? (
      <div className="pr-4">
        <SimulationRulesPanel
          key={selectedSimulation.id}
          farmId={farm.id}
          simulation={selectedSimulation}
          simulations={simulations}
          fields={fields}
          lockingFieldId={lockingFieldId}
          hoveredFieldId={hoveredFieldId}
          focusRequest={rowFocusRequest ?? undefined}
          onHoveredFieldChange={setHoveredFieldId}
          onToggleLock={onToggleLock}
          onBindRotation={onBindRotation}
          onEditBasis={onEditBasis}
        />
      </div>
    ) : null

  const fieldSearch = (
    <>
      <FieldSearch
        fields={fields}
        loading={fieldsLoading}
        onSelectField={onSelectField}
      />
      {isSimulationView && effectiveMode === 'values' && gap && (
        <AppTooltip content="Gælder optimeringens samlede netto-DB2 pr. år.">
          <Badge variant="outline" className="min-h-7 bg-card whitespace-normal">
            {gap}
          </Badge>
        </AppTooltip>
      )}
    </>
  )

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      {selectedSimulation ? (
        <OptimizeDialog
          key={selectedSimulation.id}
          farmId={farm.id}
          simulation={selectedSimulation}
          fields={fields}
          open={optimizeDialogOpen}
          onOpenChange={onOptimizeDialogOpenChange}
          onOpenRules={openRules}
        />
      ) : null}

      <DetachFieldsDialog
        fields={detachRequest}
        isSimulationView={isSimulationView}
        onCancel={() => setDetachRequest([])}
        onConfirm={confirmDetach}
      />

      <div
        className="relative min-h-0 min-w-0 flex-1 overflow-hidden"
        aria-busy={fieldsLoading}
      >
        <p role="status" className="sr-only">
          {fieldsLoading ? loadingMessage : ''}
        </p>
        <div
          className={cn(
            'flex h-full flex-col gap-2 overflow-y-auto px-4 pb-4 pt-2',
            isRules && 'bg-rules/5',
          )}
        >
          {isSimulationView ? null : (
            <EconomicsNudge key={farm.id} farmId={farm.id} />
          )}
          {isSimulationView && selectedSimulation ? (
            <OptimizationBanner
              farmId={farm.id}
              simulationId={selectedSimulation.id}
              optimizationKind={selectedSimulation.optimizationSettings?.kind}
              run={optimizationRun}
              onOpenRules={isRules ? undefined : openRules}
              fields={fieldsLoading || fieldsError ? undefined : fields}
              rotationOptionsError={simulationData?.rotationOptionsError}
            />
          ) : null}
          {showYearWalkthrough ? (
            <>
              <div id={overviewId} className="flex flex-wrap gap-3">
                {!overviewCollapsed &&
                !fieldsLoading &&
                fields.length > 0 &&
                singleCatchmentKey === null ? (
                  <CatchmentPicker
                    fields={fields}
                    isSimulationView={isSimulationView}
                    highlightedKey={effectiveHighlightedCatchmentKey}
                    onHighlightedKeyChange={setHighlightedCatchmentKey}
                  />
                ) : null}
                <YearWalkthrough
                  key={selectionKey}
                  calendarYears={calendarYears}
                  entries={yearlySummary}
                  loading={
                    fieldsLoading ||
                    result.isLoading ||
                    (!isCatchmentScoped &&
                      optimizationRun?.status === 'succeeded' &&
                      optimizationRun.refreshing)
                  }
                  fields={highlightedFields}
                  scopeLabel={scopeLabel}
                  splitPanels={singleCatchmentKey !== null}
                  collapsed={overviewCollapsed}
                  catchmentTotalsByYear={catchmentTotalsByYear}
                  yearValues={yearValues}
                  rotationOptions={rotationOptions}
                  rotationColors={rotationColors}
                  selectedYearIndex={yearIndex}
                  onSelectedYearIndexChange={onSelectedYearIndexChange}
                  catchmentLabel={catchmentLabel}
                  catchmentColor={catchmentColor}
                  history={!isSimulationView}
                  quotaTrades={quotaTrades}
                  quotaCaps={quotaCaps}
                  unavailableMessage={
                    result.error && !isCatchmentScoped
                      ? `Årstallene kan ikke beregnes: ${result.error.message}`
                      : null
                  }
                />
              </div>
              <OverviewCollapseToggle
                collapsed={overviewCollapsed}
                onCollapsedChange={changeOverviewCollapsed}
                controls={overviewId}
              />
            </>
          ) : null}
          {showQuotaTrade && selectedSimulation ? (
            <QuotaTradePanel
              key={selectedSimulation.id}
              farmId={farm.id}
              simulation={selectedSimulation}
              fields={fields}
              catchmentLabel={catchmentLabel}
              onOpenSimulation={(simulationId) => {
                // Show the new simulation's marker, not its Kvotehandel.
                onModeChange('values')
                onOpenSimulation(simulationId)
              }}
              onError={onError}
            />
          ) : summaryMissing && !fieldsLoading && fields.length > 0 ? (
            <SimulationSummaryMissing
              onOpenSettings={
                readOnly ? undefined : () => onOptimizeDialogOpenChange(true)
              }
            />
          ) : null}
          {showQuotaTrade ? null : fieldsLoading ? (
            <FarmFieldsSkeleton message={loadingMessage} />
          ) : summaryMissing && fields.length === 0 ? (
            <SimulationSummaryMissing
              onOpenSettings={
                readOnly ? undefined : () => onOptimizeDialogOpenChange(true)
              }
            />
          ) : fieldsError && !summaryMissing ? (
            <LoadError
              message="Kunne ikke hente simuleringens marker."
              onRetry={onRetryFields}
              retrying={fieldsRetrying}
            />
          ) : (
            <FarmSplitView
              view={view}
              onViewChange={onViewChange}
              listSlack={listSlack}
              onListSlackChange={onListSlackChange}
              listRequiredWidth={
                isRules ? RULES_PANEL_WIDTH : listRequiredWidth
              }
              listMinWidth={isRules ? RULES_PANEL_WIDTH : undefined}
              onSplitAvailableChange={onSplitAvailableChange}
              list={({ width }) =>
                rulesPanel ?? (
                  <FarmFieldsList
                    farmId={farm.id}
                    calendarYears={calendarYears}
                    search={fieldSearch}
                    sortedFields={sortedFields}
                    quotaTrades={quotaTrades}
                    isSimulationView={isSimulationView}
                    rotationNames={rotationNames}
                    sort={fieldsSort}
                    onSortChange={setFieldsSort}
                    selectedFieldId={selectedFieldId}
                    onSelectedFieldChange={onSelectedFieldChange}
                    hoveredFieldId={hoveredFieldId}
                    onHoveredFieldChange={setHoveredFieldId}
                    highlightedCatchmentKey={effectiveHighlightedCatchmentKey}
                    catchmentLabel={catchmentLabel}
                    catchmentColor={catchmentColor}
                    onHighlightedCatchmentKeyChange={setHighlightedCatchmentKey}
                    onZoomToField={
                      effectiveView === 'list' ? undefined : requestZoomToField
                    }
                    selectedYear={selectedYear}
                    yearValues={yearValues}
                    yearValuesLoading={result.isLoading}
                    paneWidth={width}
                    onRequiredWidthChange={setListRequiredWidth}
                    detachingFieldIds={detachingFieldIds}
                    onRequestDetach={canEditFields ? requestDetach : undefined}
                  />
                )
              }
              map={
                <FarmFieldsMap
                  key={selectionKey}
                  farm={farm}
                  fields={fields}
                  readOnly={!canEditFields}
                  isSimulationView={isSimulationView}
                  mode={effectiveMode}
                  lockingFieldId={lockingFieldId}
                  onToggleLock={onToggleLock}
                  onBindRotation={onBindRotation}
                  selectedYear={selectedYear}
                  yearValues={yearValues}
                  yearValuesLoading={result.isLoading}
                  rotationShares={rotationShares}
                  rotationColors={rotationColors}
                  selectedFieldId={selectedFieldId}
                  onSelectedFieldChange={selectFieldFromMap}
                  hoveredFieldId={hoveredFieldId}
                  onHoveredFieldChange={setHoveredFieldId}
                  highlightedCatchmentKey={effectiveHighlightedCatchmentKey}
                  zoomRequest={zoomRequest ?? undefined}
                  onAddModeChange={onAddModeChange}
                  simulationId={selectedSimulationId}
                  detachFields={detachFields}
                  search={effectiveView === 'map' ? fieldSearch : undefined}
                  onError={onError}
                />
              }
              panelWide={panelCalcOpen}
              renderPanel={
                panelField
                  ? ({ listBehind, mapVisible }) => (
                      <FieldDetailPanel
                        farmId={farm.id}
                        startCalendarYear={calendarYears[0]}
                        field={panelField}
                        sortedFields={sortedFields}
                        isSimulationView={isSimulationView}
                        simulationId={
                          selection.kind === 'simulation'
                            ? selection.id
                            : undefined
                        }
                        simulation={
                          selection.kind === 'simulation'
                            ? selectedSimulation
                            : undefined
                        }
                        selectedYear={selectedYear}
                        onSelectedYearIndexChange={onSelectedYearIndexChange}
                        yearValues={yearValues?.[panelField.id]}
                        yearValuesLoading={result.isLoading}
                        isDetaching={detachingFieldIds.includes(panelField.id)}
                        onRequestDetach={
                          canEditFields
                            ? () => requestDetach(panelField)
                            : undefined
                        }
                        locking={lockingFieldId === panelField.id}
                        onToggleLock={
                          selectedSimulationId ? onToggleLock : undefined
                        }
                        listBehind={listBehind}
                        mapVisible={mapVisible}
                        onSelectFieldId={onSelectedFieldChange}
                        onClose={() => onSelectedFieldChange(null)}
                        onZoomToField={requestZoomToField}
                        onCalcOpenChange={setPanelCalcOpen}
                        onError={onError}
                      />
                    )
                  : undefined
              }
            />
          )}
        </div>
      </div>
      {bindField && selectedSimulationId && selectedSimulation ? (
        <ManualRotationEditor
          key={`${selectedSimulationId}:${bindField.id}`}
          farmId={farm.id}
          simulationId={selectedSimulationId}
          simulation={selectedSimulation}
          field={bindField}
          intent="lock"
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setBindFieldId(null)
          }}
          onError={onError}
        />
      ) : null}
    </section>
  )
}
