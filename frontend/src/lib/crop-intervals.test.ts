import { describe, expect, it } from 'vitest'

import type { CropCodeOption, CropIntervalRule } from '@/api/types'
import {
  cropIntervalConflicts,
  cropIntervalRulesError,
  cropIntervalRuleTitle,
  DEFAULT_CROP_INTERVAL_RULES,
  describeCropIntervalConflict,
  hiddenRuleCodes,
  ruleCropsNote,
  sameCropIntervalRules,
  seedCropIntervalRules,
  visibleRuleCrops,
  withoutRuleCrop,
  withRuleCrop,
} from '@/lib/crop-intervals'

const POTATO = 150
const BARLEY = 1
const crops: CropCodeOption[] = [
  { code: POTATO, name: 'Kartofler, stivelses-', permanent: false },
  { code: 151, name: 'Kartofler, lægge-', permanent: false },
  { code: 30, name: 'Ærter', permanent: false },
  { code: 31, name: 'Hestebønner', permanent: false },
  { code: BARLEY, name: 'Vårbyg', permanent: false },
]
const potatoes: CropIntervalRule = { cropCodes: [POTATO, 151], minYears: 3 }

describe('crop interval conflicts', () => {
  it('reads the history before the plan', () => {
    const plan = [
      POTATO,
      BARLEY,
      BARLEY,
      POTATO,
      BARLEY,
      BARLEY,
      POTATO,
      BARLEY,
    ]
    const conflicts = cropIntervalConflicts(plan, { '2026': 151 }, [potatoes])
    expect(conflicts.map((c) => [c.previousYear, c.year])).toEqual([
      [2026, 2027],
    ])
    expect(cropIntervalConflicts(plan, { '2024': POTATO }, [potatoes])).toEqual(
      [],
    )
    expect(describeCropIntervalConflict(conflicts[0], crops)).toBe(
      'Kartofler, lægge- og Kartofler, stivelses- i 2026 og igen i 2027 (mindst 3 år imellem)',
    )
  })

  it('does not check the planned years against each other, and skips empty years', () => {
    const plan = [BARLEY, POTATO, null, POTATO, BARLEY, BARLEY, BARLEY, BARLEY]
    expect(cropIntervalConflicts(plan, undefined, [potatoes])).toEqual([])
    const conflicts = cropIntervalConflicts(
      plan,
      { '2026': POTATO, '2025': null },
      [potatoes],
    )
    expect(conflicts.map((c) => [c.previousYear, c.year])).toEqual([
      [2026, 2028],
    ])
    expect(cropIntervalConflicts(plan, {}, [])).toEqual([])
  })
})

describe('crop interval rules', () => {
  it('names a rule after its crop group', () => {
    expect(cropIntervalRuleTitle(DEFAULT_CROP_INTERVAL_RULES[0], crops)).toBe(
      'Kartofler',
    )
    expect(cropIntervalRuleTitle(DEFAULT_CROP_INTERVAL_RULES[1], crops)).toBe(
      'Ærter og bønner',
    )
    expect(cropIntervalRuleTitle({ cropCodes: [32], minYears: 4 }, crops)).toBe(
      'Lupin',
    )
    expect(
      cropIntervalRuleTitle({ cropCodes: [30, 32], minYears: 4 }, crops),
    ).toBe('Bælgsæd')
    expect(
      cropIntervalRuleTitle({ cropCodes: [POTATO, 30], minYears: 4 }, crops),
    ).toBe('Blandet gruppe')
    expect(cropIntervalRuleTitle({ cropCodes: [], minYears: 4 }, crops)).toBe(
      'Ny regel',
    )
  })

  it('rejects what the backend rejects', () => {
    expect(cropIntervalRulesError(DEFAULT_CROP_INTERVAL_RULES)).toBeNull()
    expect(cropIntervalRulesError([{ cropCodes: [], minYears: 4 }])).toMatch(
      /mindst én afgrøde/,
    )
    expect(
      cropIntervalRulesError([{ cropCodes: [POTATO], minYears: 1 }]),
    ).toMatch(/2 til 8 år/)
    expect(
      cropIntervalRulesError([{ cropCodes: [POTATO], minYears: 4.5 }]),
    ).toMatch(/helt tal/)
    expect(
      cropIntervalRulesError(
        [
          { cropCodes: [POTATO], minYears: 4 },
          { cropCodes: [POTATO, 30], minYears: 5 },
        ],
        crops,
      ),
    ).toBe('Kartofler, stivelses- står i to regler om afgrødeafstand.')
  })

  it('adds a crop once, removes it, and compares rules by content', () => {
    const added = withRuleCrop([potatoes], 0, 152)
    expect(added[0].cropCodes).toEqual([POTATO, 151, 152])
    expect(withRuleCrop(added, 0, 152)).toEqual(added)
    expect(withoutRuleCrop(added, 0, 151)[0].cropCodes).toEqual([POTATO, 152])
    expect(
      sameCropIntervalRules(
        [potatoes],
        [{ cropCodes: [151, POTATO], minYears: 3 }],
      ),
    ).toBe(true)
    expect(
      sameCropIntervalRules([potatoes], [{ ...potatoes, minYears: 4 }]),
    ).toBe(false)
    expect(sameCropIntervalRules([potatoes], [])).toBe(false)
  })
})

