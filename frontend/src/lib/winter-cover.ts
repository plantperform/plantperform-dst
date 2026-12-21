import type {
  CropCodeOption,
  DefaultWinterCover,
  RotationYear,
  UndersownCropOption,
  UndersownWarning,
} from '@/api/types'
import { cropLabel } from '@/lib/crop-label'

export type WinterCoverKind =
  | 'catchCrop'
  | 'intermediateCrop'
  | 'winterCereal'
  | 'grassRapeBeets'
  | 'undersownOrFallow'
  | 'stubble'
  | 'bareSoil'
  | 'earlySowing'
  | 'intermediateOrEarlySowing'

export type WinterCoverDefinition = {
  id: WinterCoverKind
  label: string
  description: string
  color: string
  // Drawn split down the middle in these colours: the history only knows it
  // was one of two covers.
  splitColors?: readonly [string, string]
}

export type YearCover = {
  cover: WinterCoverDefinition
  description: string
}

export const CATCH_CROP: WinterCoverDefinition = {
  id: 'catchCrop',
  label: 'Efterafgrøde',
  description: 'Sået efter høst og optager kvælstof i efteråret.',
  color: '#0d9488',
}

export const INTERMEDIATE_CROP: WinterCoverDefinition = {
  id: 'intermediateCrop',
  label: 'Mellemafgrøde',
  description: 'Dækker jorden en kort tid efter høst og optager kvælstof.',
  color: '#db2777',
}

export const WINTER_CEREAL: WinterCoverDefinition = {
  id: 'winterCereal',
  label: 'Vintersæd',
  description: 'Vintersæd dækker jorden vinteren over.',
  color: '#2563eb',
}

export const GRASS_RAPE_BEETS: WinterCoverDefinition = {
  id: 'grassRapeBeets',
  label: 'Græs, raps og roer',
  description:
    'Græs, kløvergræs, vinterraps eller roer står på marken langt ind i efteråret.',
  color: '#4d7c0f',
}

export const UNDERSOWN_OR_FALLOW: WinterCoverDefinition = {
  id: 'undersownOrFallow',
  label: 'Undersået græs og brak',
  description: 'Undersået græs eller brak dækker jorden vinteren over.',
  color: '#a3c46a',
}

export const STUBBLE: WinterCoverDefinition = {
  id: 'stubble',
  label: 'Stub',
  description:
    'Stubben står urørt, og kun ukrudt og spildkorn dækker jorden vinteren over.',
  color: '#f97316',
}

export const BARE_SOIL: WinterCoverDefinition = {
  id: 'bareSoil',
  label: 'Bar jord',
  description: 'Jorden er bearbejdet og ligger uden plantevækst vinteren over.',
  color: '#a8a29e',
}

export const EARLY_SOWING: WinterCoverDefinition = {
  id: 'earlySowing',
  label: 'Tidlig såning',
  description:
    'Vintersæden er sået tidligt, så den optager kvælstof i efteråret.',
  color: '#6d28d9',
}

// A reported catch crop before an autumn-sown crop: the source does not say
// which of the two met the requirement, and both have the same effect. The
// history names such a year's secondary crop with this label (the backend's
// AUTUMN_MEASURE_NAME); a simulation never does.
export const INTERMEDIATE_OR_EARLY_SOWING: WinterCoverDefinition = {
  id: 'intermediateOrEarlySowing',
  label: 'Mellemafgrøde/tidlig såning',
  description:
    'Indberettet efterafgrøde før en efterårssået afgrøde. Kilden siger ikke, om det var en mellemafgrøde eller tidlig såning, men de tæller ens.',
  color: INTERMEDIATE_CROP.color,
  splitColors: [INTERMEDIATE_CROP.color, EARLY_SOWING.color],
}

// Such a year is shown by its cover, not as an udlæg.
export const isIntermediateOrEarlySowingYear = (year: RotationYear): boolean =>
  year.undersownCropName === INTERMEDIATE_OR_EARLY_SOWING.label

export const shownUndersownCropName = (year: RotationYear): string | null =>
  isIntermediateOrEarlySowingYear(year) ? null : year.undersownCropName

export const shownUndersownCropLabel = (year: RotationYear): string | null => {
  const name = shownUndersownCropName(year)
  return name === null ? null : cropLabel(year.undersownCropCode, name)
}

