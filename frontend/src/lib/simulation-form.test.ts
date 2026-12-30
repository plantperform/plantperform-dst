import { describe, expect, it } from 'vitest'

import type {
  AutumnCropOption,
  AutumnFertiliser,
  CropCodeOption,
  FarmingSystem,
  FertiliserPresetOption,
  FieldRecord,
  PermanentCropOption,
  RotationCategoryOption,
  Simulation,
} from '@/api/types'
import { STANDARD_PROFILE_ID } from '@/lib/economics-profiles'
import {
  maizeHarvestEffectPercent,
  maizeHarvestLabel,
} from '@/lib/nles5-detail-labels'
import {
  AUTUMN_N_EXTRA_LEACHING_PCT,
  autumnAllocationLabel,
  autumnCropGroups,
  autumnDraftFor,
  catchCropSowingLabel,
  chosenCropsFor,
  copiedNNormPercentages,
  cropsForFarmingSystem,
  CUSTOM_FERTILISER,
  DEFAULT_SIMULATION_FORM_VALUES,
  excludedCropCodesAfter,
  farmingSystemMismatchCount,
  farmingSystemMismatchMessage,
  forcedAutumnFertiliser,
  groupSelection,
  initialFormValues,
  irrigableFields,
  fieldIrrigatedCropCodes,
  irrigableSoilTypes,
  irrigatedCropOptions,
  irrigationLabel,
  keepOfferedIrrigation,
  withFieldIrrigation,
  isNNormOptionLocked,
  isPresetModified,
  isStepValid,
  keepListedAutumnDrafts,
  listedAutumnCrops,
  matchingRotationCount,
  nNormPercentagesFor,
  NO_FERTILISER,
  nNormPercentagesLabel,
  offersNoFertiliser,
  organicFertiliserChoice,
  organicFertiliserNLabel,
  orderCategoriesForFarmingSystem,
  organicNCeilingLabel,
  ownRotationVariantsOf,
  precedingCropValueLabel,
  rotationsIncludeMaize,
  selectedCountsByCategory,
  selectedInCategory,
  selectableRotationCategories,
  selectableRotationVariants,
  selectedRotations,
  selectRotationsWithinLimit,
  simulationFormSchema,
  SIMULATION_FORM_STEPS,
  PERMANENT_CROP_N_ABOVE_NORM,
  permanentCropCodesFor,
  permanentCropNDraftFor,
  permanentCropNLabel,
  withPermanentCropNDraft,
  simulationToFormValues,
  stepIndexOf,
  syncPermanentCropNDrafts,
  toCreateSimulationInput,
  toggleGroup,
  toggleNNormPercentage,
  withAutumnDraft,
  withCropChoice,
  withFarmingSystem,
  withoutUnusedRetiredRotations,
  type SimulationFormValues,
} from '@/lib/simulation-form'

// Brak ("1") is deliberately part of every category, the way the backend
// serves it, so the counting rules can be checked against it.
const BRAK = { rotationVariant: '1', cropSequence: ['Brak'], activeLen: 1 }

const CATEGORIES: RotationCategoryOption[] = [
  {
    category: 'Kvæg',
    croppingSystem: 'Konventionel',
    rotationCount: 3,
    rotations: [
      BRAK,
      {
        rotationVariant: '10',
        cropSequence: ['Vårbyg', 'Kløvergræs'],
        activeLen: 2,
      },
      {
        rotationVariant: '11',
        cropSequence: ['Majs', 'Majs'],
        activeLen: 2,
      },
    ],
  },
  {
    category: 'Plante',
    croppingSystem: 'Konventionel',
    rotationCount: 2,
    rotations: [
      BRAK,
      {
        rotationVariant: '20',
        cropSequence: ['Vinterhvede', 'Vinterraps'],
        activeLen: 2,
      },
    ],
  },
  {
    category: 'Økologisk kvæg',
    croppingSystem: 'Økologisk',
    rotationCount: 2,
    rotations: [
      BRAK,
      {
        rotationVariant: '30',
        cropSequence: ['Kløvergræs', 'Havre'],
        activeLen: 2,
      },
    ],
  },
]

// A form the user has filled in completely, used as the base for the cases
// that only change one field at a time.
const filledValues: SimulationFormValues = {
  ...DEFAULT_SIMULATION_FORM_VALUES,
  name: 'Sædskifte 2026',
  chosenCrops: ['Vårbyg', 'Vinterhvede'],
  rotationVariants: ['10', '20'],
  nNormPercentages: ['100'],
}

// The message for one field, or undefined when the field has no issue.
const messageFor = (
  values: SimulationFormValues,
  field: keyof SimulationFormValues,
): string | undefined => {
  const result = simulationFormSchema.safeParse(values)
  if (result.success) return undefined
  return result.error.issues.find((issue) => issue.path[0] === field)?.message
}

describe('step schemas', () => {
  it('accepts a completely filled form', () => {
    expect(simulationFormSchema.safeParse(filledValues).success).toBe(true)
    for (let index = 0; index < SIMULATION_FORM_STEPS.length; index += 1) {
      expect(isStepValid(index, filledValues)).toBe(true)
    }
  })

  it('accepts the default dyrkningspraksis values', () => {
    expect(
      isStepValid(stepIndexOf('practice'), DEFAULT_SIMULATION_FORM_VALUES),
    ).toBe(true)
  })

  it('requires a name', () => {
    expect(messageFor({ ...filledValues, name: '   ' }, 'name')).toBe(
      'Giv simuleringen et navn',
    )
    expect(
      isStepValid(stepIndexOf('basics'), { ...filledValues, name: '' }),
    ).toBe(false)
  })

  it('accepts only the two N-loft of the økologisk arealstøtte', () => {
    for (const organicNCeiling of [107, 65] as const) {
      expect(
        isStepValid(stepIndexOf('basics'), {
          ...filledValues,
          organicNCeiling,
        }),
      ).toBe(true)
    }
    expect(
      isStepValid(stepIndexOf('basics'), {
        ...filledValues,
        organicNCeiling: 80 as never,
      }),
    ).toBe(false)
  })

  it('requires at least one crop', () => {
    expect(
      messageFor({ ...filledValues, chosenCrops: [] }, 'chosenCrops'),
    ).toBe('Vælg mindst en afgrøde')
  })

  it('requires at least one rotation', () => {
    expect(
      messageFor({ ...filledValues, rotationVariants: [] }, 'rotationVariants'),
    ).toBe('Vælg mindst ét sædskifte')
  })

  it('requires 100 % and at most two lower N-norm levels', () => {
    expect(
      messageFor(
        { ...filledValues, nNormPercentages: ['80'] },
        'nNormPercentages',
      ),
    ).toBe('100 % skal altid være med')
    expect(
      messageFor(
        { ...filledValues, nNormPercentages: ['100', '90', '80', '70'] },
        'nNormPercentages',
      ),
    ).toBe('Vælg højst to niveauer under 100 %')
    expect(
      messageFor(
        { ...filledValues, nNormPercentages: ['100', '90', '80'] },
        'nNormPercentages',
      ),
    ).toBeUndefined()
  })

  it('starts with 100 % selected', () => {
    expect(DEFAULT_SIMULATION_FORM_VALUES.nNormPercentages).toEqual(['100'])
  })

  it('keeps the steps independent of each other', () => {
    const withoutName = { ...filledValues, name: '' }
    expect(isStepValid(stepIndexOf('basics'), withoutName)).toBe(false)
    expect(isStepValid(stepIndexOf('rotations'), withoutName)).toBe(true)
  })

  it('asks for the watered crops once a vandingsmark is chosen', () => {
    expect(
      messageFor(
        { ...filledValues, irrigatedImkIds: [7], irrigatedCropCodes: [] },
        'irrigatedCropCodes',
      ),
    ).toBe('Vælg de afgrøder, der vandes')
    expect(
      isStepValid(stepIndexOf('irrigation'), {
        ...filledValues,
        irrigatedImkIds: [7],
        irrigatedCropCodes: [1],
      }),
    ).toBe(true)
  })
})

