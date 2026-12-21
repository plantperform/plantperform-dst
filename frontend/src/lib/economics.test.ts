import { describe, expect, it } from 'vitest'

import {
  applyOverrideEdits,
  categoryPrices,
  type CropEconomics,
  cropRestoreEffect,
  cropSources,
  cropTotals,
  cropYieldPct,
  customisedBreakdownLine,
  dbDeltaBar,
  dbDeltaScale,
  describeBudgetSoil,
  describeNames,
  describePriceCrops,
  describeProfileChanges,
  type EconomicsAssumptions,
  type EconomicsLine,
  fertiliserNote,
  formatChangeCount,
  formatDbDkk,
  formatEconomicsNumber,
  formatSignedDkk,
  formatYieldPct,
  guideFertiliserPrices,
  hasIrrigatedBudget,
  isCropCustomised,
  isPriceCustomised,
  isQuantityCustomised,
  isYieldCustomised,
  lineGroupId,
  lineQuantity,
  manurePrices,
  mineralFertiliserPrices,
  NO_OVERRIDES,
  parseEconomicsInput,
  parseNetPriceInput,
  parseYieldPctInput,
  priceChangesOutsideCrops,
  priceCrops,
  priceValue,
  type ProfileChange,
  profileChanges,
  profileChangesTitle,
  profileDbEffect,
  quantityUnitLabel,
  sameOverrides,
  sharedCustomisedPrices,
  sharedPriceEffect,
  standardLineQuantity,
  standardYield,
  stepYieldPct,
  withoutCropChanges,
  withoutProfileChange,
  withoutProfileChanges,
  withPriceOverride,
  withQuantityOverride,
  withShownQuantity,
  withYieldPct,
  YIELD_ADJUSTMENT_ID,
  yieldHint,
  yieldLines,
} from '@/lib/economics'

const line = (
  id: string,
  quantity: number,
  quantityUnit: string,
  priceId: string,
): EconomicsLine => ({
  id,
  label: id,
  quantity,
  quantityUnit,
  quantityId: null,
  priceId,
  followsYield: false,
})

const crop = (
  cropCode: number,
  cropName: string,
  parts: Partial<Pick<CropEconomics, 'revenue' | 'subsidies'>> & {
    fertiliser?: EconomicsLine[]
    fieldWork?: EconomicsLine[]
    drying?: EconomicsLine[]
    other?: EconomicsLine[]
  },
): CropEconomics => {
  const ownQuantity = (entry: EconomicsLine) => ({
    ...entry,
    quantityId: `${cropCode}/${entry.id}`,
  })
  return {
    cropCode,
    cropName,
    precedingCropValueKgNHa: 0,
    revenue: (parts.revenue ?? []).map((entry) => ({
      ...entry,
      followsYield: true,
    })),
    subsidies: (parts.subsidies ?? []).map(ownQuantity),
    costs: {
      fertiliser: (parts.fertiliser ?? []).map(ownQuantity),
      otherFertilisers: [],
      seed: [],
      cropProtection: [],
      fieldWork: (parts.fieldWork ?? []).map(ownQuantity),
      drying: (parts.drying ?? []).map((entry) => ({
        ...ownQuantity(entry),
        followsYield: true,
      })),
      other: (parts.other ?? []).map(ownQuantity),
    },
  }
}

const RAPESEED = crop(22, 'Vinterraps', {
  revenue: [line('grain', 44, 'hkg/ha', 'rapeseedPrice')],
  subsidies: [line('basicPayment', 1, 'ha', 'basicPayment')],
  fieldWork: [
    line('ploughing', 1, 'gange', 'ploughing'),
    line('spraying', 7, 'gange', 'spraying'),
  ],
})

const PEAS = crop(30, 'Ærter', {
  fieldWork: [
    line('ploughing', 1, 'gange', 'ploughing'),
    line('spraying', 2, 'gange', 'spraying'),
  ],
})

const ASSUMPTIONS: EconomicsAssumptions = {
  soilTypeNumber: 6,
  farmingSystem: 'Konventionel',
  prices: [
    {
      id: 'rapeseedPrice',
      label: 'Salgspris',
      unit: 'kr/hkg',
      valueDkk: 335,
      source: 'SEGES',
    },
    {
      id: 'basicPayment',
      label: 'Grundbetaling',
      unit: 'kr/ha',
      valueDkk: 1575,
      source: 'Prisliste',
    },
    {
      id: 'ploughing',
      label: 'Pløjning med pakning',
      unit: 'kr/gang',
      valueDkk: 825,
      source: 'SEGES',
    },
    {
      id: 'spraying',
      label: 'Sprøjtning',
      unit: 'kr/gang',
      valueDkk: 160,
      source: 'SEGES',
    },
  ],
  crops: [RAPESEED, PEAS],
  soilVariants: {},
}

const BARLEY = crop(1, 'Vårbyg', {
  revenue: [
    line('Udbytte', 66, 'hkg/ha', 'barleyPrice'),
    line('Halm', 3500, 'kg/ha', 'strawPrice'),
  ],
})
const WITH_BARLEY: EconomicsAssumptions = {
  ...ASSUMPTIONS,
  prices: [
    ...ASSUMPTIONS.prices,
    {
      id: 'barleyPrice',
      label: 'Salgspris',
      unit: 'kr/hkg',
      valueDkk: 140,
      source: 'SEGES',
    },
    {
      id: 'strawPrice',
      label: 'Halmpris',
      unit: 'kr/kg',
      valueDkk: 0.6,
      source: 'SEGES',
    },
  ],
  crops: [...ASSUMPTIONS.crops, BARLEY],
}

const POTATOES = crop(152, 'Spisekartofler', {
  revenue: [
    line('Sorterede kartofler', 371, 'hkg/ha', 'sortedPrice'),
    line('Frasorterede kartofler', 66, 'hkg/ha', 'culledPrice'),
  ],
})
const WITH_POTATOES: EconomicsAssumptions = {
  ...ASSUMPTIONS,
  prices: [
    ...ASSUMPTIONS.prices,
    {
      id: 'sortedPrice',
      label: 'Salgspris, sorterede kartofler',
      unit: 'kr/hkg',
      valueDkk: 150,
      source: 'SEGES',
    },
    {
      id: 'culledPrice',
      label: 'Salgspris, frasorterede kartofler',
      unit: 'kr/hkg',
      valueDkk: 13,
      source: 'SEGES',
    },
  ],
  crops: [...ASSUMPTIONS.crops, POTATOES],
}

