import { Plus, X } from 'lucide-react'
import { useId, useState } from 'react'

import type { CropCodeOption, CropIntervalRule } from '@/api/types'
import { CropGroupTile } from '@/components/farm/CropGroupTile'
import { RulesHint, RulesNotice } from '@/components/farm/rules-ui'
import { SearchableCropPickerList } from '@/components/farm/SearchableCropPickerList'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { cropGroupColor, cropGroupFor } from '@/lib/crop-groups'
import {
  cropIntervalRuleTitle,
  cropIntervalRulesError,
  emptyCropIntervalRule,
  hiddenRuleCodes,
  hiddenRuleCodesNote,
  MAX_INTERVAL_YEARS,
  MIN_INTERVAL_YEARS,
  ruledCropCodes,
  withoutRuleCrop,
  withRuleCrop,
  withRuleYears,
  visibleRuleCrops,
} from '@/lib/crop-intervals'
import { cropLabel, cropLabelByCode } from '@/lib/crop-label'

export const CROP_INTERVALS_HINT =
  'Reglen sikrer, at der går et vist antal år fra markens historiske afgrøder til den samme type afgrøde i det nye sædskifte. Det er kun afstanden til afgrøderne i markens historik, der tæller; hvor tæt afgrøderne ligger på hinanden inde i selve sædskiftet, styres ikke af reglen. Kommer et sædskifte for tæt på en historisk afgrøde, prøver optimeringen først at begynde sædskiftet i et andet år, så afstanden bliver overholdt. Hjælper det ikke, vælger den et andet sædskifte til marken.'

type CropIntervalRuleInputsProps = {
  rules: CropIntervalRule[]
  // The crops the chosen sædskifter grow: a seeded group shows only these.
  cropCodes: readonly CropCodeOption[]
  // Every crop of the farm: what the picker offers, and the names of the
  // codes a seeded group keeps for the marker's history.
  allCropCodes?: readonly CropCodeOption[]
  showErrors?: boolean
  onChange: (rules: CropIntervalRule[]) => void
}

// One box per rule: its crops as chips, a picker for more, and the fewest
// years between two of them. Shared by the Afgrødeafstand step and Grænser.
export const CropIntervalRuleInputs = ({
  rules,
  cropCodes,
  allCropCodes = cropCodes,
  showErrors = false,
  onChange,
}: CropIntervalRuleInputsProps) => {
  const id = useId()
  const [pickerIndex, setPickerIndex] = useState<number | null>(null)
  const ruled = ruledCropCodes(rules)
  const pickerItems = allCropCodes
    .filter((crop) => !ruled.has(crop.code))
    .map((crop) => ({
      key: String(crop.code),
      label: cropLabel(crop.code, crop.name),
      title: cropLabel(crop.code, crop.name),
      colors: [cropGroupColor(crop.code, crop.name)],
      icon: <CropGroupTile group={cropGroupFor(crop.code, crop.name)} />,
    }))
  const error = showErrors ? cropIntervalRulesError(rules, cropCodes) : null

  return (
    <div className="space-y-2">
      <RulesHint>{CROP_INTERVALS_HINT}</RulesHint>
      {rules.map((rule, index) => {
        const title = cropIntervalRuleTitle(rule, allCropCodes)
        const yearsId = `${id}-years-${index}`
        const hidden = hiddenRuleCodes(rule, cropCodes)
        return (
          <fieldset key={index} className="rounded-md border px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <legend className="float-left text-[13px] font-semibold">
                {title}
              </legend>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 shrink-0 text-muted-foreground"
                aria-label={`Fjern reglen for ${title}`}
                onClick={() => onChange(rules.filter((_, i) => i !== index))}
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
            <ul
              aria-label={`Afgrøder i reglen for ${title}`}
              className="mt-1.5 flex flex-wrap gap-1.5"
            >
              {visibleRuleCrops(rule, cropCodes, allCropCodes).map(
                ({ code, name }) => {
                  return (
                    <li
                      key={code}
                      className="flex items-center gap-1 rounded-full border bg-muted/40 py-0.5 pr-1 pl-2 text-xs"
                    >
                      <CropGroupTile group={cropGroupFor(code, name)} />
                      {cropLabel(code, name)}
                      <button
                        type="button"
                        className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                        aria-label={`Fjern ${name} fra reglen for ${title}`}
                        onClick={() =>
                          onChange(withoutRuleCrop(rules, index, code))
                        }
                      >
                        <X className="size-3" aria-hidden="true" />
                      </button>
                    </li>
                  )
                },
              )}
              <li>
                <Popover
                  open={pickerIndex === index}
                  onOpenChange={(open) => setPickerIndex(open ? index : null)}
                >
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 gap-1 rounded-full border-dashed bg-transparent px-2 text-xs text-primary hover:border-primary hover:text-primary"
                    >
                      <Plus className="size-3" aria-hidden="true" />
                      Tilføj afgrøde
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-72">
                    <SearchableCropPickerList
                      items={pickerItems}
                      selectedKey={null}
                      onSelect={(key) => {
                        onChange(withRuleCrop(rules, index, Number(key)))
                        setPickerIndex(null)
                      }}
                      searchLabel="Søg afgrøde"
                      searchPlaceholder="Søg afgrøde…"
                      emptyMessage="Ingen afgrøder matcher."
                      maxHeightClassName="max-h-[200px]"
                    />
                  </PopoverContent>
                </Popover>
              </li>
            </ul>
            {hidden.length > 0 ? (
              <details className="mt-1 text-xs text-muted-foreground">
                <summary className="cursor-pointer">
                  {hiddenRuleCodesNote(hidden.length)}
                </summary>
                <ul
                  aria-label={`Koder i historikken, som reglen for ${title} også tæller`}
                  className="mt-1 space-y-0.5 border-l pl-3"
                >
                  {hidden.map((code) => (
                    <li key={code}>{cropLabelByCode(code, allCropCodes)}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            <label
              htmlFor={yearsId}
              className="mt-2 flex items-center gap-2 text-xs"
            >
              Mindst
              <Input
                id={yearsId}
                type="number"
                min={MIN_INTERVAL_YEARS}
                max={MAX_INTERVAL_YEARS}
                step="1"
                className="h-8 w-16"
                aria-label={`Mindst antal år mellem ${title}`}
                value={rule.minYears === 0 ? '' : rule.minYears}
                onChange={(event) =>
                  onChange(
                    withRuleYears(
                      rules,
                      index,
                      event.target.value === ''
                        ? 0
                        : Number(event.target.value),
                    ),
                  )
                }
              />
              år imellem
            </label>
          </fieldset>
        )
      })}
      {rules.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">
          Ingen regler: afgrøderne må følge lige efter hinanden.
        </p>
      ) : null}
      {error ? <RulesNotice tone="error">{error}</RulesNotice> : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full gap-1.5 border-dashed bg-transparent text-primary hover:border-primary hover:text-primary"
        onClick={() => onChange([...rules, emptyCropIntervalRule()])}
      >
        <Plus className="size-3.5" aria-hidden="true" />
        Tilføj regel
      </Button>
    </div>
  )
}