const WINTER_COVERS: readonly WinterCoverDefinition[] = [
  CATCH_CROP,
  INTERMEDIATE_CROP,
  WINTER_CEREAL,
  GRASS_RAPE_BEETS,
  UNDERSOWN_OR_FALLOW,
  STUBBLE,
  BARE_SOIL,
  EARLY_SOWING,
  INTERMEDIATE_OR_EARLY_SOWING,
]

export const winterCoverDefinition = (
  id: WinterCoverKind,
): WinterCoverDefinition => {
  const definition = WINTER_COVERS.find((cover) => cover.id === id)
  if (!definition) throw new Error(`Unknown winter cover ${id}`)
  return definition
}

const yearCover = (
  cover: WinterCoverDefinition,
  description = cover.description,
): YearCover => ({ cover, description })

const W_COVERS: Record<number, YearCover> = {
  1: yearCover(WINTER_CEREAL),
  2: yearCover(BARE_SOIL, 'Jorden ligger bar vinteren over.'),
  3: yearCover(BARE_SOIL, 'Jorden ligger bar vinteren over.'),
  4: yearCover(
    UNDERSOWN_OR_FALLOW,
    'Efterafgrøder, undersået græs eller brak dækker jorden vinteren over.',
  ),
  5: yearCover(
    STUBBLE,
    'Stubben står urørt, og kun ukrudt og spildkorn dækker jorden vinteren over.',
  ),
  6: yearCover(GRASS_RAPE_BEETS),
  7: yearCover(
    WINTER_CEREAL,
    'Vintersæd efter græs dækker jorden vinteren over.',
  ),
  8: yearCover(
    GRASS_RAPE_BEETS,
    'Græs eller kløvergræs, der først pløjes sent, dækker jorden det meste af vinteren.',
  ),
}

export const yearCoverForW = (w: number): YearCover | null =>
  W_COVERS[w] ?? null

const capitalize = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1)

const lowerFirst = (text: string) =>
  text.charAt(0).toLocaleLowerCase('da-DK') + text.slice(1)

// A crop with a fixed W in bilag 2, tabel 7 keeps it whatever udlæg,
// efterafgrøde or next year's crop follows (SGAV 2026-10-21), so majs stays
// W3 and helsæd W4 with an efterafgrøde. The efterafgrøde still counts as a
// measure, through EEA, but the band, the donut and the formula's W show the
// crop's own cover. The backend sends the W with each crop option; null for
// crops whose W follows the vinterdække, and for græs, brak and frøgræs,
// which go to W7 before vintersæd and W8 when ploughed.
export type FixedWinterCover = { cropName: string; w: number }

export const fixedWinterCoverCategories = (
  crops: readonly CropCodeOption[] | undefined,
): ReadonlyMap<number, number> =>
  new Map(
    (crops ?? []).flatMap((crop) =>
      crop.fixedWinterCoverCategory === null
        ? []
        : [[crop.code, crop.fixedWinterCoverCategory] as const],
    ),
  )

export const fixedWinterCoverOf = (
  year: Pick<RotationYear, 'cropCode' | 'cropName'>,
  categories: ReadonlyMap<number, number>,
): FixedWinterCover | null => {
  const w = categories.get(year.cropCode)
  return w === undefined ? null : { cropName: year.cropName, w }
}

// "Majshelsæd har fast vinterdækkekategori W3 (bar jord) efter bekendtgørelsen."
export const fixedWinterCoverSentence = ({
  cropName,
  w,
}: FixedWinterCover): string => {
  const cover = yearCoverForW(w)
  const label = cover ? ` (${lowerFirst(cover.cover.label)})` : ''
  return `${cropName} har fast vinterdækkekategori W${w}${label} efter bekendtgørelsen.`
}

const FIXED_WINTER_COVER_UNCHANGED =
  'Udlæg, efterafgrøde og næste års afgrøde ændrer den ikke.'

