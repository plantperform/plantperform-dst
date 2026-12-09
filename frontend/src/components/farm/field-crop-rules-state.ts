import { mutate } from 'swr'

import {
  replaceSimulation,
  simulationsKey,
  useCropCodes,
  useCropsInRotations,
  useSimulationView,
} from '@/api/hooks'
import { updateFieldCropRules } from '@/api/mutations'
import type {
  CropCodeOption,
  FieldCropRules,
  FieldRecord,
  RotationGroupSnapshot,
  Simulation,
} from '@/api/types'
import {
  fieldRotationCount,
  forbiddenCropCodes,
  offeredCropCodes,
  rotationCropsOf,
  withOwnRotation,
} from '@/lib/field-crop-rules'

const NO_RULES: FieldCropRules = {}
const NO_CODES: number[] = []
const NO_CROPS: CropCodeOption[] = []
const NO_GROUPS: Record<string, RotationGroupSnapshot> = {}

export const useFieldCropRules = (
  farmId: string,
  simulation: Simulation,
  fields: FieldRecord[],
  active: boolean,
) => {
  const crops = useCropCodes(farmId)
  const listed = useCropsInRotations(
    active ? farmId : undefined,
    simulation.rotationVariants,
    simulation.nNormPercentages,
  )
  const view = useSimulationView(active ? farmId : undefined, simulation.id)
  const rules = simulation.optimizationSettings?.fieldCropRules ?? NO_RULES
  const excludedCodes =
    simulation.optimizationSettings?.excludedCropCodes ?? NO_CODES
  const cropList = crops.data ?? NO_CROPS
  const rotations = rotationCropsOf(
    listed.options,
    cropList,
    view.data?.simulation.rotationGroups ?? NO_GROUPS,
  )
  const offeredCodes = offeredCropCodes(rotations, excludedCodes, cropList)
  const cropOf = (code: number): CropCodeOption =>
    cropList.find((crop) => crop.code === code) ?? {
      code,
      name: `Afgrøde ${code}`,
      permanent: false,
    }
  const forbiddenCropsByField: Record<string, CropCodeOption[]> =
    Object.fromEntries(
      Object.entries(rules).map(([fieldId, rule]) => [
        fieldId,
        forbiddenCropCodes(rule, offeredCodes).map(cropOf),
      ]),
    )

  const save = async (fieldId: string, cropCodes: number[]) => {
    const updated = await updateFieldCropRules(
      farmId,
      simulation.id,
      fieldId,
      cropCodes,
      fields.map((field) => field.id),
    )
    await mutate(simulationsKey(farmId), replaceSimulation(updated), {
      revalidate: false,
    })
  }

  return {
    offeredCodes,
    cropOf,
    forbiddenCropsByField,
    countFor: (field: FieldRecord, forbiddenCodes: number[]) =>
      fieldRotationCount(
        withOwnRotation(rotations, field),
        excludedCodes,
        forbiddenCodes,
      ),
    isLoading: listed.isLoading,
    error: listed.error,
    retry: listed.retry,
    save,
  }
}

export type FieldCropRulesState = ReturnType<typeof useFieldCropRules>
