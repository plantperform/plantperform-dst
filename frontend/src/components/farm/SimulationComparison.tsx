import {
  isSimulationCreating,
  isSimulationReady,
} from '@/lib/simulation-creation'
import { useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'

import { useFarmView, useSimulationResults } from '@/api/hooks'
import type {
  FieldRecord,
  Simulation,
  SimulationQuotaTrade,
} from '@/api/types'
import { BackLink } from '@/components/BackLink'
import { CatchmentQuotaTable } from '@/components/farm/CatchmentQuotaTable'
import { useCatchmentLabels } from '@/components/farm/catchment-options'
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
  HISTORY_CALENDAR_YEARS,
  planningPeriod,
  totalsPerHa,
} from '@/lib/field-domain'
import {
  catchmentQuotas,
  comparisonCalendar,
  comparisonFigures,
  comparisonPeriod,
  defaultComparisonIds,
  HISTORY_PERIOD,
  describeComparisonVerdict,
  describeEconomicsVerdict,
  describeFeedUnitRequirement,
  listComparedCatchments,
  parseComparisonIds,
  placeFeedUnitRequirements,
  rankByBalance,
  resolveComparisonIds,
  sortComparison,
  summarizeColumnQuota,
  type ComparisonSort,
} from '@/lib/simulation-comparison'
import { formatCreatedAt } from '@/lib/simulation-overview'

const HISTORY_COLUMN_KEY = 'history'
const NO_QUOTA_TRADES: SimulationQuotaTrade[] = []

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
  const selectedSimulations = useMemo(
    () => simulations.filter((simulation) => ids.includes(simulation.id)),
    [ids, simulations],
  )
  const results = useSimulationResults(farmId, selectedSimulations)
  const farm = useFarmView(farmId)
  const historyYears = farm.data?.data?.fieldYears
  const columns = useMemo(() => {
    const chosen = selectedSimulations.flatMap((simulation) => {
      const { id, result } = simulation
      const saved = results.data?.[id]
      if (!saved) return []
      const { fields: simulationFields, calendarYears, quotaTrades = NO_QUOTA_TRADES } = saved.response
      const totals = computeFieldTotals(simulationFields, true)
      const status = result.resultOutdated || result.status === 'outdated'
        ? ' · Forældet resultat'
        : result.status === 'completed' ? '' : ' · Seneste gemte resultat'
      return [
        {
          key: id,
          title: simulation.name,
          ...comparisonFigures(simulationFields, saved.fieldYears, calendarYears, false),
          subtitle: `${planningPeriod(calendarYears)} · ${formatCreatedAt(simulation.createdAt)}${status}`,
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
    // Overlay the historical figures on the first years of the comparison.
    const axis = chosen.length ? comparisonCalendar(chosen) : HISTORY_CALENDAR_YEARS
    const history = {
      ...comparisonFigures(fields, historyYears, axis, true),
      key: HISTORY_COLUMN_KEY,
      title: 'Afgrødehistorik',
      subtitle: `Gennemsnit for ${HISTORY_PERIOD}`,
      totals: computeFieldTotals(fields, false),
      requirement: null,
      changedCount: null,
      quotaTrades: NO_QUOTA_TRADES,
    }
    return [history, ...chosen]
  }, [fields, historyYears, selectedSimulations, results.data])

  const { catchmentLabel } = useCatchmentLabels()
  const quotaByCatchment = useMemo(() => catchmentQuotas(fields), [fields])

  const canonical = ids.join(',')
  if (requested !== canonical) {
    return <Navigate replace to={{ search: `?ids=${canonical}` }} />
  }

  const noneSelectable = !Object.values(availability).some((entry) => entry.kind === 'ready')
  const selectIds = (next: string[]) =>
    navigate({ search: `?ids=${next.join(',')}` }, { replace: true })

  const catchments = listComparedCatchments(columns, catchmentLabel)
  const catchmentIds = catchments.map(({ catchmentId }) => catchmentId)
  const compared = columns.map((column): ComparedColumn => {
    const source = column.history ? farm : results
    const quota =
      column.catchments === undefined
        ? null
        : summarizeColumnQuota(
            catchmentIds,
            column.catchments,
            column.partialQuotas,
            column.quotaTrades.length > 0
              ? limitAfterTradesFor(column.quotaTrades)
              : undefined,
          )
    return {
      ...column,
      retrying: source.isValidating,
      onRetry: () => void source.mutate(),
      yearsOver: quota?.yearsOver ?? null,
      catchmentsOver: quota?.catchmentsOver ?? null,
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
      economicsSnapshot: results.data?.[column.key]?.economicsSnapshot,
    }),
  )
  const economicsVerdict = describeEconomicsVerdict(
    simulationColumns.map((column, index) => ({
      title: column.title,
      calendarYears: column.calendarYears,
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
              Gennemsnit pr. år for {comparisonPeriod(compared)}. Forskelle er i forhold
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
        {results.data === undefined && results.error ? (
          <LoadError
            message="Kunne ikke hente simuleringerne."
            onRetry={() => void results.mutate()}
            retrying={results.isValidating}
          />
        ) : results.isLoading || farm.isLoading ? (
          <ComparisonLoading
            label={results.isLoading ? 'Henter simuleringerne' : 'Henter tal pr. år'}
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
                    (column) => results.data?.[column.key]?.economicsStatement,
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
