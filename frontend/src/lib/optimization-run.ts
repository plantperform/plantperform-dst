import type { OptimizationRun } from '@/api/optimization-runs'
import type {
  FieldRecord,
  OptimizationProgress,
  OptimizeSimulationResponse,
  SavedResultView,
  Simulation,
} from '@/api/types'
import {
  computeFieldTotals,
  formatWholeNumber,
  rotationsEqual,
  type FieldTotals,
} from '@/lib/field-domain'

export type OptimizationKind = 'optimize' | 'yearly'

// The two kinds differ in how the udledningskvote applies: to the average of
// the simulation's years, or as a ceiling in each calendar year.
export const OPTIMIZATION_KIND_LABELS: Record<OptimizationKind, string> = {
  optimize: 'Gennemsnit for perioden',
  yearly: 'Loft hvert år',
}

export const PERIOD_AVERAGE_OFFERED = false

// "Optimering (loft hvert år)", so a run's status names the type it was
// started with.
export const optimizationRunName = (kind: OptimizationKind) =>
  `Optimering (${OPTIMIZATION_KIND_LABELS[kind].toLowerCase()})`

const gapFormatter = new Intl.NumberFormat('da-DK', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  roundingMode: 'ceil',
})
const formatGap = (gapPct: number) => `${gapFormatter.format(gapPct)} %`

export const optimizationProgressLabel = (progress?: OptimizationProgress | null) => {
  if (!progress) return 'Søger efter første løsning…'
  const best = `Bedste netto-DB2 hidtil: ${formatWholeNumber(progress.netDb2DkkPerYear)} kr./år.`
  if (progress.optimalityGapPct == null) return best
  return `${best} Afstand til den øvre grænse: højst ${formatGap(progress.optimalityGapPct)}.`
}

export const optimizationStatusLabel = ({
  status,
  optimalityGapPct,
  gapLimitPct = 0.3, // Results from older workers used a fixed 0.3% tolerance.
  stoppedEarly,
}: Pick<OptimizeSimulationResponse, 'status' | 'optimalityGapPct' | 'gapLimitPct' | 'stoppedEarly'>, format: 'full' | 'compact' = 'full') => {
  const withinTolerance = !stoppedEarly && optimalityGapPct != null && optimalityGapPct <= gapLimitPct
  if (format === 'compact') {
    if (withinTolerance) return 'Optimal løsning'
    const gap = optimalityGapPct == null
      ? 'Afstand til optimum ukendt'
      : `Højst ${formatGap(optimalityGapPct)} fra optimum`
    return stoppedEarly ? `Stoppet tidligt · ${gap}` : gap
  }
  const reason = stoppedEarly
    ? 'Stoppet tidligt – bedste fundne løsning er gemt. '
    : status === 'FEASIBLE' ? 'Tidsgrænsen blev nået. ' : ''
  if (optimalityGapPct == null) return `${reason}Afstand til optimum ukendt`
  if (withinTolerance) return `${reason}Optimal løsning`
  return `${reason}Afstand til den øvre grænse for DB2 er højst ${formatGap(optimalityGapPct)}`
}

export const displayedOptimizationResponse = (
  simulation: Simulation,
  saved?: SavedResultView | null,
) => {
  if (!saved || saved.resultRevision !== simulation.revision || simulation.result.resultOutdated || simulation.result.status === 'outdated') {
    return null
  }
  return saved.runId === (simulation.result.savedRunId ?? simulation.result.runId) ? saved.response : null
}

export const displayedOptimizationGap = (
  simulation: Simulation,
  run: OptimizationRun | undefined,
  saved?: SavedResultView | null,
  format: 'full' | 'compact' = 'full',
) => {
  if (run?.status === 'running') {
    const gap = run.phase === 'in_progress' ? run.progress?.optimalityGapPct : null
    return gap == null ? null : `Igangværende optimering: højst ${formatGap(gap)} fra optimum`
  }
  // The simulation summary can arrive before the first live run poll.
  if (
    simulation.result.runId !== run?.id &&
    (simulation.result.status === 'queued' || simulation.result.status === 'in_progress')
  ) return null
  const response = displayedOptimizationResponse(simulation, saved)
  return response && optimizationStatusLabel(response, format)
}

export const STOPPED_WITHOUT_PLAN = 'Optimeringen blev stoppet, før der blev fundet en ny løsning.'

export const infeasibleRunHeading = (errorCode?: string) =>
  errorCode === 'NO_SOLUTION_WITHIN_TIME_LIMIT' ? 'Ingen løsning fundet' : 'Ingen mulig løsning'

export type OptimizationChanges = {
  // Fields whose sædskifte or its placement in the years changed, as returned
  // by the run.
  changedFields: FieldRecord[]
  totalsBefore: FieldTotals
  totalsAfter: FieldTotals
}

export const summarizeOptimizationChanges = (
  before: FieldRecord[],
  after: FieldRecord[],
): OptimizationChanges => {
  const beforeById = new Map(before.map((field) => [field.id, field]))
  const changedFields = after.filter((field) => {
    const previous = beforeById.get(field.id)
    return (
      !previous ||
      previous.rotationId !== field.rotationId ||
      !rotationsEqual(previous.cropRotation, field.cropRotation)
    )
  })
  return {
    changedFields,
    totalsBefore: computeFieldTotals(before, true),
    totalsAfter: computeFieldTotals(after, true),
  }
}

// "0:07", "1:32" — minutes are not padded, seconds are.
export const formatElapsed = (milliseconds: number) => {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

// "Mark 1, Mark 4 og 2 andre"
export const formatFieldNameList = (names: string[], shown = 3) => {
  if (names.length <= shown) {
    return names.length <= 1
      ? (names[0] ?? '')
      : `${names.slice(0, -1).join(', ')} og ${names[names.length - 1]}`
  }
  const rest = names.length - shown
  return `${names.slice(0, shown).join(', ')} og ${rest} ${rest === 1 ? 'anden' : 'andre'}`
}
