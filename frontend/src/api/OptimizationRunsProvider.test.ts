// @vitest-environment jsdom

import { act, createContext, createElement, useContext, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  runSimulationOptimization,
  runYearlySimulationOptimization,
  stopSimulationOptimization,
  updateSimulation,
} from '@/api/mutations'
import { OptimizationRunsProvider } from '@/api/OptimizationRunsProvider'
import { useOptimizationRun, useOptimizationRunsContext } from '@/api/optimization-runs'
import type { Simulation, SimulationResult } from '@/api/types'
import { fromWire } from '@/api/wire'
import { OptimizationBanner } from '@/components/farm/OptimizationRunStatus'
import {
  DEFAULT_OPTIMIZATION_SETTINGS,
  DEFAULT_SIMULATION_CONSTRAINTS,
} from '@/lib/simulation-settings'

const offer = vi.hoisted(() => ({ periodAverage: true }))
vi.mock('@/lib/optimization-run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/optimization-run')>()),
  get PERIOD_AVERAGE_OFFERED() {
    return offer.periodAverage
  },
}))
const api = vi.hoisted(() => ({ fetcher: vi.fn(), view: vi.fn() }))
const CatchmentNames = createContext<Record<number, string | null>>({})
vi.mock('@/api/client', () => ({ fetcher: api.fetcher, ApiError: class extends Error {} }))
vi.mock('@/api/hooks', () => ({
  useCatchmentNames: () => ({ data: useContext(CatchmentNames) }),
  fetchSimulationView: api.view,
  simulationsKey: () => '/simulations',
  isSimulationsFieldsKey: () => false,
  isSimulationResultsKey: () => false,
}))
vi.mock('@/api/mutations', () => ({
  runSimulationOptimization: vi.fn(),
  runYearlySimulationOptimization: vi.fn(),
  stopSimulationOptimization: vi.fn(),
  updateSimulation: vi.fn(),
}))
vi.mock('swr', () => ({ mutate: vi.fn().mockResolvedValue(undefined) }))

const active = {
  status: 'in_progress', runId: 'run', kind: 'optimize', parameters: {},
  queuedAt: '2026-10-21T08:42:16Z', fieldsBefore: [], response: null,
} as unknown as SimulationResult
const simulation: Simulation = {
  id: 'sim', farmId: 'farm', result: active,
  revision: 0, name: 'Simulation', createdAt: '2026-10-21',
  constraints: DEFAULT_SIMULATION_CONSTRAINTS,
  rotationVariants: ['1'], nNormPercentages: ['100'],
  fertiliser: { farmingSystem: 'Konventionel', orgMineralN: 0,
    mineralSharePct: 100, onlyOrganic: false, nContentKgPerTon: 6,
    organicNCeiling: 107 },
  catchCropSowingDate: '20/8', catchCropDailyBasis: false, maizeHarvestDate: '29/9',
  precisionFarming: false, earlySowing: false, intermediateCrop: false, catchCrop: false,
}

const Probe = () => {
  const { syncSimulations } = useOptimizationRunsContext()
  useEffect(() => syncSimulations([simulation]), [syncSimulations])
  const run = useOptimizationRun('sim')
  return createElement('p', null, run?.status,
    run?.status === 'failed' ? `: ${run.error}` : '')
}

let root: Root
let container: HTMLDivElement
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.useRealTimers()
  offer.periodAverage = true
})

const startSavedPeriodAverageRun = async () => {
  const saved: Simulation = {
    ...simulation,
    result: { ...active, runId: null },
    revision: 3,
    optimizationSettings: { ...DEFAULT_OPTIMIZATION_SETTINGS, kind: 'optimize' },
  }
  vi.mocked(updateSimulation).mockResolvedValue({ ...saved, revision: 4 })
  vi.mocked(runSimulationOptimization).mockReturnValue(new Promise(() => {}))
  vi.mocked(runYearlySimulationOptimization).mockReturnValue(new Promise(() => {}))
  const Starter = () => {
    const { syncSimulations, startRun } = useOptimizationRunsContext()
    useEffect(() => {
      syncSimulations([saved])
      startRun({ kind: 'optimize', input: {}, farmId: 'farm', simulationId: 'sim', fieldsBefore: [] })
    }, [syncSimulations, startRun])
    return createElement('p', null, useOptimizationRun('sim')?.kind)
  }
  await act(async () => {
    root.render(createElement(OptimizationRunsProvider, { children: createElement(Starter) }))
    await vi.advanceTimersByTimeAsync(0)
  })
  return saved
}