const WHEAT = crop(11, 'Vinterhvede', {
  revenue: [line('Udbytte', 84, 'hkg/ha', 'wheatPrice')],
  fertiliser: [
    line('Handelsgødning, N', 206, 'kg N/ha', 'nitrogen'),
    line('Udbringning, handelsgødning', 1, 'ha', 'spreading'),
  ],
  drying: [line('Tørring, korn', 8400, 'kg/ha', 'drying')],
})
const WITH_WHEAT: EconomicsAssumptions = {
  ...ASSUMPTIONS,
  prices: [
    ...ASSUMPTIONS.prices,
    {
      id: 'wheatPrice',
      label: 'Salgspris',
      unit: 'kr/hkg',
      valueDkk: 145,
      source: 'SEGES',
    },
    {
      id: 'nitrogen',
      label: 'Handelsgødning, kvælstof (N)',
      unit: 'kr/kg N',
      valueDkk: 12.5,
      source: 'SEGES',
    },
    {
      id: 'spreading',
      label: 'Handelsgødning, udbringning',
      unit: 'kr/ha',
      valueDkk: 115,
      source: 'SEGES',
    },
    {
      id: 'drying',
      label: 'Tørring, korn',
      unit: 'kr/kg',
      valueDkk: 0.1,
      source: 'SEGES',
    },
  ],
  crops: [...ASSUMPTIONS.crops, WHEAT],
}

describe('cropTotals', () => {
  it('multiplies each quantity by its unit price', () => {
    const totals = cropTotals(ASSUMPTIONS, NO_OVERRIDES, RAPESEED)
    expect(totals.revenueDkkHa).toBe(14740)
    expect(totals.subsidyDkkHa).toBe(1575)
    expect(totals.costsDkkHa.fieldWork).toBe(1945)
    expect(totals.totalCostsDkkHa).toBe(1945)
  })

  it('counts the costs in the category Andet in the total costs', () => {
    const fenced = crop(251, 'Permanent græs', {
      fieldWork: [line('ploughing', 1, 'gange', 'ploughing')],
      other: [line('Hegn/vedligehold', 1, 'ha', 'fencing')],
    })
    const assumptions: EconomicsAssumptions = {
      ...ASSUMPTIONS,
      prices: [
        ...ASSUMPTIONS.prices,
        {
          id: 'fencing',
          label: 'Hegn/vedligehold',
          unit: 'kr/ha',
          valueDkk: 150,
          source: 'SEGES',
        },
      ],
      crops: [...ASSUMPTIONS.crops, fenced],
    }
    const totals = cropTotals(assumptions, NO_OVERRIDES, fenced)
    expect(totals.costsDkkHa.other).toBe(150)
    expect(totals.totalCostsDkkHa).toBe(totals.costsDkkHa.fieldWork + 150)
  })

  it('changes every crop that uses a shared price', () => {
    const overrides = withPriceOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      'ploughing',
      900,
    )
    expect(
      cropTotals(ASSUMPTIONS, overrides, RAPESEED).costsDkkHa.fieldWork,
    ).toBe(2020)
    expect(cropTotals(ASSUMPTIONS, overrides, PEAS).costsDkkHa.fieldWork).toBe(
      1220,
    )
  })

  it('changes a quantity for one crop only', () => {
    const overrides = withQuantityOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      RAPESEED,
      'spraying',
      5,
    )
    expect(
      cropTotals(ASSUMPTIONS, overrides, RAPESEED).costsDkkHa.fieldWork,
    ).toBe(1625)
    expect(cropTotals(ASSUMPTIONS, overrides, PEAS).costsDkkHa.fieldWork).toBe(
      1145,
    )
  })
})

describe('profileDbEffect', () => {
  it('gives the dækningsbidrag of every crop in a profile and what it moves', () => {
    expect(profileDbEffect(ASSUMPTIONS, NO_OVERRIDES)).toEqual([
      { cropCode: 22, cropName: 'Vinterraps', dbDkkHa: 14370, deltaDkkHa: 0 },
      { cropCode: 30, cropName: 'Ærter', dbDkkHa: -1145, deltaDkkHa: 0 },
    ])
    const moreWork = withQuantityOverride(
      ASSUMPTIONS,
      withPriceOverride(ASSUMPTIONS, NO_OVERRIDES, 'spraying', 150),
      PEAS,
      'ploughing',
      2,
    )
    expect(profileDbEffect(ASSUMPTIONS, moreWork)).toEqual([
      { cropCode: 22, cropName: 'Vinterraps', dbDkkHa: 14440, deltaDkkHa: 70 },
      { cropCode: 30, cropName: 'Ærter', dbDkkHa: -1950, deltaDkkHa: -805 },
    ])
  })

  it('places each move on a scale from the largest fall to the largest rise', () => {
    const scale = dbDeltaScale([300, -100, 0])
    expect(scale).toEqual({ down: 100, up: 300 })
    expect(dbDeltaBar(300, scale)).toEqual({ axis: 0.25, width: 0.75 })
    expect(dbDeltaBar(-100, scale)).toEqual({ axis: 0.25, width: 0.25 })
    expect(dbDeltaBar(0, scale)).toEqual({ axis: 0.25, width: 0 })
  })

  it('draws no bar when no crop moves', () => {
    const scale = dbDeltaScale([0])
    expect(scale).toEqual({ down: 0, up: 0 })
    expect(dbDeltaBar(0, scale)).toEqual({ axis: 0, width: 0 })
  })
})

describe('sameOverrides', () => {
  it('compares the changes whatever order they were made in', () => {
    const left = {
      prices: { spraying: 150, ploughing: 700 },
      quantities: {},
      cropCorrections: {},
      yieldPct: { '22': 10 },
    }
    const right = {
      prices: { ploughing: 700, spraying: 150 },
      quantities: {},
      cropCorrections: {},
      yieldPct: { '22': 10 },
    }
    expect(sameOverrides(left, right)).toBe(true)
    expect(sameOverrides(NO_OVERRIDES, NO_OVERRIDES)).toBe(true)
  })

  it('tells a changed, an added and a removed value apart', () => {
    const base = {
      prices: { spraying: 150 },
      quantities: {},
      yieldPct: {},
      cropCorrections: {},
    }
    expect(sameOverrides(base, { ...base, prices: { spraying: 160 } })).toBe(
      false,
    )
    expect(sameOverrides(base, { ...base, yieldPct: { '22': 5 } })).toBe(false)
    expect(sameOverrides(base, NO_OVERRIDES)).toBe(false)
  })
})

describe('dækningsbidrag', () => {
  it('gives the dækningsbidrag as income and subsidy minus costs', () => {
    const totals = cropTotals(ASSUMPTIONS, NO_OVERRIDES, RAPESEED)
    expect(totals.dbDkkHa).toBe(14740 + 1575 - 1945)
    expect(formatDbDkk(totals.dbDkkHa)).toBe('14.370')
    expect(formatDbDkk(-1234)).toBe('−1.234')
  })
})

