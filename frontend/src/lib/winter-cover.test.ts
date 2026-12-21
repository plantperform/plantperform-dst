import { describe, expect, it } from 'vitest'

import type {
  DefaultWinterCover,
  RotationYear,
  UndersownCropOption,
} from '@/api/types'
import {
  BARE_SOIL,
  CATCH_CROP,
  EARLY_SOWING,
  INTERMEDIATE_CROP,
  INTERMEDIATE_OR_EARLY_SOWING,
  STUBBLE,
  UNDERSOWN_OR_FALLOW,
  fixedWinterCoverBeats,
  fixedWinterCoverCategories,
  fixedWinterCoverNote,
  fixedWinterCoverOf,
  fixedWinterCoverPickerNote,
  isIntermediateOrEarlySowingYear,
  measureCover,
  measureEffectSentence,
  rotationCovers,
  undersownOptionMark,
  undersownWarningSentence,
  winterCoverChangeSentence,
  yearCoversFromDetail,
  yearWinterCover,
} from '@/lib/winter-cover'

describe('measureCover', () => {
  it('gives the cover of a chosen vinterdække or virkemiddel', () => {
    expect(measureCover(951)).toBe(CATCH_CROP)
    expect(measureCover(922)).toBe(STUBBLE)
    expect(measureCover(921)).toBe(BARE_SOIL)
    expect(measureCover(1)).toBeNull()
  })
})

const coversOf = (detail: Record<string, unknown>) =>
  yearCoversFromDetail(detail).map(({ cover }) => cover)

describe('yearCoversFromDetail', () => {
  it('shows a history year inferred as an intermediate crop as either measure', () => {
    expect(
      coversOf({ W: 4, EMA: 0.2, intermediateOrEarlySowing: true }),
    ).toEqual([INTERMEDIATE_OR_EARLY_SOWING])
  })

  it('shows a history year inferred as early sowing as either measure', () => {
    expect(
      coversOf({ W: 1, ETS: 0.2, intermediateOrEarlySowing: true }),
    ).toEqual([INTERMEDIATE_OR_EARLY_SOWING])
  })

  it('keeps a chosen intermediate crop and early sowing apart', () => {
    expect(coversOf({ W: 4, EMA: 0.2 })).toEqual([INTERMEDIATE_CROP])
    expect(coversOf({ W: 1, ETS: 0.2 }).at(-1)).toBe(EARLY_SOWING)
  })
})

describe('rotationCovers', () => {
  it('shows a history year named as either measure as either, from the year alone', () => {
    const covers = rotationCovers([
      {
        cropCode: 1,
        cropName: 'Vårbyg',
        undersownCropCode: 9682,
        undersownCropName: 'Mellemafgrøde/tidlig såning',
      },
      {
        cropCode: 1,
        cropName: 'Vårbyg',
        undersownCropCode: 9682,
        undersownCropName: 'Mellemafgrøde',
      },
    ] as RotationYear[])
    expect(covers?.map((year) => year.map(({ cover }) => cover))).toEqual([
      [INTERMEDIATE_OR_EARLY_SOWING],
      [INTERMEDIATE_CROP],
    ])
  })
})

describe('isIntermediateOrEarlySowingYear', () => {
  it('recognises a history year named as either measure, not a chosen one', () => {
    const year = (undersownCropName: string | null) =>
      ({
        cropCode: 1,
        cropName: 'Vårbyg',
        undersownCropCode: 9682,
        undersownCropName,
      }) as RotationYear
    expect(
      isIntermediateOrEarlySowingYear(year('Mellemafgrøde/tidlig såning')),
    ).toBe(true)
    expect(isIntermediateOrEarlySowingYear(year('Mellemafgrøde'))).toBe(false)
  })
})

const MAIZE_SILAGE = { cropName: 'Majshelsæd', w: 3 }
const POTATOES = { cropName: 'Kartofler', w: 3 }

