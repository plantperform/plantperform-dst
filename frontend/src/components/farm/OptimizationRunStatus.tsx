import {
  useOptimizationStale,
  useStartDefaultOptimization,
  type OptimizationRun,
} from '@/api/optimization-runs'
import type { FieldRecord, RotationOptionsError } from '@/api/types'
import { useFarmReadOnly } from '@/components/farm/farm-access-context'
import { OwnRotationOptionsWarning } from '@/components/farm/OwnRotationOptionsWarning'
import { useOptimizationRunRetry } from '@/components/farm/optimization-run-retry'
import { Button } from '@/components/ui/button'
import { LoadError } from '@/components/ui/load-error'
import { Spinner } from '@/components/ui/spinner'
import { StopOptimizationButton } from '@/components/farm/StopOptimizationButton'
import { useElapsed } from '@/hooks/use-elapsed'
import { formatFieldCount, isFieldCalculated } from '@/lib/field-domain'
import {
  formatElapsed,
  infeasibleRunHeading,
  optimizationProgressLabel,
  STOPPED_WITHOUT_PLAN,
  optimizationRunName,
  type OptimizationKind,
} from '@/lib/optimization-run'
import { cn } from '@/lib/utils'

type RunProps = {
  run: OptimizationRun
}

const RUN_PHASE_LABELS = {
  submitting: 'starter',
  queued: 'venter i kø',
  in_progress: 'kører',
} as const

// "Optimering (loft hvert år) · 0:12", ticking while the run is going.
export const OptimizationRunElapsed = ({ run }: RunProps) => {
  const elapsed = useElapsed(run.startedAt, run.status === 'running')
  return `${optimizationRunName(run.kind)} · ${formatElapsed(elapsed)}`
}

type OptimizationBannerProps = {
  farmId: string
  simulationId: string
  optimizationKind: OptimizationKind | undefined
  run: OptimizationRun | undefined
  fields: FieldRecord[] | undefined
  onOpenRules?: () => void
  rotationOptionsError: RotationOptionsError | null | undefined
  className?: string
}

// Tells the reader that the figures below are about to change, that the run
// that should have changed them failed, or that a run is still missing.
export const OptimizationBanner = ({
  farmId,
  simulationId,
  optimizationKind,
  run,
  fields,
  rotationOptionsError,
  onOpenRules,
  className,
}: OptimizationBannerProps) => {
  const { retry, dismiss } = useOptimizationRunRetry(run, fields)
  const startDefaultRun = useStartDefaultOptimization()
  const readOnly = useFarmReadOnly()
  const stale = useOptimizationStale(simulationId) || run?.status === 'outdated'
  const uncalculatedCount =
    fields?.filter((field) => !isFieldCalculated(field, true)).length ?? 0

  if (run?.status === 'running') {
    return (
      <div
        role="status"
        className={cn(
          'flex w-full items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-sm',
          className,
        )}
      >
        <Spinner className="text-primary" />
        <p className="min-w-0 flex-1">
          <span className="font-medium tabular-nums">
            <OptimizationRunElapsed run={run} />
          </span>
          <span className="text-muted-foreground">
            {' '}
            {run.stopRequested ? 'stopper' : RUN_PHASE_LABELS[run.phase]}.{' '}
            {run.phase === 'in_progress' && `${optimizationProgressLabel(run.progress)} `}
            {fields && uncalculatedCount === fields.length
              ? 'Tallene nedenfor kommer, når kørslen er færdig.'
              : 'Tallene nedenfor er fra før kørslen.'}
          </span>
        </p>
        <StopOptimizationButton key={run.id} run={run} />
      </div>
    )
  }

  if (run?.status === 'stopped') {
    return (
      <div role="status" className="flex items-center gap-2 text-sm">
        <p>{STOPPED_WITHOUT_PLAN}</p>
        {!readOnly && fields && <Button size="xs" variant="outline" onClick={retry}>Kør igen</Button>}
      </div>
    )
  }

  if (run?.status === 'infeasible') {
    return (
      <div
        role="status"
        className={cn(
          'flex w-full flex-wrap items-center gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm',
          className,
        )}
      >
        <div className="min-w-0 flex-1">
          <p className="font-medium">{infeasibleRunHeading(run.errorCode)}</p>
          <p className="whitespace-pre-wrap">{run.error}</p>
        </div>
        {onOpenRules && (
          <Button size="xs" variant="outline" onClick={onOpenRules}>
            Åbn regler
          </Button>
        )}
      </div>
    )
  }

  if (run?.status === 'failed') {
    return (
      <LoadError
        className={cn('w-full whitespace-pre-wrap', className)}
        message={`${optimizationRunName(run.kind)} fejlede: ${run.error}`}
        onRetry={readOnly ? undefined : retry}
        onDismiss={dismiss}
      />
    )
  }

  if (rotationOptionsError) {
    return (
      <OwnRotationOptionsWarning farmId={farmId} error={rotationOptionsError} />
    )
  }

  if (!fields || (uncalculatedCount === 0 && !stale)) return null

  return (
    <div
      role="status"
      className={cn(
        'flex w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm',
        className,
      )}
    >
      <p className="min-w-0 flex-1">
        {uncalculatedCount > 0
          ? `${formatFieldCount(uncalculatedCount)} er ikke beregnet.`
          : 'Simuleringen er ændret siden sidste kørsel. Resultatet er forældet.'}
      </p>
      {readOnly ? null : (
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            startDefaultRun(farmId, simulationId, fields, optimizationKind)
          }
        >
          Kør Optimér
        </Button>
      )}
    </div>
  )
}