describe('one crop', () => {
  it('restores every change in one crop, shared prices included', () => {
    const rapeseedYield = withYieldPct(NO_OVERRIDES, RAPESEED, 10)
    const rapeseedSpraying = withQuantityOverride(
      ASSUMPTIONS,
      rapeseedYield,
      RAPESEED,
      'spraying',
      5,
    )
    const ploughing = withPriceOverride(
      ASSUMPTIONS,
      rapeseedSpraying,
      'ploughing',
      900,
    )
    const peasSpraying = withQuantityOverride(
      ASSUMPTIONS,
      ploughing,
      PEAS,
      'spraying',
      3,
    )
    const restored = withoutCropChanges(ASSUMPTIONS, peasSpraying, RAPESEED)
    expect(isCropCustomised(restored, RAPESEED)).toBe(false)
    expect(isPriceCustomised(restored, 'ploughing')).toBe(false)
    expect(isQuantityCustomised(restored, PEAS, 'spraying')).toBe(true)
  })

  it('tells which group a line or the yield adjustment belongs to', () => {
    expect(lineGroupId(RAPESEED, 'grain')).toBe('revenue')
    expect(lineGroupId(RAPESEED, YIELD_ADJUSTMENT_ID)).toBe('revenue')
    expect(lineGroupId(RAPESEED, 'basicPayment')).toBe('subsidy')
    expect(lineGroupId(RAPESEED, 'spraying')).toBe('fieldWork')
    expect(lineGroupId(RAPESEED, 'missing')).toBeNull()
  })

  it('names each source of its prices once', () => {
    expect(cropSources(ASSUMPTIONS, RAPESEED)).toEqual(['SEGES', 'Prisliste'])
  })
})

describe('overrides', () => {
  it('restores the standard when the value is cleared or typed back', () => {
    const changed = withPriceOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      'spraying',
      175,
    )
    expect(isPriceCustomised(changed, 'spraying')).toBe(true)
    expect(
      isPriceCustomised(
        withPriceOverride(ASSUMPTIONS, changed, 'spraying', null),
        'spraying',
      ),
    ).toBe(false)
    expect(
      isPriceCustomised(
        withPriceOverride(ASSUMPTIONS, changed, 'spraying', 160),
        'spraying',
      ),
    ).toBe(false)

    const lessSpraying = withQuantityOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      RAPESEED,
      'spraying',
      6,
    )
    expect(isQuantityCustomised(lessSpraying, RAPESEED, 'spraying')).toBe(true)
    expect(
      isQuantityCustomised(
        withQuantityOverride(
          ASSUMPTIONS,
          lessSpraying,
          RAPESEED,
          'spraying',
          7,
        ),
        RAPESEED,
        'spraying',
      ),
    ).toBe(false)
  })

  it('marks a crop as customised when one of its prices or quantities differs', () => {
    const rapeseedOnly = withQuantityOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      RAPESEED,
      'spraying',
      5,
    )
    expect(isCropCustomised(rapeseedOnly, RAPESEED)).toBe(true)
    expect(isCropCustomised(rapeseedOnly, PEAS)).toBe(false)

    const sharedPrice = withPriceOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      'ploughing',
      900,
    )
    expect(isCropCustomised(sharedPrice, RAPESEED)).toBe(true)
    expect(isCropCustomised(sharedPrice, PEAS)).toBe(true)
  })
})

describe('yield percentage', () => {
  it('raises or lowers the yield of one crop and leaves its costs alone', () => {
    const [grain] = RAPESEED.revenue
    const moreYield = withYieldPct(NO_OVERRIDES, RAPESEED, 10)
    expect(lineQuantity(moreYield, RAPESEED, grain)).toBeCloseTo(48.4)
    expect(
      cropTotals(ASSUMPTIONS, moreYield, RAPESEED).revenueDkkHa,
    ).toBeCloseTo(16214)
    expect(cropTotals(ASSUMPTIONS, moreYield, RAPESEED).costsDkkHa).toEqual(
      cropTotals(ASSUMPTIONS, NO_OVERRIDES, RAPESEED).costsDkkHa,
    )
    expect(
      lineQuantity(withYieldPct(NO_OVERRIDES, RAPESEED, -25), RAPESEED, grain),
    ).toBe(33)
    expect(isCropCustomised(moreYield, RAPESEED)).toBe(true)
    expect(isCropCustomised(moreYield, PEAS)).toBe(false)
  })

  it('leaves the sale quantity to the percentage', () => {
    const [grain] = RAPESEED.revenue
    const overrides = withQuantityOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      RAPESEED,
      grain.id,
      42,
    )
    expect(overrides).toEqual(NO_OVERRIDES)
    expect(lineQuantity(overrides, RAPESEED, grain)).toBe(44)
  })

  it('goes back to the standard when the percentage is cleared or set to 0', () => {
    const moreYield = withYieldPct(NO_OVERRIDES, RAPESEED, 10)
    expect(cropYieldPct(moreYield, RAPESEED)).toBe(10)
    expect(isYieldCustomised(moreYield, RAPESEED)).toBe(true)
    expect(
      isYieldCustomised(withYieldPct(moreYield, RAPESEED, null), RAPESEED),
    ).toBe(false)
    expect(
      isYieldCustomised(withYieldPct(moreYield, RAPESEED, 0), RAPESEED),
    ).toBe(false)
  })

  it('steps the percentage by 5 and stays above -100', () => {
    expect(stepYieldPct(10, 1)).toBe(15)
    expect(stepYieldPct(-90, -1)).toBe(-95)
    expect(stepYieldPct(-95, -1)).toBe(-95)
  })

  it('reads a percentage above -100 and shows its sign', () => {
    expect(parseYieldPctInput('12,5')).toEqual({ value: 12.5 })
    expect(parseYieldPctInput('-15')).toEqual({ value: -15 })
    expect(parseYieldPctInput('−15')).toEqual({ value: -15 })
    expect(parseYieldPctInput('+10')).toEqual({ value: 10 })
    expect(parseYieldPctInput('-0,145')).toEqual({ value: -0.15 })
    expect(parseYieldPctInput('-100')).toEqual({
      error: 'Skriv et tal over −100.',
    })
    expect(parseYieldPctInput('mere')).toEqual({ error: 'Skriv et tal.' })
    expect(formatYieldPct(10)).toBe('+10')
    expect(formatYieldPct(-12.5)).toBe('−12,5')
    expect(formatYieldPct(0)).toBe('0')
  })
})