// What a chosen measure or udlæg on such a crop still does, so that the note
// never reads as a reason to drop an efterafgrøde: its EEA reduction stands.
const measureOnFixedWinterCover = (
  measure: WinterCoverDefinition,
): string | null => {
  switch (measure) {
    case CATCH_CROP:
      return 'Efterafgrøden tæller som virkemiddel, men ændrer ikke vinterdækket.'
    case INTERMEDIATE_CROP:
      return 'Mellemafgrøden tæller som virkemiddel, men ændrer ikke vinterdækket.'
    case EARLY_SOWING:
      return 'Tidlig såning tæller som virkemiddel, men ændrer ikke vinterdækket.'
    case UNDERSOWN_OR_FALLOW:
      return 'Udlægget ændrer ikke vinterdækket.'
    default:
      return null
  }
}

// The note for a crop with a fixed W, with the chosen measure's sentence when
// one is given, or the general one.
export const fixedWinterCoverNote = (
  fixed: FixedWinterCover,
  measure: WinterCoverDefinition | null = null,
): string =>
  `${fixedWinterCoverSentence(fixed)} ${(measure && measureOnFixedWinterCover(measure)) ?? FIXED_WINTER_COVER_UNCHANGED}`

// The note in the picker, before anything is chosen.
export const fixedWinterCoverPickerNote = (fixed: FixedWinterCover): string =>
  `${fixedWinterCoverSentence(fixed)} En efterafgrøde eller mellemafgrøde tæller som virkemiddel, men ændrer ikke vinterdækket.`

// Whether the chosen measure is one the note has a sentence for.
export const fixedWinterCoverBeats = (
  measure: WinterCoverDefinition | null,
): boolean => measure !== null && measureOnFixedWinterCover(measure) !== null

// Short names of the W categories, for "stub (W5)" in a sentence.
const W_NAMES: Record<number, string> = {
  1: 'vintersæd',
  2: 'bar jord',
  3: 'bar jord',
  4: 'undersået græs og brak',
  5: 'stub',
  6: 'græs, raps og roer',
  7: 'vintersæd efter græs',
  8: 'græs pløjet sent',
}

export const winterCoverCategoryLabel = (w: number): string =>
  `${W_NAMES[w] ?? 'ukendt'} (W${w})`

const winterCoverCodeLabel = (w: number): string =>
  `W${w} (${W_NAMES[w] ?? 'ukendt'})`

const measureSubject = (measure: WinterCoverDefinition | null): string => {
  switch (measure) {
    case CATCH_CROP:
      return 'Efterafgrøden'
    case INTERMEDIATE_CROP:
      return 'Mellemafgrøden'
    case EARLY_SOWING:
      return 'Tidlig såning'
    case UNDERSOWN_OR_FALLOW:
      return 'Udlægget'
    default:
      return 'Valget'
  }
}

export type UndersownEffect = Pick<
  UndersownCropOption,
  'effectPct' | 'effectScaledBy'
>

// The measure's reduction as a noun, for "efterafgrødens virkning lægges
// oven i". Null for an udlæg, which has no reduction of its own.
const measureEffectNoun = (
  measure: WinterCoverDefinition | null,
): string | null => {
  switch (measure) {
    case CATCH_CROP:
      return 'efterafgrødens virkning'
    case INTERMEDIATE_CROP:
      return 'mellemafgrødens virkning'
    case EARLY_SOWING:
      return 'virkningen af tidlig såning'
    default:
      return null
  }
}

// What a chosen measure does to the udvaskning of the position: the full
// reduction, which the simulation's sådato for efterafgrøder or høstdato for
// majs scales for an efterafgrøde (§ 43). Null for an udlæg without one.
export const measureEffectSentence = (
  measure: WinterCoverDefinition | null,
  effect: UndersownEffect,
): string | null => {
  const pct = effect.effectPct
  if (pct === null) return null
  if (effect.effectScaledBy === 'majs_hoestdato') {
    return `Efterafgrøden i majs nedsætter udvaskningen med ${pct} % ved høst senest 15. september, ellers 19 eller 10 % (høstdatoen sættes i simuleringen).`
  }
  if (effect.effectScaledBy === 'fdato') {
    return `Efterafgrøden nedsætter udvaskningen med ${pct} % ved såning senest 20. august og mindre ved senere såning (sådatoen sættes i simuleringen).`
  }
  return `${measureSubject(measure)} nedsætter udvaskningen med ${pct} %.`
}

