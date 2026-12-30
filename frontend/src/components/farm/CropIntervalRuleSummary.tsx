import type { CropCodeOption, CropIntervalRule } from '@/api/types'
import { LimitValue, SummaryList, SummaryRow } from '@/components/farm/rules-ui'
import {
  cropIntervalRuleTitle,
  isSavedCropIntervalRule,
  ruleCropsNote,
} from '@/lib/crop-intervals'

type CropIntervalRuleSummaryProps = {
  rules: CropIntervalRule[]
  savedRules: readonly CropIntervalRule[]
  // The crops the chosen sædskifter grow: a seeded group names only these.
  cropCodes: readonly CropCodeOption[]
  // Every crop of the farm, to name the crops the user picked.
  allCropCodes?: readonly CropCodeOption[]
}

// The rules as they stand, one row each: the group, its crops, and the years.
export const CropIntervalRuleSummary = ({
  rules,
  savedRules,
  cropCodes,
  allCropCodes = cropCodes,
}: CropIntervalRuleSummaryProps) =>
  rules.length === 0 ? (
    <p className="mt-1.5 py-1.5 text-[13px] text-muted-foreground">
      Ingen regler
    </p>
  ) : (
    <SummaryList>
      {rules.map((rule, index) => (
        <SummaryRow
          key={index}
          label={cropIntervalRuleTitle(rule, allCropCodes)}
          note={ruleCropsNote(rule, cropCodes, allCropCodes)}
          value={
            <LimitValue
              prefix="mindst"
              amount={String(rule.minYears)}
              unit="år"
            />
          }
          changed={!isSavedCropIntervalRule(rule, savedRules)}
        />
      ))}
    </SummaryList>
  )
