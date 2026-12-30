// @vitest-environment jsdom

import { act, createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  FieldRecord,
  RotationCandidateOption,
  RotationCategoryOption,
  Simulation,
} from '@/api/types'
import {
  DEFAULT_OPTIMIZATION_SETTINGS,
  DEFAULT_SIMULATION_CONSTRAINTS,
} from '@/lib/simulation-settings'
import { NewScenarioPanel } from '@/components/farm/NewScenarioPanel'
import type { StepDialogStep } from '@/components/ui/step-dialog'
import { SIMULATION_FORM_STEPS } from '@/lib/simulation-form'
import type { StartOptimizationRun } from '@/api/optimization-runs'

const queries = vi.hoisted(() => ({
  categories: {
    data: [] as RotationCategoryOption[],
    isLoading: false,
    error: undefined,
    isValidating: false,
    mutate: vi.fn(),
  },
  create: vi.fn(),
  update: vi.fn(),
  updateField: vi.fn(),
  rotationOptions: [] as RotationCandidateOption[],
  startRun: vi.fn<StartOptimizationRun>(() => 'new-run'),
  markStale: vi.fn(),
  farm: {
    data: [] as FieldRecord[],
    isLoading: false,
    error: undefined as Error | undefined,
    mutate: vi.fn(),
  },
  stored: {
    data: undefined as FieldRecord[] | undefined,
    isLoading: false,
    isValidating: false,
    error: undefined as Error | undefined,
    mutate: vi.fn(),
  },
  storedHook: vi.fn(),
  reference: {
    data: [],
    isLoading: false,
    error: undefined,
    isValidating: false,
    mutate: vi.fn(),
  },
  ownDefinitions: {
    data: [],
    isLoading: false,
    error: undefined as Error | undefined,
    isValidating: false,
    mutate: vi.fn(),
  },
}))

vi.mock('@/api/hooks', () => ({
  useFarmFields: () => queries.farm,
  useStoredSimulationFields: (...args: unknown[]) => {
    queries.storedHook(...args)
    return queries.stored
  },
  useRotationCategories: () => queries.categories,
  useRotationNNormPercentages: () => queries.reference,
  useFertiliserPresets: () => queries.reference,
  useAutumnCrops: () => ({ data: [], isLoading: false }),
  useCropCodes: () => queries.reference,
  useRotationCandidateOptions: () => queries.reference,
  useCropsInRotations: () => ({
    crops: [],
    options: queries.rotationOptions,
    error: undefined,
    isLoading: false,
    retry: vi.fn(),
  }),
  useCatchmentNames: () => ({ data: {} }),
  simulationViewKey: vi.fn(),
  simulationsKey: vi.fn(),
}))
vi.mock('@/api/own-rotations', () => ({
  useOwnRotationDefinitions: () => queries.ownDefinitions,
}))
vi.mock('@/api/optimization-runs', () => ({
  useOptimizationRun: () => undefined,
  useOptimizationRunActions: () => ({
    startRun: queries.startRun,
    markStale: queries.markStale,
  }),
}))
vi.mock('@/api/mutations', () => ({
  createSimulation: (...args: unknown[]) => queries.create(...args),
  updateSimulation: (...args: unknown[]) => queries.update(...args),
  updateSimulationField: (...args: unknown[]) => queries.updateField(...args),
}))
vi.mock(
  '@/components/farm/economics-profiles-state',
  async (importOriginal) => {
    const { STANDARD_PROFILE } = await import('@/lib/economics-profiles')
    const economics = {
      profiles: [STANDARD_PROFILE],
      findProfile: () => STANDARD_PROFILE,
      profileForSimulation: () => STANDARD_PROFILE,
      withCurrentEconomics: async (simulation: unknown) => simulation,
    }
    return {
      ...(await importOriginal<object>()),
      useEconomicsProfiles: () => economics,
    }
  },
)
vi.mock('swr', () => ({ mutate: vi.fn().mockResolvedValue(undefined) }))
const offer = vi.hoisted(() => ({ periodAverage: true }))
vi.mock('@/lib/optimization-run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/optimization-run')>()),
  get PERIOD_AVERAGE_OFFERED() {
    return offer.periodAverage
  },
}))
afterEach(() => {
  offer.periodAverage = true
})
vi.mock('@/components/ui/step-dialog', () => ({
  StepDialog: ({
    title,
    description,
    children,
    actions,
    steps,
    currentIndex,
    onOpenChange,
    onStepSelect,
    secondaryAction,
    footerMessage,
  }: {
    title: string
    description: string
    children: ReactNode
    actions: ReactNode
    steps: StepDialogStep[]
    currentIndex: number
    onOpenChange: (open: boolean) => void
    onStepSelect: (index: number) => void
    secondaryAction: ReactNode
    footerMessage: ReactNode
  }) =>
    createElement(
      'div',
      null,
      title,
      description,
      createElement('button', { onClick: () => onOpenChange(false) }, 'Luk'),
      createElement(
        'nav',
        null,
        steps.map((step, index) =>
          createElement(
            'button',
            {
              key: step.id,
              onClick: () => onStepSelect(index),
              'data-step': step.id,
              'data-status': step.status,
              'aria-current': index === currentIndex ? 'step' : undefined,
            },
            step.label,
          ),
        ),
      ),
      children,
      secondaryAction,
      actions,
      footerMessage,
    ),
}))

const savedField = {
  id: 'saved-field',
  name: '1-0',
  areaHa: 2,
  rotationId: null,
  allowedRotationIds: [],
  cropRotation: [],
} as unknown as FieldRecord
const source: Simulation = {
  id: 'sim',
  farmId: 'farm',
  name: 'Saved simulation',
  createdAt: '2026-10-14',
  revision: 3,
  fieldsInitialized: true,
  creationStatus: 'done',
  result: {
    status: 'not_started',
    runId: null,
    kind: null,
    inputRevision: null,
    resultRevision: null,
    queuedAt: null,
    startedAt: null,
    finishedAt: null,
    error: null,
  },
  constraints: DEFAULT_SIMULATION_CONSTRAINTS,
  optimizationSettings: DEFAULT_OPTIMIZATION_SETTINGS,
  rotationVariants: ['1'],
  nNormPercentages: ['100'],
  fertiliser: {
    farmingSystem: 'Konventionel',
    orgMineralN: 0,
    mineralSharePct: 100,
    onlyOrganic: false,
    nContentKgPerTon: 6,
    organicNCeiling: 107,
  },
  catchCropSowingDate: '20/8',
  catchCropDailyBasis: false,
  maizeHarvestDate: '29/9',
  precisionFarming: false,
  earlySowing: false,
  intermediateCrop: false,
  catchCrop: false,
}

