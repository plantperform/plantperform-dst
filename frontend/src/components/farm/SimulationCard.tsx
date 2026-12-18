import { Copy, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'

import { useSimulationFields } from '@/api/hooks'
import { type OptimizationRun, useOptimizationRun } from '@/api/optimization-runs'
import type { FieldRecord, Simulation, SimulationQuotaTrade, SimulationViewData } from '@/api/types'
import { useCatchmentLabels } from '@/components/farm/catchment-options'
import { useEconomicsProfiles } from '@/components/farm/economics-profiles-state'
import { EconomicsChip } from '@/components/farm/EconomicsChip'
import { useFarmReadOnly } from '@/components/farm/farm-access-context'
import { useFieldSetChanges } from '@/components/farm/field-set-changes'
import { OptimizationRunElapsed } from '@/components/farm/OptimizationRunStatus'
import { OptimizationRunProgress } from '@/components/farm/OptimizationRunProgress'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { displayedOptimizationGap } from '@/lib/optimization-run'
import { KeyFigure, OverviewCard } from '@/components/farm/OverviewCard'
import { QuotaTradeFigures } from '@/components/farm/QuotaTradeFigures'
import { CatchmentYearStatusIndicator } from '@/components/farm/QuotaStatusIndicator'
import type { FarmInspectorMode } from '@/components/farm/types'
import { SimulationCreationStatus } from '@/components/farm/SimulationCreationStatus'
import { SimulationSummaryMissing } from '@/components/farm/SimulationSummaryMissing'
import { isSimulationReady } from '@/lib/simulation-creation'
import { Button } from '@/components/ui/button'
import { LoadError } from '@/components/ui/load-error'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { STANDARD_PROFILE_ID } from '@/lib/economics-profiles'
import {
  changedFieldIds,
  formatCompactDkk,
  formatWholeNumber,
  isFieldLocked,
  perHaFigure,
  resolveFarmQuota,
  simulationYears,
  summarizeCatchmentYearTotals,
  totalsPerHa,
  type FarmQuota,
  type FieldTotals,
} from '@/lib/field-domain'
import {
  db2IncludingQuotaTrades,
  describeQuotaTradePeriod,
  latestQuotaTrades,
  limitAfterTradesFor,
} from '@/lib/quota-trade-result'
import { comparisonAvailability } from '@/lib/simulation-comparison'
import {
  describeFieldChanges,
  describeNLoadDelta,
  formatCreatedAt,
  partialCatchmentQuotas,
  summarizeCatchmentYearStatuses,
  type KeyFigureDelta,
} from '@/lib/simulation-overview'

const DELTA_TONE_CLASS: Record<KeyFigureDelta['tone'], string> = {
  better: 'text-success-strong',
  worse: 'text-destructive',
  same: 'text-muted-foreground',
}

type DeltaNoteProps = {
  delta: KeyFigureDelta
}

const DeltaNote = ({ delta }: DeltaNoteProps) => (
  <span className={DELTA_TONE_CLASS[delta.tone]}>{delta.text}</span>
)

type CatchmentStatusListProps = {
  view: SimulationViewData
  // The latest run's kvotehandel: an opland that traded is over in a year
  // only above its kvote moved by the trade.
  quotaTrades: SimulationQuotaTrade[]
}

const CatchmentStatusList = ({
  view,
  quotaTrades,
}: CatchmentStatusListProps) => {
  const { catchmentLabel } = useCatchmentLabels()
  const totalsByYear = summarizeCatchmentYearTotals(view.fields, view.fieldYears, simulationYears(view))
  const partialQuotas = partialCatchmentQuotas(view.fields, true)
  const overKvote = summarizeCatchmentYearStatuses(totalsByYear, partialQuotas)
  const statuses = summarizeCatchmentYearStatuses(
    totalsByYear,
    partialQuotas,
    limitAfterTradesFor(quotaTrades),
  )
    .map((status) => ({
      status,
      label: catchmentLabel(status.catchmentId),
      coveredYears: (
        overKvote.find((own) => own.catchmentId === status.catchmentId)
          ?.overYears ?? []
      ).filter((year) => !status.overYears.includes(year)),
    }))
    .sort((left, right) => left.label.localeCompare(right.label, 'da-DK'))

  if (statuses.length === 0) return null

  return (
    <ul className="space-y-1.5">
      {statuses.map(({ status, label, coveredYears }) => {
        const trade = quotaTrades.find(
          (candidate) => candidate.catchmentId === status.catchmentId,
        )
        return (
          <li
            key={status.catchmentId}
            className="flex items-start justify-between gap-3 text-[13px]"
          >
            <span className="min-w-0">
              <span className="block truncate" title={label}>
                {label}
              </span>
              {trade ? (
                <span className="block text-xs text-pretty text-muted-foreground tabular-nums">
                  {describeQuotaTradePeriod(trade)}
                </span>
              ) : null}
            </span>
            <CatchmentYearStatusIndicator
              status={status}
              traded={trade !== undefined}
              coveredYears={trade ? coveredYears : []}
              className="mt-0.5 max-w-[45%] shrink-0"
            />
          </li>
        )
      })}
    </ul>
  )
}

type SimulationFiguresProps = {
  view: SimulationViewData
  simulation: Simulation
  run?: OptimizationRun
  totals: FieldTotals
  history: FarmQuota
}

const SimulationFigures = ({
  view,
  simulation,
  run,
  totals,
  history,
}: SimulationFiguresProps) => {
  const comparable =
    totals.uncalculatedCount === 0 && history.totals.calculatedCount > 0
  const nLoadPerHa = totalsPerHa(totals, 'nLoad')
  const historyNLoadPerHa = totalsPerHa(history.totals, 'nLoad')
  const profile = useEconomicsProfiles().appliedProfile(simulation)
  const gap = displayedOptimizationGap(simulation, run, view.savedResult)
  const quotaTrades = latestQuotaTrades(simulation, view.savedResult)
  const db2 = db2IncludingQuotaTrades(totals.db2, quotaTrades)
  const db2PerHa = totalsPerHa({ ...totals, db2 }, 'db2')

  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <KeyFigure
          label={
            quotaTrades.length > 0
              ? 'Dækningsbidrag pr. år inkl. kvotehandel'
              : 'Dækningsbidrag pr. år'
          }
          figure={perHaFigure(db2PerHa, 'db2', formatCompactDkk(db2))}
          note={gap}
        >
          {profile.id === STANDARD_PROFILE_ID ? null : (
            <EconomicsChip
              profile={profile}
              farmingSystem={simulation.fertiliser.farmingSystem}
              returnTo={{ kind: 'overview' }}
            />
          )}
        </KeyFigure>
        <KeyFigure
          label="Udledning pr. år"
          figure={perHaFigure(
            nLoadPerHa,
            'nLoad',
            `${formatWholeNumber(totals.nLoad)} kg N`,
          )}
          note={
            comparable && nLoadPerHa !== null && historyNLoadPerHa !== null ? (
              <DeltaNote
                delta={describeNLoadDelta(nLoadPerHa, historyNLoadPerHa)}
              />
            ) : undefined
          }
        />
      </div>
      <QuotaTradeFigures trades={quotaTrades} totals={totals} />
      <CatchmentStatusList view={view} quotaTrades={quotaTrades} />
    </>
  )
}

