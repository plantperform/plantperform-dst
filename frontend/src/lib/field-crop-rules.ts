import type {
  CropCodeOption,
  FieldCropRule,
  FieldCropRules,
  FieldRecord,
  RotationCandidateOption,
  RotationGroupSnapshot,
  RotationOption,
  SmallFieldRule,
} from '@/api/types'
import { cropCodeByName, cropNameByCode } from '@/lib/crop-label'
import { formatNameList } from '@/lib/economics'
import { compactCropSequenceLabel, fieldDisplayName } from '@/lib/field-domain'
import { rotationLabel, rotationVariantOf } from '@/lib/rotation-overview'
import { permanentCropOf } from '@/lib/simulation-form'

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

export const rotationChoicesOf = (
  rotations: RotationCrops[],
  crops: CropCodeOption[],
  ownGroups: Record<string, RotationGroupSnapshot>,
): RotationOption[] => {
  const choices = new Map<string, RotationOption>()
  for (const rotation of rotations) {
    if (choices.has(rotation.rotationVariant)) continue
    choices.set(rotation.rotationVariant, {
      rotationVariant: rotation.rotationVariant,
      name: ownGroups[rotation.rotationVariant]?.name ?? null,
      cropSequence: rotation.cropCodes.map((code) =>
        cropNameByCode(code, crops),
      ),
      activeLen: rotation.cropCodes.length,
    })
  }
  return [...choices.values()]
}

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

