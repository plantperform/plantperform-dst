import { useState } from 'react'
import { mutate } from 'swr'

import { ApiError } from '@/api/client'
import {
  replaceSimulation,
  simulationsKey,
  useCropAreaRanges,
  useCropCodes,
  useScenarioCropCodes,
} from '@/api/hooks'
import { updateSimulationConstraints } from '@/api/mutations'
import {
  useOptimizationRun,
  useOptimizationRunActions,
} from '@/api/optimization-runs'
import type {
  CatchmentNLoadCap,
  CropIntervalRule,
  FieldRecord,
  MeasureType,
  Simulation,
} from '@/api/types'
import {
  catchmentKey,
  effectiveMaxNLoadByCatchment,
  inputToOptionalNumber,
  numberToInput,
  useCatchmentOptions,
} from '@/components/farm/catchment-options'
import {
  cropAreaLimitError,
  cropAreaLimitFromDraft,
  cropAreaRangeError,
  hectareDraft,
  inputFromCropAreaLimit,
  sameCropAreaLimits,
  totalFieldAreaHa,
  type CropAreaLimitInput,
} from '@/lib/crop-area-limits'
import {
  CROP_INTERVALS_TITLE,
  cropIntervalRulesError,
  sameCropIntervalRules,
} from '@/lib/crop-intervals'
import { distinctRotationLimitError } from '@/lib/simulation-settings'
import {
  manureTonLimitsError,
  storableManureTonLimits,
  usesManure,
  type ManureTonBound,
  type ManureTonLimits,
} from '@/lib/manure-ton-limits'
import {
  inputsFromMeasureAreaLimits,
  isEmptyMeasureAreaInput,
  measureAreaDraft,
  MEASURE_LIMITS_TITLE,
  measureAreaLimitsFromInputs,
  MEASURES,
  sameMeasureAreaLimits,
  type MeasureAreaInput,
} from '@/lib/measure-area-limits'

type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error'; message: string }

const SAVE_FAILED_MESSAGE = 'Dine ændringer er stadig her - prøv igen.'

const sectionList = new Intl.ListFormat('da-DK', {
  style: 'long',
  type: 'conjunction',
})

const buildMaxNLoadInputs = (
  catchmentKeys: string[],
  effective: Map<string, number>,
): Record<string, string> =>
  Object.fromEntries(
    catchmentKeys.map((key) => [
      key,
      numberToInput(effective.get(key) ?? null),
    ]),
  )