type NotCalculatedProps = {
  running: boolean
  onOpen: (mode: FarmInspectorMode) => void
}

const NotCalculated = ({ running, onOpen }: NotCalculatedProps) => (
  <div className="flex flex-1 flex-col gap-3 rounded-lg border border-dashed p-4">
    <p className="font-medium">
      {running ? 'Beregnes nu' : 'Ikke beregnet endnu'}
    </p>
    <p className="text-sm text-muted-foreground">
      {running
        ? 'Optimeringen kører, og tallene kommer, når den er færdig.'
        : 'Simuleringen har regler, men ingen tal endnu. Kør Optimér, eller sæt sædskifter selv på markerne, så regnes tallene med det samme.'}
    </p>
    {running ? null : (
      <div className="flex flex-wrap gap-2">
        <Button size="xs" onClick={() => onOpen('rules')}>
          Se regler og kør Optimér
        </Button>
        <Button size="xs" variant="outline" onClick={() => onOpen('values')}>
          Sæt sædskifter selv
        </Button>
      </div>
    )}
  </div>
)

type SimulationCardProps = {
  farmId: string
  simulation: Simulation
  liveFields: FieldRecord[]
  history: FarmQuota
  active: boolean
  copying: boolean
  deleting: boolean
  onOpen: (mode: FarmInspectorMode) => void
  onCopy: () => void
  onDelete: () => void
}