const render = (simulation = source, fields: FieldRecord[] = []) =>
  renderToStaticMarkup(
    createElement(NewScenarioPanel, {
      farmId: 'farm',
      source: simulation,
      fields,
      open: true,
      onOpenChange: vi.fn(),
      onSimulationCreated: vi.fn(),
      onError: vi.fn(),
    }),
  )

describe('settings without a simulation summary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queries.categories.data = []
    queries.farm.isLoading = false
    queries.farm.data = [{ ...savedField, id: 'farm-field' }]
    queries.farm.error = undefined
    queries.stored.data = undefined
    queries.stored.isLoading = false
    queries.stored.isValidating = false
    queries.stored.error = undefined
    queries.storedHook.mockClear()
    queries.ownDefinitions.error = undefined
  })

  it('loads saved fields while allowing settings to be reviewed', () => {
    queries.stored.isLoading = true
    const html = render()
    expect(queries.storedHook).toHaveBeenCalledWith('farm', 'sim', 3)
    expect(html).toContain('Simuleringens indstillinger')
    expect(html).toContain('Henter simuleringens marker...')
    expect(html).not.toContain('Vælg mindst én mark')
    expect(html).toContain('Simuleringens navn')
  })

  it('uses saved fields independently of farm field errors', () => {
    queries.stored.data = [savedField]
    queries.farm.error = new Error('Farm fields unavailable')
    const html = render()
    expect(html).not.toContain('Kunne ikke hente simuleringens marker.')
    expect(html).not.toContain('Vælg mindst én mark')
  })

  it('shows field-load failures with a read-only retry', () => {
    queries.stored.error = new Error('Saved fields unavailable')
    const html = render()
    expect(html).toContain('Kunne ikke hente simuleringens marker.')
    expect(html).toContain('Prøv igen')
    expect(html).not.toContain('Vælg mindst én mark')
  })

  it('does not replace an empty saved field set with the current farm fields', () => {
    queries.stored.data = []
    expect(render()).toContain('Vælg mindst én mark')
  })

  it('continues using farm fields for simulations that have not initialized fields', () => {
    const html = render({ ...source, fieldsInitialized: false })
    expect(queries.storedHook).toHaveBeenCalledWith(undefined, 'sim', 3)
    expect(html).not.toContain('Vælg mindst én mark')
  })

  it('does not fetch fallback fields when the current summary already supplies them', () => {
    expect(render(source, [savedField])).not.toContain('Vælg mindst én mark')
    expect(queries.storedHook).toHaveBeenCalledWith(undefined, 'sim', 3)
  })
})

const WHEAT_CATEGORIES: RotationCategoryOption[] = [
  {
    category: 'Test',
    croppingSystem: 'Konventionel',
    rotationCount: 2,
    rotations: [
      { rotationVariant: '1', cropSequence: ['Hvede'], activeLen: 1 },
      { rotationVariant: '2', cropSequence: ['Byg'], activeLen: 1 },
    ],
  },
]

const ORGANIC_CATEGORIES: RotationCategoryOption[] = [
  ...WHEAT_CATEGORIES,
  {
    category: 'Økologisk test',
    croppingSystem: 'Økologisk',
    rotationCount: 1,
    rotations: [
      { rotationVariant: '30', cropSequence: ['Hvede'], activeLen: 1 },
    ],
  },
]