// What a chosen udlæg or measure does to the vinterdække of the position. An
// efterafgrøde, mellemafgrøde or tidlig såning is not a W of its own: the
// engine keeps the W the position has without it and applies the reduction
// on top, so the sentence says that rather than "unchanged".
export const winterCoverChangeSentence = (
  fixed: FixedWinterCover | null,
  defaultW: number,
  chosenW: number,
  measure: WinterCoverDefinition | null,
  effect: UndersownEffect,
): string => {
  const effectNoun =
    effect.effectPct === null ? null : measureEffectNoun(measure)
  if (fixed) {
    return effectNoun
      ? `${fixedWinterCoverSentence(fixed)} ${capitalize(effectNoun)} lægges oven i.`
      : `${fixedWinterCoverSentence(fixed)} ${measureSubject(measure)} ændrer den ikke.`
  }
  if (chosenW !== defaultW) {
    return `Vinterdækket ændres fra ${winterCoverCategoryLabel(defaultW)} til ${winterCoverCategoryLabel(chosenW)}.`
  }
  if (effectNoun) {
    return `Vinterdækket regnes som ${winterCoverCategoryLabel(defaultW)}, og ${effectNoun} lægges oven i.`
  }
  return `Vinterdækket er uændret: ${winterCoverCategoryLabel(defaultW)}.`
}

// The short mark after an option in the picker: its reduction, its W when
// that differs from the position's without it, or nothing.
export const undersownOptionMark = (
  option: UndersownCropOption,
  defaultW: number | null,
): string | null => {
  const parts: string[] = []
  if (option.effectPct !== null) parts.push(`−${option.effectPct} %`)
  if (
    option.winterCoverCategory !== null &&
    defaultW !== null &&
    option.winterCoverCategory !== defaultW
  ) {
    parts.push(`W${defaultW} → W${option.winterCoverCategory}`)
  }
  return parts.length === 0 ? null : parts.join(' · ')
}

export type YearWinterCover = {
  // The W the year gets, with the chosen udlæg if the backend knows it.
  w: number
  fixed: FixedWinterCover | null
  // The sentences under the year, once an udlæg or measure is chosen.
  line: string | null
  // Why the chosen udlæg cannot be followed by next year's crop.
  warning: string | null
}

const measureNoun = (measure: WinterCoverDefinition | null): string => {
  switch (measure) {
    case CATCH_CROP:
      return 'en efterafgrøde'
    case INTERMEDIATE_CROP:
      return 'en mellemafgrøde'
    case EARLY_SOWING:
      return 'tidlig såning'
    case UNDERSOWN_OR_FALLOW:
      return 'et udlæg'
    default:
      return 'valget'
  }
}

// Why the udlæg cannot be chosen on the position: plantedækkebekendtgørelsen's
// rule that an efterafgrøde is followed by a spring-sown crop, its earliest
// destruction dates (20 October for an efterafgrøde, 1 March for an udlæg in
// majs) and sowing deadlines (20 August, korsblomstrede 7 September), and
// what the crop is (græs, frøgræs, brak, a permanent afgrøde).
export const undersownWarningSentence = (
  warning: UndersownWarning,
  option: Pick<UndersownCropOption, 'code' | 'name'>,
  cropName: string,
  nextCropName: string | null,
): string => {
  const next = nextCropName ? lowerFirst(nextCropName) : 'næste års afgrøde'
  const noun = measureNoun(measureCover(option.code))
  switch (warning) {
    case 'efterafgroede_foer_efteraarssaaet':
      return `Efterafgrøden skal efterfølges af en forårssået afgrøde, og ${next} sås i efteråret (efterafgrøden må tidligst destrueres 20. oktober).`
    case 'efterafgroede_foer_froegraes':
      return `Efterafgrøden skal efterfølges af en forårssået afgrøde, og ${next} udlægges i afgrøden året før.`
    case 'majsudlaeg_foer_efteraarssaaet':
      return `Udlæg i majs skal efterfølges af en forårssået afgrøde og må tidligst destrueres 1. marts, så ${next} kan ikke sås efter det.`
    case 'udlaeg_foer_efteraarssaaet':
      return `Udlægget pløjes ned, før ${next} sås i efteråret, og giver derfor ikke vinterdække.`
    case 'udlaeg_i_permanent_afgroede':
      return `${cropName} er en permanent afgrøde, så der kan ikke etableres ${noun} i den.`
    case 'udlaeg_i_brak':
      return `${cropName} er brak, så der kan ikke etableres ${noun} i den.`
    case 'udlaeg_i_graes':
      return `${cropName} er græs, så der kan ikke etableres ${noun} i den.`
    case 'udlaeg_i_froegraes':
      return `${cropName} er frøgræs, så der kan ikke etableres ${noun} i den.`
    case 'udlaeg_i_raekkeafgroede':
      return `${cropName} er en række- eller specialafgrøde, så der kan ikke etableres ${noun} i den.`
    case 'efterafgroede_efter_sen_hoest':
      return `${cropName} høstes oftest senere end fristen for såning af efterafgrøder (20. august, korsblomstrede m.fl. 7. september).`
    case 'kun_efter_froegraes':
      return `${option.name} bruges kun efter frøgræs, og ${lowerFirst(cropName)} er ikke frøgræs.`
  }
}

