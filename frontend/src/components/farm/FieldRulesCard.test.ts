// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { FieldCropRules, FieldRecord } from '@/api/types'
import { FieldRulesCard } from '@/components/farm/FieldRulesCard'
import { TooltipProvider } from '@/components/ui/tooltip'

const field = (name: string) =>
  ({
    id: name,
    name,
    alias: null,
    areaHa: 1.5,
    rotationId: '1:1:100',
    allowedRotationIds: [],
    cropRotation: [],
  }) as unknown as FieldRecord

describe('FieldRulesCard', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  const renderCard = (props: {
    fields: FieldRecord[]
    rules: FieldCropRules
    allowedRotationsByField: Record<string, string[]>
    blockedFieldIds: string[]
  }) =>
    act(async () =>
      root.render(
        createElement(
          TooltipProvider,
          null,
          createElement(FieldRulesCard, {
            active: true,
            crops: [],
            forbiddenCropsByField: {},
            lockingFieldId: null,
            hoveredFieldId: null,
            onHoveredFieldChange: () => {},
            onToggleLock: () => {},
            onBindRotation: () => {},
            onEditCropRule: () => {},
            onEditAllowedRotations: () => {},
            ...props,
          }),
        ),
      ),
    )

  const rowText = (name: string) =>
    [...container.querySelectorAll('[tabindex="-1"]')].find((row) =>
      row.textContent?.startsWith(name),
    )?.textContent

  it('names the only rotation a free field may get', async () => {
    await renderCard({
      fields: [field('8-1'), field('9-0')],
      rules: {
        '8-1': {
          mode: 'blacklist',
          cropCodes: [],
          allowedRotationVariants: ['1'],
        },
      },
      allowedRotationsByField: { '8-1': ['Sædskifte 1 (Brak, slåning)'] },
      blockedFieldIds: [],
    })

    expect(rowText('8-1')).toContain('Kun Sædskifte 1 (Brak, slåning)')
    expect(rowText('8-1')).not.toContain('Optimeringen vælger')
    expect(rowText('9-0')).toContain('Alle i simuleringen')
    expect(rowText('9-0')).toContain('Optimeringen vælger')
  })

  it('warns about a free field that can get no rotation', async () => {
    await renderCard({
      fields: [field('31-0'), field('39-0')],
      rules: {
        '31-0': {
          mode: 'blacklist',
          cropCodes: [],
          allowedRotationVariants: [],
        },
        '39-0': {
          mode: 'blacklist',
          cropCodes: [1],
          allowedRotationVariants: ['27'],
        },
      },
      allowedRotationsByField: {
        '31-0': [],
        '39-0': ['Sædskifte 27 (Vårbyg)'],
      },
      blockedFieldIds: ['31-0', '39-0'],
    })

    expect(rowText('31-0')).toContain('Ingen')
    expect(rowText('31-0')).not.toContain('Alle i simuleringen')
    expect(rowText('31-0')).toContain('Kan ikke få noget sædskifte')
    expect(rowText('31-0')).not.toContain('Optimeringen vælger')
    expect(rowText('39-0')).toContain('1 valgt')
    expect(rowText('39-0')).toContain('Kan ikke få noget sædskifte')
    expect(rowText('39-0')).not.toContain('Kun Sædskifte 27')
  })
})
