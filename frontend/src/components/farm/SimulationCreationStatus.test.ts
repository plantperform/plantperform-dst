import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { Simulation } from '@/api/types'
import { SimulationCreationStatus } from '@/components/farm/SimulationCreationStatus'

const simulation = (
  status: 'queued' | 'running' | 'failed',
): Simulation => ({
  id: 'simulation',
  farmId: 'farm',
  name: 'New simulation',
  createdAt: '2026-10-09',
  revision: 0,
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
  constraints: {
    maxNLoadByCatchment: [],
    minFeedUnits: null,
    maxFeedUnits: null,
    minManureTons: null,
    maxManureTons: null,
    maxFieldsWithNewRotation: null,
    maxDistinctRotations: null,
    cropPercentages: [],
    cropAreaLimits: [],
    measureAreaLimits: [],
    cropIntervalRules: [],
    globallyAllowedRotationIds: null,
  },
  rotationVariants: [],
  nNormPercentages: [],
  fertiliser: {
    farmingSystem: 'Konventionel',
    orgMineralN: 0,
    mineralSharePct: 70,
    onlyOrganic: false,
    nContentKgPerTon: 6,
    organicNCeiling: 107,
  },
  catchCropSowingDate: '20/8',
  catchCropDailyBasis: false,
  maizeHarvestDate: '29/9',
  precisionFarming: false,
  earlySowing: true,
  intermediateCrop: true,
  catchCrop: true,
  creationStatus: status,
})

describe('SimulationCreationStatus', () => {
  it('shows creation status while the browser can be closed', () => {
    for (const status of ['queued', 'running'] as const) {
      const html = renderToStaticMarkup(
        createElement(SimulationCreationStatus, {
          farmId: 'farm',
          simulation: simulation(status),
        }),
      )
      expect(html).toContain('role="status"')
      expect(html).toContain('Opretter simulering...')
      expect(html).toContain('Du kan lukke siden.')
      expect(html).not.toContain('Prøv igen')
    }
  })

  it('shows one failure message, a settings recovery action', () => {
    const html = renderToStaticMarkup(
      createElement(SimulationCreationStatus, {
        farmId: 'farm',
        simulation: simulation('failed'),
      }),
    )
    expect(html).toContain('role="alert"')
    expect(html).toContain('Kunne ikke oprette simuleringen.')
    expect(html).not.toContain('type="checkbox"')
    expect(html).toContain('Åbn indstillinger')
    expect(html).not.toContain('Oprettelsen fejlede')
    expect(html).not.toContain('checked=""')
    expect(html).toContain('<button')
    expect(html).not.toContain('disabled=')
  })
})