describe('irrigation', () => {
  const field = (imkId: number | null, soilTypeNumber: number | null) =>
    ({ imkId, soilTypeNumber }) as FieldRecord

  it('offers only fields with an IMK id on JB 1-4', () => {
    const offered = [
      field(1, 4),
      field(2, 5),
      field(null, 2),
      field(3, null),
      field(4, 0),
    ]
    expect(irrigableFields(offered).map((each) => each.imkId)).toEqual([1])
  })

  it('sends no crops when no vandingsmark is chosen', () => {
    expect(
      toCreateSimulationInput({
        ...filledValues,
        irrigatedImkIds: [],
        irrigatedCropCodes: [1],
        irrigationExceptions: [
          { imkId: 7, addedCropCodes: [11], removedCropCodes: [] },
        ],
      }).irrigation,
    ).toEqual({ imkIds: [], cropCodes: [], exceptions: [] })
  })

  it('groups the vandingsmarker by JB', () => {
    expect(
      irrigableSoilTypes([field(1, 4), field(2, 3), field(3, 4)]).map(
        ({ soilTypeNumber, fields }) => [
          soilTypeNumber,
          fields.map((each) => each.imkId),
        ],
      ),
    ).toEqual([
      [3, [2]],
      [4, [1, 3]],
    ])
  })

  it('keeps only what a field adds to or removes from the shared crops', () => {
    const exceptions = withFieldIrrigation(
      [],
      7,
      [1, 22],
      [1, 11, 22],
      [11, 22],
    )
    expect(exceptions).toEqual([
      { imkId: 7, addedCropCodes: [11], removedCropCodes: [1] },
    ])
    expect(fieldIrrigatedCropCodes([1, 22, 216], exceptions[0])).toEqual([
      22, 216, 11,
    ])
    expect(
      withFieldIrrigation(exceptions, 7, [1, 22], [1, 11, 22], [1, 22]),
    ).toEqual([])
  })

  it('accepts a crop chosen only on one field', () => {
    expect(
      isStepValid(stepIndexOf('irrigation'), {
        ...filledValues,
        irrigatedImkIds: [7],
        irrigatedCropCodes: [],
        irrigationExceptions: [
          { imkId: 7, addedCropCodes: [11], removedCropCodes: [] },
        ],
      }),
    ).toBe(true)
  })

  it('drops watered crops that are no longer offered', () => {
    const exception = { imkId: 7, addedCropCodes: [11], removedCropCodes: [] }
    expect(keepOfferedIrrigation([1, 22], [exception], [1, 22])).toEqual({
      cropCodes: [1, 22],
      exceptions: [],
    })
    expect(keepOfferedIrrigation([1], [exception], [1, 11])).toBeNull()
  })

  it('adds the permanent crop of a chosen vandingsmark to the crop list', () => {
    const barley = { code: 1, name: 'Vårbyg', permanent: false }
    const grass = { code: 252, name: 'Permanent græs', permanent: true }
    const growing = (cropCode: number) =>
      ({ cropRotation: [{ cropCode }] }) as FieldRecord
    expect(
      irrigatedCropOptions([barley], [barley, grass], [growing(252)]),
    ).toEqual([barley, grass])
    expect(
      irrigatedCropOptions([barley], [barley, grass], [growing(1)]),
    ).toEqual([barley])
  })

  it('describes the choice in the grundlag', () => {
    expect(irrigationLabel(undefined)).toBe('Ingen')
    expect(
      irrigationLabel({ imkIds: [7], cropCodes: [1, 2], exceptions: [] }),
    ).toBe('1 mark, 2 afgrøder')
    expect(
      irrigationLabel({
        imkIds: [7, 8],
        cropCodes: [1],
        exceptions: [{ imkId: 7, addedCropCodes: [11], removedCropCodes: [] }],
      }),
    ).toBe('2 marker, 1 afgrøde, egne afgrøder på 1 mark')
  })
})