describe('fixed winter cover', () => {
  it('maps the crop list to the W each crop keeps', () => {
    const categories = fixedWinterCoverCategories([
      {
        code: 1,
        name: 'Vårbyg',
        permanent: false,
        fixedWinterCoverCategory: null,
      },
      {
        code: 216,
        name: 'Majshelsæd',
        permanent: false,
        fixedWinterCoverCategory: 3,
      },
    ])
    expect(
      fixedWinterCoverOf({ cropCode: 216, cropName: 'Majshelsæd' }, categories),
    ).toEqual(MAIZE_SILAGE)
    expect(
      fixedWinterCoverOf({ cropCode: 1, cropName: 'Vårbyg' }, categories),
    ).toBeNull()
    expect(fixedWinterCoverCategories(undefined).size).toBe(0)
  })

  it('names the crop, its W and the cover, and keeps the efterafgrøde counting', () => {
    expect(fixedWinterCoverNote(MAIZE_SILAGE, CATCH_CROP)).toBe(
      'Majshelsæd har fast vinterdækkekategori W3 (bar jord) efter bekendtgørelsen. Efterafgrøden tæller som virkemiddel, men ændrer ikke vinterdækket.',
    )
    expect(fixedWinterCoverNote(POTATOES, UNDERSOWN_OR_FALLOW)).toBe(
      'Kartofler har fast vinterdækkekategori W3 (bar jord) efter bekendtgørelsen. Udlægget ændrer ikke vinterdækket.',
    )
    expect(fixedWinterCoverNote({ cropName: 'Vårbyg, helsæd', w: 4 })).toBe(
      'Vårbyg, helsæd har fast vinterdækkekategori W4 (undersået græs og brak) efter bekendtgørelsen. Udlæg, efterafgrøde og næste års afgrøde ændrer den ikke.',
    )
    expect(fixedWinterCoverPickerNote(MAIZE_SILAGE)).toContain(
      'En efterafgrøde eller mellemafgrøde tæller som virkemiddel',
    )
  })

  it('has a sentence for the measures a fixed W beats, not for stub or bar jord', () => {
    expect(fixedWinterCoverBeats(CATCH_CROP)).toBe(true)
    expect(fixedWinterCoverBeats(INTERMEDIATE_CROP)).toBe(true)
    expect(fixedWinterCoverBeats(EARLY_SOWING)).toBe(true)
    expect(fixedWinterCoverBeats(UNDERSOWN_OR_FALLOW)).toBe(true)
    expect(fixedWinterCoverBeats(STUBBLE)).toBe(false)
    expect(fixedWinterCoverBeats(BARE_SOIL)).toBe(false)
    expect(fixedWinterCoverBeats(null)).toBe(false)
  })

  it('adds the note to a catch crop on a crop whose W the engine kept', () => {
    const [cover] = yearCoversFromDetail(
      { W: 3, EEA: 0.28 },
      { fixed: MAIZE_SILAGE, undersownCover: CATCH_CROP },
    )
    expect(cover.cover).toBe(CATCH_CROP)
    expect(cover.description).toBe(
      `${CATCH_CROP.description} ${fixedWinterCoverNote(MAIZE_SILAGE, CATCH_CROP)}`,
    )
  })

  it('adds the note to a græsudlæg on such a crop, where nothing else shows it', () => {
    const [cover] = yearCoversFromDetail(
      { W: 3 },
      { fixed: MAIZE_SILAGE, undersownCover: UNDERSOWN_OR_FALLOW },
    )
    expect(cover.cover).toBe(BARE_SOIL)
    expect(cover.description).toBe(
      fixedWinterCoverNote(MAIZE_SILAGE, UNDERSOWN_OR_FALLOW),
    )
  })

  it('says nothing when the engine used another W, as W7 for græs before vintersæd', () => {
    const [cover] = yearCoversFromDetail(
      { W: 7, EMA: 0.2 },
      {
        fixed: { cropName: 'Kløvergræs', w: 6 },
        undersownCover: INTERMEDIATE_CROP,
      },
    )
    expect(cover.cover).toBe(INTERMEDIATE_CROP)
    expect(cover.description).toBe(INTERMEDIATE_CROP.description)
  })

  it('says nothing without a fixed W or without a measure', () => {
    expect(
      yearCoversFromDetail({ W: 4, EEA: 0.2 }, { fixed: null })[0].description,
    ).toBe(CATCH_CROP.description)
    expect(
      yearCoversFromDetail({ W: 3 }, { fixed: MAIZE_SILAGE })[0].description,
    ).toBe('Jorden ligger bar vinteren over.')
  })

  it('carries the fixed W of each year through rotationCovers', () => {
    const categories = new Map([[216, 3]])
    const rotation: RotationYear[] = [
      {
        cropCode: 216,
        cropName: 'Majshelsæd',
        undersownCropCode: 968,
        undersownCropName: 'Efterafgrøder',
      },
      {
        cropCode: 1,
        cropName: 'Vårbyg',
        undersownCropCode: 968,
        undersownCropName: 'Efterafgrøder',
      },
    ]
    const withDetails = rotationCovers(
      rotation,
      [
        { W: 3, EEA: 0.28 },
        { W: 4, EEA: 0.2 },
      ],
      categories,
    )
    expect(withDetails?.[0][0].description).toContain('Majshelsæd har fast')
    expect(withDetails?.[1][0].description).toBe(CATCH_CROP.description)
    // Before any calculation the crop list alone says so.
    const withoutDetails = rotationCovers(rotation, [], categories)
    expect(withoutDetails?.[0][0].cover).toBe(CATCH_CROP)
    expect(withoutDetails?.[0][0].description).toContain('Majshelsæd har fast')
    expect(withoutDetails?.[1][0].description).toBe(CATCH_CROP.description)
  })
})

