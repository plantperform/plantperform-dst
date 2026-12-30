// @vitest-environment jsdom

import { act, type ComponentProps, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FieldCropRules, FieldRecord, SmallFieldRule } from '@/api/types'
import { FieldRestrictionsStep } from '@/components/farm/FieldRestrictionsStep'

const mapProps = vi.hoisted(() => ({
  describeField: (() => []) as (field: FieldRecord) => string[],
}))
vi.mock('@/components/farm/FieldRestrictionsMap', () => ({
  FieldRestrictionsMap: (props: typeof mapProps) => {
    mapProps.describeField = props.describeField
    return null
  },
  FieldRestrictionsLegend: () => null,
  RestrictionSwatch: () => null,
}))

const field = (name: string) =>
  ({
    id: name,
    name,
    alias: null,
    areaHa: 5,
    rotationId: null,
    allowedRotationIds: [],
    cropRotation: [],
  }) as unknown as FieldRecord

const rules: FieldCropRules = {
  '1-0': { mode: 'blacklist', cropCodes: [], allowedRotationVariants: ['12'] },
  '2-0': { mode: 'blacklist', cropCodes: [], allowedRotationVariants: ['12'] },
  '3-0': { mode: 'blacklist', cropCodes: [151] },
}

describe('FieldRestrictionsStep', () => {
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

  const renderStep = (
    props: Partial<ComponentProps<typeof FieldRestrictionsStep>> & {
      rules: FieldCropRules
      smallFieldRule?: SmallFieldRule | null
    },
  ) =>
    act(async () =>
      root.render(
        createElement(FieldRestrictionsStep, {
          fields: [field('1-0'), field('2-0'), field('3-0')],
          smallFieldRule: null,
          options: [
            {
              rotationVariant: '12',
              cropSequence: ['Vårbyg', 'Vinterhvede'],
              activeLen: 2,
            },
            {
              rotationVariant: '14',
              cropSequence: ['Vårbyg', 'Kartofler'],
              activeLen: 2,
            },
          ],
          rotations: [
            { rotationVariant: '12', cropCodes: [1, 11] },
            { rotationVariant: '14', cropCodes: [1, 151] },
          ],
          crops: [
            { code: 1, name: 'Vårbyg', permanent: false },
            { code: 11, name: 'Vinterhvede', permanent: false },
            { code: 151, name: 'Kartofler', permanent: false },
          ],
          excludedCodes: [],
          loading: false,
          loadError: false,
          onRetry: () => {},
          error: null,
          onRulesChange: () => {},
          onSmallFieldRuleChange: () => {},
          ...props,
        }),
      ),
    )

  it('unlocks a locked field from the list and lets a freed permanent field be chosen', async () => {
    const onUnlock = vi.fn()
    const grass = {
      cropCode: 252,
      cropName: 'Permanent græs',
      undersownCropCode: null,
      undersownCropName: null,
    }
    const locked = {
      ...field('1-0'),
      rotationId: '12:1:100',
      allowedRotationIds: ['12:1:100'],
    }
    const freed = {
      ...field('2-0'),
      rotationId: 'permanent:252:100',
      cropRotation: [grass],
    }
    const lockedPermanent = {
      ...field('3-0'),
      rotationId: 'permanent:252:100',
      allowedRotationIds: ['permanent:252:100'],
      cropRotation: [grass],
    }
    const newPermanent = { ...field('4-0'), cropRotation: [grass] }
    await renderStep({
      rules: {},
      fields: [locked, freed, lockedPermanent, newPermanent],
      crops: [
        { code: 1, name: 'Vårbyg', permanent: false },
        { code: 252, name: 'Permanent græs', permanent: true },
      ],
      onUnlock,
    })

    const row = (name: string) =>
      [...container.querySelectorAll('ul[aria-label="Marker"] li')].find(
        (item) => item.textContent?.startsWith(name),
      )!
    const checkbox = (name: string) =>
      row(name).querySelector<HTMLInputElement>('input[type="checkbox"]')!
    expect(row('1-0').textContent).toContain('Låst')
    expect(checkbox('1-0').disabled).toBe(true)
    expect(row('2-0').textContent).not.toContain('Permanent afgrøde')
    expect(checkbox('2-0').disabled).toBe(false)
    expect(row('3-0').textContent).toContain('Permanent afgrøde')
    expect(checkbox('3-0').disabled).toBe(true)
    expect(row('4-0').textContent).toContain('Permanent afgrøde')
    expect(checkbox('4-0').disabled).toBe(true)
    expect(
      [...container.querySelectorAll('button[aria-label^="Lås op"]')].map(
        (button) => button.getAttribute('aria-label'),
      ),
    ).toEqual(['Lås op 1-0', 'Lås op 3-0'])
    expect(mapProps.describeField(locked)).toEqual([
      'Låst, kan ikke vælges',
      'Lås marken op i listen',
    ])
    expect(mapProps.describeField(freed)).toEqual(['Uden begrænsninger'])

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Lås op 3-0"]')!
        .click(),
    )
    expect(onUnlock).toHaveBeenCalledWith(lockedPermanent)
  })

  it('offers no Lås op when the dialog cannot unlock', async () => {
    await renderStep({
      rules: {},
      fields: [
        {
          ...field('1-0'),
          rotationId: '12:1:100',
          allowedRotationIds: ['12:1:100'],
        },
      ],
    })
    expect(container.querySelector('button[aria-label^="Lås op"]')).toBeNull()
    expect(mapProps.describeField(field('1-0'))).toEqual(['Uden begrænsninger'])
  })

  it('describes a field for the hover card on the map', async () => {
    await renderStep({ rules })
    expect(mapProps.describeField(field('3-0'))).toEqual([
      'Må ikke dyrkes: Kartofler',
    ])
    expect(mapProps.describeField(field('1-0'))).toEqual([
      expect.stringMatching(/^Tilladte sædskifter: .*Vinterhvede/),
    ])
    expect(mapProps.describeField(field('4-0'))).toEqual(['Uden begrænsninger'])
  })

  it('exempts a small field from the rule for small fields in the list', async () => {
    const onRulesChange = vi.fn()
    const exempt: FieldCropRules = {
      '2-0': {
        mode: 'blacklist',
        cropCodes: [],
        exemptFromSmallFieldRule: true,
      },
    }
    await renderStep({
      rules: exempt,
      smallFieldRule: { mode: 'blacklist', cropCodes: [151], areaBelowHa: 6 },
      onRulesChange,
    })

    const rowText = (name: string) =>
      [...container.querySelectorAll('ul[aria-label="Marker"] li')].find(
        (row) => row.textContent?.startsWith(name),
      )?.textContent
    expect(rowText('1-0')).toContain('Små marker')
    expect(rowText('2-0')).toContain('Undladt')
    expect(mapProps.describeField(field('2-0'))).toEqual([
      'Reglen for små marker er undladt',
    ])
    const click = (label: string) =>
      act(async () =>
        container
          .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
          .click(),
      )
    await click('Undlad reglen for små marker på 1-0')
    expect(onRulesChange).toHaveBeenLastCalledWith({
      ...exempt,
      '1-0': {
        mode: 'blacklist',
        cropCodes: [],
        exemptFromSmallFieldRule: true,
      },
    })
    await click('Medtag 2-0 i reglen for små marker')
    expect(onRulesChange).toHaveBeenLastCalledWith({})
  })

  const tickSecondRotationAndSave = async () => {
    const dialog = document.querySelector('[role="dialog"]')!
    const boxes = dialog.querySelectorAll<HTMLInputElement>(
      'ul[aria-label="Sædskifter"] input',
    )
    expect([...boxes].map((box) => box.checked)).toEqual([true, false])
    await act(async () => boxes[1].click())
    await act(async () =>
      [...dialog.querySelectorAll('button')]
        .find((button) => button.textContent === 'Gem')!
        .click(),
    )
    return dialog
  }

  it('edits a restriction from the list without changing the selection', async () => {
    const onRulesChange = vi.fn()
    await renderStep({ rules, onRulesChange })

    const edit = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Rediger tilladte sædskifter på 1-0 og 2-0"]',
    )
    expect(edit?.textContent).toBe('Rediger')
    await act(async () => edit!.click())

    const dialog = await tickSecondRotationAndSave()
    expect(dialog.textContent).toContain('Tilladte sædskifter på 2 marker')
    const next = onRulesChange.mock.calls[0][0] as FieldCropRules
    expect(next['1-0'].allowedRotationVariants).toEqual(['12', '14'])
    expect(next['2-0'].allowedRotationVariants).toEqual(['12', '14'])
    expect(next['3-0']).toEqual(rules['3-0'])
    expect(container.textContent).toContain('Ingen marker valgt')
  })

  it('edits the rule for small fields from its confirmation', async () => {
    const onSmallFieldRuleChange = vi.fn()
    await renderStep({
      rules: {},
      smallFieldRule: {
        mode: 'blacklist',
        cropCodes: [],
        allowedRotationVariants: ['12'],
        areaBelowHa: 6,
      },
      onSmallFieldRuleChange,
    })

    const panel = [...container.querySelectorAll('section')].find(
      (section) =>
        section.querySelector('h3')?.textContent === 'Regel for små marker',
    )!
    const edit = [...panel.querySelectorAll('button')].find(
      (button) => button.textContent === 'Rediger',
    )
    expect(edit).toBeDefined()
    await act(async () => edit!.click())

    await tickSecondRotationAndSave()
    expect(onSmallFieldRuleChange).toHaveBeenCalledWith(
      expect.objectContaining({
        allowedRotationVariants: ['12', '14'],
        areaBelowHa: 6,
      }),
    )
  })

  it('asks which part to edit when a restriction has both kinds', async () => {
    await renderStep({
      rules: {
        '3-0': {
          mode: 'blacklist',
          cropCodes: [151],
          allowedRotationVariants: ['12'],
        },
      },
    })

    const menu = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Rediger begrænsningerne på 3-0"]',
    )!
    await act(async () =>
      menu.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      ),
    )
    const items = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ]
    expect(items.map((item) => item.textContent)).toEqual([
      'Udelukkede afgrøder',
      'Tilladte sædskifter',
    ])
    await act(async () => items[1].click())

    const boxes = document.querySelectorAll<HTMLInputElement>(
      '[role="dialog"] ul[aria-label="Sædskifter"] input',
    )
    expect(boxes[0].checked).toBe(true)
  })
})