describe('yieldHint', () => {
  it('tells what the percentage does to grain and straw', () => {
    expect(yieldHint(NO_OVERRIDES, BARLEY)).toBe(
      'Normen er 66 hkg kerne og 3.500 kg halm pr. ha. Procenten ændrer begge, men ikke omkostningerne.',
    )
    expect(yieldHint(withYieldPct(NO_OVERRIDES, BARLEY, 10), BARLEY)).toBe(
      '+10 % giver 72,6 hkg kerne og 3.850 kg halm pr. ha. Omkostningerne ændrer sig ikke.',
    )
  })

  it('leaves the straw out for a crop without it', () => {
    expect(yieldHint(NO_OVERRIDES, RAPESEED)).toBe(
      'Normen er 44 hkg pr. ha. Procenten ændrer mængden, men ikke omkostningerne.',
    )
    expect(yieldHint(withYieldPct(NO_OVERRIDES, RAPESEED, -25), RAPESEED)).toBe(
      '−25 % giver 33 hkg pr. ha. Omkostningerne ændrer sig ikke.',
    )
    expect(yieldHint(NO_OVERRIDES, PEAS)).toBe('')
  })

  it('counts the culled potatoes in the yield, not only the sorted ones', () => {
    expect(yieldLines(POTATOES).map((entry) => entry.label)).toEqual([
      'Sorterede kartofler',
      'Frasorterede kartofler',
    ])
    expect(standardYield(POTATOES)).toBe(437)
    expect(standardYield(BARLEY)).toBe(66)
    expect(yieldHint(NO_OVERRIDES, POTATOES)).toBe(
      'Normen er 437 hkg pr. ha. Procenten ændrer mængden, men ikke omkostningerne.',
    )
    expect(yieldHint(withYieldPct(NO_OVERRIDES, POTATOES, 10), POTATOES)).toBe(
      '+10 % giver 480,7 hkg pr. ha. Omkostningerne ændrer sig ikke.',
    )
  })

  it('sends both potato prices to the prices step', () => {
    const overrides = withPriceOverride(
      WITH_POTATOES,
      withPriceOverride(WITH_POTATOES, NO_OVERRIDES, 'culledPrice', 20),
      'sortedPrice',
      160,
    )
    expect(
      profileChanges(WITH_POTATOES, overrides).map((change) => [
        change.label,
        change.guideStep,
      ]),
    ).toEqual([
      ['Salgspris, sorterede kartofler', 1],
      ['Salgspris, frasorterede kartofler', 1],
    ])
  })
})

describe('soil variants', () => {
  const ON_SAND = {
    ploughing: [
      { id: 'ploughing', value: 825 },
      { id: 'ploughingOnSand', value: 700 },
    ],
    '30/spraying': [
      { id: '30/spraying', value: 2 },
      { id: '30/sprayingOnSand', value: 3 },
    ],
  }
  const WITH_SAND: EconomicsAssumptions = {
    ...ASSUMPTIONS,
    soilVariants: { ...ON_SAND, ploughingOnSand: ON_SAND.ploughing },
  }
  const changed = withQuantityOverride(
    WITH_SAND,
    withPriceOverride(WITH_SAND, NO_OVERRIDES, 'ploughing', 900),
    PEAS,
    'spraying',
    4,
  )

  it('sets a changed price or quantity on every soil type', () => {
    expect(changed.prices).toEqual({ ploughing: 900, ploughingOnSand: 900 })
    expect(changed.quantities).toEqual({
      '30/spraying': 4,
      '30/sprayingOnSand': 4,
    })
  })

  it('leaves out the soil types where the value is already the standard', () => {
    expect(
      withPriceOverride(WITH_SAND, NO_OVERRIDES, 'ploughing', 700).prices,
    ).toEqual({ ploughing: 700 })
    expect(
      withQuantityOverride(WITH_SAND, NO_OVERRIDES, PEAS, 'spraying', 3)
        .quantities,
    ).toEqual({ '30/spraying': 3 })
  })

  it('restores a price or quantity on every soil type', () => {
    expect(
      withPriceOverride(WITH_SAND, changed, 'ploughing', null).prices,
    ).toEqual({})
    expect(
      withPriceOverride(WITH_SAND, changed, 'ploughing', 825).prices,
    ).toEqual({})
    expect(
      withQuantityOverride(WITH_SAND, changed, PEAS, 'spraying', null)
        .quantities,
    ).toEqual({})
    expect(
      withQuantityOverride(WITH_SAND, changed, PEAS, 'spraying', 2).quantities,
    ).toEqual({})
    const ploughing = profileChanges(WITH_SAND, changed).find(
      (change) => change.key === 'price:ploughing',
    )
    if (!ploughing) throw new Error('price:ploughing is missing')
    expect(withoutProfileChange(WITH_SAND, changed, ploughing).prices).toEqual(
      {},
    )
  })

  it('counts a price once when crops on the farm use it on different soil types', () => {
    const peasOnSand = crop(31, 'Ærter på sand', {
      fieldWork: [line('ploughing', 1, 'gange', 'ploughingOnSand')],
    })
    const mixed: EconomicsAssumptions = {
      ...WITH_SAND,
      prices: [
        ...ASSUMPTIONS.prices,
        {
          id: 'ploughingOnSand',
          label: 'Pløjning med pakning',
          unit: 'kr/gang',
          valueDkk: 700,
          source: 'SEGES',
        },
      ],
      crops: [RAPESEED, PEAS, peasOnSand],
    }
    expect(
      priceCrops(mixed, 'ploughingOnSand').map((entry) => entry.cropName),
    ).toEqual(['Vinterraps', 'Ærter', 'Ærter på sand'])
    expect(
      profileChanges(
        mixed,
        withPriceOverride(mixed, NO_OVERRIDES, 'ploughing', 900),
      ),
    ).toMatchObject([
      {
        key: 'price:ploughing',
        cropLabels: ['22 - Vinterraps', '30 - Ærter', '31 - Ærter på sand'],
      },
    ])
  })
})

describe('restoring and merging a profile', () => {
  it('restores only the changes the farm shows', () => {
    const elsewhere = {
      prices: { 'sale:[999,"Konventionel",""]': 200 },
      quantities: {},
      cropCorrections: {},
      yieldPct: { '999': 5 },
    }
    expect(
      withoutProfileChanges(
        ASSUMPTIONS,
        withYieldPct(
          withPriceOverride(ASSUMPTIONS, elsewhere, 'ploughing', 700),
          RAPESEED,
          10,
        ),
      ),
    ).toEqual(elsewhere)
  })

  it("applies only the guide's own edits on top of the latest profile", () => {
    const opened = {
      prices: { a: 1, b: 2 },
      quantities: {},
      cropCorrections: {},
      yieldPct: { '1': 5 },
    }
    const edited = {
      prices: { a: 1, c: 3 },
      quantities: { q: 4 },
      cropCorrections: {},
      yieldPct: { '1': 5 },
    }
    const latest = {
      prices: { a: 10, b: 2, d: 7 },
      quantities: {},
      cropCorrections: {},
      yieldPct: { '1': 6 },
    }
    expect(applyOverrideEdits(latest, opened, edited)).toEqual({
      prices: { a: 10, c: 3, d: 7 },
      quantities: { q: 4 },
      cropCorrections: {},
      yieldPct: { '1': 6 },
    })
  })
})

