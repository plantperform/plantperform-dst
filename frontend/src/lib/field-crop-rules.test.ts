import { describe, expect, it } from 'vitest'

import { fromWire, toWire } from '@/api/wire'
import type {
  CropCodeOption,
  FieldRecord,
  OptimizationSettings,
  RotationCandidateOption,
  RotationGroupSnapshot,
} from '@/api/types'
import {
  allowRotations,
  allowsCrop,
  combinedRule,
  coveringSmallFieldRule,
  describeRotation,
  describeSmallFieldRule,
  effectiveRules,
  exemptSmallFields,
  fieldsByRule,
  fieldsRotationCount,
  forbidCrops,
  forbiddenCropCodes,
  offeredCropCodes,
  restrictionsError,
  rotationChoicesOf,
  rotationCropsOf,
  sharedAllowedRotations,
  sharedForbiddenCrops,
  smallFieldRuleNote,
  smallFields,
  withAllowedRotations,
  withForbiddenCrops,
  withoutRules,
  withSmallFieldExemption,
  withSmallFieldRule,
  type RotationCrops,
} from '@/lib/field-crop-rules'

const crops: CropCodeOption[] = [
  { code: 1, name: 'Vårbyg', permanent: false, fixedWinterCoverCategory: null },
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
  {
    code: 151,
    name: 'Kartofler',
    permanent: false,
    fixedWinterCoverCategory: null,
  },
]

const countFor = (
  rotations: RotationCrops[],
  excludedCodes: number[],
  forbiddenCodes: number[],
  field: Pick<FieldRecord, 'rotationId' | 'cropRotation'> = {
    rotationId: null,
    cropRotation: [],
  },
) =>
  fieldsRotationCount(
    [{ id: 'field', name: 'field', alias: null, ...field }],
    withForbiddenCrops({}, ['field'], forbiddenCodes),
    rotations,
    excludedCodes,
  )

