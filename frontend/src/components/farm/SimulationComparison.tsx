import {
  isSimulationCreating,
  isSimulationReady,
} from '@/lib/simulation-creation'
import { useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'

import {
  useFieldYearValues,
  useFieldYearValuesProgress,
  useSimulationResults,
  type FieldsBySimulationId,
} from '@/api/hooks'
import { combineProgress, type RequestProgress } from '@/api/request-progress'
import type {
  FieldRecord,
  FieldYearValues,
  Simulation,
  SimulationQuotaTrade,
} from '@/api/types'
import { BackLink } from '@/components/BackLink'
import { CatchmentQuotaTable } from '@/components/farm/CatchmentQuotaTable'
import { useCatchmentLabel } from '@/components/farm/catchment-options'
import { ComparisonCharts } from '@/components/farm/ComparisonCharts'
import { ComparisonEconomics } from '@/components/farm/ComparisonEconomics'
import { ComparisonLoading } from '@/components/farm/ComparisonLoading'
import { ComparisonRanking } from '@/components/farm/ComparisonRanking'
import type { ComparedColumn } from '@/components/farm/comparison-column'
import { useEconomicsProfiles } from '@/components/farm/economics-profiles-state'
import { TEXT_LINK_CLASS } from '@/components/farm/economics-ui'
import { SimulationComparisonPicker } from '@/components/farm/SimulationComparisonPicker'
import { LoadError } from '@/components/ui/load-error'
import { STANDARD_PROFILE_ID } from '@/lib/economics-profiles'
import {
  limitAfterTradesFor,
  db2IncludingQuotaTrades,
} from '@/lib/quota-trade-result'
import {
  changedFieldIds,
  computeFieldTotals,
  summarizeCatchmentYearTotals,
  summarizeCropDistribution,
  totalsPerHa,
  type CatchmentTotalsByYear,
  type FieldTotals,
} from '@/lib/field-domain'
import {
  alignCatchmentYears,
  catchmentQuotas,
  COMPARISON_PERIOD,
  defaultComparisonIds,
  HISTORY_PERIOD,
  describeComparisonVerdict,
  describeEconomicsVerdict,
  describeFeedUnitRequirement,
  hasMissingYearValues,
  listComparedCatchments,
  parseComparisonIds,
  placeFeedUnitRequirements,
  rankByBalance,
  resolveComparisonIds,
  sortComparison,
  summarizeColumnQuota,
  type ComparisonSort,
} from '@/lib/simulation-comparison'
import {
  formatCreatedAt,
  partialCatchmentQuotas,
} from '@/lib/simulation-overview'

const HISTORY_COLUMN_KEY = 'history'
const NO_SIMULATION_FIELDS: FieldsBySimulationId = {}
const NO_FIELDS: FieldRecord[] = []
const EMPTY_CATCHMENTS: CatchmentTotalsByYear = new Map()

const NO_QUOTA_TRADES: SimulationQuotaTrade[] = []

type ComparisonColumn = {
  key: string
  title: string
  subtitle: string
  simulationId: string | undefined
  fields: FieldRecord[]
  totals: FieldTotals
  requirement: string | null
  changedCount: number | null
  yearValues?: FieldYearValues
  quotaTrades: SimulationQuotaTrade[]
}

type ColumnYearFigures = Pick<
  ComparedColumn,
  'catchments' | 'partialQuotas' | 'cropShares' | 'retrying' | 'onRetry'
> & {
  failed: boolean
  progress: RequestProgress
}

const useColumnYearFigures = (
  farmId: string,
  column: ComparisonColumn | undefined,
): ColumnYearFigures => {
  const simulationId = column?.simulationId
  const history = simulationId === undefined
  const fields = column?.fields ?? NO_FIELDS
  const enabled = fields.length > 0 && column?.yearValues === undefined
  const yearValues = useFieldYearValues(farmId, simulationId, fields, enabled)
  const fetchedProgress = useFieldYearValuesProgress(
    farmId,
    simulationId,
    fields,
    enabled,
  )
  const values = column?.yearValues ?? yearValues.data
  const yearValuesProgress =
    column?.yearValues === undefined
      ? fetchedProgress
      : { done: fields.length, total: fields.length }
  const incomplete =
    values !== undefined && hasMissingYearValues(fields, values, history)
  const catchments = useMemo(() => {
    if (fields.length === 0) return EMPTY_CATCHMENTS
    if (values === undefined || incomplete) return undefined
    return alignCatchmentYears(
      summarizeCatchmentYearTotals(fields, values, history),
      history,
    )
  }, [fields, history, incomplete, values])
  const partialQuotas = useMemo(
    () => partialCatchmentQuotas(fields, !history),
    [fields, history],
  )
  const cropShares = useMemo(
    () =>
      values === undefined || incomplete
        ? undefined
        : summarizeCropDistribution(fields, values, null, 'group'),
    [fields, incomplete, values],
  )
  const failed =
    incomplete || (Boolean(yearValues.error) && values === undefined)
  return {
    catchments,
    partialQuotas,
    cropShares,
    failed,
    retrying: yearValues.isValidating,
    onRetry: () => void yearValues.mutate(),
    progress:
      catchments === undefined && !failed
        ? yearValuesProgress
        : { done: yearValuesProgress.total, total: yearValuesProgress.total },
  }
}

type SimulationComparisonProps = {
  farmId: string
  fields: FieldRecord[]
  simulations: Simulation[]
}

export const SimulationComparison = ({
  farmId,
  fields,
  simulations: allSimulations,
}: SimulationComparisonProps) => {
  const simulations = useMemo(() => allSimulations.filter(isSimulationReady), [allSimulations])
  // A simulation is not ready while its economics are recalculated, and its
  // column returns when it is again, so its id stays in the address meanwhile.
  const recalculating = useMemo(
    () =>
      allSimulations
        .filter(isSimulationCreating)
        .map((simulation) => simulation.id),
    [allSimulations],
  )
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [sort, setSort] = useState<ComparisonSort>('balance')
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null)
  const economics = useEconomicsProfiles()
  const economicsRef = useRef<HTMLElement>(null)
  const availability = useMemo(() => Object.fromEntries(simulations.map((simulation) => [
    simulation.id, simulation.comparisonAvailability ??
      { kind: simulation.result.resultRevision === null ? 'uncalculated' as const : 'ready' as const },
  ])), [simulations])
  const requested = searchParams.get('ids')
  const ids = useMemo(() => {
    if (availability === undefined) return []
    const selectable = new Set(
      simulations
        .filter((simulation) => availability[simulation.id]?.kind === 'ready')
        .map((simulation) => simulation.id),
    )
    return requested === null
      ? defaultComparisonIds(simulations, selectable)
      : resolveComparisonIds(
          parseComparisonIds(requested),
          new Set([...selectable, ...recalculating]),
        )
  }, [availability, recalculating, requested, simulations])
  const selectedSimulations = useMemo(() => simulations.filter((simulation) => ids.includes(simulation.id)),
                                     [ids, simulations])
  const simulationsFields = useSimulationResults(farmId, selectedSimulations)
  const snapshotsLoading = ids.length > 0 && simulationsFields.data === undefined
  const fieldsBySimulationId = useMemo(() =>
    selectedSimulations.length === 0 ? NO_SIMULATION_FIELDS :
      Object.fromEntries(Object.entries(simulationsFields.data ?? {}).map(([id, result]) =>
        [id, result?.response.fields ?? []])),
    [selectedSimulations, simulationsFields.data])
  const columns = useMemo(() => {
    const history: ComparisonColumn = {
      key: HISTORY_COLUMN_KEY,
      title: 'Afgrødehistorik',
      subtitle: `Gennemsnit for ${HISTORY_PERIOD}`,
      simulationId: undefined,
      fields,
      totals: computeFieldTotals(fields, false),
      requirement: null,
      changedCount: null,
      quotaTrades: NO_QUOTA_TRADES,
    }
    const chosen = selectedSimulations.flatMap((simulation) => {
      const { id } = simulation
      const simulationFields = fieldsBySimulationId?.[id]
      if (!simulationFields) return []
      // The trades of the saved run the column's fields come from.
      const quotaTrades =
        simulationsFields.data?.[id]?.response.quotaTrades ?? NO_QUOTA_TRADES
      const totals = computeFieldTotals(simulationFields, true)
      return [
        {
          key: id,
          title: simulation.name,
          subtitle: `${formatCreatedAt(simulation.createdAt)}${simulation.result.resultOutdated || simulation.result.status === 'outdated' ? ' · Forældet resultat' : simulation.result.status === 'completed' ? '' : ' · Seneste gemte resultat'}`,
          simulationId: id,
          fields: simulationFields,
          yearValues: simulationsFields.data?.[id]?.fieldYears,
          // The dækningsbidrag including kvotehandel: what the farm keeps.
          totals: {
            ...totals,
            db2: db2IncludingQuotaTrades(totals.db2, quotaTrades),
          },
          requirement: describeFeedUnitRequirement(simulation.constraints),
          changedCount: changedFieldIds(simulationFields, fields).size,
          quotaTrades,
        },
      ]
    })
    return [history, ...chosen]
  }, [
    fields,
    fieldsBySimulationId,
    selectedSimulations,
    simulationsFields.data,
  ])

  const catchmentLabel = useCatchmentLabel(farmId, fields)
  const quotaByCatchment = useMemo(() => catchmentQuotas(fields), [fields])
  const yearFigures = [
    useColumnYearFigures(farmId, columns[0]),
    useColumnYearFigures(farmId, columns[1]),
    useColumnYearFigures(farmId, columns[2]),
    useColumnYearFigures(farmId, columns[3]),
  ]
  const yearValuesLoading = yearFigures.some(
    (slot) => slot.catchments === undefined && !slot.failed,
  )
  const yearValuesProgress = combineProgress(
    yearFigures.map((slot) => slot.progress),
  )

  const canonical = ids.join(',')
  if (availability !== undefined && requested !== canonical) {
    return <Navigate replace to={{ search: `?ids=${canonical}` }} />
  }

  const noneSelectable =
    availability !== undefined &&
    !Object.values(availability).some((entry) => entry.kind === 'ready')
  const selectIds = (next: string[]) =>
    navigate({ search: `?ids=${next.join(',')}` }, { replace: true })

  const catchments = listComparedCatchments(
    yearFigures.slice(0, columns.length),
    catchmentLabel,
  )
  const catchmentIds = catchments.map(({ catchmentId }) => catchmentId)
  const compared = columns.map((column, index): ComparedColumn => {
    const slot = yearFigures[index]
    const quota =
      slot.catchments === undefined
        ? null
        : summarizeColumnQuota(
            catchmentIds,
            slot.catchments,
            slot.partialQuotas,
            column.quotaTrades.length > 0
              ? limitAfterTradesFor(column.quotaTrades)
              : undefined,
          )
    return {
      key: column.key,
      title: column.title,
      subtitle: column.subtitle,
      history: column.simulationId === undefined,
      fields: column.fields,
      totals: column.totals,
      requirement: column.requirement,
      changedCount: column.changedCount,
      catchments: slot.catchments,
      partialQuotas: slot.partialQuotas,
      cropShares: slot.cropShares,
      retrying: slot.retrying,
      onRetry: slot.onRetry,
      yearsOver: quota?.yearsOver ?? null,
      catchmentsOver: quota?.catchmentsOver ?? null,
      quotaTrades: column.quotaTrades,
    }
  })
  const [history, ...simulationColumns] = compared
  const candidates = simulationColumns.map((column) => ({
    column,
    db2PerHa: totalsPerHa(column.totals, 'db2'),
    nLoadPerHa: totalsPerHa(column.totals, 'nLoad'),
    yearsOver: column.yearsOver,
  }))
  const bestBalance = rankByBalance(candidates).at(0)?.column
  const verdict =
    bestBalance === undefined
      ? null
      : describeComparisonVerdict({
          best: bestBalance,
          compliantCount: simulationColumns.filter(
            (column) => column.yearsOver === 0,
          ).length,
          simulationCount: simulationColumns.length,
        })
  const ranked = sortComparison(candidates, sort).map(({ column }) => column)
  const profiles = simulationColumns.map((column) =>
    economics.appliedProfile({
      economicsSnapshot:
        simulationsFields.data?.[column.key]?.economicsSnapshot,
    }),
  )
  const economicsVerdict = describeEconomicsVerdict(
    simulationColumns.map((column, index) => ({
      title: column.title,
      ownProfileName:
        profiles[index].id === STANDARD_PROFILE_ID
          ? null
          : profiles[index].name,
      fields: column.fields,
    })),
  )
  const requirements = placeFeedUnitRequirements(
    compared.map((column) => column.requirement),
  )
  const showFeedUnits =
    requirements.label !== null ||
    requirements.cells.some((cell) => cell !== null) ||
    compared.some((column) => column.totals.feedUnits !== 0)

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-[96rem] flex-col gap-6 px-6 pt-8 pb-16 sm:px-10">
        <BackLink to={`/farms/${farmId}/simulations`}>
          Tilbage til Simuleringer
        </BackLink>
        <header className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <h1 className="font-display text-4xl tracking-tight">Sammenlign</h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Gennemsnit pr. år for {COMPARISON_PERIOD}. Forskelle er i forhold
              til afgrødehistorikken for {HISTORY_PERIOD}.
            </p>
          </div>
          <SimulationComparisonPicker
            simulations={simulations}
            availability={availability}
            selectedIds={ids}
            onChange={selectIds}
          />
        </header>
        {simulationsFields.data === undefined && simulationsFields.error ? (
          <LoadError
            message="Kunne ikke hente simuleringerne."
            onRetry={() => void simulationsFields.mutate()}
            retrying={simulationsFields.isValidating}
          />
        ) : snapshotsLoading || yearValuesLoading ? (
          <ComparisonLoading
            label={
              snapshotsLoading
                ? 'Henter simuleringerne'
                : 'Henter tal pr. år'
            }
            progress={
              snapshotsLoading ? undefined : yearValuesProgress
            }
          />
        ) : (
          <>
            {noneSelectable ? (
              <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                Ingen simuleringer er beregnet endnu. Kør Optimér på en
                simulering, så kan den sammenlignes her.
              </p>
            ) : null}
            {verdict || economicsVerdict ? (
              <div className="flex max-w-[860px] flex-col gap-1.5 text-[15px] leading-[1.45] text-pretty">
                {verdict ? <p>{verdict}</p> : null}
                {economicsVerdict ? (
                  <p>
                    {economicsVerdict}{' '}
                    <button
                      type="button"
                      className={TEXT_LINK_CLASS}
                      onClick={() =>
                        economicsRef.current?.scrollIntoView({ block: 'start' })
                      }
                    >
                      Se økonomien
                    </button>
                  </p>
                ) : null}
              </div>
            ) : null}
            <ComparisonRanking
              columns={[history, ...ranked]}
              bestBalanceKey={bestBalance?.key ?? null}
              catchmentCount={catchments.length}
              sort={sort}
              onSortChange={setSort}
              highlightedKey={highlightedKey}
              onHighlight={setHighlightedKey}
            />
            <ComparisonCharts
              columns={compared}
              bestBalanceKey={bestBalance?.key ?? null}
              highlightedKey={highlightedKey}
              onHighlight={setHighlightedKey}
            />
            <section className="space-y-2.5">
              <h2 className="pt-1 font-display text-[22px] leading-tight">
                År over kvoten pr. opland
              </h2>
              <CatchmentQuotaTable
                columns={compared}
                catchments={catchments}
                quotaByCatchment={quotaByCatchment}
                showFeedUnits={showFeedUnits}
                feedUnitRequirements={requirements}
                highlightedKey={highlightedKey}
                onHighlight={setHighlightedKey}
                bestBalanceKey={bestBalance?.key ?? null}
              />
            </section>
            {simulationColumns.length > 0 ? (
              <section
                ref={economicsRef}
                className="w-fit max-w-full scroll-mt-4 space-y-2.5"
              >
                <ComparisonEconomics
                  columns={simulationColumns}
                  profiles={profiles}
                  simulations={simulationColumns.map((column) =>
                    simulations.find((entry) => entry.id === column.key),
                  )}
                  statements={simulationColumns.map(
                    (column) =>
                      simulationsFields.data?.[column.key]?.economicsStatement,
                  )}
                  highlightedKey={highlightedKey}
                  onHighlight={setHighlightedKey}
                />
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