describe('profileChanges', () => {
  const overrides = withYieldPct(
    withQuantityOverride(
      ASSUMPTIONS,
      withPriceOverride(
        ASSUMPTIONS,
        withPriceOverride(ASSUMPTIONS, NO_OVERRIDES, 'ploughing', 700),
        'rapeseedPrice',
        350,
      ),
      PEAS,
      'spraying',
      3,
    ),
    RAPESEED,
    10,
  )

  it('lists the yield, each changed price once and each changed quantity', () => {
    expect(profileChanges(ASSUMPTIONS, overrides)).toEqual([
      {
        key: 'yield:22',
        kind: 'yield',
        label: 'Udbytte i forhold til normen',
        cropLabels: ['22 - Vinterraps'],
        from: '0 %',
        to: '+10 %',
        guideStep: 3,
      },
      {
        key: 'price:rapeseedPrice',
        kind: 'price',
        label: 'Salgspris',
        cropLabels: ['22 - Vinterraps'],
        from: '335 kr/hkg',
        to: '350 kr/hkg',
        guideStep: 1,
      },
      {
        key: 'price:ploughing',
        kind: 'price',
        label: 'Pløjning med pakning',
        cropLabels: ['22 - Vinterraps', '30 - Ærter'],
        from: '825 kr/gang',
        to: '700 kr/gang',
        guideStep: 4,
      },
      {
        key: 'quantity:30/spraying',
        kind: 'quantity',
        label: 'spraying, mængde',
        cropLabels: ['30 - Ærter'],
        from: '2 gange',
        to: '3 gange',
        guideStep: null,
      },
    ])
    expect(profileChanges(ASSUMPTIONS, NO_OVERRIDES)).toEqual([])
  })

  it('sends a changed gødning price to the Gødning step', () => {
    expect(
      profileChanges(
        WITH_WHEAT,
        withPriceOverride(WITH_WHEAT, NO_OVERRIDES, 'nitrogen', 14),
      ),
    ).toMatchObject([
      {
        label: 'Handelsgødning, kvælstof (N)',
        from: '12,5 kr/kg N',
        to: '14 kr/kg N',
        guideStep: 2,
      },
    ])
  })

  it('names a changed straw price and keeps it out of the guide steps', () => {
    expect(
      profileChanges(
        WITH_BARLEY,
        withPriceOverride(WITH_BARLEY, NO_OVERRIDES, 'strawPrice', 0.7),
      ),
    ).toMatchObject([{ label: 'Halmpris', guideStep: null }])
  })

  it('counts the changes in a heading', () => {
    expect(profileChangesTitle(0)).toBe(
      'Ingen ændringer i forhold til Standard',
    )
    expect(profileChangesTitle(1)).toBe('1 ændring i forhold til Standard')
    expect(profileChangesTitle(3)).toBe('3 ændringer i forhold til Standard')
    expect(formatChangeCount(0)).toBe('Ingen ændringer')
    expect(formatChangeCount(1)).toBe('1 ændring')
    expect(formatChangeCount(3)).toBe('3 ændringer')
  })

  it('sums up the changes of a profile by kind', () => {
    const change = (
      kind: ProfileChange['kind'],
      cropLabel: string,
    ): ProfileChange => ({
      key: `${kind}:${cropLabel}`,
      kind,
      label: '',
      cropLabels: [cropLabel],
      from: '',
      to: '',
      guideStep: null,
    })
    expect(describeProfileChanges([])).toBe('Samme tal som Standard')
    expect(describeProfileChanges([change('yield', 'Vårbyg')])).toBe(
      'Udbytte for Vårbyg',
    )
    expect(
      describeProfileChanges([
        change('yield', 'Vårbyg'),
        change('yield', 'Vinterbyg'),
        change('yield', 'Vinterraps'),
        change('yield', 'Ærter'),
        change('price', 'Vinterraps'),
        change('quantity', 'Vinterbyg'),
      ]),
    ).toBe('Udbytte for 4 afgrøder, 1 pris og 1 mængde')
    expect(
      describeProfileChanges([
        change('price', 'Vårbyg'),
        change('price', 'Ærter'),
        change('quantity', 'Vårbyg'),
        change('quantity', 'Ærter'),
        change('quantity', 'Vinterraps'),
      ]),
    ).toBe('2 priser og 3 mængder')
  })

  it('restores one change and keeps the others', () => {
    const keysWithout = (key: string) => {
      const change = profileChanges(ASSUMPTIONS, overrides).find(
        (entry) => entry.key === key,
      )
      if (!change) throw new Error(`${key} is missing`)
      return profileChanges(
        ASSUMPTIONS,
        withoutProfileChange(ASSUMPTIONS, overrides, change),
      ).map((entry) => entry.key)
    }
    expect(keysWithout('yield:22')).toEqual([
      'price:rapeseedPrice',
      'price:ploughing',
      'quantity:30/spraying',
    ])
    expect(keysWithout('price:ploughing')).toEqual([
      'yield:22',
      'price:rapeseedPrice',
      'quantity:30/spraying',
    ])
    expect(keysWithout('quantity:30/spraying')).toEqual([
      'yield:22',
      'price:rapeseedPrice',
      'price:ploughing',
    ])
  })
})

describe('shared prices', () => {
  it('names the crops that use a price', () => {
    expect(
      priceCrops(ASSUMPTIONS, 'ploughing').map((entry) => entry.cropName),
    ).toEqual(['Vinterraps', 'Ærter'])
    expect(priceCrops(ASSUMPTIONS, 'rapeseedPrice')).toEqual([RAPESEED])
  })

  it('tells what a new price does to the dækningsbidrag of each crop', () => {
    expect(
      sharedPriceEffect(ASSUMPTIONS, NO_OVERRIDES, 'spraying', 150),
    ).toMatchObject([
      { cropCode: 22, cropName: 'Vinterraps', deltaDkkHa: 70 },
      { cropCode: 30, cropName: 'Ærter', deltaDkkHa: 20 },
    ])
  })

  it('shows the figures of each crop before and after a new price', () => {
    const [rapeseed] = sharedPriceEffect(
      ASSUMPTIONS,
      NO_OVERRIDES,
      'spraying',
      150,
    )
    expect(
      rapeseed.after.totalCostsDkkHa - rapeseed.before.totalCostsDkkHa,
    ).toBe(-70)
    expect(rapeseed.after.revenueDkkHa).toBe(rapeseed.before.revenueDkkHa)
    expect(rapeseed.after.dbDkkHa - rapeseed.before.dbDkkHa).toBe(70)
  })

  it('tells which crops a crop takes back with it when it is restored', () => {
    const ploughing = withPriceOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      'ploughing',
      1000,
    )
    expect(
      sharedCustomisedPrices(ASSUMPTIONS, ploughing, RAPESEED).map(
        (price) => price.id,
      ),
    ).toEqual(['ploughing'])
    expect(cropRestoreEffect(ASSUMPTIONS, ploughing, RAPESEED)).toMatchObject([
      { cropCode: 22, cropName: 'Vinterraps', deltaDkkHa: 175 },
      { cropCode: 30, cropName: 'Ærter', deltaDkkHa: 175 },
    ])

    const moreSpraying = withQuantityOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      RAPESEED,
      'spraying',
      8,
    )
    expect(sharedCustomisedPrices(ASSUMPTIONS, moreSpraying, RAPESEED)).toEqual(
      [],
    )
    expect(
      cropRestoreEffect(ASSUMPTIONS, moreSpraying, RAPESEED),
    ).toMatchObject([{ cropCode: 22, cropName: 'Vinterraps', deltaDkkHa: 160 }])
  })

  it('names the crops of a price, or all of them at once', () => {
    expect(describePriceCrops(ASSUMPTIONS, 'rapeseedPrice')).toBe(
      '22 - Vinterraps',
    )
    expect(describePriceCrops(ASSUMPTIONS, 'ploughing')).toBe('Alle 2 afgrøder')
  })
})

