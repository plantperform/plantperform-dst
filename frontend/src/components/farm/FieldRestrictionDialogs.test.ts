// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/client'
import type { FieldCropRule, FieldCropRules, FieldRecord } from '@/api/types'
import {
  AllowedRotationsDialog,
  ForbiddenCropsDialog,
} from '@/components/farm/FieldRestrictionDialogs'

const field = {
  id: 'field-a',
  name: '1-0',
  rotationId: null,
  cropRotation: [],
} as unknown as FieldRecord

const options = [
  { rotationVariant: '1', cropSequence: ['Vårbyg'], activeLen: 1 },
  { rotationVariant: '2', cropSequence: ['Vinterhvede'], activeLen: 1 },
]

const rotations = [
  { rotationVariant: '1', cropCodes: [1] },
  { rotationVariant: '2', cropCodes: [11] },
]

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

const click = async (element: Element | undefined) => {
  expect(element).toBeDefined()
  await act(async () => (element as HTMLElement).click())
}
const button = (dialog: Element, text: string) =>
  [...dialog.querySelectorAll('button')].find(
    (entry) => entry.textContent === text,
  )

describe('AllowedRotationsDialog', () => {
  const onlyFirst: FieldCropRule = {
    mode: 'blacklist',
    cropCodes: [],
    allowedRotationVariants: ['1'],
  }
  const open = async (
    rules: FieldCropRules,
    onApply: (allowed: string[]) => Promise<void>,
    onClose = vi.fn(),
    general: FieldCropRule | null = null,
  ) => {
    await act(async () =>
      root.render(
        createElement(AllowedRotationsDialog, {
          fields: [field],
          rules,
          rotations,
          excludedCodes: [],
          options,
          general,
          resolve: (next: FieldCropRules) => next,
          onApply,
          onClose,
        }),
      ),
    )
    return document.querySelector('[role="dialog"]')!
  }

  it('saves the ticked sædskifter without those the simulation no longer has', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined)
    const dialog = await open(
      {
        'field-a': {
          mode: 'blacklist',
          cropCodes: [],
          allowedRotationVariants: ['1', '9'],
        },
      },
      onApply,
    )
    const boxes = dialog.querySelectorAll<HTMLInputElement>(
      'ul[aria-label="Sædskifter"] input',
    )
    expect([...boxes].map((box) => box.checked)).toEqual([true, false])

    await click(boxes[1])
    await click(button(dialog, 'Gem'))

    expect(onApply).toHaveBeenCalledWith(['1', '2'])
  })

  it('saves only a change, also clearing the stored sædskifter', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined)
    const dialog = await open(
      {
        'field-a': {
          mode: 'blacklist',
          cropCodes: [],
          allowedRotationVariants: ['1'],
        },
      },
      onApply,
    )

    expect(button(dialog, 'Gem')?.disabled).toBe(true)
    await click(button(dialog, 'Tillad alle sædskifter'))
    await click(button(dialog, 'Gem'))

    expect(onApply).toHaveBeenCalledWith([])
  })

  it('ticks what the rule for small fields allows and greys out the rest', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined)
    const dialog = await open({}, onApply, vi.fn(), onlyFirst)
    const boxes = dialog.querySelectorAll<HTMLInputElement>(
      'ul[aria-label="Sædskifter"] input',
    )

    expect([...boxes].map((box) => box.checked)).toEqual([true, false])
    expect([...boxes].map((box) => box.disabled)).toEqual([false, true])
    expect(dialog.textContent).toContain('1 af 2 sædskifter er tilladt.')
    expect(button(dialog, 'Gem')?.disabled).toBe(true)

    await click(boxes[0])
    expect(dialog.textContent).toContain(
      '1-0 kan ikke få noget sædskifte med dette valg.',
    )
    expect(button(dialog, 'Gem')?.disabled).toBe(true)
  })

  it('drops own sædskifter that the rule for small fields rules out', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined)
    const dialog = await open(
      {
        'field-a': {
          mode: 'blacklist',
          cropCodes: [],
          allowedRotationVariants: ['2'],
        },
      },
      onApply,
      vi.fn(),
      onlyFirst,
    )
    const boxes = dialog.querySelectorAll<HTMLInputElement>(
      'ul[aria-label="Sædskifter"] input',
    )

    expect([...boxes].map((box) => box.checked)).toEqual([false, false])
    expect(dialog.textContent).toContain(
      '1-0 kan ikke få noget sædskifte med dette valg.',
    )
    await click(boxes[0])
    await click(button(dialog, 'Gem'))

    expect(onApply).toHaveBeenCalledWith([])
  })

  it('keeps the dialog open with the reason when saving fails', async () => {
    const onClose = vi.fn()
    const dialog = await open(
      {},
      () => Promise.reject(new ApiError(409, 'Simuleringen er ændret.')),
      onClose,
    )

    await click(dialog.querySelector('ul[aria-label="Sædskifter"] input')!)
    await click(button(dialog, 'Gem'))

    expect(dialog.textContent).toContain('Simuleringen er ændret.')
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('ForbiddenCropsDialog', () => {
  const noRapeseed: FieldCropRule = { mode: 'blacklist', cropCodes: [22] }
  const open = async (
    rules: FieldCropRules,
    onApply: (forbidden: number[]) => Promise<void>,
  ) => {
    await act(async () =>
      root.render(
        createElement(ForbiddenCropsDialog, {
          fields: [field],
          rules,
          rotations,
          excludedCodes: [],
          crops: [
            {
              code: 1,
              name: 'Vårbyg',
              permanent: false,
              fixedWinterCoverCategory: null,
            },
            {
              code: 11,
              name: 'Vinterhvede',
              permanent: false,
              fixedWinterCoverCategory: null,
            },
            {
              code: 22,
              name: 'Vinterraps',
              permanent: false,
              fixedWinterCoverCategory: null,
            },
          ],
          offeredCodes: [1, 11, 22],
          general: noRapeseed,
          resolve: (next: FieldCropRules) => next,
          onApply,
          onClose: vi.fn(),
        }),
      ),
    )
    return document.querySelector('[role="dialog"]')!
  }
  const cropBox = (dialog: Element, name: string) =>
    [...dialog.querySelectorAll('ul ul label')]
      .find((label) => label.textContent?.endsWith(name))!
      .querySelector('input')!

  it('greys out what the rule for small fields rules out, without adding it to the field', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined)
    const dialog = await open({}, onApply)
    const rapeseed = cropBox(dialog, 'Vinterraps')

    expect(rapeseed.checked).toBe(false)
    expect(rapeseed.disabled).toBe(true)
    expect(
      rapeseed.closest('ul')!.closest('li')!.querySelector('input')!.disabled,
    ).toBe(true)
    expect(cropBox(dialog, 'Vårbyg').disabled).toBe(false)

    await click(cropBox(dialog, 'Vårbyg'))
    await click(button(dialog, 'Gem'))

    expect(onApply).toHaveBeenCalledWith([1])
  })

  it('keeps a crop the field itself already rules out', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined)
    const dialog = await open(
      { 'field-a': { mode: 'blacklist', cropCodes: [22] } },
      onApply,
    )

    await click(cropBox(dialog, 'Vårbyg'))
    await click(button(dialog, 'Gem'))

    expect(onApply).toHaveBeenCalledWith([1, 22])
  })
})
