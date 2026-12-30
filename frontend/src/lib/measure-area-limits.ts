import type { FieldRecord, MeasureAreaLimit, MeasureType } from '@/api/types'
import {
  areaBoundsFromDraft,
  averageAreaHa,
  cropAreaLimitError as areaBoundsError,
  type AreaBoundsDraft,
} from '@/lib/crop-area-limits'
import {
  CATCH_CROP,
  EARLY_SOWING,
  INTERMEDIATE_CROP,
  type WinterCoverDefinition,
} from '@/lib/winter-cover'

// Area limits on efterafgrøde, mellemafgrøde and tidlig såning. Each type has
// one row with an optional minimum and maximum in ha.

// A simulation's three choices under Dyrkningspraksis.
export type MeasureChoices = {
  catchCrop: boolean
  intermediateCrop: boolean
  earlySowing: boolean
}

type MeasureDefinition = {
  type: MeasureType
  label: string
  // The choice that switches the type off, and with it the limit.
  choice: keyof MeasureChoices
  // The udlægskoder it covers, as VIRKEMIDDEL_UDLAEG_KODER in the backend.
  undersownCropCodes: readonly number[]
  // Its colour and icon, the same as in the "Efter høst" legend.
  cover: WinterCoverDefinition
}

export const MEASURE_LIMITS_TITLE = 'Efterafgrøder, mellemafgrøder og tidlig såning'

export const MEASURES: readonly MeasureDefinition[] = [
  {
    type: 'efterafgrode',
    label: 'Efterafgrøde',
    choice: 'catchCrop',
    undersownCropCodes: [950, 951, 952, 953, 954, 968, 970],
    cover: CATCH_CROP,
  },
  {
    type: 'mellemafgrode',
    label: 'Mellemafgrøde',
    choice: 'intermediateCrop',
    undersownCropCodes: [9682, 9684],
    cover: INTERMEDIATE_CROP,
  },
  {
    type: 'tidlig_saaning',
    label: 'Tidlig såning',
    choice: 'earlySowing',
    undersownCropCodes: [9683],
    cover: EARLY_SOWING,
  },
]

export const measureLabel = (measureType: MeasureType) =>
  MEASURES.find(({ type }) => type === measureType)?.label ?? measureType

export const measureAreaLimit = (
  limits: MeasureAreaLimit[],
  measureType: MeasureType,
): MeasureAreaLimit | undefined =>
  limits.find((limit) => limit.measureType === measureType)

const hasBound = (limit: MeasureAreaLimit) =>
  limit.minAreaHa !== null || limit.maxAreaHa !== null

// Sets one bound. A row left with neither bound is no limit, so it is dropped.
export const withMeasureBound = (
  limits: MeasureAreaLimit[],
  measureType: MeasureType,
  bound: 'minAreaHa' | 'maxAreaHa',
  value: number | null,
): MeasureAreaLimit[] => {
  const changed: MeasureAreaLimit = {
    ...(measureAreaLimit(limits, measureType) ?? {
      measureType,
      minAreaHa: null,
      maxAreaHa: null,
    }),
    [bound]: value,
  }
  return MEASURES.flatMap(({ type }) => {
    const limit =
      type === measureType ? changed : measureAreaLimit(limits, type)
    return limit && hasBound(limit) ? [limit] : []
  })
}

const draftOf = (limit: MeasureAreaLimit): AreaBoundsDraft => ({
  minHa: limit.minAreaHa === null ? '' : String(limit.minAreaHa),
  maxHa: limit.maxAreaHa === null ? '' : String(limit.maxAreaHa),
})

// The limits that apply: those whose type is switched on.
export const activeMeasureAreaLimits = (
  limits: MeasureAreaLimit[],
  choices: MeasureChoices,
): MeasureAreaLimit[] =>
  MEASURES.flatMap(({ type, choice }) => {
    const limit = measureAreaLimit(limits, type)
    return limit && choices[choice] ? [limit] : []
  })

export const measureAreaLimitsError = (
  limits: MeasureAreaLimit[],
  choices: MeasureChoices,
): string | null => {
  for (const limit of activeMeasureAreaLimits(limits, choices)) {
    const error = areaBoundsError(draftOf(limit))
    if (error) {
      const label = measureLabel(limit.measureType).toLowerCase()
      return `Arealgrænse for ${label}: ${error}`
    }
  }
  return null
}

// The limits of a switched-off type cannot be edited, so one that could not be
// saved is left out. A valid one is kept for when the type is switched on again.
export const storableMeasureAreaLimits = (
  limits: MeasureAreaLimit[],
): MeasureAreaLimit[] =>
  limits.filter((limit) => areaBoundsError(draftOf(limit)) === null)

export type MeasureAreaInput = { min: string; max: string }

export type MeasureAreaInputs = Record<MeasureType, MeasureAreaInput>

export const measureAreaDraft = (input: MeasureAreaInput): AreaBoundsDraft => ({
  minHa: input.min,
  maxHa: input.max,
})

export const isEmptyMeasureAreaInput = (input: MeasureAreaInput) =>
  input.min.trim() === '' && input.max.trim() === ''

export const inputsFromMeasureAreaLimits = (
  limits: MeasureAreaLimit[],
): MeasureAreaInputs => {
  const inputOf = (measureType: MeasureType): MeasureAreaInput => {
    const limit = measureAreaLimit(limits, measureType)
    const draft = limit ? draftOf(limit) : { minHa: '', maxHa: '' }
    return { min: draft.minHa, max: draft.maxHa }
  }
  return {
    efterafgrode: inputOf('efterafgrode'),
    mellemafgrode: inputOf('mellemafgrode'),
    tidlig_saaning: inputOf('tidlig_saaning'),
  }
}

export const measureAreaLimitsFromInputs = (
  inputs: MeasureAreaInputs,
): MeasureAreaLimit[] =>
  MEASURES.flatMap(({ type }) =>
    isEmptyMeasureAreaInput(inputs[type])
      ? []
      : [
          {
            measureType: type,
            ...areaBoundsFromDraft(measureAreaDraft(inputs[type])),
          },
        ],
  )

export const sameMeasureAreaLimits = (
  left: MeasureAreaLimit[],
  right: MeasureAreaLimit[],
) =>
  MEASURES.every(({ type }) => {
    const before = measureAreaLimit(left, type)
    const after = measureAreaLimit(right, type)
    return (
      (before?.minAreaHa ?? null) === (after?.minAreaHa ?? null) &&
      (before?.maxAreaHa ?? null) === (after?.maxAreaHa ?? null)
    )
  })

// Average hectares per planning year with the type in the fields' sædskifter.
export const currentMeasureAreaHa = (
  fields: FieldRecord[],
  measureType: MeasureType,
): number => {
  const codes =
    MEASURES.find(({ type }) => type === measureType)?.undersownCropCodes ?? []
  return averageAreaHa(
    fields,
    (year) =>
      year.undersownCropCode != null && codes.includes(year.undersownCropCode),
  )
}