describe('gødning', () => {
  it('prices the kvælstofnorm as handelsgødning in the standard', () => {
    expect(
      cropTotals(WITH_WHEAT, NO_OVERRIDES, WHEAT).costsDkkHa.fertiliser,
    ).toBe(206 * 12.5 + 115)
    expect(PEAS.costs.fertiliser).toEqual([])
  })

  it('lists the prices of the Gødning step', () => {
    expect(
      categoryPrices(WITH_WHEAT, 'fertiliser').map((price) => price.id),
    ).toEqual(['nitrogen', 'spreading'])
  })

  it('lists the husdyrgødning prices per tonne although no budget row uses them', () => {
    const manure: EconomicsAssumptions = {
      ...WITH_WHEAT,
      prices: [
        ...WITH_WHEAT.prices,
        {
          id: 'manureSpreading',
          label: 'Udbringning, husdyrgødning',
          unit: 'kr/ton',
          valueDkk: 24,
          source: 'SEGES',
        },
        {
          id: 'manurePurchase',
          label: 'Husdyrgødning, køb',
          unit: 'kr/ton',
          valueDkk: 0,
          source: 'Bruger-angivet',
        },
      ],
      manureSpreadingPriceId: 'manureSpreading',
      manurePurchasePriceId: 'manurePurchase',
    }
    expect(manurePrices(manure).map((price) => price.id)).toEqual([
      'manureSpreading',
      'manurePurchase',
    ])
    expect(
      categoryPrices(manure, 'fertiliser').map((price) => price.id),
    ).toEqual(['nitrogen', 'spreading'])
    const bought = withPriceOverride(manure, NO_OVERRIDES, 'manurePurchase', 15)
    expect(priceValue(manure, bought, 'manurePurchase')).toBe(15)
    expect(priceValue(manure, bought, 'manureSpreading')).toBe(24)
    expect(manurePrices(WITH_WHEAT)).toEqual([])
    expect(mineralFertiliserPrices(manure).map((price) => price.id)).toEqual([
      'nitrogen',
      'spreading',
    ])
  })

  it('finds no handelsgødning prices when only husdyrgødning is spread', () => {
    const organic: EconomicsAssumptions = {
      ...ASSUMPTIONS,
      prices: [
        {
          id: 'manureSpreading',
          label: 'Udbringning, husdyrgødning',
          unit: 'kr/ton',
          valueDkk: 24,
          source: 'SEGES',
        },
      ],
      manureSpreadingPriceId: 'manureSpreading',
      crops: [
        crop(11, 'Vinterhvede', {
          fertiliser: [
            line('Udbringning, husdyrgødning', 20, 'ton/ha', 'manureSpreading'),
          ],
        }),
      ],
    }
    expect(mineralFertiliserPrices(organic)).toEqual([])
  })

  it('names the standard svinegylle of an økologisk budget in the note', () => {
    expect(fertiliserNote(WITH_WHEAT)).toContain('handelsgødning')
    expect(fertiliserNote(WITH_WHEAT)).not.toContain('hele kvælstofnormen')
    expect(
      fertiliserNote({ standardManure: { name: 'Svinegylle', nKgPerTon: 6 } }),
    ).toContain(
      'svinegylle, der dækker hele kvælstofnormen med 6 kg udnyttet N pr. ton',
    )
  })

  it('lists a changed husdyrgødning price as a change, and restores it', () => {
    const manure: EconomicsAssumptions = {
      ...WITH_WHEAT,
      prices: [
        ...WITH_WHEAT.prices,
        {
          id: 'manurePurchase',
          label: 'Husdyrgødning, køb',
          unit: 'kr/ton',
          valueDkk: 0,
          source: 'Bruger-angivet',
        },
      ],
      manurePurchasePriceId: 'manurePurchase',
    }
    expect(profileChanges(manure, NO_OVERRIDES)).toEqual([])
    const bought = withPriceOverride(manure, NO_OVERRIDES, 'manurePurchase', 15)
    const changes = profileChanges(manure, bought)
    expect(changes).toEqual([
      {
        key: 'price:manurePurchase',
        kind: 'price',
        label: 'Husdyrgødning, køb',
        cropLabels: [],
        appliesTo: 'Simuleringer med husdyrgødning',
        from: '0 kr/ton',
        to: '15 kr/ton',
        guideStep: 2,
      },
    ])
    expect(describeProfileChanges(changes)).toBe('1 pris')
    expect(withoutProfileChange(manure, bought, changes[0])).toEqual(
      NO_OVERRIDES,
    )
  })

  it('finds the handelsgødning line although the backend adds the amount to its name', () => {
    const dearerNitrogen = withPriceOverride(
      WITH_WHEAT,
      NO_OVERRIDES,
      'nitrogen',
      14,
    )
    expect(
      customisedBreakdownLine(WITH_WHEAT, dearerNitrogen, 11, {
        kind: 'cost',
        category: 'Gødning',
        treatment: 'Handelsgødning, N (206 kg/ha)',
      })?.id,
    ).toBe('Handelsgødning, N')
  })
})

describe('tørring', () => {
  it('follows the yield percentage like the backend', () => {
    const moreYield = withYieldPct(NO_OVERRIDES, WHEAT, 10)
    expect(
      cropTotals(WITH_WHEAT, moreYield, WHEAT).costsDkkHa.drying,
    ).toBeCloseTo(924)
    expect(cropTotals(WITH_WHEAT, moreYield, WHEAT).costsDkkHa.fertiliser).toBe(
      206 * 12.5 + 115,
    )
  })

  it('scales a changed drying quantity with the yield percentage too', () => {
    const [drying] = WHEAT.costs.drying
    const changed = withYieldPct(
      withQuantityOverride(WITH_WHEAT, NO_OVERRIDES, WHEAT, drying.id, 9000),
      WHEAT,
      10,
    )
    expect(lineQuantity(changed, WHEAT, drying)).toBeCloseTo(9900)
    expect(profileChanges(WITH_WHEAT, changed)).toMatchObject([
      { kind: 'yield' },
      { kind: 'quantity', from: '8.400 kg/ha', to: '9.000 kg/ha' },
    ])
  })

  it('keeps a typed drying quantity as typed when the yield is changed', () => {
    const [drying] = WHEAT.costs.drying
    const moreYield = withYieldPct(NO_OVERRIDES, WHEAT, 10)
    expect(standardLineQuantity(moreYield, WHEAT, drying)).toBeCloseTo(9240)
    const typed = withShownQuantity(WITH_WHEAT, moreYield, WHEAT, drying, 11000)
    expect(lineQuantity(typed, WHEAT, drying)).toBeCloseTo(11000)
    expect(
      withShownQuantity(WITH_WHEAT, moreYield, WHEAT, drying, 9240).quantities,
    ).toEqual({})
  })

  it('tells that the costs depending on the amount follow the yield', () => {
    expect(yieldHint(NO_OVERRIDES, WHEAT)).toBe(
      'Normen er 84 hkg pr. ha. Procenten ændrer mængden og de omkostninger, der afhænger af den, men ikke de andre omkostninger.',
    )
    expect(yieldHint(withYieldPct(NO_OVERRIDES, WHEAT, 10), WHEAT)).toBe(
      '+10 % giver 92,4 hkg pr. ha. De omkostninger, der afhænger af mængden, følger med, de andre ændrer sig ikke.',
    )
  })

  it('counts a cost outside the drying that follows the yield', () => {
    const barley = crop(1, 'Vårbyg', {
      revenue: [
        line('Udbytte', 66, 'hkg/ha', 'barleyPrice'),
        line('Halm', 3500, 'kg/ha', 'strawPrice'),
      ],
      fieldWork: [line('Halmpresning', 3500, 'kg/ha', 'pressing')],
    })
    const pressed: CropEconomics = {
      ...barley,
      costs: {
        ...barley.costs,
        fieldWork: barley.costs.fieldWork.map((entry) => ({
          ...entry,
          followsYield: true,
        })),
      },
    }
    expect(yieldHint(NO_OVERRIDES, pressed)).toBe(
      'Normen er 66 hkg kerne og 3.500 kg halm pr. ha. Procenten ændrer begge og de omkostninger, der afhænger af dem, men ikke de andre omkostninger.',
    )
  })
})