describe('fertiliser validation', () => {
  it('ignores the number fields when no fertiliser type is chosen', () => {
    const values: SimulationFormValues = {
      ...filledValues,
      fertiliserChoice: NO_FERTILISER,
      orgMineralN: '',
      mineralSharePct: '-5',
      nContentKgPerTon: 'ikke et tal',
    }
    expect(isStepValid(stepIndexOf('nitrogen'), values)).toBe(true)
  })

  it('validates the number fields once a fertiliser type is chosen', () => {
    const values: SimulationFormValues = {
      ...filledValues,
      fertiliserChoice: CUSTOM_FERTILISER,
      orgMineralN: '',
      mineralSharePct: '-5',
      nContentKgPerTon: 'ikke et tal',
    }
    expect(messageFor(values, 'orgMineralN')).toBe('Udfyld feltet')
    expect(messageFor(values, 'mineralSharePct')).toBe(
      'Mineralsk andel skal være større end 0 og højst 100 %',
    )
    expect(messageFor(values, 'nContentKgPerTon')).toBe('Angiv et tal')
  })

  it('rejects an empty field instead of falling back to the default', () => {
    const withFertiliser = {
      ...filledValues,
      fertiliserChoice: 'Kvæggylle',
    }
    for (const field of [
      'orgMineralN',
      'mineralSharePct',
      'nContentKgPerTon',
    ] as const) {
      expect(messageFor({ ...withFertiliser, [field]: '' }, field)).toBe(
        'Udfyld feltet',
      )
      expect(messageFor({ ...withFertiliser, [field]: '  ' }, field)).toBe(
        'Udfyld feltet',
      )
    }
  })

  it('accepts the values at the edges of the allowed ranges', () => {
    const values: SimulationFormValues = {
      ...filledValues,
      fertiliserChoice: 'Kvæggylle',
      orgMineralN: '0',
      mineralSharePct: '100',
      nContentKgPerTon: '0.1',
    }
    expect(isStepValid(stepIndexOf('nitrogen'), values)).toBe(true)
    expect(
      messageFor({ ...values, mineralSharePct: '0' }, 'mineralSharePct'),
    ).toBe('Mineralsk andel skal være større end 0 og højst 100 %')
    expect(
      messageFor({ ...values, mineralSharePct: '101' }, 'mineralSharePct'),
    ).toBe('Mineralsk andel skal være større end 0 og højst 100 %')
    expect(messageFor({ ...values, orgMineralN: '-1' }, 'orgMineralN')).toBe(
      'Skal være 0 eller mere',
    )
    expect(
      messageFor({ ...values, nContentKgPerTon: '0' }, 'nContentKgPerTon'),
    ).toBe('Angiv et N-indhold større end 0')
  })

  it('requires organic fertiliser for an økologisk simulation', () => {
    const organic: SimulationFormValues = {
      ...filledValues,
      farmingSystem: 'Økologisk',
      onlyOrganic: true,
    }
    expect(
      messageFor(
        { ...organic, fertiliserChoice: NO_FERTILISER },
        'fertiliserChoice',
      ),
    ).toBe('Økologisk kræver organisk gødning')
    expect(
      isStepValid(stepIndexOf('nitrogen'), {
        ...organic,
        fertiliserChoice: 'Kvæggylle',
        orgMineralN: '150',
      }),
    ).toBe(true)
  })

  it('does not check the organic N cap of an økologisk simulation', () => {
    const organic: SimulationFormValues = {
      ...filledValues,
      farmingSystem: 'Økologisk',
      onlyOrganic: true,
      fertiliserChoice: CUSTOM_FERTILISER,
    }
    for (const orgMineralN of ['', '0', '-1']) {
      expect(
        isStepValid(stepIndexOf('nitrogen'), { ...organic, orgMineralN }),
      ).toBe(true)
    }
  })

  it('labels the organic N as the whole norm for økologisk', () => {
    expect(
      organicFertiliserNLabel({
        farmingSystem: 'Konventionel',
        orgMineralN: 170,
      }),
    ).toBe('170 kg N/ha')
    expect(
      organicFertiliserNLabel({ farmingSystem: 'Økologisk', orgMineralN: 0 }),
    ).toBe('Hele N-normen')
  })

  it('compares only the mineral share with the preset for økologisk', () => {
    const preset: FertiliserPresetOption = {
      name: 'Kvæggylle',
      fertiliser: {
        farmingSystem: 'Konventionel',
        orgMineralN: 170,
        mineralSharePct: 70,
        onlyOrganic: false,
        nContentKgPerTon: 6,
        organicNCeiling: 107,
      },
    }
    const values = {
      fertiliserChoice: 'Kvæggylle',
      orgMineralN: '0',
      mineralSharePct: '70',
    }
    expect(
      isPresetModified({ ...values, farmingSystem: 'Konventionel' }, [preset]),
    ).toBe(true)
    expect(
      isPresetModified({ ...values, farmingSystem: 'Økologisk' }, [preset]),
    ).toBe(false)
    expect(
      isPresetModified(
        { ...values, farmingSystem: 'Økologisk', mineralSharePct: '75' },
        [preset],
      ),
    ).toBe(true)
  })

  it('offers no fertiliser only to a konventionel simulation', () => {
    expect(offersNoFertiliser('Konventionel')).toBe(true)
    expect(offersNoFertiliser('Økologisk')).toBe(false)
  })

  it('starts an økologisk simulation from the first preset', () => {
    const preset: FertiliserPresetOption = {
      name: 'Kvæggylle',
      fertiliser: {
        farmingSystem: 'Konventionel',
        orgMineralN: 30,
        mineralSharePct: 50,
        onlyOrganic: false,
        nContentKgPerTon: 5,
        organicNCeiling: 107,
      },
    }
    expect(organicFertiliserChoice([preset])).toBe('Kvæggylle')
    expect(organicFertiliserChoice([])).toBe(CUSTOM_FERTILISER)
  })
})

describe('farming system mismatch warning', () => {
  it('counts rotations that only exist under the other driftsform', () => {
    expect(
      farmingSystemMismatchCount(CATEGORIES, ['10', '30'], 'Konventionel'),
    ).toBe(1)
    expect(
      farmingSystemMismatchCount(CATEGORIES, ['10', '30'], 'Økologisk'),
    ).toBe(1)
  })

  it('never counts brak, which belongs to every category', () => {
    expect(farmingSystemMismatchCount(CATEGORIES, ['1'], 'Konventionel')).toBe(
      0,
    )
    expect(farmingSystemMismatchCount(CATEGORIES, ['1'], 'Økologisk')).toBe(0)
  })

  it('says nothing when every rotation matches', () => {
    expect(
      farmingSystemMismatchCount(CATEGORIES, ['10', '20'], 'Konventionel'),
    ).toBe(0)
  })

  it('names the other driftsform in the warning', () => {
    expect(farmingSystemMismatchMessage(2, 'Konventionel')).toBe(
      'Du har valgt 2 økologiske sædskifter til en konventionel simulering.',
    )
    expect(farmingSystemMismatchMessage(1, 'Økologisk')).toBe(
      'Du har valgt 1 konventionelle sædskifter til en økologisk simulering.',
    )
  })
})

describe('crop choice', () => {
  it('offers the crops of the simulation’s driftsform', () => {
    expect(cropsForFarmingSystem(CATEGORIES, 'Konventionel')).toEqual([
      'Brak',
      'Kløvergræs',
      'Majs',
      'Vinterhvede',
      'Vinterraps',
      'Vårbyg',
    ])
    expect(cropsForFarmingSystem(CATEGORIES, 'Økologisk')).toEqual([
      'Brak',
      'Havre',
      'Kløvergræs',
    ])
  })

  it('counts the rotations whose crops are all chosen', () => {
    const count = (chosenCrops: string[]) =>
      matchingRotationCount(CATEGORIES, { chosenCrops })
    // A crop that is not chosen is opted out, so one missing crop is enough.
    expect(count(['Kløvergræs'])).toBe(0)
    expect(count(['Kløvergræs', 'Vårbyg'])).toBe(1)
    expect(count(['Kløvergræs', 'Vårbyg', 'Havre'])).toBe(2)
    expect(count(['Brak'])).toBe(1)
    expect(count([])).toBe(0)
  })

  it('weighs the crops of every udgave, not only the first', () => {
    const own: RotationCategoryOption[] = [
      {
        category: 'Egne sædskifter',
        croppingSystem: null,
        rotationCount: 1,
        rotations: [
          {
            rotationVariant: 'own-1',
            cropSequence: ['Vinterhvede'],
            crops: ['Majs', 'Vinterhvede'],
            activeLen: 1,
          },
        ],
      },
    ]
    expect(cropsForFarmingSystem(own, 'Konventionel')).toEqual([
      'Majs',
      'Vinterhvede',
    ])
    expect(matchingRotationCount(own, { chosenCrops: ['Vinterhvede'] })).toBe(0)
    expect(
      matchingRotationCount(own, { chosenCrops: ['Majs', 'Vinterhvede'] }),
    ).toBe(1)
  })

  it('drops the selected rotations that no longer fit the crops', () => {
    expect(
      withCropChoice(CATEGORIES, {
        chosenCrops: ['Vårbyg', 'Kløvergræs'],
        rotationVariants: ['10', '20', '30'],
      }),
    ).toEqual({
      chosenCrops: ['Kløvergræs', 'Vårbyg'],
      rotationVariants: ['10'],
    })
  })

  it('keeps only the crops of the new driftsform when it changes', () => {
    expect(
      withFarmingSystem(
        CATEGORIES,
        {
          chosenCrops: ['Havre', 'Kløvergræs'],
          rotationVariants: ['30'],
        },
        'Konventionel',
      ),
    ).toEqual({
      chosenCrops: ['Kløvergræs'],
      rotationVariants: [],
    })
    const nothingChosen = {
      chosenCrops: [],
      rotationVariants: ['10'],
    }
    expect(withFarmingSystem(CATEGORIES, nothingChosen, 'Økologisk')).toBe(
      nothingChosen,
    )
  })

  it('takes an existing simulation’s crops from its rotations', () => {
    expect(
      chosenCropsFor(CATEGORIES, {
        rotationVariants: ['10', '30'],
        farmingSystem: 'Konventionel',
      }),
    ).toEqual(['Kløvergræs', 'Vårbyg'])
  })

  it('starts the requested rotations in their own driftsform', () => {
    const preset: FertiliserPresetOption = {
      name: 'Kvæggylle',
      fertiliser: {
        farmingSystem: 'Konventionel',
        orgMineralN: 30,
        mineralSharePct: 50,
        onlyOrganic: false,
        nContentKgPerTon: 5,
        organicNCeiling: 107,
      },
    }
    expect(
      initialFormValues(CATEGORIES, [preset], {
        rotationVariants: ['30'],
        farmingSystem: 'Økologisk',
      }),
    ).toEqual({
      ...DEFAULT_SIMULATION_FORM_VALUES,
      farmingSystem: 'Økologisk',
      rotationVariants: ['30'],
      chosenCrops: ['Havre', 'Kløvergræs'],
      fertiliserChoice: 'Kvæggylle',
      orgMineralN: '30',
      mineralSharePct: '50',
      onlyOrganic: true,
    })
    expect(
      initialFormValues(CATEGORIES, [preset], {
        rotationVariants: ['10'],
        farmingSystem: null,
      }),
    ).toEqual({
      ...DEFAULT_SIMULATION_FORM_VALUES,
      rotationVariants: ['10'],
      chosenCrops: ['Kløvergræs', 'Vårbyg'],
    })
  })
})