const summarizeSimulation = (
  fields: FieldRecord[],
  liveFields: FieldRecord[],
  fieldSet: string | null,
) => {
  const { totals } = resolveFarmQuota(fields, true)
  return {
    totals,
    changes: describeFieldChanges({
      fieldSet,
      changed: changedFieldIds(fields, liveFields).size,
      locked: fields.filter(isFieldLocked).length,
      uncalculated: totals.uncalculatedCount,
    }),
  }
}

export const SimulationCard = ({
  farmId,
  simulation,
  liveFields,
  history,
  active,
  copying,
  deleting,
  onOpen,
  onCopy,
  onDelete,
}: SimulationCardProps) => {
  const {
    data: fields,
    view,
    error,
    isValidating,
    mutate: retry,
    summaryMissing,
  } = useSimulationFields(farmId, simulation.id, isSimulationReady(simulation))
  const run = useOptimizationRun(simulation.id)
  const readOnly = useFarmReadOnly()
  const runningRun = run?.status === 'running' ? run : undefined
  const fieldSet = useFieldSetChanges(farmId, simulation, fields)
  const summary = fields
    ? summarizeSimulation(fields, liveFields, fieldSet)
    : undefined
  const calculated = summary !== undefined && summary.totals.calculatedCount > 0
  const canCompare =
    fields !== undefined && comparisonAvailability(fields).kind === 'ready'

  return (
    <OverviewCard
      title={simulation.name}
      subtitle={
        runningRun ? (
          <span className="inline-flex items-center gap-1.5 text-primary tabular-nums">
            <Spinner />
            <OptimizationRunElapsed run={runningRun} />
          </span>
        ) : (
          formatCreatedAt(simulation.createdAt)
        )
      }
      active={active}
      meta={summary && (calculated || fieldSet) ? summary.changes : undefined}
      actions={
        <>
          {run && (
            <Dialog key={run.id}>
              {runningRun && (
                <DialogTrigger asChild>
                  <Button size="xs" variant="outline">Vis kørsel</Button>
                </DialogTrigger>
              )}
              <DialogContent aria-describedby={undefined}>
                <DialogTitle>Optimering af {simulation.name}</DialogTitle>
                <OptimizationRunProgress run={run} />
              </DialogContent>
            </Dialog>
          )}
          <Button
            size="xs"
            aria-label={`Åbn ${simulation.name}`}
            onClick={() => onOpen('values')}
          >
            Åbn
          </Button>
          {canCompare ? (
            <Button size="xs" variant="outline" asChild>
              <Link
                to={`/farms/${farmId}/simulations/compare?ids=${encodeURIComponent(simulation.id)}`}
                aria-label={`Sammenlign ${simulation.name}`}
              >
                Sammenlign
              </Link>
            </Button>
          ) : null}
          {readOnly ? null : (
            <>
              <Button
                size="xs"
                variant="outline"
                aria-label={`Kopier ${simulation.name}`}
                loading={copying}
                disabled={deleting || !isSimulationReady(simulation)}
                onClick={onCopy}
              >
                {copying ? null : <Copy aria-hidden="true" />}
                Kopier
              </Button>
              <Button
                size="xs"
                variant="outline"
                className="text-destructive hover:text-destructive"
                aria-label={`Slet ${simulation.name}`}
                loading={deleting}
                disabled={copying}
                onClick={onDelete}
              >
                {deleting ? null : <Trash2 aria-hidden="true" />}
                Slet
              </Button>
            </>
          )}
        </>
      }
    >
      {!isSimulationReady(simulation) ? (
        <SimulationCreationStatus farmId={farmId} simulation={simulation} />
      ) : summaryMissing ? (
        <SimulationSummaryMissing />
      ) : summary && view ? (
        calculated ? (
          <SimulationFigures
            view={view}
            simulation={simulation}
            run={run}
            totals={summary.totals}
            history={history}
          />
        ) : (
          <NotCalculated running={runningRun !== undefined} onOpen={onOpen} />
        )
      ) : error ? (
        <LoadError
          message="Kunne ikke hente tallene."
          onRetry={() => void retry()}
          retrying={isValidating}
        />
      ) : (
        <div className="space-y-3" aria-busy="true">
          <span className="sr-only">Henter simuleringens tal.</span>
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-5 w-4/5" />
        </div>
      )}
    </OverviewCard>
  )
}