it('saves Gennemsnit for perioden as Loft hvert år before running while it is hidden', async () => {
  offer.periodAverage = false
  const saved = await startSavedPeriodAverageRun()
  expect(updateSimulation).toHaveBeenCalledWith('farm', 'sim', {
    optimizationSettings: saved.optimizationSettings,
    expectedRevision: 3,
  })
  expect(runYearlySimulationOptimization).toHaveBeenCalledWith(
    'farm', 'sim', expect.objectContaining({ expectedRevision: 4 }),
  )
  expect(runSimulationOptimization).not.toHaveBeenCalled()
  expect(container.textContent).toBe('yearly')
})

it('runs Gennemsnit for perioden as saved while it is offered', async () => {
  await startSavedPeriodAverageRun()
  expect(updateSimulation).not.toHaveBeenCalled()
  expect(runSimulationOptimization).toHaveBeenCalledWith(
    'farm', 'sim', expect.objectContaining({ expectedRevision: 3 }),
  )
  expect(container.textContent).toBe('optimize')
})

it('stops showing running when polling returns failure without saved output', async () => {
  api.fetcher.mockResolvedValue(active)
  await act(async () => root.render(
    createElement(OptimizationRunsProvider, { children: createElement(Probe) }),
  ))
  expect(container.textContent).toBe('running')
  api.fetcher.mockResolvedValue({ ...active, status: 'failed',
    error: { code: 'OUT_OF_MEMORY', message: 'Optimeringen løb tør for hukommelse.' } })
  await act(async () => vi.advanceTimersByTimeAsync(2000))
  expect(container.textContent).toBe('failed: Optimeringen løb tør for hukommelse.')
  expect(api.view).not.toHaveBeenCalled()
  expect(api.fetcher).toHaveBeenLastCalledWith(
    '/farms/farm/simulations/sim/result?include_output=false',
  )
})

const RunningInspector = () => {
  const { syncSimulations } = useOptimizationRunsContext()
  useEffect(() => syncSimulations([simulation]), [syncSimulations])
  return createElement(OptimizationBanner, {
    farmId: 'farm', simulationId: 'sim', optimizationKind: 'optimize',
    run: useOptimizationRun('sim'), fields: [], rotationOptionsError: null,
  })
}

it('shows a tighter reported gap on the next poll even at unchanged DB2', async () => {
  const poll = (db2: number, gap: number) => api.fetcher.mockResolvedValue({
    ...active, progress: { netDb2DkkPerYear: db2, optimalityGapPct: gap },
  })
  poll(110_000, 0.28)
  await act(async () => root.render(
    createElement(OptimizationRunsProvider, { children: createElement(RunningInspector) }),
  ))
  expect(container.textContent).toContain('højst 0,28 %')
  poll(110_000, 0.23)
  await act(async () => vi.advanceTimersByTimeAsync(2000))
  expect(container.textContent).toContain('110.000 kr./år.')
  expect(container.textContent).toContain('højst 0,23 %')
  poll(110_500, 0.2)
  await act(async () => vi.advanceTimersByTimeAsync(2000))
  expect(container.textContent).toContain('110.500 kr./år.')
  expect(container.textContent).toContain('højst 0,20 %')
})

it('stops the displayed run and polls until the worker has finished', async () => {
  api.fetcher.mockResolvedValue(active)
  vi.mocked(stopSimulationOptimization).mockResolvedValue({ ...active, stopRequested: true })
  await act(async () => root.render(
    createElement(OptimizationRunsProvider, { children: createElement(RunningInspector) }),
  ))
  const button = container.querySelector('button')!
  expect(button.textContent).toBe('Stop optimering')
  await act(async () => button.click())
  expect(stopSimulationOptimization).toHaveBeenCalledWith('farm', 'sim', 'run')
  expect(button.disabled).toBe(true)
  expect(button.textContent).toBe('Stopper optimeringen…')
  api.fetcher.mockResolvedValue({ ...active, status: 'stopped', stopRequested: true })
  await act(async () => vi.advanceTimersByTimeAsync(2000))
  expect(container.textContent).toContain('før der blev fundet en ny løsning')
  expect(api.view).not.toHaveBeenCalled()
})