describe('selecting a group of crops', () => {
  const group = ['Vinterhvede', 'Vinterbyg']

  it('tells whether none, some or all of the group are selected', () => {
    expect(groupSelection(['Majs'], group)).toBe('none')
    expect(groupSelection(['Majs', 'Vinterbyg'], group)).toBe('some')
    expect(groupSelection(['Vinterbyg', 'Vinterhvede', 'Majs'], group)).toBe(
      'all',
    )
  })

  it('selects the rest of a group that is not fully selected', () => {
    expect(toggleGroup(['Majs'], group)).toEqual([
      'Majs',
      'Vinterhvede',
      'Vinterbyg',
    ])
    expect(toggleGroup(['Vinterbyg'], group)).toEqual([
      'Vinterbyg',
      'Vinterhvede',
    ])
  })

  it('clears a group that is fully selected and keeps the other crops', () => {
    expect(toggleGroup(['Majs', 'Vinterhvede', 'Vinterbyg'], group)).toEqual([
      'Majs',
    ])
  })
})

describe('excluded crops', () => {
  it('excludes the listed crops that are no longer included', () => {
    expect(excludedCropCodesAfter([], [11, 22, 1], [11, 1])).toEqual([22])
    expect(excludedCropCodesAfter([22], [11, 22, 1], [])).toEqual([11, 22, 1])
  })

  it('includes the listed crops again and keeps other exclusions', () => {
    expect(excludedCropCodesAfter([22, 310], [11, 22], [11, 22])).toEqual([310])
  })
})

describe('counting selected rotations', () => {
  it('counts a rotation once per category it appears in', () => {
    expect(selectedInCategory(CATEGORIES[0], ['1', '10'])).toBe(2)
    expect(selectedInCategory(CATEGORIES[1], ['1', '10'])).toBe(1)
  })

  it('reports brak under every category that offers it', () => {
    expect(selectedCountsByCategory(CATEGORIES, ['1'])).toEqual([
      { category: 'Kvæg', count: 1 },
      { category: 'Plante', count: 1 },
      { category: 'Økologisk kvæg', count: 1 },
    ])
  })

  it('leaves out categories with nothing selected', () => {
    expect(selectedCountsByCategory(CATEGORIES, ['20'])).toEqual([
      { category: 'Plante', count: 1 },
    ])
  })

  it('lists each selected rotation once, in selection order', () => {
    expect(
      selectedRotations(CATEGORIES, ['20', '1', '10']).map(
        (rotation) => rotation.rotationVariant,
      ),
    ).toEqual(['20', '1', '10'])
  })

  it('ignores a selected variant that no category offers', () => {
    expect(selectedRotations(CATEGORIES, ['10', '999'])).toHaveLength(1)
  })

  it('knows whether a chosen rotation grows maize', () => {
    expect(rotationsIncludeMaize(CATEGORIES, ['10', '20'])).toBe(false)
    expect(rotationsIncludeMaize(CATEGORIES, ['10', '11'])).toBe(true)
    expect(rotationsIncludeMaize(CATEGORIES, [])).toBe(false)
  })
})

describe('N-norm levels', () => {
  it('never lets 100 % be removed', () => {
    expect(toggleNNormPercentage(['100', '80'], '100')).toEqual(['100', '80'])
    expect(isNNormOptionLocked(['100'], '100')).toBe(true)
  })

  it('allows at most two levels below 100 %', () => {
    const two = toggleNNormPercentage(
      toggleNNormPercentage(['100'], '90'),
      '70',
    )
    expect(two).toEqual(['100', '90', '70'])
    expect(toggleNNormPercentage(two, '50')).toEqual(two)
    expect(isNNormOptionLocked(two, '50')).toBe(true)
    expect(isNNormOptionLocked(two, '90')).toBe(false)
    expect(toggleNNormPercentage(two, '90')).toEqual(['100', '70'])
  })

  it('keeps 100 % first', () => {
    expect(nNormPercentagesFor(['80'])).toEqual(['100', '80'])
    expect(nNormPercentagesFor(['100', '80'])).toEqual(['100', '80'])
  })

  it('gives a copy 100 % and the two highest levels still offered', () => {
    const offered = ['50', '60', '70', '80', '90', '100']
    expect(copiedNNormPercentages(['30', '60', '80', '90'], offered)).toEqual([
      '100',
      '90',
      '80',
    ])
    expect(copiedNNormPercentages(['100', '80'], offered)).toEqual([
      '100',
      '80',
    ])
  })

  it('sends the lower levels for an økologisk simulation too', () => {
    expect(
      toCreateSimulationInput({
        ...filledValues,
        farmingSystem: 'Økologisk',
        nNormPercentages: ['100', '80'],
      }).allowedNNormPercentages,
    ).toEqual(['100', '80'])
  })
})

