import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { mutate } from 'swr'

import { ApiError, fetcher } from '@/api/client'
import {
  isSimulationsFieldsKey,
  isSimulationResultsKey,
  fetchSimulationView,
  simulationsKey,
} from '@/api/hooks'
import {
  runSimulationOptimization,
  runYearlySimulationOptimization,
  stopSimulationOptimization,
  updateSimulation,
} from '@/api/mutations'
import {
  OptimizationRunsContext,
  type OptimizationRun,
  type StartOptimizationRun,
} from '@/api/optimization-runs'
import {
  canPollResults,
  ResultRequests,
  shouldAcceptResult,
  watchResultPolling,
} from '@/api/result-tracking'
import type {
  Simulation,
  SimulationResult,
} from '@/api/types'
import { useCatchmentLabels } from '@/components/farm/catchment-options'
import { cropAreaViolationsFromDetail } from '@/lib/crop-area-limits'
import { describeQuotaError, quotaErrorFromDetail } from '@/lib/optimization-quota-error'
import {
  PERIOD_AVERAGE_OFFERED,
  summarizeOptimizationChanges,
} from '@/lib/optimization-run'
import { rotationErrorMessage } from '@/lib/own-rotations'

const resultKey = (farmId: string, simulationId: string) =>
  `/farms/${encodeURIComponent(farmId)}/simulations/${encodeURIComponent(simulationId)}/result`