const record = (
  id: string,
  areaHa: number,
  changes: Partial<FieldRecord> = {},
) =>
  ({
    id,
    name: id,
    alias: null,
    areaHa,
    rotationId: null,
    allowedRotationIds: [],
    cropRotation: [],
    ...changes,
  }) as unknown as FieldRecord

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

  it('replaces one field rule and keeps the rules of every other field', () => {
    const rules = {
      'field-a': { mode: 'blacklist' as const, cropCodes: [151] },
      'field-b': { mode: 'whitelist' as const, cropCodes: [1, 11] },
      'field-not-on-screen': { mode: 'blacklist' as const, cropCodes: [22] },
    }

    expect(withForbiddenCrops(rules, ['field-a'], [1, 22])).toEqual({
      ...rules,
      'field-a': { mode: 'blacklist', cropCodes: [1, 22] },
    })
    expect(withForbiddenCrops(rules, ['field-a'], [])).toEqual({
      'field-b': rules['field-b'],
      'field-not-on-screen': rules['field-not-on-screen'],
    })
  })

  it('keeps the other half of a rule when crops or sædskifter change', () => {
    const listed = withAllowedRotations({}, ['field-a', 'field-b'], ['12'])
    const both = withForbiddenCrops(listed, ['field-a'], [151])

    expect(both['field-a']).toEqual({
      mode: 'blacklist',
      cropCodes: [151],
      allowedRotationVariants: ['12'],
    })
    expect(withForbiddenCrops(both, ['field-a'], [])['field-a']).toEqual({
      mode: 'blacklist',
      cropCodes: [],
      allowedRotationVariants: ['12'],
    })
    expect(withAllowedRotations(listed, ['field-a', 'field-b'], [])).toEqual({})
  })

  it('names the fields that no sædskifte fits', () => {
    const rotations = [
      { rotationVariant: '12', cropCodes: [1, 11] },
      { rotationVariant: '14', cropCodes: [1, 151] },
    ]
    const fields = [
      { id: 'field-a', name: '1-0', rotationId: null, cropRotation: [] },
      { id: 'field-b', name: '2-0', rotationId: null, cropRotation: [] },
    ]
    const rules = withForbiddenCrops(
      withAllowedRotations({}, ['field-a'], ['14']),
      ['field-a', 'field-b'],
      [151],
    )

    expect(restrictionsError(fields, rules, rotations, [])).toBe(
      '1-0 kan ikke få noget sædskifte med sine begrænsninger.',
    )
    expect(restrictionsError(fields, rules, rotations, [11])).toBe(
      '1-0 og 2-0 kan ikke få noget sædskifte med deres begrænsninger.',
    )
  })

  it('gives the rule for small fields to the free fields below the limit', () => {
    const grass = {
      code: 252,
      name: 'Permanent græs',
      permanent: true,
      fixedWinterCoverCategory: null,
    }
    const year = (cropCode: number) => ({
      cropCode,
      cropName: '',
      undersownCropCode: null,
      undersownCropName: null,
    })
    const fields = [
      record('free', 1.9),
      record('own', 1.9),
      record('edge', 2),
      record('locked', 1, {
        rotationId: 'A:A:100',
        allowedRotationIds: ['A:A:100'],
      }),
      record('grass', 1, { cropRotation: [year(252)] }),
    ]
    const rule = {
      mode: 'blacklist' as const,
      cropCodes: [151],
      allowedRotationVariants: ['A', 'B'],
      areaBelowHa: 2,
    }
    const own = {
      own: {
        mode: 'blacklist' as const,
        cropCodes: [22],
        allowedRotationVariants: ['B', 'C'],
      },
    }

    expect(
      smallFields(fields, 2, [...crops, grass]).map((field) => field.id),
    ).toEqual(['free', 'own'])
    expect(effectiveRules(fields, own, rule, [...crops, grass])).toEqual({
      free: {
        mode: 'blacklist',
        cropCodes: [151],
        allowedRotationVariants: ['A', 'B'],
      },
      own: {
        mode: 'blacklist',
        cropCodes: [22, 151],
        allowedRotationVariants: ['B'],
      },
    })
    expect(effectiveRules(fields, own, null, crops)).toEqual(own)
    expect(
      combinedRule({ mode: 'whitelist', cropCodes: [1, 151] }, rule),
    ).toEqual({
      mode: 'whitelist',
      cropCodes: [1],
      allowedRotationVariants: ['A', 'B'],
    })
  })

  it('names a small field that no sædskifte fits under both rules', () => {
    const rotations = [
      { rotationVariant: '12', cropCodes: [1, 11] },
      { rotationVariant: '14', cropCodes: [1, 151] },
    ]
    const fields = [record('1-0', 1), record('2-0', 5)]
    const rules = effectiveRules(
      fields,
      withAllowedRotations({}, ['1-0', '2-0'], ['14']),
      { mode: 'blacklist', cropCodes: [151], areaBelowHa: 2 },
      crops,
    )

    expect(restrictionsError(fields, rules, rotations, [])).toBe(
      '1-0 kan ikke få noget sædskifte med sine begrænsninger.',
    )
  })

  it('keeps a rule for small fields only while it restricts something', () => {
    const rule = withSmallFieldRule(null, 2, forbidCrops([151]))

    expect(rule).toEqual({
      mode: 'blacklist',
      cropCodes: [151],
      areaBelowHa: 2,
    })
    expect(withSmallFieldRule(rule, 2.5, allowRotations(['A']))).toEqual({
      mode: 'blacklist',
      cropCodes: [151],
      allowedRotationVariants: ['A'],
      areaBelowHa: 2.5,
    })
    expect(withSmallFieldRule(rule, 2, forbidCrops([]))).toBeNull()
  })

  it('tells which chosen fields the rule for small fields also covers', () => {
    const rule = {
      mode: 'blacklist' as const,
      cropCodes: [151],
      areaBelowHa: 2.5,
    }

    expect(smallFieldRuleNote([record('1-0', 1)], rule, {}, crops)).toBe(
      'Reglen for små marker gælder også for 1-0, fordi den er under 2,5 ha.',
    )
    expect(
      smallFieldRuleNote([record('1-0', 1), record('2-0', 5)], rule, {}, crops),
    ).toBe(
      'Reglen for små marker gælder også for 1 af markerne, fordi den er under 2,5 ha.',
    )
    expect(smallFieldRuleNote([record('2-0', 5)], rule, {}, crops)).toBeNull()
  })

  it('gives the rule for small fields only when it covers every chosen field', () => {
    const rule = {
      mode: 'blacklist' as const,
      cropCodes: [22],
      allowedRotationVariants: ['1'],
      areaBelowHa: 2,
    }

    expect(coveringSmallFieldRule([record('1-0', 1)], rule, {}, crops)).toBe(
      rule,
    )
    expect(
      coveringSmallFieldRule(
        [record('1-0', 1), record('2-0', 5)],
        rule,
        {},
        crops,
      ),
    ).toBeNull()
    expect(coveringSmallFieldRule([], rule, {}, crops)).toBeNull()
    expect(
      coveringSmallFieldRule([record('1-0', 1)], null, {}, crops),
    ).toBeNull()
  })

  it('leaves a small field that is exempt to its own rule', () => {
    const fields = [record('1-0', 1), record('2-0', 1)]
    const rule = {
      mode: 'blacklist' as const,
      cropCodes: [151],
      areaBelowHa: 2,
    }
    const own = withSmallFieldExemption(
      withForbiddenCrops({}, ['2-0'], [22]),
      ['1-0', '2-0'],
      true,
    )

    expect(effectiveRules(fields, own, rule, crops)).toEqual({
      '2-0': {
        mode: 'blacklist',
        cropCodes: [22],
        exemptFromSmallFieldRule: true,
      },
    })
    expect(fieldsByRule(fields, own).map((group) => group.fields)).toEqual([
      [fields[1]],
    ])
    expect(withoutRules(own, ['2-0'])['2-0']).toEqual({
      mode: 'blacklist',
      cropCodes: [],
      exemptFromSmallFieldRule: true,
    })
    expect(withSmallFieldExemption(own, ['1-0'], false)).not.toHaveProperty(
      '1-0',
    )
    expect(exemptSmallFields(fields, 2, crops, own)).toEqual(fields)
    expect(smallFields(fields, 2, crops, own)).toEqual([])
    expect(smallFieldRuleNote([fields[0]], rule, own, crops)).toBeNull()
    expect(coveringSmallFieldRule([fields[0]], rule, own, crops)).toBeNull()
  })

  it('describes a rotation by its name and its crops', () => {
    const options = [
      {
        rotationVariant: '12',
        cropSequence: ['Vårbyg', 'Vinterhvede', 'Vinterhvede'],
        activeLen: 3,
      },
    ]

    expect(describeRotation(options, '12')).toBe(
      'Sædskifte 12 (Vårbyg · Vinterhvede ×2)',
    )
    expect(describeRotation(options, '99')).toBe('Sædskifte 99 (fravalgt)')
  })

  it('confirms the rule for small fields in one sentence', () => {
    const options = [
      {
        rotationVariant: '12',
        name: 'Korn',
        cropSequence: ['Vårbyg', 'Vinterhvede', 'Vinterhvede'],
        activeLen: 3,
      },
      {
        rotationVariant: '14',
        name: 'Sædskifte 1',
        cropSequence: ['Vårbyg', 'Kartofler'],
        activeLen: 2,
      },
    ]

    expect(
      describeSmallFieldRule(
        {
          mode: 'blacklist',
          cropCodes: [],
          allowedRotationVariants: ['14'],
          areaBelowHa: 2,
        },
        options,
        crops,
      ),
    ).toBe('Marker under 2 ha må kun få Sædskifte 1 (Vårbyg · Kartofler).')
    expect(
      describeSmallFieldRule(
        { mode: 'blacklist', cropCodes: [22, 151], areaBelowHa: 2.5 },
        options,
        crops,
      ),
    ).toBe('Marker under 2,5 ha må ikke få Vinterraps og Kartofler.')
    expect(
      describeSmallFieldRule(
        {
          mode: 'blacklist',
          cropCodes: [22],
          allowedRotationVariants: ['12', '14'],
          areaBelowHa: 2,
        },
        options,
        crops,
      ),
    ).toBe(
      'Marker under 2 ha må kun få Korn (Vårbyg · Vinterhvede ×2) og Sædskifte 1 (Vårbyg · Kartofler), men ikke Vinterraps.',
    )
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
    expect(countFor(rotations, [], [])).toEqual({
      usable: 3,
      total: 3,
    })
    expect(countFor(rotations, [], [151])).toEqual({
      usable: 2,
      total: 3,
    })
    expect(countFor(rotations, [22], [1])).toEqual({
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

    expect(countFor(rotations, [], [22], edited)).toEqual({
      usable: 1,
      total: 2,
    })
    expect(countFor(rotations, [], [22], library)).toEqual({
      usable: 0,
      total: 1,
    })
  })

  it('counts the sædskifter the chosen fields may get under their rules', () => {
    const rotations = rotationCropsOf(
      [
        option('A', '100', ['Vinterraps', 'Vinterhvede']),
        option('B', '100', ['Vårbyg']),
      ],
      crops,
      {},
    )
    const field = (id: string, rotationId: string | null) => ({
      id,
      name: id,
      alias: null,
      rotationId,
      cropRotation: [
        {
          cropCode: 1,
          cropName: '',
          undersownCropCode: null,
          undersownCropName: null,
        },
      ],
    })
    const rules = {
      a: {
        mode: 'blacklist' as const,
        cropCodes: [],
        allowedRotationVariants: ['A'],
      },
    }

    const forbidding = withForbiddenCrops(rules, ['a', 'b'], [22])

    expect(
      fieldsRotationCount([field('a', null)], forbidding, rotations, []),
    ).toEqual({ usable: 0, total: 1 })
    expect(
      fieldsRotationCount(
        [field('a', 'A:A+manuel-ov[0:1]:100'), field('b', null)],
        forbidding,
        rotations,
        [],
      ),
    ).toEqual({ usable: 2, total: 3 })
  })

  it('starts several fields from what any of them may get', () => {
    const rules = {
      a: {
        mode: 'blacklist' as const,
        cropCodes: [151],
        allowedRotationVariants: ['1', '2'],
      },
      b: {
        mode: 'blacklist' as const,
        cropCodes: [22],
        allowedRotationVariants: ['2', '3'],
      },
    }

    expect(sharedAllowedRotations(['a', 'b'], rules)).toEqual({
      rotationVariants: ['1', '2', '3'],
      mixed: true,
    })
    expect(sharedAllowedRotations(['a', 'c'], rules)).toEqual({
      rotationVariants: [],
      mixed: true,
    })
    expect(sharedForbiddenCrops(['a', 'b'], rules, [])).toEqual({
      cropCodes: [151, 22],
      mixed: true,
    })
    expect(sharedForbiddenCrops(['a'], rules, [])).toEqual({
      cropCodes: [151],
      mixed: false,
    })
  })

  it('groups the fields that have the same rule', () => {
    const rules = {
      a: { mode: 'blacklist' as const, cropCodes: [1, 11] },
      b: { mode: 'blacklist' as const, cropCodes: [11, 1] },
      c: {
        mode: 'blacklist' as const,
        cropCodes: [1, 11],
        allowedRotationVariants: ['2'],
      },
    }

    expect(
      fieldsByRule(
        [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
        rules,
      ).map((group) => group.fields.map((field) => field.id)),
    ).toEqual([['a', 'b'], ['c']])
  })

  it('takes own sædskifter from the simulation, also those the user cannot see', () => {
    const groups = {
      'own-1': ownGroup([[22, 11]]),
      'own-2': ownGroup([[151], [1]]),
    }
    const rotations = rotationCropsOf(
      [
        option('A', '100', ['Vårbyg', 'Vinterhvede']),
        option('A', '80', ['Vårbyg', 'Vinterhvede']),
        option('own-1', '100', ['Vårbyg']),
      ],
      crops,
      groups,
    )

    expect(offeredCropCodes(rotations, [], crops)).toEqual([1, 11, 22, 151])
    expect(countFor(rotations, [], [22])).toEqual({
      usable: 2,
      total: 3,
    })
    expect(
      rotationChoicesOf(rotations, crops, groups).map((choice) => [
        choice.rotationVariant,
        choice.name,
        choice.cropSequence,
      ]),
    ).toEqual([
      ['A', null, ['Vårbyg', 'Vinterhvede']],
      ['own-1', 'Eget sædskifte', ['Vinterraps', 'Vinterhvede']],
      ['own-2', 'Eget sædskifte', ['Kartofler']],
    ])
  })
})