describe('summary labels', () => {
  it('lists the N-norm levels from low to high', () => {
    expect(nNormPercentagesLabel(['100', '85', '95'])).toBe('85 %, 95 %, 100 %')
  })

  it('names the sowing interval or the daily basis of the catch crop', () => {
    expect(catchCropSowingLabel('24/8', false)).toBe(
      '21.-24. august (42%) · trappesats §37',
    )
    expect(catchCropSowingLabel('22/8', true)).toBe('22/8 · dagsbasis §38')
  })

  it('names the maize harvest interval and its effect', () => {
    expect(maizeHarvestLabel('15/9')).toBe('Til og med 15. september (28%)')
    expect(maizeHarvestLabel('13/10')).toBe('Efter 12. oktober (0%)')
    expect(maizeHarvestLabel('1/1')).toBe('1/1')
    expect(
      ['15/9', '29/9', '12/10', '13/10', ''].map(maizeHarvestEffectPercent),
    ).toEqual([28, 19, 10, 0, 19])
  })

  it('says whether the forfrugtsværdi counts', () => {
    expect(precedingCropValueLabel(true)).toBe('Regnes med')
    expect(precedingCropValueLabel(false)).toBe('Regnes ikke med')
  })
})

describe('efterårstildeling', () => {
  const winterRape: AutumnCropOption = {
    cropCode: 22,
    name: 'Vinterraps',
    group: 'Vinterraps',
    normMinKgNHa: 110,
    normMaxKgNHa: 159,
  }
  const winterWheat: AutumnCropOption = {
    cropCode: 11,
    name: 'Vinterhvede',
    group: 'Vinterkorn',
    normMinKgNHa: 120,
    normMaxKgNHa: 175,
  }
  const draft = (
    cropCode: number,
    kgNHa: string,
    fertiliserType: AutumnFertiliser = 'mineral',
  ) => ({ cropCode, kgNHa, fertiliserType })
  const conventional = {
    farmingSystem: 'Konventionel' as const,
    fertiliserChoice: 'Svinegylle',
    onlyOrganic: false,
    orgMineralN: '150',
  }

  it('sends nothing while it is off', () => {
    expect(
      toCreateSimulationInput({
        ...filledValues,
        autumnAllocations: [draft(22, '40')],
      }).fertiliser?.autumnAllocations,
    ).toEqual([])
  })

  it('sends the crops with an amount', () => {
    expect(
      toCreateSimulationInput({
        ...filledValues,
        ...conventional,
        autumnAllocationEnabled: true,
        autumnAllocations: [
          draft(22, '40', 'manure'),
          draft(11, ''),
          draft(10, '0'),
        ],
      }).fertiliser?.autumnAllocations,
    ).toEqual([{ cropCode: 22, kgNHa: 40, fertiliserType: 'manure' }])
  })

  it('sends the only kind of gødning there is', () => {
    expect(
      toCreateSimulationInput({
        ...filledValues,
        fertiliserChoice: NO_FERTILISER,
        autumnAllocationEnabled: true,
        autumnAllocations: [draft(22, '40', 'manure')],
      }).fertiliser?.autumnAllocations,
    ).toEqual([{ cropCode: 22, kgNHa: 40, fertiliserType: 'mineral' }])
  })

  it('only offers a choice where both kinds of gødning exist', () => {
    expect(forcedAutumnFertiliser(conventional)).toBeNull()
    expect(
      forcedAutumnFertiliser({
        ...conventional,
        fertiliserChoice: NO_FERTILISER,
      }),
    ).toBe('mineral')
    expect(forcedAutumnFertiliser({ ...conventional, orgMineralN: '0' })).toBe(
      'mineral',
    )
    expect(forcedAutumnFertiliser({ ...conventional, onlyOrganic: true })).toBe(
      'manure',
    )
    expect(
      forcedAutumnFertiliser({ ...conventional, farmingSystem: 'Økologisk' }),
    ).toBe('manure')
  })

  it('lists the crops of the chosen rotations', () => {
    const rotation = (rotationVariant: string, cropSequence: string[]) => ({
      rotationVariant,
      cropSequence,
      activeLen: cropSequence.length,
    })
    const categories: RotationCategoryOption[] = [
      {
        category: 'Plante',
        croppingSystem: 'Konventionel',
        rotationCount: 2,
        rotations: [
          rotation('1', ['Vårbyg', 'Vinterraps']),
          rotation('2', ['Vinterhvede']),
        ],
      },
    ]

    expect(
      listedAutumnCrops([winterRape, winterWheat], categories, ['1']),
    ).toEqual([winterRape])
    expect(
      listedAutumnCrops([winterRape, winterWheat], categories, ['1', '2']),
    ).toEqual([winterRape, winterWheat])
  })

  it('drops the amount of a crop that left the rotations', () => {
    expect(
      keepListedAutumnDrafts([draft(22, '40'), draft(11, '15')], [winterWheat]),
    ).toEqual([draft(11, '15')])
  })

  it('groups the crops in their order', () => {
    expect(
      autumnCropGroups([winterRape, winterWheat]).map(({ group }) => group),
    ).toEqual(['Vinterraps', 'Vinterkorn'])
  })

  it('replaces the draft of a crop', () => {
    expect(
      withAutumnDraft([draft(22, '40')], draft(22, '30', 'manure')),
    ).toEqual([draft(22, '30', 'manure')])
    expect(autumnDraftFor([], 22)).toEqual(draft(22, ''))
  })

  it('checks the amounts only while it is on', () => {
    const values = {
      ...filledValues,
      autumnAllocations: [draft(22, '-5')],
    }
    const stepIndex = stepIndexOf('nitrogen')

    expect(isStepValid(stepIndex, values)).toBe(true)
    expect(
      isStepValid(stepIndex, { ...values, autumnAllocationEnabled: true }),
    ).toBe(false)
  })

  it('names the allocations', () => {
    expect(autumnAllocationLabel([], String)).toBe('Fra')
    expect(
      autumnAllocationLabel(
        [{ cropCode: 22, kgNHa: 40, fertiliserType: 'mineral' }],
        (code) => `Afgrøde ${code}`,
      ),
    ).toBe('Afgrøde 22: 40 kg N/ha, handelsgødning')
  })

  it('states the extra weight of autumn N', () => {
    expect(Math.round(AUTUMN_N_EXTRA_LEACHING_PCT)).toBe(217)
  })
})