it.each([
  ['INFEASIBLE', 'Ingen mulig løsning', 'Højst 20 ha med afgrødekode 1.'],
  ['NO_SOLUTION_WITHIN_TIME_LIMIT', 'Ingen løsning fundet',
    'Optimeringen fandt ingen løsning, der opfylder reglerne, inden for 1 time.'],
])('restores the %s result banner and opens the rules after reload', async (code, heading, reason) => {
  const saved: SimulationResult = {
    ...active, status: 'infeasible', error: { code, message: reason },
  }
  const onOpenRules = vi.fn()
  api.fetcher.mockResolvedValue(saved)
  const Inspector = () => {
    const { syncSimulations } = useOptimizationRunsContext()
    useEffect(() => syncSimulations([{ ...simulation, result: saved }]), [syncSimulations])
    return createElement(OptimizationBanner, {
      farmId: 'farm', simulationId: 'sim', optimizationKind: 'optimize',
      run: useOptimizationRun('sim'), fields: [], rotationOptionsError: null, onOpenRules,
    })
  }

  await act(async () => root.render(
    createElement(OptimizationRunsProvider, { children: createElement(Inspector) }),
  ))
  await act(async () => vi.advanceTimersByTimeAsync(6000))
  const button = container.querySelector('button')
  await act(async () => button?.click())

  expect(container.textContent).toContain(heading)
  expect(container.textContent).toContain(reason)
  expect(button?.textContent).toBe('Åbn regler')
  expect(onOpenRules).toHaveBeenCalledOnce()
  expect(api.fetcher).toHaveBeenCalledTimes(1)
})

it.each([
  {
    status: 'failed', code: 'INVALID_INPUT',
    detail: { kind: 'quota_trade_no_fields', kystvandId: 109 },
    message: 'Kvotehandel er ikke mulig i Hejlsminde Nor: ingen kvotegivende marker.',
  },
  {
    status: 'infeasible', code: 'INFEASIBLE',
    detail: {
      kind: 'quota_shortfall',
      shortfalls: [
        { kystvandId: 109, calendarYear: 2029, minimumLoadKgN: 4200.7, limitKgN: 3737.9 },
        { kystvandId: 205, calendarYear: 2027, minimumLoadKgN: 60, limitKgN: 55 },
        { kystvandId: null, calendarYear: null, minimumLoadKgN: 80, limitKgN: 70 },
      ],
    },
    message: 'Med de valgte sædskifter kan udledningen ikke komme under grænsen i ' +
      'Hejlsminde Nor i 2029 (mindst 4.201 kg N, grænse 3.737 kg N), ' +
      'Kystvandopland 205 i 2027 (mindst 60 kg N, grænse 55 kg N) og ' +
      'marker uden kystvandopland (mindst 80 kg N, grænse 70 kg N). ' +
      'Vælg flere sædskifter, eller hæv maks. udledning under Grænser.',
  },
])('labels a $code quota error even when names arrive after the run', async (example) => {
  api.fetcher.mockResolvedValue({
    ...active, status: example.status, error: fromWire({
      code: example.code, message: 'Fallback', detail: example.detail,
    }),
  })
  const tree = createElement(OptimizationRunsProvider, { children: createElement(RunningInspector) })
  await act(async () => root.render(createElement(CatchmentNames, { value: {} }, tree)))
  expect(container.textContent).toContain('Kystvandopland 109')
  await act(async () => root.render(
    createElement(CatchmentNames, { value: { 109: 'Hejlsminde Nor', 205: null } }, tree),
  ))
  expect(container.textContent).toContain(example.message)
  expect(api.fetcher).toHaveBeenCalledTimes(1)
})