describe('udlæg in the sædskiftebygger', () => {
  const option = (
    code: number,
    name: string,
    rest: Partial<UndersownCropOption> = {},
  ): UndersownCropOption => ({
    code,
    name,
    permanent: false,
    fixedWinterCoverCategory: null,
    winterCoverCategory: null,
    effectPct: null,
    effectScaledBy: null,
    warning: null,
    ...rest,
  })
  const CATCH = option(968, 'Efterafgrøder', {
    winterCoverCategory: 5,
    effectPct: 45,
    effectScaledBy: 'fdato',
  })
  const CATCH_IN_MAIZE = option(954, 'Efterafgrøde, græs i majs', {
    winterCoverCategory: 3,
    effectPct: 28,
    effectScaledBy: 'majs_hoestdato',
  })
  const GRASS = option(960, 'Græs, udlæg', { winterCoverCategory: 4 })
  const INTERMEDIATE = option(9682, 'Mellemafgrøde', {
    winterCoverCategory: 1,
    effectPct: 20,
  })
  const EARLY = option(9683, 'Tidlig såning', {
    winterCoverCategory: 1,
    effectPct: 20,
  })
  const AFTER_SEED_GRASS = option(9680, 'Efterafgrøde e. frøgræs', {
    winterCoverCategory: 7,
  })
  const MAIZE = { cropName: 'Majshelsæd', w: 3 }
  const STUB: DefaultWinterCover = {
    winterCoverCategory: 5,
    fixedWinterCover: false,
    nextAutumnSownWinterCoverCategory: null,
  }
  const BEFORE_WINTER_WHEAT: DefaultWinterCover = {
    winterCoverCategory: 1,
    fixedWinterCover: false,
    nextAutumnSownWinterCoverCategory: 1,
  }
  const MAIZE_FIXED: DefaultWinterCover = {
    winterCoverCategory: 3,
    fixedWinterCover: true,
    nextAutumnSownWinterCoverCategory: null,
  }
  const CATCH_SENTENCE =
    'Efterafgrøden nedsætter udvaskningen med 45 % ved såning senest 20. august og mindre ved senere såning (sådatoen sættes i simuleringen).'
  const CATCH_IN_MAIZE_SENTENCE =
    'Efterafgrøden i majs nedsætter udvaskningen med 28 % ved høst senest 15. september, ellers 19 eller 10 % (høstdatoen sættes i simuleringen).'
  const MAIZE_SENTENCE =
    'Majshelsæd har fast vinterdækkekategori W3 (bar jord) efter bekendtgørelsen.'

  it('marks an option with its reduction, its W when that differs, or nothing', () => {
    expect(undersownOptionMark(CATCH, 5)).toBe('−45 %')
    expect(undersownOptionMark(GRASS, 5)).toBe('W5 → W4')
    expect(undersownOptionMark(CATCH, 1)).toBe('−45 % · W1 → W5')
    expect(undersownOptionMark(CATCH_IN_MAIZE, 3)).toBe('−28 %')
    expect(undersownOptionMark(AFTER_SEED_GRASS, 7)).toBeNull()
    expect(undersownOptionMark(GRASS, null)).toBeNull()
  })

  it('says what a measure does and which date of the simulation scales it', () => {
    expect(measureEffectSentence(CATCH_CROP, CATCH)).toBe(CATCH_SENTENCE)
    expect(measureEffectSentence(CATCH_CROP, CATCH_IN_MAIZE)).toBe(
      CATCH_IN_MAIZE_SENTENCE,
    )
    expect(measureEffectSentence(INTERMEDIATE_CROP, INTERMEDIATE)).toBe(
      'Mellemafgrøden nedsætter udvaskningen med 20 %.',
    )
    expect(measureEffectSentence(EARLY_SOWING, EARLY)).toBe(
      'Tidlig såning nedsætter udvaskningen med 20 %.',
    )
    expect(measureEffectSentence(UNDERSOWN_OR_FALLOW, GRASS)).toBeNull()
  })

  it('says what the udlæg does to the vinterdække, a measure on top of it', () => {
    expect(winterCoverChangeSentence(null, 5, 5, CATCH_CROP, CATCH)).toBe(
      'Vinterdækket regnes som stub (W5), og efterafgrødens virkning lægges oven i.',
    )
    expect(winterCoverChangeSentence(null, 1, 1, EARLY_SOWING, EARLY)).toBe(
      'Vinterdækket regnes som vintersæd (W1), og virkningen af tidlig såning lægges oven i.',
    )
    expect(
      winterCoverChangeSentence(null, 5, 4, UNDERSOWN_OR_FALLOW, GRASS),
    ).toBe('Vinterdækket ændres fra stub (W5) til undersået græs og brak (W4).')
    expect(
      winterCoverChangeSentence(null, 7, 7, CATCH_CROP, AFTER_SEED_GRASS),
    ).toBe('Vinterdækket er uændret: vintersæd efter græs (W7).')
    expect(
      winterCoverChangeSentence(MAIZE, 3, 3, CATCH_CROP, CATCH_IN_MAIZE),
    ).toBe(`${MAIZE_SENTENCE} Efterafgrødens virkning lægges oven i.`)
    expect(
      winterCoverChangeSentence(MAIZE, 3, 3, UNDERSOWN_OR_FALLOW, GRASS),
    ).toBe(`${MAIZE_SENTENCE} Udlægget ændrer den ikke.`)
  })

  it('explains each warning with the crops and the chosen measure', () => {
    const sentence = (
      warning: NonNullable<UndersownCropOption['warning']>,
      chosen: UndersownCropOption,
      cropName: string,
      nextCropName: string | null,
    ) => undersownWarningSentence(warning, chosen, cropName, nextCropName)
    expect(
      sentence(
        'efterafgroede_foer_efteraarssaaet',
        CATCH,
        'Vårbyg',
        'Vinterhvede',
      ),
    ).toBe(
      'Efterafgrøden skal efterfølges af en forårssået afgrøde, og vinterhvede sås i efteråret (efterafgrøden må tidligst destrueres 20. oktober).',
    )
    expect(
      sentence(
        'efterafgroede_foer_froegraes',
        CATCH,
        'Vårbyg',
        'Rajgræsfrø, alm.',
      ),
    ).toBe(
      'Efterafgrøden skal efterfølges af en forårssået afgrøde, og rajgræsfrø, alm. udlægges i afgrøden året før.',
    )
    expect(
      sentence(
        'majsudlaeg_foer_efteraarssaaet',
        CATCH_IN_MAIZE,
        'Majshelsæd',
        null,
      ),
    ).toBe(
      'Udlæg i majs skal efterfølges af en forårssået afgrøde og må tidligst destrueres 1. marts, så næste års afgrøde kan ikke sås efter det.',
    )
    expect(
      sentence('udlaeg_foer_efteraarssaaet', GRASS, 'Vårbyg', 'Vinterhvede'),
    ).toBe(
      'Udlægget pløjes ned, før vinterhvede sås i efteråret, og giver derfor ikke vinterdække.',
    )
    expect(sentence('udlaeg_i_graes', CATCH, 'Kløvergræs', 'Vårbyg')).toBe(
      'Kløvergræs er græs, så der kan ikke etableres en efterafgrøde i den.',
    )
    expect(
      sentence('udlaeg_i_froegraes', GRASS, 'Rajgræsfrø, alm.', 'Vårbyg'),
    ).toBe(
      'Rajgræsfrø, alm. er frøgræs, så der kan ikke etableres et udlæg i den.',
    )
    expect(
      sentence('udlaeg_i_brak', INTERMEDIATE, 'Brak, slåning', 'Vinterhvede'),
    ).toBe(
      'Brak, slåning er brak, så der kan ikke etableres en mellemafgrøde i den.',
    )
    expect(
      sentence(
        'udlaeg_i_permanent_afgroede',
        EARLY,
        'Skovrejsning',
        'Vinterhvede',
      ),
    ).toBe(
      'Skovrejsning er en permanent afgrøde, så der kan ikke etableres tidlig såning i den.',
    )
    expect(
      sentence(
        'udlaeg_i_raekkeafgroede',
        GRASS,
        'Kartofler, stivelses-',
        'Vårbyg',
      ),
    ).toBe(
      'Kartofler, stivelses- er en række- eller specialafgrøde, så der kan ikke etableres et udlæg i den.',
    )
    expect(
      sentence('efterafgroede_efter_sen_hoest', CATCH, 'Kartofler', 'Vårbyg'),
    ).toBe(
      'Kartofler høstes oftest senere end fristen for såning af efterafgrøder (20. august, korsblomstrede m.fl. 7. september).',
    )
    expect(
      sentence(
        'kun_efter_froegraes',
        AFTER_SEED_GRASS,
        'Vårbyg',
        'Vinterhvede',
      ),
    ).toBe(
      'Efterafgrøde e. frøgræs bruges kun efter frøgræs, og vårbyg er ikke frøgræs.',
    )
  })

  it('gives a year its W, its sentences and its warning', () => {
    expect(yearWinterCover('Vårbyg', STUB, null)).toEqual({
      w: 5,
      fixed: null,
      line: null,
      warning: null,
    })
    expect(
      yearWinterCover(
        'Majshelsæd',
        { ...MAIZE_FIXED, nextAutumnSownWinterCoverCategory: 1 },
        null,
        'Vinterhvede',
      ),
    ).toEqual({
      w: 3,
      fixed: MAIZE,
      line: 'Vinterdækket ændrer sig ikke til vintersæd (W1) før vinterhvede, da majshelsæd har fast vinterdækkekategori W3 (bar jord).',
      warning: null,
    })
    expect(
      yearWinterCover('Majshelsæd', MAIZE_FIXED, null, 'Vårbyg').line,
    ).toBeNull()
    expect(yearWinterCover('Vårbyg', STUB, CATCH, 'Vårbyg')).toEqual({
      w: 5,
      fixed: null,
      line: `${CATCH_SENTENCE} Vinterdækket regnes som stub (W5), og efterafgrødens virkning lægges oven i.`,
      warning: null,
    })
    expect(
      yearWinterCover(
        'Vårbyg',
        BEFORE_WINTER_WHEAT,
        { ...CATCH, warning: 'efterafgroede_foer_efteraarssaaet' },
        'Vinterhvede',
      ),
    ).toEqual({
      w: 5,
      fixed: null,
      line: `${CATCH_SENTENCE} Vinterdækket ændres fra vintersæd (W1) til stub (W5).`,
      warning:
        'Efterafgrøden skal efterfølges af en forårssået afgrøde, og vinterhvede sås i efteråret (efterafgrøden må tidligst destrueres 20. oktober).',
    })
    expect(
      yearWinterCover('Majshelsæd', MAIZE_FIXED, CATCH_IN_MAIZE, 'Vårbyg'),
    ).toEqual({
      w: 3,
      fixed: MAIZE,
      line: `${CATCH_IN_MAIZE_SENTENCE} ${MAIZE_SENTENCE} Efterafgrødens virkning lægges oven i.`,
      warning: null,
    })
    // An option the backend gives no W of its own keeps the position's.
    expect(
      yearWinterCover(
        'Vårbyg',
        BEFORE_WINTER_WHEAT,
        option(9682, 'Mellemafgrøde', { effectPct: 20 }),
        'Vinterhvede',
      ).w,
    ).toBe(1)
  })
})