describe('parseEconomicsInput', () => {
  it('reads Danish decimals', () => {
    expect(parseEconomicsInput('3,55')).toEqual({ value: 3.55 })
    expect(parseEconomicsInput(' 825 ')).toEqual({ value: 825 })
  })

  it('reads a full stop as thousands only between groups of three digits', () => {
    expect(parseEconomicsInput('1.575')).toEqual({ value: 1575 })
    expect(parseEconomicsInput('1.575,5')).toEqual({ value: 1575.5 })
    expect(parseEconomicsInput('0.6')).toEqual({ value: 0.6 })
    expect(parseEconomicsInput('0.125')).toEqual({ value: 0.13 })
    expect(parseEconomicsInput('1,2,3')).toEqual({ error: 'Skriv et tal.' })
    expect(parseEconomicsInput('1.5.5')).toEqual({ error: 'Skriv et tal.' })
  })

  it('keeps the two decimals the fields show', () => {
    expect(parseEconomicsInput('0,055')).toEqual({ value: 0.06 })
    expect(parseEconomicsInput('0,145')).toEqual({ value: 0.15 })
    expect(parseEconomicsInput('1,005')).toEqual({ value: 1.01 })
    expect(parseEconomicsInput('2,135')).toEqual({ value: 2.14 })
  })

  it('asks for a number that is not negative', () => {
    expect(parseEconomicsInput('')).toEqual({ error: 'Skriv et tal.' })
    expect(parseEconomicsInput('abc')).toEqual({ error: 'Skriv et tal.' })
    expect(parseEconomicsInput('9'.repeat(400))).toEqual({
      error: 'Skriv et tal.',
    })
    expect(parseEconomicsInput('-1')).toEqual({
      error: 'Tallet kan ikke være negativt.',
    })
  })
})

describe('quantityUnitLabel', () => {
  it('says gang for a single treatment', () => {
    expect(quantityUnitLabel('gange', 1)).toBe('gang')
    expect(quantityUnitLabel('gange', 3)).toBe('gange')
    expect(quantityUnitLabel('kg/ha', 1)).toBe('kg/ha')
  })
})

describe('formatSignedDkk', () => {
  it('shows the sign of a difference in whole kroner', () => {
    expect(formatSignedDkk(1985.4)).toBe('+1.985')
    expect(formatSignedDkk(-125)).toBe('−125')
    expect(formatSignedDkk(0)).toBe('0')
    expect(formatSignedDkk(-0.4)).toBe('0')
  })
})

describe('formatEconomicsNumber', () => {
  it('keeps the two decimals SEGES prices can have', () => {
    expect(formatEconomicsNumber(0.05)).toBe('0,05')
    expect(formatEconomicsNumber(562.5)).toBe('562,5')
    expect(formatEconomicsNumber(1575)).toBe('1.575')
  })
})

describe('customisedBreakdownLine', () => {
  const ploughing = {
    kind: 'cost',
    category: 'Markarbejde',
    treatment: 'ploughing',
  } as const
  const spraying = {
    kind: 'cost',
    category: 'Markarbejde',
    treatment: 'spraying',
  } as const

  it('marks a cost line whose unit price or quantity is changed', () => {
    expect(
      customisedBreakdownLine(ASSUMPTIONS, NO_OVERRIDES, 22, ploughing),
    ).toBeNull()
    const ploughingPrice = withPriceOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      'ploughing',
      900,
    )
    expect(
      customisedBreakdownLine(ASSUMPTIONS, ploughingPrice, 22, ploughing)?.id,
    ).toBe('ploughing')
    expect(
      customisedBreakdownLine(ASSUMPTIONS, ploughingPrice, 30, ploughing)?.id,
    ).toBe('ploughing')
    const peasSpraying = withQuantityOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      PEAS,
      'spraying',
      3,
    )
    expect(
      customisedBreakdownLine(ASSUMPTIONS, peasSpraying, 30, spraying)?.id,
    ).toBe('spraying')
    expect(
      customisedBreakdownLine(ASSUMPTIONS, peasSpraying, 22, spraying),
    ).toBeNull()
  })

  it('tells a changed yield from a changed sale price', () => {
    const moreYield = withYieldPct(NO_OVERRIDES, BARLEY, 10)
    expect(
      customisedBreakdownLine(WITH_BARLEY, moreYield, 1, { kind: 'yield' })?.id,
    ).toBe(YIELD_ADJUSTMENT_ID)
    expect(
      customisedBreakdownLine(WITH_BARLEY, moreYield, 1, { kind: 'salePrice' }),
    ).toBeNull()
    const higherPrice = withPriceOverride(
      WITH_BARLEY,
      NO_OVERRIDES,
      'barleyPrice',
      150,
    )
    expect(
      customisedBreakdownLine(WITH_BARLEY, higherPrice, 1, {
        kind: 'salePrice',
      })?.id,
    ).toBe('Udbytte')
    expect(
      customisedBreakdownLine(WITH_BARLEY, higherPrice, 1, { kind: 'yield' }),
    ).toBeNull()
  })

  it('marks Indtægt for halm and Tilskud for a subsidy', () => {
    const strawPrice = withPriceOverride(
      WITH_BARLEY,
      NO_OVERRIDES,
      'strawPrice',
      0.8,
    )
    expect(
      customisedBreakdownLine(WITH_BARLEY, strawPrice, 1, { kind: 'revenue' })
        ?.id,
    ).toBe('Halm')
    const moreYield = withYieldPct(NO_OVERRIDES, BARLEY, 10)
    expect(
      customisedBreakdownLine(WITH_BARLEY, moreYield, 1, { kind: 'revenue' }),
    ).toBeNull()
    const basicPayment = withPriceOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      'basicPayment',
      1600,
    )
    expect(
      customisedBreakdownLine(ASSUMPTIONS, basicPayment, 22, {
        kind: 'subsidy',
      })?.id,
    ).toBe('basicPayment')
  })

  it('finds nothing outside the assumptions', () => {
    const ploughingPrice = withPriceOverride(
      ASSUMPTIONS,
      NO_OVERRIDES,
      'ploughing',
      900,
    )
    expect(
      customisedBreakdownLine(ASSUMPTIONS, ploughingPrice, 999, ploughing),
    ).toBeNull()
    expect(
      customisedBreakdownLine(ASSUMPTIONS, ploughingPrice, 22, {
        ...ploughing,
        category: 'Gødning',
      }),
    ).toBeNull()
  })
})

