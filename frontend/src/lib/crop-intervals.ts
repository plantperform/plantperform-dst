import type { CropCodeOption, CropIntervalRule } from '@/api/types'
import { cropGroupFor } from '@/lib/crop-groups'
import { cropNameByCode } from '@/lib/crop-label'
import { ROTATION_START_CALENDAR_YEAR } from '@/lib/field-domain'

// Afgrødeafstand: the fewest calendar years between a planned year with a
// crop from the group and the mark's last reported year with one. "Mindst 4
// år" means three other years in between, so kartofler reported in 2025 may
// return in 2029 and not before. Only the history before the plan counts; the
// planned years are not checked against each other, as in the backend's
// crop_intervals module. This mirror warns while editing.

export const MIN_INTERVAL_YEARS = 2
export const MAX_INTERVAL_YEARS = 8

export const CROP_INTERVALS_TITLE = 'Afgrødeafstand'

// What a new simulation starts with: the crops that most often need a break
// on the same mark, with the fewest years the Danish dyrkningsvejledninger
// agree on (kartofler: three kartoffelfrie år; ærter and bønner: SEGES 4 and
// ICOEL 5 frie år; lupin: 3 frie år; raps: 5 år against kålbrok; roer: 3
// frie år against rodbrand and nematoder).
export const DEFAULT_CROP_INTERVAL_GROUPS: readonly {
  label: string
  rule: CropIntervalRule
}[] = [
  {
    label: 'Kartofler',
    rule: { cropCodes: [149, 150, 151, 152, 154, 155, 156, 157], minYears: 4 },
  },
  {
    label: 'Ærter og bønner',
    rule: { cropCodes: [25, 26, 27, 30, 31, 35, 36], minYears: 5 },
  },
  { label: 'Lupin', rule: { cropCodes: [32], minYears: 4 } },
  { label: 'Raps og rybs', rule: { cropCodes: [21, 22, 23], minYears: 5 } },
  { label: 'Roer', rule: { cropCodes: [125, 160, 280], minYears: 4 } },
]

export const DEFAULT_CROP_INTERVAL_RULES: CropIntervalRule[] =
  DEFAULT_CROP_INTERVAL_GROUPS.map((group) => group.rule)

export const emptyCropIntervalRule = (): CropIntervalRule => ({
  cropCodes: [],
  minYears: 4,
})

// Named after the default group that holds every crop of the rule ("Lupin",
// "Ærter og bønner"), else after the crop group when every crop belongs to
// one ("Kartofler"), else "Blandet gruppe".
export const cropIntervalRuleTitle = (
  rule: CropIntervalRule,
  cropCodes: readonly CropCodeOption[],
): string => {
  if (rule.cropCodes.length === 0) return 'Ny regel'
  const defaultGroup = DEFAULT_CROP_INTERVAL_GROUPS.find((group) =>
    rule.cropCodes.every((code) => group.rule.cropCodes.includes(code)),
  )
  if (defaultGroup) return defaultGroup.label
  const groups = new Set(
    rule.cropCodes.map(
      (code) => cropGroupFor(code, cropNameByCode(code, cropCodes)).label,
    ),
  )
  return groups.size === 1 ? [...groups][0] : 'Blandet gruppe'
}

export const intervalLabel = (minYears: number): string =>
  `mindst ${minYears} år imellem`

export const withRuleYears = (
  rules: CropIntervalRule[],
  index: number,
  minYears: number,
): CropIntervalRule[] =>
  rules.map((rule, i) => (i === index ? { ...rule, minYears } : rule))

export const withRuleCrop = (
  rules: CropIntervalRule[],
  index: number,
  cropCode: number,
): CropIntervalRule[] =>
  rules.map((rule, i) =>
    i === index && !rule.cropCodes.includes(cropCode)
      ? { ...rule, cropCodes: [...rule.cropCodes, cropCode] }
      : rule,
  )

