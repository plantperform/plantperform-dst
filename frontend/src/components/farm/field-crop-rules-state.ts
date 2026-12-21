import { mutate } from 'swr'

import {
  replaceSimulation,
  simulationsKey,
  useCropCodes,
  useCropsInRotations,
  useSimulationView,
} from '@/api/hooks'
import { updateFieldCropRules, updateSmallFieldRule } from '@/api/mutations'
import type {
  CropCodeOption,
  FieldCropRules,
  FieldRecord,
  RotationGroupSnapshot,
  Simulation,
  SmallFieldRule,
} from '@/api/types'
import {
  describeRotation,
  effectiveRules,
  fieldsWithoutRotations,
  forbiddenCropCodes,
  offeredCropCodes,
  rotationChoicesOf,
  exemptSmallFields,
  rotationCropsOf,
  smallFields,
  withAllowedRotations,
  withForbiddenCrops,
  withSmallFieldExemption,
} from '@/lib/field-crop-rules'

const NO_RULES: FieldCropRules = {}
const NO_CODES: number[] = []
const NO_CROPS: CropCodeOption[] = []
const NO_GROUPS: Record<string, RotationGroupSnapshot> = {}
const NO_IDS: string[] = []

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
  const smallFieldRule = simulation.optimizationSettings?.smallFieldRule ?? null
  const excludedCodes =
    simulation.optimizationSettings?.excludedCropCodes ?? NO_CODES
  const cropList = crops.data ?? NO_CROPS
  const ownGroups = view.data?.simulation.rotationGroups ?? NO_GROUPS
  const rotations = rotationCropsOf(listed.options, cropList, ownGroups)
  const offeredCodes = offeredCropCodes(rotations, excludedCodes, cropList)
  const cropOf = (code: number): CropCodeOption =>
    cropList.find((crop) => crop.code === code) ?? {
      code,
      name: `Afgrøde ${code}`,
      permanent: false,
      fixedWinterCoverCategory: null,
    }
  const fieldRules = effectiveRules(fields, rules, smallFieldRule, cropList)
  const forbiddenCropsByField: Record<string, CropCodeOption[]> =
    Object.fromEntries(
      Object.entries(fieldRules).map(([fieldId, rule]) => [
        fieldId,
        forbiddenCropCodes(rule, offeredCodes).map(cropOf),
      ]),
    )
  const rotationChoices = rotationChoicesOf(rotations, cropList, ownGroups)
  const allowedRotationsByField: Record<string, string[]> = Object.fromEntries(
    Object.entries(fieldRules).flatMap(([fieldId, rule]) =>
      rule.allowedRotationVariants
        ? [
            [
              fieldId,
              rule.allowedRotationVariants.map((variant) =>
                describeRotation(rotationChoices, variant),
              ),
            ],
          ]
        : [],
    ),
  )

  const smallFieldIds = smallFields(
    fields,
    smallFieldRule?.areaBelowHa,
    cropList,
    rules,
  ).map((field) => field.id)
  const exemptFieldIds = exemptSmallFields(
    fields,
    smallFieldRule?.areaBelowHa,
    cropList,
    rules,
  ).map((field) => field.id)

  const isLoading = listed.isLoading || view.isLoading
  const blockedFieldIds =
    isLoading || listed.error
      ? NO_IDS
      : fieldsWithoutRotations(
          fields,
          fieldRules,
          rotations,
          excludedCodes,
        ).map((field) => field.id)

  const store = (updated: Simulation) =>
    mutate(simulationsKey(farmId), replaceSimulation(updated), {
      revalidate: false,
    })
  const saveRules = async (
    update: (current: FieldCropRules) => FieldCropRules,
  ) => {
    await store(await updateFieldCropRules(farmId, simulation.id, update))
  }

  return {
    rules,
    fieldRules,
    smallFieldRule,
    rotations,
    rotationChoices,
    excludedCodes,
    offeredCodes,
    crops: cropList,
    forbiddenCropsByField,
    allowedRotationsByField,
    blockedFieldIds,
    isLoading,
    error: listed.error,
    retry: listed.retry,
    save: (fieldId: string, cropCodes: number[]) =>
      saveRules((current) => withForbiddenCrops(current, [fieldId], cropCodes)),
    saveAllowedRotations: (fieldId: string, rotationVariants: string[]) =>
      saveRules((current) =>
        withAllowedRotations(current, [fieldId], rotationVariants),
      ),
    smallFieldIds,
    exemptFieldIds,
    saveSmallFieldExemption: (fieldId: string, exempt: boolean) =>
      saveRules((current) =>
        withSmallFieldExemption(current, [fieldId], exempt),
      ),
    saveSmallFieldRule: async (rule: SmallFieldRule | null) => {
      await store(await updateSmallFieldRule(farmId, simulation.id, rule))
    },
  }
}