export const useRulesLimits = (
  farmId: string,
  simulation: Simulation,
  fields: FieldRecord[],
) => {
  const { constraints } = simulation
  const catchments = useCatchmentOptions(fields)
  const catchmentKeys = catchments.map((catchment) =>
    catchmentKey(catchment.catchmentId),
  )
  const quotaByKey = effectiveMaxNLoadByCatchment(fields, [])
  const savedMaxNLoad = effectiveMaxNLoadByCatchment(
    fields,
    constraints.maxNLoadByCatchment,
  )
  const totalAreaHa = totalFieldAreaHa(fields)
  const { data: cropCodes = [] } = useScenarioCropCodes(farmId, simulation.id)
  // Every crop of the farm, to name the codes of an afgrødeafstand rule that
  // only the marker's history can hold.
  const { data: farmCropCodes = [] } = useCropCodes(farmId)
  const { data: cropAreaRanges = [] } = useCropAreaRanges(farmId, simulation.id)
  const run = useOptimizationRun(simulation.id)
  const cropAreaViolations =
    run?.status === 'failed' || run?.status === 'infeasible'
      ? run.cropAreaViolations
      : []
  const { markStale } = useOptimizationRunActions()

  const [editing, setEditing] = useState(false)
  const [cropPickerOpen, setCropPickerOpen] = useState(false)
  const [minFeedUnits, setMinFeedUnits] = useState(constraints.minFeedUnits)
  const [maxFeedUnits, setMaxFeedUnits] = useState(constraints.maxFeedUnits)
  const [maxDistinctRotations, setMaxDistinctRotations] = useState(
    constraints.maxDistinctRotations ?? null,
  )
  const [manureTonLimits, setManureTonLimits] = useState<ManureTonLimits>(
    () => ({
      minManureTons: constraints.minManureTons,
      maxManureTons: constraints.maxManureTons,
    }),
  )
  const [showManureTonErrors, setShowManureTonErrors] = useState(false)
  const [maxNLoadInputs, setMaxNLoadInputs] = useState(() =>
    buildMaxNLoadInputs(catchmentKeys, savedMaxNLoad),
  )
  const [cropInputs, setCropInputs] = useState<CropAreaLimitInput[]>(() =>
    constraints.cropAreaLimits.map(inputFromCropAreaLimit),
  )
  const [showCropAreaErrors, setShowCropAreaErrors] = useState(false)
  const [measureInputs, setMeasureInputs] = useState(() =>
    inputsFromMeasureAreaLimits(constraints.measureAreaLimits),
  )
  const [showMeasureAreaErrors, setShowMeasureAreaErrors] = useState(false)
  const [cropIntervalRules, setCropIntervalRules] = useState<
    CropIntervalRule[]
  >(constraints.cropIntervalRules)
  const [showCropIntervalErrors, setShowCropIntervalErrors] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' })

  const maxNLoadByCatchment: CatchmentNLoadCap[] = catchments.map(
    (catchment) => ({
      catchmentId: catchment.catchmentId,
      maxNLoadKg: inputToOptionalNumber(
        maxNLoadInputs[catchmentKey(catchment.catchmentId)] ?? '',
      ),
    }),
  )
  const nLoadChangedKeys = new Set(
    maxNLoadByCatchment
      .filter(
        (cap) =>
          cap.maxNLoadKg !==
          (savedMaxNLoad.get(catchmentKey(cap.catchmentId)) ?? null),
      )
      .map((cap) => catchmentKey(cap.catchmentId)),
  )
  const minFeedUnitsChanged = minFeedUnits !== constraints.minFeedUnits
  const maxFeedUnitsChanged = maxFeedUnits !== constraints.maxFeedUnits
  const rotationLimitChanged =
    maxDistinctRotations !== (constraints.maxDistinctRotations ?? null)
  const cropDrafts = cropInputs.map((input) => hectareDraft(input, totalAreaHa))
  const cropAreaLimits = cropDrafts.map(cropAreaLimitFromDraft)
  const rangeByCode = new Map(
    cropAreaRanges.map((range) => [range.cropCode, range]),
  )
  const hasCropAreaLimitErrors = cropDrafts.some(
    (draft) =>
      cropAreaLimitError(draft) !== null ||
      cropAreaRangeError(draft, rangeByCode.get(draft.cropCode)) !== null,
  )

  const measureAreaLimits = measureAreaLimitsFromInputs(measureInputs)
  const hasMeasureAreaLimitErrors = MEASURES.some(
    ({ type }) =>
      !isEmptyMeasureAreaInput(measureInputs[type]) &&
      cropAreaLimitError(measureAreaDraft(measureInputs[type])) !== null,
  )

  const cropIntervalRulesChanged = !sameCropIntervalRules(
    cropIntervalRules,
    constraints.cropIntervalRules,
  )
  const cropIntervalError = cropIntervalRulesError(cropIntervalRules, cropCodes)

  const manureTonLimitsChanged =
    manureTonLimits.minManureTons !== constraints.minManureTons ||
    manureTonLimits.maxManureTons !== constraints.maxManureTons
  const hasManureTonLimitErrors =
    usesManure(simulation.fertiliser) &&
    manureTonLimitsError(manureTonLimits) !== null

  const changedSections = [
    nLoadChangedKeys.size > 0 ? 'Udledning' : null,
    minFeedUnitsChanged || maxFeedUnitsChanged ? 'Foderenheder' : null,
    manureTonLimitsChanged ? 'Ton gylle' : null,
    rotationLimitChanged ? 'Sædskifter' : null,
    sameCropAreaLimits(cropAreaLimits, constraints.cropAreaLimits)
      ? null
      : 'Afgrøder',
    sameMeasureAreaLimits(measureAreaLimits, constraints.measureAreaLimits)
      ? null
      : MEASURE_LIMITS_TITLE,
    cropIntervalRulesChanged ? CROP_INTERVALS_TITLE : null,
  ].filter((section): section is string => section !== null)
  const isDirty = changedSections.length > 0
  const isSaving = saveState.kind === 'saving'

  const edited = () => {
    if (!isSaving) setSaveState({ kind: 'idle' })
  }

  const editMaxNLoadInput = (key: string, value: string) => {
    edited()
    setMaxNLoadInputs((current) => ({ ...current, [key]: value }))
  }

  const editMinFeedUnits = (value: number | null) => {
    edited()
    setMinFeedUnits(value)
  }

  const editMaxFeedUnits = (value: number | null) => {
    edited()
    setMaxFeedUnits(value)
  }

  const editManureTonLimit = (bound: ManureTonBound, value: number | null) => {
    edited()
    setManureTonLimits((current) => ({ ...current, [bound]: value }))
  }

  const editCropInputs = (inputs: CropAreaLimitInput[]) => {
    edited()
    setCropInputs(inputs)
  }

  const editCropIntervalRules = (rules: CropIntervalRule[]) => {
    edited()
    setCropIntervalRules(rules)
  }

  const editMaxDistinctRotations = (value: number | null) => {
    edited()
    setMaxDistinctRotations(value)
  }

  const editMeasureInput = (
    measureType: MeasureType,
    input: MeasureAreaInput,
  ) => {
    edited()
    setMeasureInputs((current) => ({ ...current, [measureType]: input }))
  }

  const discard = () => {
    setMinFeedUnits(constraints.minFeedUnits)
    setMaxFeedUnits(constraints.maxFeedUnits)
    setMaxDistinctRotations(constraints.maxDistinctRotations ?? null)
    setManureTonLimits({
      minManureTons: constraints.minManureTons,
      maxManureTons: constraints.maxManureTons,
    })
    setShowManureTonErrors(false)
    setMaxNLoadInputs(buildMaxNLoadInputs(catchmentKeys, savedMaxNLoad))
    setCropInputs(constraints.cropAreaLimits.map(inputFromCropAreaLimit))
    setShowCropAreaErrors(false)
    setMeasureInputs(inputsFromMeasureAreaLimits(constraints.measureAreaLimits))
    setShowMeasureAreaErrors(false)
    setCropIntervalRules(constraints.cropIntervalRules)
    setShowCropIntervalErrors(false)
    setSaveState({ kind: 'idle' })
  }

  const save = async (): Promise<boolean> => {
    const rotationError = distinctRotationLimitError(maxDistinctRotations)
    if (rotationError) {
      setEditing(true)
      setSaveState({ kind: 'error', message: rotationError })
      return false
    }
    if (
      hasManureTonLimitErrors ||
      hasCropAreaLimitErrors ||
      hasMeasureAreaLimitErrors ||
      cropIntervalError !== null
    ) {
      setShowManureTonErrors(true)
      setShowCropAreaErrors(true)
      setShowMeasureAreaErrors(true)
      setShowCropIntervalErrors(true)
      setEditing(true)
      const failing = [
        hasManureTonLimitErrors ? 'Ton gylle' : null,
        hasCropAreaLimitErrors ? 'Afgrøder' : null,
        hasMeasureAreaLimitErrors ? MEASURE_LIMITS_TITLE : null,
        cropIntervalError !== null ? CROP_INTERVALS_TITLE : null,
      ].filter((section): section is string => section !== null)
      setSaveState({
        kind: 'error',
        message: `Ret kravene under ${sectionList.format(failing)}, før du gemmer.`,
      })
      return false
    }
    setSaveState({ kind: 'saving' })
    try {
      const updated = await updateSimulationConstraints(farmId, simulation.id, {
        ...constraints,
        minFeedUnits,
        maxFeedUnits,
        maxDistinctRotations,
        ...storableManureTonLimits(manureTonLimits),
        maxNLoadByCatchment,
        cropAreaLimits,
        measureAreaLimits,
        cropIntervalRules,
      })
      await mutate(simulationsKey(farmId), replaceSimulation(updated), {
        revalidate: false,
      })
      setMinFeedUnits(updated.constraints.minFeedUnits)
      setMaxFeedUnits(updated.constraints.maxFeedUnits)
      setMaxDistinctRotations(updated.constraints.maxDistinctRotations ?? null)
      setManureTonLimits({
        minManureTons: updated.constraints.minManureTons,
        maxManureTons: updated.constraints.maxManureTons,
      })
      setShowManureTonErrors(false)
      setMaxNLoadInputs(
        buildMaxNLoadInputs(
          catchmentKeys,
          effectiveMaxNLoadByCatchment(
            fields,
            updated.constraints.maxNLoadByCatchment,
          ),
        ),
      )
      if (
        !sameCropAreaLimits(cropAreaLimits, updated.constraints.cropAreaLimits)
      ) {
        setCropInputs(
          updated.constraints.cropAreaLimits.map(inputFromCropAreaLimit),
        )
      }
      if (
        !sameMeasureAreaLimits(
          measureAreaLimits,
          updated.constraints.measureAreaLimits,
        )
      ) {
        setMeasureInputs(
          inputsFromMeasureAreaLimits(updated.constraints.measureAreaLimits),
        )
      }
      setCropIntervalRules(updated.constraints.cropIntervalRules)
      setShowCropAreaErrors(false)
      setShowMeasureAreaErrors(false)
      setShowCropIntervalErrors(false)
      setSaveState({ kind: 'saved' })
      markStale(simulation.id)
      return true
    } catch (error) {
      setSaveState({
        kind: 'error',
        message:
          error instanceof ApiError && error.status === 422
            ? error.message
            : SAVE_FAILED_MESSAGE,
      })
      return false
    }
  }

  return {
    catchments,
    quotaByKey,
    totalAreaHa,
    cropCodes,
    cropAreaRanges,
    cropAreaViolations,
    savedCropAreaLimits: constraints.cropAreaLimits,
    measureInputs,
    savedMeasureAreaLimits: constraints.measureAreaLimits,
    measureChoices: {
      catchCrop: simulation.catchCrop,
      intermediateCrop: simulation.intermediateCrop,
      earlySowing: simulation.earlySowing,
    },
    showMeasureAreaErrors,
    editing,
    setEditing,
    cropPickerOpen,
    setCropPickerOpen,
    minFeedUnits,
    maxFeedUnits,
    maxDistinctRotations,
    rotationLimitChanged,
    editMaxDistinctRotations,
    cropIntervalRules,
    savedCropIntervalRules: constraints.cropIntervalRules,
    farmCropCodes,
    showCropIntervalErrors,
    editCropIntervalRules,
    manureTonLimits,
    savedManureTonLimits: constraints,
    fertiliser: simulation.fertiliser,
    showManureTonErrors,
    maxNLoadInputs,
    cropInputs,
    showCropAreaErrors,
    saveState,
    maxNLoadByCatchment,
    nLoadChangedKeys,
    minFeedUnitsChanged,
    maxFeedUnitsChanged,
    changedSectionsLabel: sectionList.format(changedSections),
    isDirty,
    isSaving,
    canDiscard: !isSaving && (isDirty || saveState.kind === 'error'),
    editMaxNLoadInput,
    editMinFeedUnits,
    editMaxFeedUnits,
    editManureTonLimit,
    editCropInputs,
    editMeasureInput,
    discard,
    save,
  }
}

export type RulesLimits = ReturnType<typeof useRulesLimits>