describe('simulation wizard steps', () => {
  let root: Root | undefined
  let container: HTMLDivElement
  const field = {
    ...savedField,
    catchmentId: 1,
    quotaEligible: true,
    nLoadQuotaKgN: 100,
  }

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    vi.clearAllMocks()
    queries.categories.data = WHEAT_CATEGORIES
    queries.rotationOptions = []
    queries.farm.isLoading = false
    queries.farm.data = [field]
    queries.farm.error = undefined
    queries.stored.error = undefined
    queries.stored.isLoading = false
    queries.stored.isValidating = false
    queries.ownDefinitions.error = undefined
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    queries.update.mockResolvedValue(source)
    queries.create.mockResolvedValue(source)
  })

  afterEach(async () => {
    await act(async () => root?.unmount())
    container.remove()
  })

  const mount = async (
    simulation: Simulation | null = source,
    open = true,
    onOpenChange = vi.fn(),
    fields: FieldRecord[] = [field],
  ) => {
    await act(async () =>
      root!.render(
        createElement(NewScenarioPanel, {
          farmId: 'farm',
          source: simulation,
          fields,
          open,
          onOpenChange,
          onSimulationCreated: vi.fn(),
          onError: vi.fn(),
        }),
      ),
    )
  }
  const click = async (text: string) => {
    const button = [...container.querySelectorAll('button')].find(
      (entry) => entry.textContent === text,
    )
    expect(button, text).toBeDefined()
    await act(async () => button!.click())
  }
  const change = async (label: string, value: string) => {
    const element = [...container.querySelectorAll('label')].find((entry) =>
      entry.textContent?.includes(label),
    )
    const input =
      element?.querySelector('input') ??
      (element?.htmlFor ? document.getElementById(element.htmlFor) : null)
    expect(input, label).toBeDefined()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!
      setter.call(input, value)
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const currentStep = () =>
    container.querySelector('[aria-current="step"]')?.textContent
  const fieldRow = (name: string) =>
    [...container.querySelectorAll('ul[aria-label="Marker"] li')].find((item) =>
      item.textContent?.startsWith(name),
    )?.textContent
  // The crops sit in one list per crop group inside the list of the choice.
  const check = async (list: string, crop: string) => {
    const input = [
      ...container.querySelectorAll(`ul[aria-label="${list}"] ul label`),
    ]
      .find((entry) => entry.textContent === crop)
      ?.querySelector('input')
    expect(input, crop).toBeDefined()
    await act(async () => input!.click())
  }
  const groupCheckbox = (list: string, group: string) =>
    [...container.querySelectorAll(`ul[aria-label="${list}"] > li > label`)]
      .find((entry) => entry.textContent === group)
      ?.querySelector('input')
  const checkGroup = async (list: string, group: string) => {
    const input = groupCheckbox(list, group)
    expect(input, group).toBeDefined()
    await act(async () => input!.click())
  }
  const listedGroups = (list: string) =>
    [
      ...container.querySelectorAll(`ul[aria-label="${list}"] > li > label`),
    ].map((entry) => entry.textContent)
  const listedCrops = (list: string) =>
    [...container.querySelectorAll(`ul[aria-label="${list}"] ul label`)].map(
      (entry) => entry.textContent,
    )
  const checkedCrops = (list: string) =>
    [...container.querySelectorAll(`ul[aria-label="${list}"] ul input`)].map(
      (input) => (input as HTMLInputElement).checked,
    )

  it('renders ten steps and the explanatory quota choice in Grundlag', async () => {
    await mount()
    expect(SIMULATION_FORM_STEPS.map((step) => step.label)).toEqual([
      'Grundlag',
      'Afgrøder',
      'Sædskifter',
      'Kvælstof',
      'Dyrkningspraksis',
      'Vanding',
      'Grænser',
      'Markbegrænsninger',
      'Kvotehandel',
      'Bekræft',
    ])
    expect(container.textContent).toContain(
      'Hvordan skal udledningskvoten gælde?',
    )
    expect(container.textContent).toContain(
      'når et andet ligger tilsvarende under',
    )
    expect(container.textContent).toContain(
      'Sædskifterne kan rykkes i deres cyklus',
    )
    expect(container.textContent).not.toContain('gælder kun kørslen')
    expect(
      container.querySelectorAll(
        'input[type="radio"][name="scenario-quota-mode"]',
      ),
    ).toHaveLength(2)
    expect(
      container.querySelector('input[value="yearly"]')?.getAttribute('checked'),
    ).not.toBeNull()
  })

  it('stops before Sædskifter and retries when the own rotations fail to load', async () => {
    queries.ownDefinitions.error = new Error('down')
    await mount()
    await click('Næste')
    expect(container.textContent).toContain(
      'Kunne ikke hente sædskifter, N-norm-niveauer og gødningstyper.',
    )
    await click('Prøv igen')
    expect(queries.ownDefinitions.mutate).toHaveBeenCalled()
  })

  it('offers only Loft hvert år while Gennemsnit for perioden is hidden', async () => {
    offer.periodAverage = false
    await mount()
    expect(container.textContent).not.toContain(
      'når et andet ligger tilsvarende under',
    )
    expect(
      container.querySelectorAll(
        'input[type="radio"][name="scenario-quota-mode"]',
      ),
    ).toHaveLength(1)
    expect(
      container.querySelector('input[value="yearly"]')?.getAttribute('checked'),
    ).not.toBeNull()
  })

  it('blocks next, step selection and saving when limits are invalid, then clears errors when corrected', async () => {
    await mount()
    await click('Grænser')
    await change('Min. foderenheder', '20')
    await change('Maks. foderenheder', '10')
    await click('Næste')
    expect(currentStep()).toBe('Grænser')
    expect(container.textContent).toContain(
      'Min. foderenheder er større end maks.',
    )
    expect(
      container
        .querySelector('[data-step="limits"]')
        ?.getAttribute('data-status'),
    ).toBe('invalid')
    await click('Bekræft')
    expect(currentStep()).toBe('Grænser')
    await change('Maks. foderenheder', '30')
    expect(container.textContent).not.toContain(
      'Min. foderenheder er større end maks.',
    )
    await click('Næste')
    expect(currentStep()).toBe('Markbegrænsninger')
    await click('Næste')
    expect(currentStep()).toBe('Kvotehandel')
    await click('Næste')
    expect(currentStep()).toBe('Bekræft')
    expect(container.querySelectorAll('input, select')).toHaveLength(0)
    expect(container.textContent).toContain('20 FE')
    await click('Gem')
    expect(queries.update).toHaveBeenCalledOnce()
    expect(queries.update.mock.calls[0][2].constraints).toMatchObject({
      minFeedUnits: 20,
      maxFeedUnits: 30,
    })
  })

  it('returns to invalid saved limits before confirmation', async () => {
    await mount()
    await click('Bekræft')
    // Reopen an existing simulation with invalid settings to exercise final validation.
    await mount({
      ...source,
      revision: 4,
      constraints: {
        ...source.constraints,
        minFeedUnits: 20,
        maxFeedUnits: 10,
      },
    })
    // Backward navigation lets an editor review confirmation, but saving still validates every step.
    await click('Bekræft')
    expect(currentStep()).toBe('Grænser')
    expect(queries.update).not.toHaveBeenCalled()
    expect(queries.startRun).not.toHaveBeenCalled()
  })

  it('keeps both modes’ limits and shows edit links in a read-only confirmation', async () => {
    await mount({
      ...source,
      constraints: {
        ...source.constraints,
        maxNLoadByCatchment: [{ catchmentId: 1, maxNLoadKg: null }],
      },
      optimizationSettings: {
        ...DEFAULT_OPTIMIZATION_SETTINGS,
        kind: 'yearly',
        db2SwingPct: 20,
        maxNLoadByCatchment: [{ catchmentId: 1, maxNLoadByYear: {} }],
      },
    })
    await click('Grænser')
    expect(container.textContent).toContain('Maks. udsving i DB2')
    await click('Grundlag')
    await act(async () =>
      (
        container.querySelector('input[value="optimize"]') as HTMLInputElement
      ).click(),
    )
    await click('Grænser')
    expect(container.textContent).toContain('Maks. gennemsnitlig udledning')
    expect(container.textContent).not.toContain('Maks. udsving i DB2')
    await click('Grundlag')
    await act(async () =>
      (
        container.querySelector('input[value="yearly"]') as HTMLInputElement
      ).click(),
    )
    await click('Bekræft')
    expect(container.textContent).toContain('20 %')
    expect(container.textContent).toContain('2027: Ingen grænse')
    expect(container.querySelectorAll('input, select')).toHaveLength(0)
    await act(async () =>
      (
        container.querySelector(
          '[aria-label="Ret Grænser"]',
        ) as HTMLButtonElement
      ).click(),
    )
    expect(currentStep()).toBe('Grænser')
    await click('Bekræft')
    await act(async () =>
      (
        container.querySelector(
          '[aria-label="Ret Grundlag"]',
        ) as HTMLButtonElement
      ).click(),
    )
    expect(currentStep()).toBe('Grundlag')
  })

  it.each(['optimize', 'yearly'] as const)(
    'allows an unoptimized %s copy to be edited and saved before explicitly running',
    async (kind) => {
      const copy = {
        ...source,
        id: 'copy',
        name: `${source.name} (kopi)`,
        revision: 0,
        fieldsInitialized: false,
        optimizationSettings: { ...DEFAULT_OPTIMIZATION_SETTINGS, kind },
      }
      const edited = {
        ...copy,
        revision: 1,
        constraints: { ...copy.constraints, minFeedUnits: 20 },
      }
      queries.update.mockResolvedValue(edited)
      await mount(copy)
      await click('Grænser')
      await change('Min. foderenheder', '20')
      await click('Bekræft')
      await click('Gem')

      expect(queries.update).toHaveBeenCalledOnce()
      expect(queries.update.mock.calls[0]).toEqual([
        'farm',
        copy.id,
        expect.objectContaining({
          expectedRevision: 0,
          constraints: expect.objectContaining({ minFeedUnits: 20 }),
        }),
      ])
      expect(queries.create).not.toHaveBeenCalled()
      expect(queries.startRun).not.toHaveBeenCalled()

      await mount(edited, false)
      await mount(edited)
      await click('Bekræft')
      await click('Kør optimering')

      expect(queries.update.mock.calls[1][2].expectedRevision).toBe(1)
      expect(queries.startRun).toHaveBeenCalledExactlyOnceWith({
        farmId: 'farm',
        simulationId: copy.id,
        fieldsBefore: [field],
        input: { ...edited.optimizationSettings, expectedRevision: 1 },
        kind,
      })
    },
  )

  it('does not send saved legacy durations when editing and starting a run', async () => {
    const legacy = { ...DEFAULT_OPTIMIZATION_SETTINGS, timeLimitSeconds: 1 }
    const simulation = { ...source, optimizationSettings: legacy }
    queries.update.mockResolvedValue(simulation)
    await mount(simulation)
    await click('Bekræft')
    await click('Kør optimering')
    expect(
      queries.update.mock.calls[0][2].optimizationSettings,
    ).not.toHaveProperty('timeLimitSeconds')
    expect(queries.startRun.mock.calls[0][0].input).not.toHaveProperty(
      'timeLimitSeconds',
    )
  })

  it('shows that the simulation already has a running optimization', async () => {
    queries.update.mockResolvedValue(source)
    queries.startRun.mockReturnValueOnce(null)
    await mount(source)
    await click('Bekræft')
    await click('Kør optimering')
    expect(queries.startRun).toHaveBeenCalledOnce()
    expect(container.textContent).toContain(
      'Simuleringen har allerede en aktiv optimering.',
    )
  })

  it('disables quota changes during an active run while allowing a name save', async () => {
    await mount({ ...source, result: { ...source.result, status: 'queued' } })
    expect(
      container.querySelector('input[value="yearly"]')?.closest('fieldset')
        ?.disabled,
    ).toBe(true)
    expect(
      (container.querySelector('#scenario-name') as HTMLInputElement).disabled,
    ).toBe(false)
    await click('Gem navn')
    expect(queries.update.mock.calls[0][2]).toEqual({
      expectedRevision: source.revision,
      name: source.name,
    })
  })

  it('drops a watered crop that the chosen sædskifter no longer offer', async () => {
    queries.farm.data = [
      { ...field, imkId: 7, soilTypeNumber: 3, cropRotation: [] },
    ]
    await mount({
      ...source,
      fieldsInitialized: false,
      irrigation: { imkIds: [7], cropCodes: [1], exceptions: [] },
    })
    await click('Bekræft')
    expect(currentStep()).toBe('Vanding')
  })

  it('preserves later annual limits when changing the four-year cap and enabling a long run', async () => {
    await mount({
      ...source,
      optimizationSettings: {
        ...DEFAULT_OPTIMIZATION_SETTINGS,
        maxNLoadByCatchment: [{
          catchmentId: 1,
          maxNLoadByYear: { 2027: 90, 2028: 90, 2029: 90, 2030: 90, 2034: 50 },
        }],
      },
    })
    await click('Grænser')
    await change('Kg N i hvert år', '70')
    await click('Bekræft')
    expect(container.textContent).toContain('2030: 70 kg N')
    expect(container.textContent).not.toContain('2031:')
    await click('Grundlag')
    const long = [...container.querySelectorAll('label')]
      .find((entry) => entry.textContent?.includes('Lang simulering'))
      ?.querySelector('input')
    expect(long?.checked).toBe(false)
    await act(async () => long!.click())
    await click('Grænser')
    expect(container.textContent).toContain('2034')
    await click('Bekræft')
    expect(container.textContent).toContain('2027-2034 (8 år)')
    expect(container.textContent).toContain('2034: 50 kg N')
    await click('Gem')
    expect(queries.update.mock.calls[0][2].optimizationSettings).toMatchObject({
      longSimulation: true,
      maxNLoadByCatchment: [{
        catchmentId: 1,
        maxNLoadByYear: { 2027: 70, 2028: 70, 2029: 70, 2030: 70, 2034: 50 },
      }],
    })
  })

  it('greys out the sowing date while efterafgrøde is not allowed', async () => {
    await mount()
    await click('Dyrkningspraksis')
    const sowing = [...container.querySelectorAll('fieldset')]
      .filter((entry) => entry.textContent?.includes('Efterafgrøde-etablering'))
      .at(-1)
    expect(sowing?.disabled).toBe(true)
    expect(sowing?.textContent).toContain('Tillad efterafgrøde ikke er valgt')
    const allow = [...container.querySelectorAll('label')]
      .find((entry) => entry.textContent === 'Tillad efterafgrøde')
      ?.querySelector('input')
    await act(async () => allow!.click())
    expect(sowing?.disabled).toBe(false)
    expect(sowing?.textContent).not.toContain('ikke er valgt')
  })

  it('creates a new simulation through all ten steps', async () => {
    await mount(null)
    await change('Simuleringens navn', 'Ny simulering')
    await click('Næste')
    expect(currentStep()).toBe('Afgrøder')
    await click('Næste')
    expect(currentStep()).toBe('Afgrøder')
    expect(container.textContent).toContain('Vælg mindst en afgrøde')
    await check('Afgrøder', 'Hvede')
    await click('Næste')
    expect(currentStep()).toBe('Sædskifter')
    await click('Vælg alle')
    await click('Næste')
    expect(currentStep()).toBe('Kvælstof')
    await click('Næste')
    expect(currentStep()).toBe('Dyrkningspraksis')
    await click('Næste')
    expect(currentStep()).toBe('Vanding')
    await click('Næste')
    expect(currentStep()).toBe('Grænser')
    await click('Næste')
    expect(currentStep()).toBe('Markbegrænsninger')
    await click('Næste')
    expect(currentStep()).toBe('Kvotehandel')
    await click('Næste')
    expect(currentStep()).toBe('Bekræft')
    expect(container.textContent).toContain('Ingen kvotehandel')
    expect(container.textContent).toContain('Ingen vandingsmarker')
    expect(container.textContent).toContain('2027-2030 (4 år)')
    expect(container.textContent).not.toContain('2031:')
    await click('Gem')
    expect(queries.create).toHaveBeenCalledOnce()
    expect(queries.create.mock.calls[0][1]).toMatchObject({
      name: 'Ny simulering',
      optimizationSettings: { longSimulation: false },
      allowedRotationVariants: ['1'],
    })
    expect(
      queries.create.mock.calls[0][1].optimizationSettings,
    ).not.toHaveProperty('timeLimitSeconds')
    expect(
      queries.create.mock.calls[0][1].optimizationSettings.quotaTrades,
    ).toEqual([])
  })

  it('leaves full screen when Markbegrænsninger is left', async () => {
    await mount()
    await click('Markbegrænsninger')
    await click('Fuld skærm')
    expect(container.textContent).toContain('Afslut fuld skærm')
    await click('Tilbage')
    await click('Markbegrænsninger')
    expect(container.textContent).toContain('Fuld skærm')
    expect(container.textContent).not.toContain('Afslut fuld skærm')
  })

  it('saves the sædskifter a field may get, chosen under Markbegrænsninger', async () => {
    queries.rotationOptions = [
      {
        ref: { rotationVariant: '1', variant: '1', nNormPct: '100' },
        activeLen: 1,
        cropSequence: ['Hvede'],
      },
    ]
    await mount()
    await click('Markbegrænsninger')
    expect(container.textContent).toContain(
      'Ingen marker har begrænsninger endnu.',
    )
    const fieldBox = container.querySelector('ul[aria-label="Marker"] input')
    await act(async () => (fieldBox as HTMLInputElement).click())
    expect(container.textContent).toContain('1 mark valgt')
    await click('Vælg tilladte sædskifter')
    const dialog = document.querySelector('[role="dialog"]')!
    const rotationBox = dialog.querySelector(
      'ul[aria-label="Sædskifter"] input',
    )
    await act(async () => (rotationBox as HTMLInputElement).click())
    const save = [...dialog.querySelectorAll('button')].find(
      (button) => button.textContent === 'Gem',
    )
    await act(async () => save!.click())
    expect(container.textContent).toContain('Tilladte sædskifter:')
    await click('Bekræft')
    expect(container.textContent).toContain('1 mark har begrænsninger')
    await click('Gem')
    expect(
      queries.update.mock.calls[0][2].optimizationSettings.fieldCropRules,
    ).toEqual({
      'saved-field': {
        mode: 'blacklist',
        cropCodes: [],
        allowedRotationVariants: ['1'],
      },
    })
  })

  it('unlocks a field under Markbegrænsninger at once and keeps the dialog where it is', async () => {
    const locked = {
      ...field,
      id: 'locked-field',
      name: '2-0',
      rotationId: '1:1:100',
      allowedRotationIds: ['1:1:100'],
    }
    const freed = { ...locked, allowedRotationIds: [] }
    queries.updateField.mockResolvedValue(freed)
    await mount(source, true, vi.fn(), [field, locked])
    await change('Simuleringens navn', 'Nyt navn')
    await click('Markbegrænsninger')
    expect(fieldRow('2-0')).toContain('Låst')
    const unlock = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Lås op 2-0"]',
    )
    expect(unlock).not.toBeNull()
    await act(async () => unlock!.click())
    expect(queries.updateField).toHaveBeenCalledWith(
      'farm',
      'sim',
      'locked-field',
      { allowedRotationIds: [] },
    )
    expect(queries.markStale).toHaveBeenCalledWith('sim')

    // The save bumps the revision, which reaches the panel through its props.
    await mount({ ...source, revision: 4 }, true, vi.fn(), [field, freed])
    expect(currentStep()).toBe('Markbegrænsninger')
    expect(fieldRow('2-0')).not.toContain('Låst')
    expect(container.querySelector('button[aria-label^="Lås op"]')).toBeNull()
    await click('Bekræft')
    await click('Gem')
    expect(queries.update.mock.calls[0][2]).toMatchObject({
      name: 'Nyt navn',
      expectedRevision: 4,
    })
  })

  it('offers no Lås op while the simulation takes its fields from the farm', async () => {
    const locked = {
      ...field,
      id: 'locked-field',
      name: '2-0',
      rotationId: '1:1:100',
      allowedRotationIds: ['1:1:100'],
    }
    queries.farm.data = [field, locked]
    await mount({ ...source, fieldsInitialized: false })
    await click('Markbegrænsninger')
    expect(fieldRow('2-0')).toContain('Låst')
    expect(container.querySelector('button[aria-label^="Lås op"]')).toBeNull()
  })

  it('starts a new draft once a simulation is created', async () => {
    queries.create.mockResolvedValueOnce({
      ...source,
      id: 'created',
      name: 'Ny simulering',
    })
    const onOpenChange = vi.fn()
    await mount(null, true, onOpenChange)
    await change('Simuleringens navn', 'Ny simulering')
    await click('Næste')
    await check('Afgrøder', 'Hvede')
    await click('Næste')
    await click('Vælg alle')
    for (let step = 0; step < 7; step += 1) await click('Næste')
    await click('Gem')
    expect(onOpenChange).toHaveBeenCalledWith(false)

    await mount(null, false, onOpenChange)
    await mount(null, true, onOpenChange)
    expect(currentStep()).toBe('Grundlag')
    expect(
      (document.getElementById('scenario-name') as HTMLInputElement).value,
    ).toBe('')
  })

  it('narrows the rotations by the crops chosen', async () => {
    queries.categories.data = [
      {
        category: 'Plante',
        croppingSystem: 'Konventionel',
        rotationCount: 3,
        rotations: [
          {
            rotationVariant: '10',
            cropSequence: ['Vinterhvede', 'Vinterraps'],
            activeLen: 2,
          },
          {
            rotationVariant: '11',
            cropSequence: ['Vinterhvede', 'Kartofler'],
            activeLen: 2,
          },
          { rotationVariant: '12', cropSequence: ['Majs'], activeLen: 1 },
        ],
      },
      {
        category: 'Økologisk plante',
        croppingSystem: 'Økologisk',
        rotationCount: 1,
        rotations: [
          {
            rotationVariant: '30',
            cropSequence: ['Vinterhvede', 'Lupin'],
            activeLen: 2,
          },
        ],
      },
    ]
    await mount(null)
    await change('Simuleringens navn', 'Med vinterhvede')
    await click('Næste')
    expect(listedCrops('Afgrøder')).toEqual([
      'Vinterhvede',
      'Majs',
      'Vinterraps',
      'Kartofler',
    ])
    // An unchecked crop is opted out: every crop of a rotation must be checked.
    await check('Afgrøder', 'Vinterhvede')
    expect(container.textContent).toContain(
      'Ingen sædskifter passer til valget',
    )
    await check('Afgrøder', 'Vinterraps')
    expect(container.textContent).toContain('1 sædskifte passer til valget')
    await click('Næste')
    expect(currentStep()).toBe('Sædskifter')
    expect(container.textContent).toContain('Vinterraps')
    expect(container.textContent).not.toContain('Kartofler')
    await click('Vælg alle')
    await click('Bekræft')
    expect(currentStep()).toBe('Bekræft')
    await click('Gem')
    expect(queries.create.mock.calls[0][1]).toMatchObject({
      allowedRotationVariants: ['10'],
    })
  })

  it('opens Sædskifter on the first category with a chosen rotation', async () => {
    queries.categories.data = ['Plante', 'Kvæg'].map((category, index) => ({
      category,
      croppingSystem: 'Konventionel',
      rotationCount: 1,
      rotations: [
        {
          rotationVariant: String(index + 1),
          cropSequence: ['Vinterhvede'],
          activeLen: 1,
        },
      ],
    }))
    await mount({ ...source, rotationVariants: ['2'] })
    await click('Sædskifter')
    expect(
      container.querySelector('[role="tab"][aria-selected="true"]')
        ?.textContent,
    ).toBe('Kvæg1/1')
  })

  describe('retired rotations', () => {
    const WITH_RETIRED: RotationCategoryOption[] = [
      ...WHEAT_CATEGORIES,
      {
        category: 'Udgåede konventionelle',
        croppingSystem: 'Konventionel',
        retired: true,
        rotationCount: 2,
        rotations: [
          { rotationVariant: '27', cropSequence: ['Hvede'], activeLen: 1 },
          { rotationVariant: '28', cropSequence: ['Hvede'], activeLen: 1 },
        ],
      },
    ]

    it('keeps the ones the source simulation uses, and only those', async () => {
      queries.categories.data = WITH_RETIRED
      await mount({ ...source, rotationVariants: ['27'] })
      await click('Sædskifter')
      expect(
        container.querySelector('[role="tab"][aria-selected="true"]')
          ?.textContent,
      ).toBe('Udgåede konventionelle1/1')
      expect(container.textContent).toContain('Sædskifterne er udgået.')
      expect(container.textContent).not.toContain('økologiske sædskifter')
      await click('Vælg alle')
      await click('Bekræft')
      await click('Gem')
      expect(queries.update.mock.calls[0][2]).toMatchObject({
        allowedRotationVariants: ['27'],
      })
    })

    it('offers none to a new simulation', async () => {
      queries.categories.data = WITH_RETIRED
      await mount(null)
      await change('Simuleringens navn', 'Ny simulering')
      await click('Næste')
      await check('Afgrøder', 'Hvede')
      await click('Næste')
      expect(currentStep()).toBe('Sædskifter')
      expect(container.textContent).not.toContain('Udgåede')
      await click('Vælg alle')
      await click('Bekræft')
      await click('Gem')
      expect(queries.create.mock.calls[0][1]).toMatchObject({
        allowedRotationVariants: ['1'],
      })
    })
  })

  it('selects and clears every crop of a group with its checkbox', async () => {
    queries.categories.data = [
      {
        category: 'Plante',
        croppingSystem: 'Konventionel',
        rotationCount: 2,
        rotations: [
          {
            rotationVariant: '10',
            cropSequence: ['Vinterhvede', 'Vinterbyg', 'Majs'],
            activeLen: 3,
          },
          {
            rotationVariant: '11',
            cropSequence: ['Vinterrug', 'Vinterraps'],
            activeLen: 2,
          },
        ],
      },
    ]
    await mount(null)
    await change('Simuleringens navn', 'Med grupper')
    await click('Næste')
    expect(listedGroups('Afgrøder')).toEqual([
      'Vintersæd',
      'Majs',
      'Raps og olie',
    ])
    expect(listedCrops('Afgrøder')).toEqual([
      'Vinterbyg',
      'Vinterhvede',
      'Vinterrug',
      'Majs',
      'Vinterraps',
    ])

    await checkGroup('Afgrøder', 'Vintersæd')
    expect(checkedCrops('Afgrøder')).toEqual([true, true, true, false, false])
    expect(groupCheckbox('Afgrøder', 'Vintersæd')).toMatchObject({
      checked: true,
      indeterminate: false,
    })

    await check('Afgrøder', 'Vinterbyg')
    expect(checkedCrops('Afgrøder')).toEqual([false, true, true, false, false])
    expect(groupCheckbox('Afgrøder', 'Vintersæd')).toMatchObject({
      checked: false,
      indeterminate: true,
    })
    await checkGroup('Afgrøder', 'Vintersæd')
    expect(checkedCrops('Afgrøder')).toEqual([true, true, true, false, false])

    // Majs and Vinterraps are opted out, so neither rotation fits yet.
    expect(container.textContent).toContain(
      'Ingen sædskifter passer til valget',
    )
    await check('Afgrøder', 'Vinterraps')
    expect(container.textContent).toContain('1 sædskifte passer til valget')

    await checkGroup('Afgrøder', 'Vintersæd')
    expect(checkedCrops('Afgrøder')).toEqual([false, false, false, false, true])
    await check('Afgrøder', 'Vinterraps')
    expect(container.textContent).not.toContain('passer til valget')
  })

  it('takes the crops of an existing simulation from its rotations', async () => {
    await mount()
    await click('Afgrøder')
    expect(checkedCrops('Afgrøder')).toEqual([false, true])
  })

  it('fills the crops when the rotations arrive after the dialog opened', async () => {
    queries.categories.data = []
    await mount()
    queries.categories.data = WHEAT_CATEGORIES
    await mount()
    await click('Afgrøder')
    expect(checkedCrops('Afgrøder')).toEqual([false, true])
  })

  it('initializes yearly limits when fields arrive after the quota choice', async () => {
    queries.farm.isLoading = true
    queries.farm.data = []
    const simulation = { ...source, fieldsInitialized: false }
    await mount(simulation)
    await act(async () =>
      (
        container.querySelector('input[value="yearly"]') as HTMLInputElement
      ).click(),
    )
    queries.farm.isLoading = false
    queries.farm.data = [field]
    await mount(simulation)
    await click('Bekræft')
    expect(container.textContent).toContain('2027: 100 kg N')
    await click('Gem')
    expect(
      queries.update.mock.calls[0][2].optimizationSettings
        .maxNLoadByCatchment[0].maxNLoadByYear[2027],
    ).toBe(100)
  })

  it('preserves draft limits on close and reopen', async () => {
    await mount()
    await click('Grænser')
    await change('Min. foderenheder', '20')
    await mount(source, false)
    await mount()
    expect(currentStep()).toBe('Grænser')
    await click('Bekræft')
    expect(container.textContent).toContain('20 FE')
  })

  describe('kvotehandel', () => {
    const yearly = {
      ...source,
      optimizationSettings: {
        ...DEFAULT_OPTIMIZATION_SETTINGS,
        kind: 'yearly',
      },
    } satisfies Simulation
    const average = {
      ...source,
      optimizationSettings: {
        ...DEFAULT_OPTIMIZATION_SETTINGS,
        kind: 'optimize',
      },
    } satisfies Simulation
    const tick = async (label: string) => {
      const input = [...container.querySelectorAll('label')]
        .find((entry) => entry.textContent?.includes(label))
        ?.querySelector('input')
      expect(input, label).toBeDefined()
      await act(async () => input!.click())
    }

    it('is off by default and needs the yearly optimization', async () => {
      await mount(average)
      await click('Kvotehandel')
      expect(container.textContent).toContain(
        'Kvotehandel kræver, at udledningskvoten gælder som "Loft hvert år"',
      )
      expect(container.querySelectorAll('input')).toHaveLength(0)
      await click('Bekræft')
      expect(container.textContent).toContain('Ingen kvotehandel')
    })

    it('saves the chosen catchment and its prices once they are given', async () => {
      await mount(yearly)
      await click('Kvotehandel')
      expect(container.textContent).not.toContain('Kystvandopland 1')
      await tick('Brug kvotehandel')
      expect(container.textContent).toContain('Kvote 100 kg N pr. år')
      await click('Næste')
      expect(currentStep()).toBe('Kvotehandel')
      expect(container.textContent).toContain(
        'Vælg mindst ét kystvandopland, der skal handle kvote.',
      )
      expect(
        container
          .querySelector('[data-step="quotaTrade"]')
          ?.getAttribute('data-status'),
      ).toBe('invalid')
      await tick('Kystvandopland 1')
      await click('Næste')
      expect(currentStep()).toBe('Kvotehandel')
      expect(container.textContent).toContain('Priserne skal være tal')
      await change('Købspris (kr/kg N pr. år)', '35.5')
      await change('Salgspris (kr/kg N pr. år)', '40')
      await click('Næste')
      expect(currentStep()).toBe('Kvotehandel')
      expect(container.textContent).toContain(
        'Salgsprisen må ikke være højere end købsprisen.',
      )
      await change('Salgspris (kr/kg N pr. år)', '30')
      await click('Næste')
      expect(currentStep()).toBe('Bekræft')
      expect(container.textContent).toContain(
        'Kystvandopland 1 · køb 35,5, salg 30 kr/kg N pr. år',
      )
      // A new kvotehandel chooses the amount for each year.
      expect(container.textContent).toContain(
        'Mængden kan være forskellig fra år til år.',
      )
      await click('Gem')
      expect(
        queries.update.mock.calls[0][2].optimizationSettings.quotaTrades,
      ).toEqual([
        {
          catchmentId: 1,
          buyPriceDkkPerKg: 35.5,
          sellPriceDkkPerKg: 30,
          sameEachYear: false,
        },
      ])
    })

    it('trades the same amount every year when ticked', async () => {
      const sameEachYear = () =>
        [...container.querySelectorAll('label')]
          .find((label) =>
            label.textContent?.includes('Samme mængde i alle år'),
          )
          ?.querySelector('input')?.checked
      await mount({
        ...yearly,
        optimizationSettings: {
          ...yearly.optimizationSettings,
          quotaTrades: [
            { catchmentId: 1, buyPriceDkkPerKg: 40, sellPriceDkkPerKg: 40 },
          ],
        },
      })
      await click('Kvotehandel')
      // Saved before the choice existed: the same amount every year. The
      // text says what ticking it does, whether or not it is ticked.
      expect(sameEachYear()).toBe(true)
      expect(container.textContent).toContain(
        'Den samme mængde kvote handles i hvert år.',
      )
      await tick('Samme mængde i alle år')
      expect(sameEachYear()).toBe(false)
      expect(container.textContent).toContain(
        'Den samme mængde kvote handles i hvert år.',
      )
      await tick('Samme mængde i alle år')
      await click('Bekræft')
      expect(container.textContent).toContain('Mængden er den samme i alle år.')
      await click('Gem')
      expect(
        queries.update.mock.calls[0][2].optimizationSettings.quotaTrades,
      ).toEqual([
        {
          catchmentId: 1,
          buyPriceDkkPerKg: 40,
          sellPriceDkkPerKg: 40,
          sameEachYear: true,
        },
      ])
    })

    it('keeps trading a catchment when a year has no limit under Grænser', async () => {
      await mount({
        ...yearly,
        optimizationSettings: {
          ...yearly.optimizationSettings,
          quotaTrades: [
            { catchmentId: 1, buyPriceDkkPerKg: 40, sellPriceDkkPerKg: 40 },
          ],
        },
      })
      await click('Grænser')
      await tick('Forskellig grænse pr. år')
      await change('2027', '')
      await click('Bekræft')
      expect(container.textContent).toContain(
        'Kystvandopland 1 · 40 kr/kg N pr. år',
      )
    })

    it('saves no trades when the optimization is not yearly', async () => {
      await mount({
        ...average,
        optimizationSettings: {
          ...average.optimizationSettings,
          quotaTrades: [
            { catchmentId: 1, buyPriceDkkPerKg: 40, sellPriceDkkPerKg: 40 },
          ],
        },
      })
      await click('Bekræft')
      expect(container.textContent).toContain('Ingen kvotehandel')
      await click('Gem')
      expect(
        queries.update.mock.calls[0][2].optimizationSettings.quotaTrades,
      ).toEqual([])
    })
  })

  it('resets a new draft when only the quota choice changed', async () => {
    await mount(null)
    await act(async () =>
      (
        container.querySelector('input[value="optimize"]') as HTMLInputElement
      ).click(),
    )
    await click('Start forfra')
    expect(
      (container.querySelector('input[value="yearly"]') as HTMLInputElement)
        .checked,
    ).toBe(true)
  })

  it('lets the yearly cap follow maks. udledning edited under the average', async () => {
    await mount()
    await act(async () =>
      (
        container.querySelector('input[value="optimize"]') as HTMLInputElement
      ).click(),
    )
    await click('Grænser')
    await change('Maks. gennemsnitlig udledning', '80')
    await click('Grundlag')
    await act(async () =>
      (
        container.querySelector('input[value="yearly"]') as HTMLInputElement
      ).click(),
    )
    await click('Bekræft')
    expect(container.textContent).toContain('2027: 80 kg N')
  })

  describe('økologisk N-loft', () => {
    const ceilingRadios = () => [
      ...container.querySelectorAll<HTMLInputElement>(
        'input[type="radio"][name="scenario-organic-n-ceiling"]',
      ),
    ]
    const organicSource: Simulation = {
      ...source,
      rotationVariants: ['30'],
      fertiliser: {
        ...source.fertiliser,
        farmingSystem: 'Økologisk',
        orgMineralN: 100,
        onlyOrganic: true,
      },
    }

    it('is offered only for the økologisk driftsform', async () => {
      queries.categories.data = ORGANIC_CATEGORIES
      await mount()
      expect(ceilingRadios()).toHaveLength(0)
      expect(container.textContent).not.toContain('Økologisk arealstøtte')

      const chooseFarmingSystem = (value: string) =>
        act(async () => {
          const select = container.querySelector<HTMLSelectElement>(
            '#scenario-farming-system',
          )!
          select.value = value
          select.dispatchEvent(new Event('change', { bubbles: true }))
        })
      await chooseFarmingSystem('Økologisk')
      expect(container.textContent).toContain('Økologisk N-loft')
      expect(
        ceilingRadios().map(({ value, checked }) => [value, checked]),
      ).toEqual([
        ['107', true],
        ['65', false],
      ])

      await chooseFarmingSystem('Konventionel')
      expect(ceilingRadios()).toHaveLength(0)
    })

    it('is saved with the simulation and shown in the confirmation', async () => {
      queries.categories.data = ORGANIC_CATEGORIES
      queries.update.mockResolvedValue(organicSource)
      await mount(organicSource)
      expect(ceilingRadios().map((radio) => radio.checked)).toEqual([
        true,
        false,
      ])

      await act(async () => ceilingRadios()[1].click())
      expect(ceilingRadios().map((radio) => radio.checked)).toEqual([
        false,
        true,
      ])

      await click('Bekræft')
      expect(container.textContent).toContain(
        'Økologisk N-loft: 65 kg N pr. ha harmoniareal · Basisstøtte og tillæg for reduceret N-tilførsel',
      )
      await click('Gem')
      expect(queries.update.mock.calls[0][2].fertiliser).toMatchObject({
        farmingSystem: 'Økologisk',
        organicNCeiling: 65,
      })
    })

    it('is sent as the default 107 for a konventionel simulation', async () => {
      queries.update.mockResolvedValue(source)
      await mount()
      await click('Bekræft')
      expect(container.textContent).not.toContain('Økologisk N-loft')
      await click('Gem')
      expect(queries.update.mock.calls[0][2].fertiliser).toMatchObject({
        farmingSystem: 'Konventionel',
        organicNCeiling: 107,
      })
    })
  })

  it('asks before closing with changes and starts over when the user leaves', async () => {
    const onOpenChange = vi.fn()
    await mount(null, true, onOpenChange)
    await click('Luk')
    expect(onOpenChange).toHaveBeenCalledWith(false)

    onOpenChange.mockClear()
    await change('Simuleringens navn', 'Ny simulering')
    await click('Luk')
    expect(onOpenChange).not.toHaveBeenCalled()
    const leave = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Luk uden at gemme',
    )
    expect(leave).toBeDefined()
    await act(async () => leave!.click())
    expect(onOpenChange).toHaveBeenCalledWith(false)

    onOpenChange.mockClear()
    await click('Luk')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