describe('what a rule shows', () => {
  it('hides only seeded codes the sædskifter do not grow, never a picked crop', () => {
    const offered = crops.filter((crop) => crop.code === POTATO)
    const seeded = DEFAULT_CROP_INTERVAL_RULES[0]
    expect(hiddenRuleCodes(seeded, offered)).toEqual([
      149, 151, 152, 154, 155, 156, 157,
    ])
    expect(visibleRuleCrops(seeded, offered, crops).map((c) => c.code)).toEqual(
      [POTATO],
    )
    // A crop outside every default group stays visible without a sædskifte.
    const own = { cropCodes: [POTATO, BARLEY], minYears: 4 }
    expect(hiddenRuleCodes(own, offered)).toEqual([])
    expect(visibleRuleCrops(own, offered, crops).map((c) => c.name)).toEqual([
      'Kartofler, stivelses-',
      'Vårbyg',
    ])
    // So does a crop of a default group the user picked by itself, even when
    // no sædskifte grows it: only the whole ungrown rest of a group folds.
    const picked = { cropCodes: [151, BARLEY], minYears: 4 }
    expect(hiddenRuleCodes(picked, offered)).toEqual([])
    expect(hiddenRuleCodes(picked, [])).toEqual([])
    expect(visibleRuleCrops(picked, [], crops).map((c) => c.code)).toEqual([
      151,
      BARLEY,
    ])
    // A seeded group keeps folding after the user adds or removes a chip.
    expect(
      hiddenRuleCodes(withRuleCrop([seeded], 0, BARLEY)[0], offered),
    ).toEqual([149, 151, 152, 154, 155, 156, 157])
    expect(ruleCropsNote(seeded, offered, crops)).toBe(
      'Kartofler, stivelses- og 7 koder, der kun kan stå i markernes historik',
    )
  })
})

describe('seeding the default rules', () => {
  it('adds a default group once a chosen crop belongs to it, once only', () => {
    const first = seedCropIntervalRules([], [152, BARLEY], new Set())
    expect(first.rules.map((rule) => rule.minYears)).toEqual([4])
    expect(first.rules[0].cropCodes).toContain(POTATO)
    expect([...first.seeded]).toEqual([0])
    // Removed by the user: the same group is not seeded again.
    const again = seedCropIntervalRules([], [152], first.seeded)
    expect(again.rules).toEqual([])
    expect(again.seeded).toBe(first.seeded)
    // Another group's crop seeds that group next to the existing rules.
    const legumes = seedCropIntervalRules(first.rules, [152, 30], first.seeded)
    expect(legumes.rules.map((rule) => rule.minYears)).toEqual([4, 5])
    expect([...legumes.seeded]).toEqual([0, 1])
  })

  it('leaves a group alone whose crops the user already rules, and nothing without a match', () => {
    const own = [{ cropCodes: [POTATO], minYears: 6 }]
    const result = seedCropIntervalRules(own, [POTATO], new Set())
    expect(result.rules).toBe(own)
    expect([...result.seeded]).toEqual([0])
    const none = seedCropIntervalRules(own, [BARLEY], new Set())
    expect(none.rules).toBe(own)
    expect(none.seeded.size).toBe(0)
  })
})
