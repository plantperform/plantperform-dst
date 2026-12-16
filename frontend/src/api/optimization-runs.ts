import { createContext, useContext } from 'react'

import type {
  FieldRecord,
  OptimizationProgress,
  OptimizeSimulationInput,
  OptimizeSimulationResponse,
  Simulation,
  YearlyOptimizeSimulationInput,
} from '@/api/types'
import type { CropAreaViolation } from '@/lib/crop-area-limits'
import type { OptimizationQuotaError } from '@/lib/optimization-quota-error'
import type {
  OptimizationChanges,
  OptimizationKind,
} from '@/lib/optimization-run'
import {
  optimizeSimulationInput,
  yearlyOptimizeSimulationInput,
} from '@/api/optimization-input'

export type OptimizationRunRequest =
  | { kind: 'optimize'; input: OptimizeSimulationInput }
  | { kind: 'yearly'; input: YearlyOptimizeSimulationInput }

type OptimizationRunBase = OptimizationRunRequest & {
  id: string
  farmId: string
  simulationId: string
  startedAt: number
}

export type OptimizationRun = OptimizationRunBase &
  (
    | {
        status: 'running'
        phase: 'submitting' | 'queued' | 'in_progress'
        progress?: OptimizationProgress | null
        stopRequested?: boolean
      }
    | { status: 'stopped' }
    | { status: 'outdated' }
    | {
        status: 'failed' | 'infeasible'
        error: string
        errorCode?: string
        quotaError?: OptimizationQuotaError
        cropAreaViolations: CropAreaViolation[]
      }
    | {
        status: 'succeeded'
        finishedAt: number
        response: OptimizeSimulationResponse
        changes: OptimizationChanges
        refreshing: boolean
      }
  )

export type StartOptimizationRun = (
  request: OptimizationRunRequest & {
    farmId: string
    simulationId: string
    // The simulation's fields before the run, to describe what changed.
    fieldsBefore: FieldRecord[]
  },
) => string | null

export type OptimizationRunsContextValue = {
  runs: ReadonlyMap<string, OptimizationRun>
  staleSince: ReadonlyMap<string, number>
  // Returns the run id, or null when the simulation already has a run going.
  startRun: StartOptimizationRun
  stopRun: (run: OptimizationRun) => Promise<void>
  dismissRun: (simulationId: string) => void
  markStale: (simulationId: string) => void
  syncSimulations: (simulations: Simulation[]) => void
}

export const OptimizationRunsContext =
  createContext<OptimizationRunsContextValue | null>(null)

export const useOptimizationRunsContext = () => {
  const context = useContext(OptimizationRunsContext)
  if (!context) {
    throw new Error(
      'Optimization runs must be used inside OptimizationRunsProvider',
    )
  }
  return context
}

// The latest run of the simulation, whichever kind it was.
export const useOptimizationRun = (simulationId?: string) => {
  const { runs } = useOptimizationRunsContext()
  return simulationId ? runs.get(simulationId) : undefined
}

export const useOptimizationStale = (simulationId?: string) => {
  const { staleSince } = useOptimizationRunsContext()
  return simulationId !== undefined && staleSince.has(simulationId)
}

export const useOptimizationRunActions = () => {
  const { startRun, stopRun, dismissRun, markStale } = useOptimizationRunsContext()
  return { startRun, stopRun, dismissRun, markStale }
}

export const defaultOptimizationRequest = (
  kind: OptimizationKind | undefined,
): OptimizationRunRequest =>
  kind === 'yearly'
    ? { kind: 'yearly', input: {} }
    : { kind: 'optimize', input: {} }

export const useStartDefaultOptimization = () => {
  const { startRun } = useOptimizationRunActions()
  return (
    farmId: string,
    simulationId: string,
    fieldsBefore: FieldRecord[],
    kind: OptimizationKind | undefined,
  ) =>
    startRun({
      ...defaultOptimizationRequest(kind),
      farmId,
      simulationId,
      fieldsBefore,
    })
}

// The request that started a run, to start it again after a failure.
export const optimizationRunRequest = (
  run: OptimizationRun,
): OptimizationRunRequest =>
  run.kind === 'optimize'
    ? { kind: 'optimize', input: optimizeSimulationInput(run.input) }
    : { kind: 'yearly', input: yearlyOptimizeSimulationInput(run.input) }