describe('kvælstof til permanente afgrøder', () => {
  const crops: CropCodeOption[] = [
    { code: 1, name: 'Vårbyg', permanent: false },
    { code: 250, name: 'Permanent græs, meget lavt udbytte', permanent: true },
    { code: 583, name: 'Juletræer og pyntegrønt', permanent: true },
  ]
  const field = (cropCode: number) =>
    ({ cropRotation: [{ cropCode, cropName: '' }] }) as FieldRecord
  const categories: RotationCategoryOption[] = [
    {
      category: 'Kvæg',
      croppingSystem: 'Konventionel',
      rotationCount: 2,
      rotations: [
        { rotationVariant: '10', cropSequence: ['Vårbyg'], activeLen: 1 },
        {
          rotationVariant: '89',
          cropSequence: ['Permanent græs, meget lavt udbytte'],
          activeLen: 1,
        },
      ],
    },
  ]
  const grass: PermanentCropOption = {
    cropCode: 250,
    name: 'Permanent græs, meget lavt udbytte',
    normMinKgNHa: 30,
    normMaxKgNHa: 30,
    maxKgNHa: 130,
    yieldNorm: 800,
    yieldUnit: 'FE/ha',
    hasEconomics: true,
  }

  it('lists the permanent crops the fields are locked to', () => {
    expect(
      permanentCropCodesFor(
        [field(583), field(1), field(583)],
        crops,
        categories,
        ['10'],
      ),
    ).toEqual([583])
  })

  it('adds permanent græs when a chosen rotation grows it', () => {
    expect(
      permanentCropCodesFor([field(583)], crops, categories, ['10', '89']),
    ).toEqual([250, 583])
  })

  it('keeps only the drafts of listed crops', () => {
    expect(
      syncPermanentCropNDrafts(
        [
          { cropCode: 250, kgNHa: '80' },
          { cropCode: 583, kgNHa: '40' },
        ],
        [583],
      ),
    ).toEqual([{ cropCode: 583, kgNHa: '40' }])
  })

  it('gives each draft the most its crop may get once the crops are loaded', () => {
    const drafts = [
      { cropCode: 250, kgNHa: '80', maxKgNHa: 200 },
      { cropCode: 583, kgNHa: '40' },
    ]
    expect(syncPermanentCropNDrafts(drafts, [250, 583], [grass])).toEqual([
      { cropCode: 250, kgNHa: '80', maxKgNHa: 130 },
      { cropCode: 583, kgNHa: '40' },
    ])
  })

  it('returns the same drafts when nothing changes', () => {
    const drafts = [{ cropCode: 250, kgNHa: '80', maxKgNHa: 130 }]
    expect(syncPermanentCropNDrafts(drafts, [250, 583], [grass])).toBe(drafts)
    expect(syncPermanentCropNDrafts(drafts, [250])).toBe(drafts)
  })

  it('gives a crop an empty draft with its most', () => {
    expect(permanentCropNDraftFor([], grass)).toEqual({
      cropCode: 250,
      kgNHa: '',
      maxKgNHa: 130,
    })
    expect(
      withPermanentCropNDraft(
        [{ cropCode: 583, kgNHa: '40' }],
        { cropCode: 250, kgNHa: '80', maxKgNHa: 130 },
      ),
    ).toEqual([
      { cropCode: 583, kgNHa: '40' },
      { cropCode: 250, kgNHa: '80', maxKgNHa: 130 },
    ])
  })

  it('sends nothing while it is off', () => {
    expect(
      toCreateSimulationInput({
        ...filledValues,
        permanentCropN: [{ cropCode: 250, kgNHa: '80' }],
      }).fertiliser?.permanentCropN,
    ).toEqual([])
  })

  it('sends the crops with an amount, 0 included', () => {
    expect(
      toCreateSimulationInput({
        ...filledValues,
        permanentCropNEnabled: true,
        permanentCropN: [
          { cropCode: 250, kgNHa: '80', maxKgNHa: 130 },
          { cropCode: 583, kgNHa: '' },
          { cropCode: 584, kgNHa: '0' },
        ],
      }).fertiliser?.permanentCropN,
    ).toEqual([
      { cropCode: 250, kgNHa: 80 },
      { cropCode: 584, kgNHa: 0 },
    ])
  })

  it('allows at most the norm plus the excess', () => {
    const values = (kgNHa: string): SimulationFormValues => ({
      ...filledValues,
      permanentCropNEnabled: true,
      permanentCropN: [{ cropCode: 250, kgNHa, maxKgNHa: 130 }],
    })
    expect(isStepValid(stepIndexOf('nitrogen'), values('130'))).toBe(true)
    expect(isStepValid(stepIndexOf('nitrogen'), values(''))).toBe(true)
    expect(messageFor(values('131'), 'permanentCropN')).toBe(
      `Angiv fra 0 til højst ${PERMANENT_CROP_N_ABOVE_NORM} kg N/ha over normen for hver afgrøde`,
    )
    expect(isStepValid(stepIndexOf('nitrogen'), values('-1'))).toBe(false)
  })

  it('labels the amounts, and the norm when there are none', () => {
    expect(permanentCropNLabel([], (code) => `Afgrøde ${code}`)).toBe('Normen')
    expect(
      permanentCropNLabel(
        [
          { cropCode: 250, kgNHa: 80 },
          { cropCode: 583, kgNHa: 40 },
        ],
        (code) => `Afgrøde ${code}`,
      ),
    ).toBe('Afgrøde 250: 80 kg N/ha · Afgrøde 583: 40 kg N/ha')
  })
})

describe('toCreateSimulationInput', () => {
  it('starts on Standard and keeps the economics profile out of the request', () => {
    expect(DEFAULT_SIMULATION_FORM_VALUES.economicsProfileId).toBe(
      STANDARD_PROFILE_ID,
    )
    expect(
      toCreateSimulationInput({
        ...filledValues,
        economicsProfileId: 'careful',
      }),
    ).toEqual(toCreateSimulationInput(filledValues))
  })

  it('sends the typed numbers and the trimmed name', () => {
    const values: SimulationFormValues = {
      ...filledValues,
      name: '  Sædskifte 2026  ',
      fertiliserChoice: 'Kvæggylle',
      orgMineralN: '42.5',
      mineralSharePct: '70',
      onlyOrganic: true,
      nContentKgPerTon: '5',
    }
    expect(toCreateSimulationInput(values)).toEqual({
      name: 'Sædskifte 2026',
      allowedRotationVariants: ['10', '20'],
      allowedNNormPercentages: ['100'],
      fertiliser: {
        farmingSystem: 'Konventionel',
        orgMineralN: 42.5,
        mineralSharePct: 70,
        onlyOrganic: true,
        nContentKgPerTon: 5,
        autumnAllocations: [],
        permanentCropN: [],
        organicNCeiling: 107,
      },
      catchCropSowingDate: '20/8',
      catchCropDailyBasis: false,
      maizeHarvestDate: '29/9',
      precisionFarming: false,
      earlySowing: true,
      intermediateCrop: true,
      catchCrop: true,
      irrigation: { imkIds: [], cropCodes: [], exceptions: [] },
      includePrecedingCropValue: true,
    })
  })

  it('sends the neutral fertiliser numbers when no type is chosen', () => {
    const values: SimulationFormValues = {
      ...filledValues,
      fertiliserChoice: NO_FERTILISER,
      // Left over from a draft where a fertiliser type was chosen.
      orgMineralN: '42.5',
      mineralSharePct: '70',
      nContentKgPerTon: '5',
    }
    expect(toCreateSimulationInput(values).fertiliser).toEqual({
      farmingSystem: 'Konventionel',
      orgMineralN: 0,
      mineralSharePct: 100,
      onlyOrganic: false,
      nContentKgPerTon: 6,
      autumnAllocations: [],
      permanentCropN: [],
      organicNCeiling: 107,
    })
  })

  it('sends the N-loft the user chose for an økologisk simulering', () => {
    const values: SimulationFormValues = {
      ...filledValues,
      farmingSystem: 'Økologisk',
      fertiliserChoice: 'Kvæggylle',
      organicNCeiling: 65,
    }
    expect(toCreateSimulationInput(values).fertiliser?.organicNCeiling).toBe(65)
  })

  it('sends the basic N-loft for konventionel, whatever an økologisk draft chose', () => {
    const values: SimulationFormValues = {
      ...filledValues,
      organicNCeiling: 65,
    }
    expect(toCreateSimulationInput(values).fertiliser?.organicNCeiling).toBe(
      107,
    )
  })

  it('forces onlyOrganic for an økologisk simulering', () => {
    const farmingSystem: FarmingSystem = 'Økologisk'
    const values: SimulationFormValues = {
      ...filledValues,
      farmingSystem,
      fertiliserChoice: 'Kvæggylle',
      orgMineralN: '30',
      mineralSharePct: '50',
      onlyOrganic: false,
    }
    const { fertiliser } = toCreateSimulationInput(values)
    expect(fertiliser?.farmingSystem).toBe('Økologisk')
    expect(fertiliser?.onlyOrganic).toBe(true)
  })

  it('sends no organic N cap for an økologisk simulering', () => {
    const values: SimulationFormValues = {
      ...filledValues,
      farmingSystem: 'Økologisk',
      fertiliserChoice: CUSTOM_FERTILISER,
      // Hidden for økologisk; left over from a konventionel draft.
      orgMineralN: 'ikke et tal',
      mineralSharePct: '50',
    }
    expect(toCreateSimulationInput(values).fertiliser?.orgMineralN).toBe(0)
  })

  it('sends the chosen sowing date for the interval and the daily basis', () => {
    expect(
      toCreateSimulationInput({
        ...filledValues,
        catchCropDailyBasis: false,
        catchCropSowingInterval: '28/8',
        catchCropSowingDate: '3/9',
      }).catchCropSowingDate,
    ).toBe('28/8')
    expect(
      toCreateSimulationInput({
        ...filledValues,
        catchCropDailyBasis: true,
        catchCropSowingInterval: '28/8',
        catchCropSowingDate: '3/9',
      }).catchCropSowingDate,
    ).toBe('3/9')
  })

  it('sends whether the forfrugtsværdi counts', () => {
    expect(
      toCreateSimulationInput(filledValues).includePrecedingCropValue,
    ).toBe(true)
    expect(
      toCreateSimulationInput({
        ...filledValues,
        includePrecedingCropValue: false,
      }).includePrecedingCropValue,
    ).toBe(false)
  })
})