// The vinterdække of a year in an eget sædskifte, as the engine would resolve
// it: without an udlæg from the position's default, with one from the offered
// option's own W. An udlæg the backend no longer offers says nothing.
export const yearWinterCover = (
  cropName: string,
  base: DefaultWinterCover,
  chosen: UndersownCropOption | null,
  nextCropName: string | null = null,
): YearWinterCover => {
  const fixed = base.fixedWinterCover
    ? { cropName, w: base.winterCoverCategory }
    : null
  const w = chosen?.winterCoverCategory ?? base.winterCoverCategory
  if (!chosen) {
    // Vintersæd after a crop with a fixed W does not make the position W1.
    const nextW = base.nextAutumnSownWinterCoverCategory
    const line =
      fixed && nextW !== null && nextW !== fixed.w
        ? `Vinterdækket ændrer sig ikke til ${winterCoverCategoryLabel(nextW)} før ${nextCropName ? lowerFirst(nextCropName) : 'næste års afgrøde'}, da ${lowerFirst(cropName)} har fast vinterdækkekategori ${winterCoverCodeLabel(fixed.w)}.`
        : null
    return { w, fixed, line, warning: null }
  }
  const warning = chosen.warning
    ? undersownWarningSentence(chosen.warning, chosen, cropName, nextCropName)
    : null
  const measure = measureCover(chosen.code)
  const line = [
    measureEffectSentence(measure, chosen),
    winterCoverChangeSentence(
      fixed,
      base.winterCoverCategory,
      w,
      measure,
      chosen,
    ),
  ]
    .filter((sentence) => sentence !== null)
    .join(' ')
  return { w, fixed, line, warning }
}

const CATCH_CROP_CODES = new Set([950, 951, 952, 953, 954, 968, 9680, 970])
const INTERMEDIATE_CROP_CODES = new Set([9682, 9684])
const UNDERSOWN_COVER_CODES = new Set([
  943, 944, 945, 946, 960, 961, 962, 963, 964, 965, 966, 2000,
])
const EARLY_SOWING_CODE = 9683
const STUBBLE_CODE = 922
const BARE_SOIL_CODE = 921

export const MEASURE_COVERS: readonly WinterCoverDefinition[] = [
  CATCH_CROP,
  INTERMEDIATE_CROP,
  EARLY_SOWING,
  UNDERSOWN_OR_FALLOW,
  STUBBLE,
  BARE_SOIL,
]

export const measureCover = (code: number): WinterCoverDefinition | null => {
  if (CATCH_CROP_CODES.has(code)) return CATCH_CROP
  if (INTERMEDIATE_CROP_CODES.has(code)) return INTERMEDIATE_CROP
  if (code === EARLY_SOWING_CODE) return EARLY_SOWING
  if (UNDERSOWN_COVER_CODES.has(code)) return UNDERSOWN_OR_FALLOW
  if (code === STUBBLE_CODE) return STUBBLE
  if (code === BARE_SOIL_CODE) return BARE_SOIL
  return null
}

const isOn = (value: unknown): boolean => Number(value ?? 0) > 0

export type FixedWinterCoverContext = {
  fixed: FixedWinterCover | null
  // The cover the year's chosen udlæg or virkemiddel stands for, if any.
  undersownCover?: WinterCoverDefinition | null
}