const withOwnRotation = (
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

export const allowsRotationVariant = (
  rule: FieldCropRule | undefined,
  rotationVariant: string,
): boolean =>
  !rule?.allowedRotationVariants ||
  rule.allowedRotationVariants.includes(rotationVariantOf(rotationVariant))

const withinAllowedRotations = (
  rotations: RotationCrops[],
  rule: FieldCropRule | undefined,
): RotationCrops[] =>
  rotations.filter((rotation) =>
    allowsRotationVariant(rule, rotation.rotationVariant),
  )

const usableRotations = (
  rotations: RotationCrops[],
  excludedCodes: number[],
  rule: FieldCropRule | undefined,
): RotationCrops[] =>
  withinAllowedRotations(withoutCrops(rotations, excludedCodes), rule).filter(
    (rotation) =>
      !rule || rotation.cropCodes.every((code) => allowsCrop(rule, code)),
  )

type RestrictedField = Pick<
  FieldRecord,
  'id' | 'name' | 'alias' | 'rotationId' | 'cropRotation'
>

export const fieldsWithoutRotations = (
  fields: RestrictedField[],
  rules: FieldCropRules,
  rotations: RotationCrops[],
  excludedCodes: number[],
): RestrictedField[] =>
  fields.filter((field) => {
    const rule = rules[field.id]
    return (
      rule !== undefined &&
      usableRotations(withOwnRotation(rotations, field), excludedCodes, rule)
        .length === 0
    )
  })

export const fieldsRotationCount = (
  fields: RestrictedField[],
  rules: FieldCropRules,
  rotations: RotationCrops[],
  excludedCodes: number[],
) => ({
  usable: rotationCount(
    fields.flatMap((field) =>
      usableRotations(
        withOwnRotation(rotations, field),
        excludedCodes,
        rules[field.id],
      ),
    ),
  ),
  total: rotationCount(
    fields.flatMap((field) =>
      withinAllowedRotations(
        withoutCrops(withOwnRotation(rotations, field), excludedCodes),
        rules[field.id],
      ),
    ),
  ),
})

export const restrictionsError = (
  fields: RestrictedField[],
  rules: FieldCropRules,
  rotations: RotationCrops[],
  excludedCodes: number[],
): string | null => {
  const blocked = fieldsWithoutRotations(
    fields,
    rules,
    rotations,
    excludedCodes,
  )
  if (blocked.length === 0) return null
  return `${formatNameList(blocked.map(fieldDisplayName))} kan ikke få noget sædskifte med ${blocked.length === 1 ? 'sine' : 'deres'} begrænsninger.`
}

export const ruleKey = (rule: FieldCropRule | undefined): string =>
  rule === undefined
    ? ''
    : JSON.stringify([
        rule.mode,
        [...rule.cropCodes].sort((a, b) => a - b),
        rule.allowedRotationVariants
          ? [...rule.allowedRotationVariants].sort()
          : null,
      ])

export const fieldsByRule = <Field extends Pick<FieldRecord, 'id'>>(
  fields: Field[],
  rules: FieldCropRules,
) => {
  const groups = new Map<
    string,
    { key: string; rule: FieldCropRule; fields: Field[] }
  >()
  for (const field of fields) {
    const rule = rules[field.id]
    if (!rule || !hasRestrictions(rule)) continue
    const key = ruleKey(rule)
    groups.set(key, {
      key,
      rule,
      fields: [...(groups.get(key)?.fields ?? []), field],
    })
  }
  return [...groups.values()]
}

const sameItems = <T>(lists: T[][]) =>
  lists.every(
    (list) =>
      list.length === lists[0].length &&
      list.every((item) => lists[0].includes(item)),
  )

export const sharedForbiddenCrops = (
  fieldIds: string[],
  rules: FieldCropRules,
  offeredCodes: number[],
) => {
  const lists = fieldIds.map((id) =>
    rules[id] ? forbiddenCropCodes(rules[id], offeredCodes) : [],
  )
  return { cropCodes: [...new Set(lists.flat())], mixed: !sameItems(lists) }
}

export const sharedAllowedRotations = (
  fieldIds: string[],
  rules: FieldCropRules,
) => {
  const lists = fieldIds.map((id) => rules[id]?.allowedRotationVariants ?? [])
  return {
    rotationVariants: lists.some((list) => list.length === 0)
      ? []
      : [...new Set(lists.flat())],
    mixed: !sameItems(lists),
  }
}

const NO_RULE: FieldCropRule = { mode: 'blacklist', cropCodes: [] }

export const hasRestrictions = (rule: FieldCropRule) =>
  rule.mode === 'whitelist' ||
  rule.cropCodes.length > 0 ||
  Boolean(rule.allowedRotationVariants)

const withRules = (
  rules: FieldCropRules,
  fieldIds: string[],
  update: (rule: FieldCropRule) => FieldCropRule,
): FieldCropRules =>
  Object.fromEntries(
    Object.entries({
      ...rules,
      ...Object.fromEntries(
        fieldIds.map((id) => [id, update(rules[id] ?? NO_RULE)]),
      ),
    }).filter(
      ([, rule]) => hasRestrictions(rule) || rule.exemptFromSmallFieldRule,
    ),
  )

export const withoutRules = (
  rules: FieldCropRules,
  fieldIds: string[],
): FieldCropRules =>
  withRules(rules, fieldIds, (rule) => ({
    ...NO_RULE,
    exemptFromSmallFieldRule: rule.exemptFromSmallFieldRule,
  }))

export const withSmallFieldExemption = (
  rules: FieldCropRules,
  fieldIds: string[],
  exempt: boolean,
): FieldCropRules =>
  withRules(rules, fieldIds, (rule) => ({
    ...rule,
    exemptFromSmallFieldRule: exempt,
  }))

export const forbidCrops =
  (cropCodes: number[]) =>
  (rule: FieldCropRule): FieldCropRule => ({
    ...rule,
    mode: 'blacklist',
    cropCodes,
  })

export const allowRotations =
  (rotationVariants: string[]) =>
  (rule: FieldCropRule): FieldCropRule => ({
    ...rule,
    allowedRotationVariants:
      rotationVariants.length > 0 ? rotationVariants : null,
  })

export const withForbiddenCrops = (
  rules: FieldCropRules,
  fieldIds: string[],
  cropCodes: number[],
): FieldCropRules => withRules(rules, fieldIds, forbidCrops(cropCodes))

export const withAllowedRotations = (
  rules: FieldCropRules,
  fieldIds: string[],
  rotationVariants: string[],
): FieldCropRules =>
  withRules(rules, fieldIds, allowRotations(rotationVariants))

export const smallFields = <Field extends FieldRecord>(
  fields: Field[],
  areaBelowHa: number | null | undefined,
  crops: CropCodeOption[],
  rules?: FieldCropRules,
): Field[] =>
  areaBelowHa
    ? fields.filter(
        (field) =>
          field.areaHa < areaBelowHa &&
          field.allowedRotationIds.length === 0 &&
          !permanentCropOf(field, crops) &&
          !rules?.[field.id]?.exemptFromSmallFieldRule,
      )
    : []

export const exemptSmallFields = <Field extends FieldRecord>(
  fields: Field[],
  areaBelowHa: number | null | undefined,
  crops: CropCodeOption[],
  rules: FieldCropRules,
): Field[] =>
  smallFields(fields, areaBelowHa, crops).filter(
    (field) => rules[field.id]?.exemptFromSmallFieldRule,
  )

const sharedVariants = (
  left: string[] | null | undefined,
  right: string[] | null | undefined,
) =>
  left && right
    ? left.filter((variant) => right.includes(variant))
    : (left ?? right ?? null)

export const combinedRule = (
  own: FieldCropRule | undefined,
  general: FieldCropRule,
): FieldCropRule => {
  const rule = own ?? NO_RULE
  return {
    mode: rule.mode,
    cropCodes:
      rule.mode === 'whitelist'
        ? rule.cropCodes.filter((code) => !general.cropCodes.includes(code))
        : [...new Set([...rule.cropCodes, ...general.cropCodes])],
    allowedRotationVariants: sharedVariants(
      rule.allowedRotationVariants,
      general.allowedRotationVariants,
    ),
  }
}

export const effectiveRules = (
  fields: FieldRecord[],
  rules: FieldCropRules,
  rule: SmallFieldRule | null | undefined,
  crops: CropCodeOption[],
): FieldCropRules => {
  const own = Object.fromEntries(
    Object.entries(rules).filter(([, item]) => hasRestrictions(item)),
  )
  return rule
    ? {
        ...own,
        ...Object.fromEntries(
          smallFields(fields, rule.areaBelowHa, crops, rules).map((field) => [
            field.id,
            combinedRule(rules[field.id], rule),
          ]),
        ),
      }
    : own
}

export const withSmallFieldRule = (
  rule: SmallFieldRule | null | undefined,
  areaBelowHa: number,
  update: (rule: FieldCropRule) => FieldCropRule,
): SmallFieldRule | null => {
  const next = { ...update(rule ?? NO_RULE), areaBelowHa }
  return hasRestrictions(next) ? next : null
}

export const formatAreaLimit = (areaBelowHa: number) =>
  areaBelowHa.toLocaleString('da-DK', { useGrouping: false })

export const smallFieldRuleNote = (
  targets: FieldRecord[],
  rule: SmallFieldRule | null | undefined,
  rules: FieldCropRules,
  crops: CropCodeOption[],
): string | null => {
  const covered = smallFields(targets, rule?.areaBelowHa, crops, rules)
  if (!rule || covered.length === 0) return null
  const who =
    targets.length === 1
      ? fieldDisplayName(targets[0])
      : covered.length === targets.length
        ? 'markerne'
        : `${covered.length} af markerne`
  return `Reglen for små marker gælder også for ${who}, fordi ${covered.length === 1 ? 'den' : 'de'} er under ${formatAreaLimit(rule.areaBelowHa)} ha.`
}

export const coveringSmallFieldRule = (
  targets: FieldRecord[],
  rule: SmallFieldRule | null | undefined,
  rules: FieldCropRules,
  crops: CropCodeOption[],
): SmallFieldRule | null =>
  rule &&
  targets.length > 0 &&
  smallFields(targets, rule.areaBelowHa, crops, rules).length === targets.length
    ? rule
    : null

export const describeRotation = (
  options: RotationOption[],
  variant: string,
): string => {
  const option = options.find((item) => item.rotationVariant === variant)
  if (!option) return `${rotationLabel(variant)} (fravalgt)`
  const name = rotationLabel(variant, option.name ?? null)
  return option.cropSequence.length > 0
    ? `${name} (${compactCropSequenceLabel(option.cropSequence)})`
    : name
}

export const describeSmallFieldRule = (
  rule: SmallFieldRule,
  options: RotationOption[],
  crops: CropCodeOption[],
): string => {
  const fields = `Marker under ${formatAreaLimit(rule.areaBelowHa)} ha`
  const forbidden = formatNameList(
    rule.cropCodes.map((code) => cropNameByCode(code, crops)),
  )
  if (!rule.allowedRotationVariants) return `${fields} må ikke få ${forbidden}.`
  const allowed = formatNameList(
    rule.allowedRotationVariants.map((variant) =>
      describeRotation(options, variant),
    ),
  )
  return `${fields} må kun få ${allowed}${rule.cropCodes.length > 0 ? `, men ikke ${forbidden}` : ''}.`
}