describe('organicNCeilingLabel', () => {
  it('names the N-loft and the støtte it gives for økologisk', () => {
    expect(
      organicNCeilingLabel({
        farmingSystem: 'Økologisk',
        organicNCeiling: 107,
      }),
    ).toBe('107 kg N pr. ha harmoniareal · Basisstøtte')
    expect(
      organicNCeilingLabel({ farmingSystem: 'Økologisk', organicNCeiling: 65 }),
    ).toBe(
      '65 kg N pr. ha harmoniareal · Basisstøtte og tillæg for reduceret N-tilførsel',
    )
  })

  it('has none for konventionel, which ignores the N-loft', () => {
    expect(
      organicNCeilingLabel({
        farmingSystem: 'Konventionel',
        organicNCeiling: 107,
      }),
    ).toBeNull()
  })
})

describe('simulationToFormValues', () => {
  const kvaeggylle: FertiliserPresetOption = {
    name: 'Kvæggylle',
    fertiliser: {
      farmingSystem: 'Konventionel',
      orgMineralN: 30,
      mineralSharePct: 50,
      onlyOrganic: false,
      nContentKgPerTon: 5,
      organicNCeiling: 107,
    },
  }
  const simulation: Simulation = {
    id: 'sim-1',
    farmId: 'farm-1',
    name: 'Test2',
    createdAt: '2026-09-30T10:00:00Z',
    revision: 0,
    result: {} as Simulation['result'],
    constraints: {} as Simulation['constraints'],
    rotationVariants: ['10', '20'],
    nNormPercentages: ['95', '85'],
    fertiliser: kvaeggylle.fertiliser,
    catchCropSowingDate: '28/8',
    catchCropDailyBasis: false,
    maizeHarvestDate: '12/10',
    precisionFarming: true,
    earlySowing: false,
    intermediateCrop: true,
    catchCrop: false,
  }
  const offered = ['50', '60', '70', '80', '85', '90', '95', '100']

  it('reads the permanent crop N back from a saved simulation', () => {
    const saved: Simulation = {
      ...simulation,
      fertiliser: {
        ...kvaeggylle.fertiliser,
        permanentCropN: [{ cropCode: 583, kgNHa: 40 }],
      },
    }
    const values = simulationToFormValues(saved, [kvaeggylle], offered)
    expect(values.permanentCropNEnabled).toBe(true)
    expect(values.permanentCropN).toEqual([{ cropCode: 583, kgNHa: '40' }])
    expect(
      simulationToFormValues(simulation, [kvaeggylle], offered)
        .permanentCropNEnabled,
    ).toBe(false)
  })

  it('reads the efterårstildeling back from a saved simulation', () => {
    const saved: Simulation = {
      ...simulation,
      fertiliser: {
        ...simulation.fertiliser,
        autumnAllocations: [
          { cropCode: 22, kgNHa: 40, fertiliserType: 'manure' },
        ],
      },
    }
    const values = simulationToFormValues(saved, [kvaeggylle], offered)

    expect(values.autumnAllocationEnabled).toBe(true)
    expect(values.autumnAllocations).toEqual([
      { cropCode: 22, kgNHa: '40', fertiliserType: 'manure' },
    ])
    expect(
      simulationToFormValues(simulation, [kvaeggylle], offered)
        .autumnAllocationEnabled,
    ).toBe(false)
  })

  it('fills the form so the copy gets the same grundlag', () => {
    const irrigation = {
      imkIds: [7],
      cropCodes: [1],
      exceptions: [{ imkId: 7, addedCropCodes: [11], removedCropCodes: [] }],
    }
    const values = simulationToFormValues(
      { ...simulation, irrigation },
      [kvaeggylle],
      offered,
    )
    expect(values.fertiliserChoice).toBe('Kvæggylle')
    expect(toCreateSimulationInput(values)).toEqual({
      name: 'Test2 (kopi)',
      allowedRotationVariants: ['10', '20'],
      allowedNNormPercentages: ['100', '95', '85'],
      fertiliser: {
        ...kvaeggylle.fertiliser,
        autumnAllocations: [],
        permanentCropN: [],
      },
      catchCropSowingDate: '28/8',
      catchCropDailyBasis: false,
      maizeHarvestDate: '12/10',
      precisionFarming: true,
      earlySowing: false,
      intermediateCrop: true,
      catchCrop: false,
      irrigation,
      includePrecedingCropValue: true,
    })
  })

  it('brings older N-norm levels in line with a new simulation', () => {
    const values = simulationToFormValues(
      { ...simulation, nNormPercentages: ['30', '60', '80', '90'] },
      [kvaeggylle],
      offered,
    )
    expect(values.nNormPercentages).toEqual(['100', '90', '80'])
  })

  it('reads the fertiliser type from its numbers', () => {
    const withFertiliser = (orgMineralN: number, mineralSharePct: number) =>
      simulationToFormValues(
        {
          ...simulation,
          fertiliser: {
            ...simulation.fertiliser,
            orgMineralN,
            mineralSharePct,
          },
        },
        [kvaeggylle],
        offered,
      ).fertiliserChoice
    expect(withFertiliser(0, 100)).toBe(NO_FERTILISER)
    expect(withFertiliser(30, 50)).toBe('Kvæggylle')
    expect(withFertiliser(31, 50)).toBe(CUSTOM_FERTILISER)
  })

  it('reads an økologisk fertiliser type from its mineral share alone', () => {
    const organic = (orgMineralN: number, mineralSharePct: number) =>
      simulationToFormValues(
        {
          ...simulation,
          fertiliser: {
            ...simulation.fertiliser,
            farmingSystem: 'Økologisk',
            onlyOrganic: true,
            orgMineralN,
            mineralSharePct,
          },
        },
        [kvaeggylle],
        offered,
      )
    // Saved before the cap was dropped, and saved without one.
    for (const orgMineralN of [150, 0]) {
      const values = organic(orgMineralN, 50)
      expect(values.fertiliserChoice).toBe('Kvæggylle')
      expect(values.orgMineralN).toBe('30')
    }
    expect(organic(0, 100).fertiliserChoice).toBe(CUSTOM_FERTILISER)
  })

  it('copies the N-loft of an økologisk simulation', () => {
    const values = simulationToFormValues(
      {
        ...simulation,
        fertiliser: {
          ...simulation.fertiliser,
          farmingSystem: 'Økologisk',
          onlyOrganic: true,
          organicNCeiling: 65,
        },
      },
      [kvaeggylle],
      offered,
    )
    expect(values.organicNCeiling).toBe(65)
    expect(toCreateSimulationInput(values).fertiliser?.organicNCeiling).toBe(65)
  })

  it('keeps a sowing date on the daily basis', () => {
    const values = simulationToFormValues(
      { ...simulation, catchCropDailyBasis: true, catchCropSowingDate: '3/9' },
      [kvaeggylle],
      offered,
    )
    expect(values.catchCropSowingDate).toBe('3/9')
    expect(toCreateSimulationInput(values).catchCropSowingDate).toBe('3/9')
  })

  it('keeps the forfrugtsværdi choice and counts it when none is saved', () => {
    expect(
      simulationToFormValues(simulation, [kvaeggylle], offered)
        .includePrecedingCropValue,
    ).toBe(true)
    expect(
      simulationToFormValues(
        { ...simulation, includePrecedingCropValue: false },
        [kvaeggylle],
        offered,
      ).includePrecedingCropValue,
    ).toBe(false)
  })
})

