import type {
  CropCodeOption,
  FieldCropRule,
  FieldCropRules,
  FieldRecord,
  RotationCandidateOption,
  RotationGroupSnapshot,
} from '@/api/types'
import { cropCodeByName } from '@/lib/crop-label'

export type RotationCrops = {
  rotationVariant: string
  cropCodes: number[]
}

export const rotationCropsOf = (
  options: RotationCandidateOption[],
  crops: CropCodeOption[],
  ownGroups: Record<string, RotationGroupSnapshot>,
): RotationCrops[] => [
  ...options
    .filter((option) => !ownGroups[option.ref.rotationVariant])
    .map((option) => ({
      rotationVariant: option.ref.rotationVariant,
      cropCodes: option.cropSequence.flatMap(
        (name) => cropCodeByName(name, crops) ?? [],
      ),
    })),
  ...Object.entries(ownGroups).flatMap(([rotationVariant, group]) =>
    group.variants.map((variant) => ({
      rotationVariant,
      cropCodes: variant.positions.map((position) => position.cropCode),
    })),
  ),
]

const withoutCrops = (rotations: RotationCrops[], cropCodes: number[]) =>
  rotations.filter(
    (rotation) => !rotation.cropCodes.some((code) => cropCodes.includes(code)),
  )

const rotationCount = (rotations: RotationCrops[]) =>
  new Set(rotations.map((rotation) => rotation.rotationVariant)).size

export const offeredCropCodes = (
  rotations: RotationCrops[],
  excludedCodes: number[],
  crops: CropCodeOption[],
): number[] => {
  const offered = new Set(
    withoutCrops(rotations, excludedCodes).flatMap(
      (rotation) => rotation.cropCodes,
    ),
  )
  return crops.map((crop) => crop.code).filter((code) => offered.has(code))
}

export const withOwnRotation = (
  rotations: RotationCrops[],
  field: Pick<FieldRecord, 'rotationId' | 'cropRotation'>,
): RotationCrops[] =>
  field.rotationId?.includes('+manuel-')
    ? [
        ...rotations,
        {
          rotationVariant: field.rotationId,
          cropCodes: field.cropRotation.map((year) => year.cropCode),
        },
      ]
    : rotations

export const fieldRotationCount = (
  rotations: RotationCrops[],
  excludedCodes: number[],
  forbiddenCodes: number[],
) => {
  const offered = withoutCrops(rotations, excludedCodes)
  return {
    usable: rotationCount(withoutCrops(offered, forbiddenCodes)),
    total: rotationCount(offered),
  }
}

export const forbiddenCropCodes = (
  rule: FieldCropRule,
  offeredCodes: number[],
): number[] =>
  rule.mode === 'blacklist'
    ? rule.cropCodes
    : offeredCodes.filter((code) => !rule.cropCodes.includes(code))

export const allowsCrop = (rule: FieldCropRule, code: number): boolean =>
  rule.mode === 'whitelist'
    ? rule.cropCodes.includes(code)
    : !rule.cropCodes.includes(code)

export const withForbiddenCrops = (
  rules: FieldCropRules,
  fieldId: string,
  cropCodes: number[],
  fieldIds: string[],
): FieldCropRules => {
  const others = Object.fromEntries(
    Object.entries(rules).filter(
      ([id]) => id !== fieldId && fieldIds.includes(id),
    ),
  )
  return cropCodes.length === 0
    ? others
    : { ...others, [fieldId]: { mode: 'blacklist', cropCodes } }
}