export const withoutRuleCrop = (
  rules: CropIntervalRule[],
  index: number,
  cropCode: number,
): CropIntervalRule[] =>
  rules.map((rule, i) =>
    i === index
      ? {
          ...rule,
          cropCodes: rule.cropCodes.filter((code) => code !== cropCode),
        }
      : rule,
  )

// Codes already in a rule, which the picker leaves out: a crop belongs to one
// rule only.
export const ruledCropCodes = (
  rules: readonly CropIntervalRule[],
): Set<number> => new Set(rules.flatMap((rule) => rule.cropCodes))

// The first thing wrong with the rules, as the backend would reject it.
export const cropIntervalRulesError = (
  rules: readonly CropIntervalRule[],
  cropCodes: readonly CropCodeOption[] = [],
): string | null => {
  const seen = new Set<number>()
  for (const rule of rules) {
    if (rule.cropCodes.length === 0)
      return 'Hver regel om afgrødeafstand skal have mindst én afgrøde.'
    if (
      !Number.isInteger(rule.minYears) ||
      rule.minYears < MIN_INTERVAL_YEARS ||
      rule.minYears > MAX_INTERVAL_YEARS
    )
      return `Afgrødeafstanden skal være et helt tal fra ${MIN_INTERVAL_YEARS} til ${MAX_INTERVAL_YEARS} år.`
    for (const code of rule.cropCodes) {
      if (seen.has(code))
        return `${cropNameByCode(code, cropCodes)} står i to regler om afgrødeafstand.`
      seen.add(code)
    }
  }
  return null
}

const sameRule = (left: CropIntervalRule, right: CropIntervalRule) =>
  left.minYears === right.minYears &&
  left.cropCodes.length === right.cropCodes.length &&
  [...left.cropCodes]
    .sort((a, b) => a - b)
    .every((code, i) => code === [...right.cropCodes].sort((a, b) => a - b)[i])

export const sameCropIntervalRules = (
  left: readonly CropIntervalRule[],
  right: readonly CropIntervalRule[],
): boolean =>
  left.length === right.length &&
  left.every((rule, i) => sameRule(rule, right[i]))

export const isSavedCropIntervalRule = (
  rule: CropIntervalRule,
  saved: readonly CropIntervalRule[],
): boolean => saved.some((candidate) => sameRule(rule, candidate))

export type CropIntervalConflict = {
  rule: CropIntervalRule
  year: number
  previousYear: number
  cropCode: number
  previousCropCode: number
}

// Every planned year too close to the mark's history ("2026" → code). A
// history year without a crop never conflicts. One breach per planned year,
// the earliest, as the backend reports.
export const cropIntervalConflicts = (
  planCodes: readonly (number | null | undefined)[],
  cropHistory: Record<string, number | null> | null | undefined,
  rules: readonly CropIntervalRule[],
  startYear = ROTATION_START_CALENDAR_YEAR,
): CropIntervalConflict[] => {
  if (rules.length === 0) return []
  const ruleByCode = new Map(
    rules.flatMap((rule) =>
      rule.cropCodes.map((code) => [code, rule] as const),
    ),
  )
  const codeFor = (year: number): number | null =>
    year < startYear ? (cropHistory?.[String(year)] ?? null) : null
  const conflicts: CropIntervalConflict[] = []
  planCodes.forEach((code, index) => {
    const rule =
      code === null || code === undefined ? undefined : ruleByCode.get(code)
    if (!rule || code === null || code === undefined) return
    const year = startYear + index
    for (let back = rule.minYears - 1; back > 0; back -= 1) {
      const previousYear = year - back
      const previous = codeFor(previousYear)
      if (previous !== null && ruleByCode.get(previous) === rule) {
        conflicts.push({
          rule,
          year,
          previousYear,
          cropCode: code,
          previousCropCode: previous,
        })
        break
      }
    }
  })
  return conflicts
}