describe('saving simulation settings', () => {
  it('does not couple saving to optimization', () => {
    expect(toCreateSimulationInput(filledValues)).not.toHaveProperty(
      'optimizeOnCreate',
    )
  })

  it('validates the review step independently of the action', () => {
    expect(
      isStepValid(stepIndexOf('confirm'), {
        ...filledValues,
      }),
    ).toBe(true)
  })
})

describe('own rotations in Ny simulering', () => {
  const library: RotationCategoryOption = {
    category: 'Konventionel, normal gødning',
    croppingSystem: 'Konventionel',
    rotationCount: 1,
    rotations: [
      { rotationVariant: '12', cropSequence: ['Vinterhvede'], activeLen: 1 },
    ],
  }
  const own = (count: number): RotationCategoryOption => ({
    category: 'Egne sædskifter',
    croppingSystem: null,
    rotationCount: count,
    rotations: Array.from({ length: count }, (_, index) => ({
      rotationVariant: `own-${index}`,
      cropSequence: ['Vårbyg'],
      activeLen: 1,
      name: `Eget ${index}`,
    })),
  })

  it('fits every driftsform, so it is neither a mismatch nor last', () => {
    const categories = [library, own(1)]
    expect(farmingSystemMismatchCount(categories, ['own-0'], 'Økologisk')).toBe(
      0,
    )
    expect(cropsForFarmingSystem(categories, 'Økologisk')).toEqual(['Vårbyg'])
    expect(
      orderCategoriesForFarmingSystem(categories, 'Økologisk').map(
        (category) => category.category,
      ),
    ).toEqual(['Egne sædskifter', 'Konventionel, normal gødning'])
  })

  it('selects at most 50 own rotations, but every library rotation', () => {
    const categories = [library, own(60)]
    const ownVariants = ownRotationVariantsOf(categories)
    const selected = selectRotationsWithinLimit(
      ['own-0'],
      [...own(60).rotations, ...library.rotations],
      ownVariants,
    )
    expect(selected.filter((variant) => ownVariants.has(variant))).toHaveLength(
      50,
    )
    expect(selected).toContain('12')
  })

  it('offers only own rotations and those the simulation already has', () => {
    const categories = [library, own(3)]
    const selectable = selectableRotationCategories(
      categories,
      new Set(['own-0']),
      ['own-2'],
    )
    expect(selectable[0]).toBe(library)
    expect(
      selectable[1].rotations.map((rotation) => rotation.rotationVariant),
    ).toEqual(['own-0', 'own-2'])
    expect(selectable[1].rotationCount).toBe(2)
    expect(
      selectableRotationVariants(
        ['12', 'own-0', 'own-1'],
        categories,
        selectable,
        new Set(['own-0']),
      ),
    ).toEqual(['12', 'own-0'])
    expect(selectableRotationCategories(categories, new Set(), [])).toEqual([
      library,
    ])
  })

  it('drops a chosen own rotation that is no longer listed anywhere', () => {
    const deleted = '3f2a6c1e-0b7d-4c9e-8a1f-2d3c4b5a6e7f'
    const created = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d'
    const categories = [library, own(1)]
    const selectable = selectableRotationCategories(
      categories,
      new Set(['own-0', created]),
      [],
    )
    expect(
      selectableRotationVariants(
        ['12', 'own-0', deleted, created, '99'],
        categories,
        selectable,
        new Set(['own-0', created]),
      ),
    ).toEqual(['12', 'own-0', created, '99'])
  })
})

describe('retired rotations in the simulation wizard', () => {
  const retired: RotationCategoryOption = {
    category: 'Udgåede konventionelle',
    croppingSystem: 'Konventionel',
    rotationCount: 2,
    rotations: [
      { rotationVariant: '27', cropSequence: ['Vårbyg'], activeLen: 1 },
      { rotationVariant: '28', cropSequence: ['Rug'], activeLen: 1 },
    ],
    retired: true,
  }
  const categories = [...CATEGORIES, retired]

  it('offers only the retired rotations the source simulation uses', () => {
    expect(withoutUnusedRetiredRotations(categories, ['10', '27'])).toEqual([
      ...CATEGORIES,
      { ...retired, rotationCount: 1, rotations: [retired.rotations[0]] },
    ])
    expect(withoutUnusedRetiredRotations(categories, ['10'])).toEqual(
      CATEGORIES,
    )
  })

  it('counts and keeps a used one like any other rotation', () => {
    const offered = withoutUnusedRetiredRotations(categories, ['10', '27'])
    expect(
      farmingSystemMismatchCount(offered, ['10', '27'], 'Konventionel'),
    ).toBe(0)
    expect(
      withCropChoice(offered, {
        chosenCrops: ['Vårbyg', 'Kløvergræs'],
        rotationVariants: ['10', '27'],
      }).rotationVariants,
    ).toEqual(['10', '27'])
    expect(cropsForFarmingSystem(offered, 'Konventionel')).not.toContain('Rug')
  })
})
