// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
    smallFieldIds?: string[]
    exemptFieldIds?: string[]
    onSmallFieldExemptionChange?: (
      fieldId: string,
      exempt: boolean,
    ) => Promise<void>
  }) =>
    act(async () =>
      root.render(
        createElement(
          TooltipProvider,
          null,
          createElement(FieldRulesCard, {
            active: true,
            forbiddenCropsByField: {},
            lockingFieldId: null,
            hoveredFieldId: null,
            onHoveredFieldChange: () => {},
            onToggleLock: () => {},
            smallFieldIds: [],
            exemptFieldIds: [],
            onSmallFieldExemptionChange: async () => {},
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

  it('treats a permanent crop as fixed only while the field is locked', async () => {
    const grass = {
      cropCode: 252,
      cropName: 'Permanent græs',
      undersownCropCode: null,
      undersownCropName: null,
    }
    await renderCard({
      fields: [
        {
          ...field('8-1'),
          rotationId: 'permanent:252:100',
          allowedRotationIds: ['permanent:252:100'],
          cropRotation: [grass],
        },
        {
          ...field('9-0'),
          rotationId: 'permanent:252:100',
          cropRotation: [grass],
        },
      ],
      rules: {},
      allowedRotationsByField: {},
      blockedFieldIds: [],
    })

    expect(rowText('8-1')).toContain('Låst')
    expect(rowText('8-1')).toContain('Lås op')
    expect(
      container.querySelector('[aria-label="Udeluk afgrøder på 8-1"]'),
    ).toBeNull()
    expect(rowText('9-0')).toContain('Alle i simuleringen')
    expect(rowText('9-0')).not.toContain('Låst')
    expect(
      container.querySelector('[aria-label="Udeluk afgrøder på 9-0"]'),
    ).not.toBeNull()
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

  it('exempts a small field from the rule for small fields and back', async () => {
    const onSmallFieldExemptionChange =
      vi.fn<(fieldId: string, exempt: boolean) => Promise<void>>()
    await renderCard({
      fields: [field('5-0'), field('6-0'), field('7-0')],
      rules: {},
      allowedRotationsByField: {},
      blockedFieldIds: [],
      smallFieldIds: ['5-0', '6-0'],
      exemptFieldIds: ['6-0'],
      onSmallFieldExemptionChange,
    })

    expect(rowText('5-0')).toContain('Regel for små marker')
    expect(rowText('6-0')).toContain('Regel for små marker undladt')
    expect(rowText('7-0')).not.toContain('små marker')
    const click = (label: string) =>
      act(async () =>
        container
          .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
          .click(),
      )
    await click('Undlad reglen for små marker på 5-0')
    await click('Medtag 6-0 i reglen for små marker')
    expect(onSmallFieldExemptionChange.mock.calls).toEqual([
      ['5-0', true],
      ['6-0', false],
    ])
  })
})
