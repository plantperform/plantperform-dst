import { describe, expect, it } from 'vitest'

import { fromWire, toWire } from '@/api/wire'
import type {
  CropCodeOption,
  OptimizationSettings,
  RotationCandidateOption,
  RotationGroupSnapshot,
} from '@/api/types'
import {
  allowsCrop,
  fieldRotationCount,
  forbiddenCropCodes,
  offeredCropCodes,
  rotationCropsOf,
  withForbiddenCrops,
  withOwnRotation,
} from '@/lib/field-crop-rules'

const crops: CropCodeOption[] = [
  { code: 1, name: 'Vårbyg', permanent: false },
  { code: 11, name: 'Vinterhvede', permanent: false },
  { code: 22, name: 'Vinterraps', permanent: false },
  { code: 151, name: 'Kartofler', permanent: false },
]

const option = (
  rotationVariant: string,
  nNormPct: string,
  cropSequence: string[],
): RotationCandidateOption => ({
  ref: { rotationVariant, variant: rotationVariant, nNormPct },
  activeLen: cropSequence.length,
  cropSequence,
})

const ownGroup = (variants: number[][]): RotationGroupSnapshot => ({
  id: 'own',
  name: 'Eget sædskifte',
  revision: 1,
  farmingSystem: null,
  variants: variants.map((cropCodes, index) => ({
    id: String(index),
    positions: cropCodes.map((cropCode) => ({
      cropCode,
      allowedUndersownCropCodes: [],
    })),
  })),
})

describe('field crop rules', () => {
  it('reads and writes the backend names, keeping the field ids', () => {
    const settings = fromWire<Pick<OptimizationSettings, 'fieldCropRules'>>({
      fieldCropRules: { 'field-a': { mode: 'blacklist', afgrodeKoder: [151] } },
    })

    expect(settings.fieldCropRules).toEqual({
      'field-a': { mode: 'blacklist', cropCodes: [151] },
    })
    expect(toWire(settings)).toEqual({
      fieldCropRules: { 'field-a': { mode: 'blacklist', afgrodeKoder: [151] } },
    })
  })

  it('replaces one field rule and drops the rules of fields no longer in the simulation', () => {
    const rules = {
      'field-a': { mode: 'blacklist' as const, cropCodes: [151] },
      'field-b': { mode: 'whitelist' as const, cropCodes: [1, 11] },
      'field-gone': { mode: 'blacklist' as const, cropCodes: [22] },
    }
    const fieldIds = ['field-a', 'field-b']

    expect(withForbiddenCrops(rules, 'field-a', [1, 22], fieldIds)).toEqual({
      'field-a': { mode: 'blacklist', cropCodes: [1, 22] },
      'field-b': rules['field-b'],
    })
    expect(withForbiddenCrops(rules, 'field-a', [], fieldIds)).toEqual({
      'field-b': rules['field-b'],
    })
  })

  it('tells whether a rule allows a crop', () => {
    expect(allowsCrop({ mode: 'blacklist', cropCodes: [22] }, 22)).toBe(false)
    expect(allowsCrop({ mode: 'blacklist', cropCodes: [22] }, 1)).toBe(true)
    expect(allowsCrop({ mode: 'whitelist', cropCodes: [1] }, 1)).toBe(true)
    expect(allowsCrop({ mode: 'whitelist', cropCodes: [1] }, 22)).toBe(false)
  })

  it('reads a whitelist as the offered crops it leaves out', () => {
    expect(
      forbiddenCropCodes({ mode: 'blacklist', cropCodes: [151] }, [1, 11]),
    ).toEqual([151])
    expect(
      forbiddenCropCodes(
        { mode: 'whitelist', cropCodes: [1, 11] },
        [1, 11, 22],
      ),
    ).toEqual([22])
  })

  it('counts the sædskifter a field can still get', () => {
    const rotations = rotationCropsOf(
      [
        option('A', '100', ['Vårbyg', 'Vinterhvede']),
        option('A', '90', ['Vårbyg', 'Vinterhvede']),
        option('B', '100', ['Kartofler', 'Vårbyg']),
        option('C', '100', ['Vinterraps', 'Vinterhvede']),
      ],
      crops,
      {},
    )

    expect(offeredCropCodes(rotations, [], crops)).toEqual([1, 11, 22, 151])
    expect(fieldRotationCount(rotations, [], [])).toEqual({
      usable: 3,
      total: 3,
    })
    expect(fieldRotationCount(rotations, [], [151])).toEqual({
      usable: 2,
      total: 3,
    })
    expect(fieldRotationCount(rotations, [22], [1])).toEqual({
      usable: 0,
      total: 2,
    })
    expect(offeredCropCodes(rotations, [22], crops)).toEqual([1, 11, 151])
  })

  it('counts the manual edit a field has as one of its sædskifter', () => {
    const rotations = rotationCropsOf(
      [option('A', '100', ['Vinterraps', 'Vinterhvede'])],
      crops,
      {},
    )
    const year = (cropCode: number) => ({
      cropCode,
      cropName: '',
      undersownCropCode: null,
      undersownCropName: null,
    })
    const edited = {
      rotationId: 'A:A+manuel-ov[0:1]:100',
      cropRotation: [year(1), year(11)],
    }
    const library = { ...edited, rotationId: 'A:A:100' }

    expect(
      fieldRotationCount(withOwnRotation(rotations, edited), [], [22]),
    ).toEqual({ usable: 1, total: 2 })
    expect(
      fieldRotationCount(withOwnRotation(rotations, library), [], [22]),
    ).toEqual({ usable: 0, total: 1 })
  })

  it('takes own sædskifter from the simulation, also those the user cannot see', () => {
    const rotations = rotationCropsOf(
      [
        option('A', '100', ['Vårbyg', 'Vinterhvede']),
        option('own-1', '100', ['Vårbyg']),
      ],
      crops,
      { 'own-1': ownGroup([[22, 11]]), 'own-2': ownGroup([[151], [1]]) },
    )

    expect(offeredCropCodes(rotations, [], crops)).toEqual([1, 11, 22, 151])
    expect(fieldRotationCount(rotations, [], [22])).toEqual({
      usable: 2,
      total: 3,
    })
  })
})