export const OptimizationRunsProvider = ({
  children,
}: {
  children: ReactNode
}) => {
  const [runs, setRuns] = useState<ReadonlyMap<string, OptimizationRun>>(
    () => new Map(),
  )
  const [staleSince, setStaleSince] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  )
  const runsRef = useRef(runs)
  const acknowledged = useRef(new Set<string>())
  const requests = useRef(new ResultRequests())
  const simulationsRef = useRef(new Map<string, Simulation>())

  const putRun = useCallback((run: OptimizationRun) => {
    const next = new Map(runsRef.current)
    next.set(run.simulationId, run)
    runsRef.current = next
    setRuns(next)
  }, [])

  const markStale = useCallback((simulationId: string) => {
    setStaleSince((old) =>
      old.has(simulationId) ? old : new Map(old).set(simulationId, Date.now()),
    )
  }, [])

  const acceptResult = useCallback(
    async (
      farmId: string,
      simulationId: string,
      result: SimulationResult,
      expectedId?: string,
    ) => {
      const current = runsRef.current.get(simulationId)
      if (!shouldAcceptResult(current, result, expectedId)) return
      if (result.status === 'outdated') markStale(simulationId)
      if (
        !result.runId ||
        !result.kind ||
        acknowledged.current.has(`${result.runId}:${result.status}`)
      )
        return
      const base = {
        farmId,
        simulationId,
        id: result.runId,
        kind: result.kind,
        input: result.parameters,
        startedAt:
          current?.id === result.runId
            ? current.startedAt
            : Date.parse(
                result.queuedAt ?? result.startedAt ?? new Date().toISOString(),
              ),
      }
      if (result.status === 'queued' || result.status === 'in_progress') {
        putRun({
          ...base,
          status: 'running',
          phase: result.status,
          progress: result.progress,
          stopRequested: result.stopRequested,
        })
      } else if (result.status === 'stopped') {
        if (current?.id === result.runId && current.status === 'stopped') return
        putRun({ ...base, status: 'stopped' })
        void mutate(simulationsKey(farmId))
      } else if (result.status === 'outdated') {
        putRun({ ...base, status: 'outdated' })
      } else if (result.status === 'failed' || result.status === 'infeasible') {
        putRun({
          ...base,
          status: result.status,
          errorCode: result.error?.code,
          quotaError: quotaErrorFromDetail(result.error?.detail),
          error:
            result.error?.message ??
            (result.status === 'infeasible' ? 'Ingen løsning fundet.' : 'Optimeringen fejlede.'),
          cropAreaViolations: cropAreaViolationsFromDetail(
            result.error?.detail,
          ),
        })
      } else if (result.status === 'completed' && result.response) {
        if (current?.id === result.runId && current.status === 'succeeded')
          return
        const response = result.response
        const succeeded: Extract<OptimizationRun, { status: 'succeeded' }> = {
          ...base,
          status: 'succeeded',
          response,
          finishedAt: Date.parse(result.finishedAt ?? new Date().toISOString()),
          changes: summarizeOptimizationChanges(
            result.fieldsBefore.length ? result.fieldsBefore : response.fields,
            response.fields,
          ),
          refreshing: true,
        }
        putRun(succeeded)
        setStaleSince((old) => {
          const next = new Map(old)
          next.delete(simulationId)
          return next
        })
        await Promise.allSettled([
          mutate((key) => isSimulationsFieldsKey(key, farmId) || isSimulationResultsKey(key, farmId)),
          mutate(simulationsKey(farmId)),
        ])
        if (
          runsRef.current.get(simulationId)?.id === succeeded.id &&
          runsRef.current.get(simulationId)?.status === 'succeeded'
        ) {
          putRun({ ...succeeded, refreshing: false })
        }
      }
    },
    [putRun, markStale],
  )

  const refreshResult = useCallback(
    async (
      farmId: string,
      simulationId: string,
      expectedId?: string,
      force = false,
    ) => {
      const ticket = requests.current.begin(simulationId, force)
      if (ticket === undefined) return
      const refresh = async () => {
        let result = await fetcher<SimulationResult>(
          `${resultKey(farmId, simulationId)}?include_output=false`,
        )
        const current = runsRef.current.get(simulationId)
        if (
          result.status === 'completed' &&
          !(current?.id === result.runId && current.status === 'succeeded')
        ) {
          if (!requests.current.current(simulationId, ticket)) return
          const view = await fetchSimulationView(farmId, simulationId)
          const saved = view.data?.savedResult
          if (saved?.runId === result.runId) {
            result = { ...result, response: saved.response, fieldsBefore: saved.fieldsBefore,
                       selectedCandidates: {} }
          }
        }
        if (requests.current.current(simulationId, ticket))
          await acceptResult(farmId, simulationId, result, expectedId)
      }
      try {
        await refresh()
      } catch {
        // Poll failures leave persisted execution state intact and are retried.
      }
      requests.current.finish(simulationId, ticket)
    },
    [acceptResult],
  )

  const stopRun = useCallback(async (run: OptimizationRun) => {
    const result = await stopSimulationOptimization(run.farmId, run.simulationId, run.id)
    const current = runsRef.current.get(run.simulationId)
    if (current?.id !== run.id || current.status !== 'running') return
    requests.current.invalidate(run.simulationId)
    if (result.status === 'completed') {
      await refreshResult(run.farmId, run.simulationId, run.id)
    } else {
      await acceptResult(run.farmId, run.simulationId, result, run.id)
    }
  }, [acceptResult, refreshResult])

  const startRun = useCallback<StartOptimizationRun>(
    (requested) => {
      const periodAverageHidden =
        !PERIOD_AVERAGE_OFFERED && requested.kind === 'optimize'
      const request = periodAverageHidden
        ? { ...requested, kind: 'yearly' as const, input: {} }
        : requested
      if (runsRef.current.get(request.simulationId)?.status === 'running')
        return null
      const id = crypto.randomUUID()
      requests.current.invalidate(request.simulationId)
      const version = requests.current.version(request.simulationId)
      const running: OptimizationRun = {
        ...request,
        id,
        status: 'running',
        phase: 'submitting',
        startedAt: Date.now(),
      }
      putRun(running)
      void (async () => {
        const submit = async () => {
          // Use the revision the user has seen. The backend rejects concurrent edits.
          const seen =
            simulationsRef.current.get(request.simulationId) ??
            (await fetcher<Simulation>(
              `/farms/${request.farmId}/simulations/${request.simulationId}`,
            ))
          const simulation =
            periodAverageHidden && seen.optimizationSettings?.kind === 'optimize'
              ? await updateSimulation(request.farmId, request.simulationId, {
                  optimizationSettings: seen.optimizationSettings,
                  expectedRevision: seen.revision,
                })
              : seen
          const input = {
            ...request.input,
            runId: id,
            expectedRevision: request.input.expectedRevision ?? simulation.revision,
          }
          const result =
            request.kind === 'optimize'
              ? await runSimulationOptimization(
                  request.farmId,
                  request.simulationId,
                  input,
                )
              : await runYearlySimulationOptimization(
                  request.farmId,
                  request.simulationId,
                  input,
                )
          if (requests.current.version(request.simulationId) === version)
            await acceptResult(request.farmId, request.simulationId, result, id)
        }
        const recover = async () => {
          const result = await fetcher<SimulationResult>(
            `${resultKey(request.farmId, request.simulationId)}?include_output=false`,
          )
          if (requests.current.version(request.simulationId) !== version)
            return true
          if (
            result.runId &&
            (result.status === 'queued' ||
              result.status === 'in_progress' ||
              result.runId === id)
          ) {
            await acceptResult(request.farmId, request.simulationId, result)
            return true
          }
          return false
        }
        try {
          await submit()
        } catch (error) {
          if (
            runsRef.current.get(request.simulationId)?.id !== id ||
            requests.current.version(request.simulationId) !== version
          )
            return
          // Resolve an ambiguous POST, or restore the active run of another member.
          try {
            if (await recover()) return
          } catch {
            /* Keep the submission error visible. */
          }
          if (requests.current.version(request.simulationId) !== version) return
          putRun({
            ...running,
            status: 'failed',
            error: rotationErrorMessage(
              error,
              'Kunne ikke starte optimeringen.',
            ),
            cropAreaViolations:
              error instanceof ApiError
                ? cropAreaViolationsFromDetail(error.detail)
                : [],
          })
          void mutate(simulationsKey(request.farmId))
        }
      })()
      return id
    },
    [putRun, acceptResult],
  )

  const syncSimulations = useCallback(
    (simulations: Simulation[]) => {
      for (const simulation of simulations) {
        const summary = simulation.result
        const current = runsRef.current.get(simulation.id)
        if (
          summary.status === 'completed' &&
          !current &&
          !simulationsRef.current.has(simulation.id)
        )
          acknowledged.current.add(`${summary.runId}:completed`)
        simulationsRef.current.set(simulation.id, simulation)
        if (summary.status === 'outdated') markStale(simulation.id)
        if (
          !summary.runId ||
          acknowledged.current.has(`${summary.runId}:${summary.status}`) ||
          (current?.status === 'running' && current.phase === 'submitting')
        )
          continue
        const status =
          current?.status === 'succeeded'
            ? 'completed'
            : current?.status === 'running'
              ? current.phase
              : current?.status
        if (current?.id !== summary.runId || status !== summary.status) {
          void refreshResult(simulation.farmId, simulation.id)
        }
      }
    },
    [refreshResult, markStale],
  )

  useEffect(() => {
    const trackedSimulations = simulationsRef.current
    const trackedRequests = requests.current
    const poll = (all = false) => {
      if (!canPollResults(document.hidden, navigator.onLine)) return
      for (const run of runsRef.current.values()) {
        if (run.status === 'running' && run.phase === 'submitting') continue
        if (all || run.status === 'running')
          void refreshResult(
            run.farmId,
            run.simulationId,
            all ? undefined : run.id,
          )
      }
    }
    const changed = (event: Event) => {
      const { farmId, simulationId } = (
        event as CustomEvent<{ farmId: string; simulationId: string }>
      ).detail
      requests.current.invalidate(simulationId)
      simulationsRef.current.delete(simulationId)
      markStale(simulationId)
      const current = runsRef.current.get(simulationId)
      if (current) putRun({ ...current, status: 'outdated' })
      void mutate(simulationsKey(farmId))
      void refreshResult(farmId, simulationId, undefined, true)
    }
    const deleted = (event: Event) => {
      const { simulationId } = (event as CustomEvent<{ simulationId: string }>)
        .detail
      requests.current.invalidate(simulationId)
      simulationsRef.current.delete(simulationId)
      const next = new Map(runsRef.current)
      next.delete(simulationId)
      runsRef.current = next
      setRuns(next)
      setStaleSince((old) => {
        const next = new Map(old)
        next.delete(simulationId)
        return next
      })
    }
    const stopPolling = watchResultPolling(poll, {
      window,
      document,
      navigator,
    })
    window.addEventListener('simulation:changed', changed)
    window.addEventListener('simulation:deleted', deleted)
    return () => {
      stopPolling()
      for (const simulation of trackedSimulations.values())
        trackedRequests.invalidate(simulation.id)
      window.removeEventListener('simulation:changed', changed)
      window.removeEventListener('simulation:deleted', deleted)
    }
  }, [refreshResult, markStale, putRun])

  const dismissRun = useCallback((simulationId: string) => {
    const current = runsRef.current.get(simulationId)
    if (current?.status === 'running') return
    if (current)
      acknowledged.current.add(
        `${current.id}:${current.status === 'succeeded' ? 'completed' : current.status}`,
      )
    requests.current.invalidate(simulationId)
    const next = new Map(runsRef.current)
    next.delete(simulationId)
    runsRef.current = next
    setRuns(next)
  }, [])
  // Resolve labels at render time: names may arrive after the final poll.
  const quotaFailures = useMemo(
    () => Array.from(runs.values()).flatMap((run) =>
      (run.status === 'failed' || run.status === 'infeasible') && run.quotaError
        ? [{ run, detail: run.quotaError }]
        : [],
    ),
    [runs],
  )
  const { catchmentLabel } = useCatchmentLabels(quotaFailures.length > 0)
  const displayRuns = useMemo(() => {
    if (quotaFailures.length === 0) return runs
    const labeledRuns = new Map(runs)
    for (const { run, detail } of quotaFailures) {
      labeledRuns.set(run.simulationId, {
        ...run,
        error: describeQuotaError(detail, catchmentLabel),
      })
    }
    return labeledRuns
  }, [runs, quotaFailures, catchmentLabel])
  const value = useMemo(
    () => ({
      runs: displayRuns,
      staleSince,
      startRun,
      stopRun,
      dismissRun,
      markStale,
      syncSimulations,
    }),
    [displayRuns, staleSince, startRun, stopRun, dismissRun, markStale, syncSimulations],
  )
  return (
    <OptimizationRunsContext.Provider value={value}>
      {children}
    </OptimizationRunsContext.Provider>
  )
}