// The engine's W is the crop's fixed one unless an earlier rule won, as W7
// for græs before vintersæd; only then does the note hold.
const fixedWinterCoverApplies = (
  detail: Record<string, unknown>,
  context: FixedWinterCoverContext | undefined,
): context is FixedWinterCoverContext & { fixed: FixedWinterCover } =>
  context?.fixed !== null &&
  context?.fixed !== undefined &&
  Number(detail.W_used ?? detail.W) === context.fixed.w

const withFixedWinterCoverNote = (
  cover: YearCover,
  fixed: FixedWinterCover,
  measure: WinterCoverDefinition,
): YearCover => ({
  cover: cover.cover,
  description: `${cover.description} ${fixedWinterCoverNote(fixed, measure)}`,
})

export const yearCoversFromDetail = (
  detail: Record<string, unknown>,
  context?: FixedWinterCoverContext,
): YearCover[] => {
  if (detail.runoffCategoryUnknown) return []
  if (isOn(detail.intermediateOrEarlySowing)) {
    return [yearCover(INTERMEDIATE_OR_EARLY_SOWING)]
  }
  const fixed = fixedWinterCoverApplies(detail, context) ? context.fixed : null
  const note = (cover: YearCover, measure: WinterCoverDefinition) =>
    fixed ? withFixedWinterCoverNote(cover, fixed, measure) : cover
  const undersownCover = context?.undersownCover ?? null
  const state = isOn(detail.EEA)
    ? note(yearCover(CATCH_CROP), CATCH_CROP)
    : isOn(detail.EMA)
      ? note(yearCover(INTERMEDIATE_CROP), INTERMEDIATE_CROP)
      : yearCoverForW(Number(detail.W_used ?? detail.W))
  const covers = state
    ? [
        // Only the note: the W's own text would say that the soil lies bare
        // next to the udlæg.
        fixed &&
        undersownCover === UNDERSOWN_OR_FALLOW &&
        !isOn(detail.EEA) &&
        !isOn(detail.EMA)
          ? {
              cover: state.cover,
              description: fixedWinterCoverNote(fixed, UNDERSOWN_OR_FALLOW),
            }
          : state,
      ]
    : []
  if (isOn(detail.ETS)) covers.push(note(yearCover(EARLY_SOWING), EARLY_SOWING))
  return covers
}

const yearCoversFromUndersownCrop = (
  year: RotationYear,
  fixed: FixedWinterCover | null,
): YearCover[] => {
  const code = year.undersownCropCode
  if (code === null) return []
  if (isIntermediateOrEarlySowingYear(year)) {
    return [yearCover(INTERMEDIATE_OR_EARLY_SOWING)]
  }
  const cover = measureCover(code)
  if (cover === UNDERSOWN_OR_FALLOW) {
    const udlaeg = yearCover(
      UNDERSOWN_OR_FALLOW,
      'Udlæg af græs eller frøgræs står på marken efter høst.',
    )
    return [fixed ? withFixedWinterCoverNote(udlaeg, fixed, cover) : udlaeg]
  }
  if (cover === null || cover === STUBBLE || cover === BARE_SOIL) return []
  return [
    fixed
      ? withFixedWinterCoverNote(yearCover(cover), fixed, cover)
      : yearCover(cover),
  ]
}

export const rotationCovers = (
  rotation: RotationYear[],
  details: (Record<string, unknown> | undefined)[] = [],
  fixedWinterCovers: ReadonlyMap<number, number> = new Map(),
): YearCover[][] | null => {
  const covers = rotation.map((year, index) => {
    const detail = details[index]
    const fixed = fixedWinterCoverOf(year, fixedWinterCovers)
    return detail?.W !== undefined
      ? yearCoversFromDetail(detail, {
          fixed,
          undersownCover:
            year.undersownCropCode === null
              ? null
              : measureCover(year.undersownCropCode),
        })
      : yearCoversFromUndersownCrop(year, fixed)
  })
  return covers.some((yearCovers) => yearCovers.length > 0) ? covers : null
}

export const presentWinterCovers = (
  covers: YearCover[][],
): WinterCoverDefinition[] =>
  WINTER_COVERS.filter((cover) =>
    covers.some((yearCovers) =>
      yearCovers.some((yearCover) => yearCover.cover === cover),
    ),
  )