// "Kartofler i 2025 og igen i 2027 (mindst 4 år imellem)".
export const describeCropIntervalConflict = (
  conflict: CropIntervalConflict,
  cropCodes: readonly CropCodeOption[],
): string => {
  const names = [
    ...new Set([
      cropNameByCode(conflict.previousCropCode, cropCodes),
      cropNameByCode(conflict.cropCode, cropCodes),
    ]),
  ].join(' og ')
  return `${names} i ${conflict.previousYear} og igen i ${conflict.year} (${intervalLabel(conflict.rule.minYears)})`
}

// The default rules come in by themselves once a crop of theirs is chosen in
// the Afgrøder step. A default group is seeded once per dialog; a rule the user
// then removes stays removed, and a group whose crops are already in a rule is
// left alone. The whole group goes in, not only the chosen crops, because the
// mark's history may hold the others.
export const seedCropIntervalRules = (
  rules: CropIntervalRule[],
  chosenCropCodes: readonly number[],
  seeded: ReadonlySet<number>,
): { rules: CropIntervalRule[]; seeded: ReadonlySet<number> } => {
  const chosen = new Set(chosenCropCodes)
  const ruled = ruledCropCodes(rules)
  let next = rules
  let nextSeeded = seeded
  DEFAULT_CROP_INTERVAL_RULES.forEach((rule, index) => {
    if (seeded.has(index) || !rule.cropCodes.some((code) => chosen.has(code)))
      return
    nextSeeded = new Set([...nextSeeded, index])
    if (!rule.cropCodes.some((code) => ruled.has(code)))
      next = [...next, { ...rule, cropCodes: [...rule.cropCodes] }]
  })
  return { rules: next, seeded: nextSeeded }
}

// A seeded default group carries codes the chosen sædskifter do not grow
// (lægge- against spise-kartofler); those stay in the rule folded away, since
// only the marker's history can hold them. They are told apart from a crop
// the user picked by coming as a whole: a rule folds a group's ungrown codes
// only when it holds every one of them, so a single picked code stays a chip.
export const hiddenRuleCodes = (
  rule: CropIntervalRule,
  offered: readonly CropCodeOption[],
): number[] => {
  const held = new Set(rule.cropCodes)
  const grown = new Set(offered.map((crop) => crop.code))
  return DEFAULT_CROP_INTERVAL_RULES.flatMap((group) => {
    const ungrown = group.cropCodes.filter((code) => !grown.has(code))
    return ungrown.length > 0 && ungrown.every((code) => held.has(code))
      ? ungrown
      : []
  }).sort((a, b) => a - b)
}

export const visibleRuleCrops = (
  rule: CropIntervalRule,
  offered: readonly CropCodeOption[],
  all: readonly CropCodeOption[] = offered,
): CropCodeOption[] => {
  const hidden = new Set(hiddenRuleCodes(rule, offered))
  return rule.cropCodes
    .filter((code) => !hidden.has(code))
    .map(
      (code) =>
        all.find((crop) => crop.code === code) ??
        offered.find((crop) => crop.code === code) ?? {
          code,
          name: cropNameByCode(code, all),
          permanent: false,
        },
    )
}

export const hiddenRuleCodeCount = (
  rule: CropIntervalRule,
  offered: readonly CropCodeOption[],
): number => hiddenRuleCodes(rule, offered).length

export const hiddenRuleCodesNote = (count: number): string | null =>
  count === 0
    ? null
    : `og ${count} ${count === 1 ? 'kode' : 'koder'}, der kun kan stå i markernes historik`

// "Kartofler, lægge-, Kartofler, spise- og 6 koder, der kun kan stå i
// markernes historik".
export const ruleCropsNote = (
  rule: CropIntervalRule,
  cropCodes: readonly CropCodeOption[],
  all: readonly CropCodeOption[] = cropCodes,
): string =>
  [
    visibleRuleCrops(rule, cropCodes, all)
      .map((crop) => crop.name)
      .join(', '),
    hiddenRuleCodesNote(hiddenRuleCodeCount(rule, cropCodes)),
  ]
    .filter((part): part is string => part !== null && part !== '')
    .join(' ')