describe('cross-crop prices', () => {
  const price = (id: string, label: string, valueDkk: number) => ({
    id,
    label,
    unit: 'kr/ha',
    valueDkk,
    source: null,
  })

  const CROSS_CROP: EconomicsAssumptions = {
    ...WITH_WHEAT,
    prices: [
      ...WITH_WHEAT.prices,
      price('earlySowingSeed', 'Tidlig såning, udsæd', -150),
      price('precision', 'Præcisionsjordbrug', 50),
      {
        ...price('irrigationMove', 'Vanding, flytning', 150),
        unit: 'kr/gang pr. ha',
      },
      {
        ...price('irrigationMoveOwn', 'Vanding flytning', 125),
        unit: 'kr/gang pr. ha',
      },
      price('mineralSpreading', 'Udbringning, handelsgødning', 115),
      price('manurePurchase', 'Husdyrgødning, køb', 0),
    ],
    manurePurchasePriceId: 'manurePurchase',
    crossCropPrices: [
      {
        priceId: 'earlySowingSeed',
        group: 'catchCrops',
        canBeNegative: true,
      },
      { priceId: 'precision', group: 'fieldWork', canBeNegative: false },
      { priceId: 'irrigationMove', group: 'irrigation', canBeNegative: false },
      {
        priceId: 'mineralSpreading',
        group: 'fertiliser',
        canBeNegative: false,
      },
      { priceId: 'manurePurchase', group: 'fertiliser', canBeNegative: false },
    ],
    // SEGES prices one crop's irrigation with a rate of its own.
    soilVariants: {
      irrigationMove: [
        { id: 'irrigationMove', value: 150 },
        { id: 'irrigationMoveOwn', value: 125 },
      ],
    },
  }

  const changed = [
    'earlySowingSeed',
    'precision',
    'irrigationMove',
    'manurePurchase',
  ].reduce(
    (overrides, id) => withPriceOverride(CROSS_CROP, overrides, id, 20),
    NO_OVERRIDES,
  )

  it('lists a price that no crop row uses with what it applies to', () => {
    const changes = profileChanges(CROSS_CROP, changed)
    expect(
      changes.map((change) => [
        change.label,
        change.appliesTo,
        change.from,
        change.to,
        change.guideStep,
      ]),
    ).toEqual([
      [
        'Tidlig såning, udsæd',
        'År med efterafgrøde, mellemafgrøde eller tidlig såning',
        '-150 kr/ha',
        '20 kr/ha',
        5,
      ],
      [
        'Præcisionsjordbrug',
        'Simuleringer med præcisionsjordbrug',
        '50 kr/ha',
        '20 kr/ha',
        5,
      ],
      [
        'Vanding, flytning',
        'Vandede afgrøder på vandingsmarker',
        '150 kr/gang pr. ha',
        '20 kr/gang pr. ha',
        5,
      ],
      [
        'Husdyrgødning, køb',
        'Simuleringer med husdyrgødning',
        '0 kr/ha',
        '20 kr/ha',
        2,
      ],
    ])
    expect(priceChangesOutsideCrops(changes)).toEqual(changes)
    expect(withoutProfileChanges(CROSS_CROP, changed)).toEqual(NO_OVERRIDES)
  })

  it('sets the vanding rate of a crop with its own along with the shared one', () => {
    expect(changed.prices.irrigationMoveOwn).toBe(20)
    expect(
      withPriceOverride(CROSS_CROP, changed, 'irrigationMove', null).prices,
    ).not.toHaveProperty('irrigationMoveOwn')
  })

  it('leaves the dækningsbidrag of the crop budgets unchanged', () => {
    expect(
      profileDbEffect(CROSS_CROP, changed).map((effect) => effect.deltaDkkHa),
    ).toEqual(CROSS_CROP.crops.map(() => 0))
  })

  it('offers every fertiliser price once in the Gødning step', () => {
    const ids = guideFertiliserPrices(CROSS_CROP).map((entry) => entry.id)
    expect(ids).toEqual([
      ...mineralFertiliserPrices(CROSS_CROP).map((entry) => entry.id),
      'mineralSpreading',
      'manurePurchase',
    ])
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('reads a saving as a negative net price only where that is allowed', () => {
    expect(parseNetPriceInput('−150')).toEqual({ value: -150 })
    expect(parseNetPriceInput('-12,5')).toEqual({ value: -12.5 })
    expect(parseNetPriceInput('abc')).toEqual({ error: 'Skriv et tal.' })
    expect(parseEconomicsInput('-150')).toEqual({
      error: 'Tallet kan ikke være negativt.',
    })
  })
})

describe('describeNames', () => {
  it('names the first names and counts the rest', () => {
    const names = ['1-0', '2-0', '3-0', '4-0', '5-0', '6-0', '7-0', '8-0']
    expect(describeNames([], 'Ingen')).toBe('Ingen')
    expect(describeNames(names, 'Ingen')).toBe('1-0 og 7 mere')
    expect(describeNames(names, 'Ingen', 6)).toBe(
      '1-0, 2-0, 3-0, 4-0, 5-0, 6-0 og 2 mere',
    )
    expect(describeNames(names.slice(0, 7), 'Ingen', 6)).toBe(
      '1-0, 2-0, 3-0, 4-0, 5-0, 6-0 og 7-0',
    )
  })
})

describe('the budget soil note', () => {
  it('says whether the budgets hold irrigation, which JB 1-4 can', () => {
    const sand = { ...WITH_WHEAT, soilTypeNumber: 3 }
    expect(describeBudgetSoil(sand)).toBe(
      'Tal i kr/ha for konventionel drift på JB 3, bedriftens mest udbredte jordtype, uden vanding.',
    )
    expect(describeBudgetSoil({ ...sand, irrigated: true })).toBe(
      'Tal i kr/ha for konventionel drift på JB 3, bedriftens mest udbredte jordtype, med vanding.',
    )
    expect([1, 4, 5, 11, null].map(hasIrrigatedBudget)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ])
  })
})
