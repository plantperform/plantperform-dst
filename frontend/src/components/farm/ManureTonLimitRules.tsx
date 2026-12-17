import { useId, useState } from 'react'

import type { FertiliserSettings } from '@/api/types'
import {
  inputToOptionalNumber,
  numberToInput,
} from '@/components/farm/catchment-options'
import {
  FieldLabel,
  LimitValue,
  RulesHint,
  RulesNotice,
  SummaryList,
  SummaryRow,
  UnitInput,
} from '@/components/farm/rules-ui'
import { formatNumber } from '@/lib/field-domain'
import {
  MANURE_TON_BOUNDS,
  manureContentText,
  manureLimitNText,
  manureTonLimitsError,
  usesManure,
  type ManureTonBound,
  type ManureTonLimits,
} from '@/lib/manure-ton-limits'
import { cn } from '@/lib/utils'

const NOT_USED_TEXT =
  'Simuleringen bruger ingen husdyrgødning, så grænserne gælder ikke.'

type ManureTonLimitRulesProps = {
  limits: ManureTonLimits
  savedLimits: ManureTonLimits
  // The simulation's husdyrgødning, from its basis.
  fertiliser: FertiliserSettings
  showErrors: boolean
  editing: boolean
  onChange: (bound: ManureTonBound, value: number | null) => void
}

// The Grænser tab's min. and maks. tonnes of husdyrgødning, each with the N it
// holds underneath. Greyed out for a simulation without husdyrgødning.
export const ManureTonLimitRules = ({
  limits,
  savedLimits,
  fertiliser,
  showErrors,
  editing,
  onChange,
}: ManureTonLimitRulesProps) => {
  const id = useId()
  const [touched, setTouched] = useState(false)
  const enabled = usesManure(fertiliser)
  const error =
    enabled && (showErrors || touched) ? manureTonLimitsError(limits) : null
  const content = manureContentText(fertiliser)
  const rows = MANURE_TON_BOUNDS.map((definition) => ({
    ...definition,
    value: limits[definition.bound],
    amounts: enabled
      ? manureLimitNText(limits[definition.bound], fertiliser)
      : null,
  }))

  if (!editing) {
    return (
      <div className={cn(!enabled && 'opacity-60')}>
        <SummaryList>
          {rows.map((row) => (
            <SummaryRow
              key={row.bound}
              label={row.shortLabel}
              value={
                <LimitValue
                  amount={row.value === null ? null : formatNumber(row.value)}
                  unit="ton"
                />
              }
              changed={row.value !== savedLimits[row.bound]}
            >
              {row.amounts ? (
                <p className="mt-px text-xs text-muted-foreground">
                  {row.amounts}
                </p>
              ) : null}
            </SummaryRow>
          ))}
        </SummaryList>
        {error ? <RulesNotice tone="error">{error}</RulesNotice> : null}
        {enabled ? null : <RulesHint>{NOT_USED_TEXT}</RulesHint>}
      </div>
    )
  }

  return (
    <div
      className={cn(
        'flex flex-col gap-2.5 pt-2.5 pb-2',
        !enabled && 'opacity-60',
      )}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setTouched(true)
      }}
    >
      {rows.map((row) => (
        <div key={row.bound}>
          <FieldLabel htmlFor={`${id}-${row.bound}`} label={row.label} />
          <UnitInput
            id={`${id}-${row.bound}`}
            unit="ton"
            type="number"
            min="0"
            step="any"
            disabled={!enabled}
            aria-describedby={
              row.amounts ? `${id}-${row.bound}-n` : undefined
            }
            value={numberToInput(row.value)}
            placeholder="Ingen grænse"
            onChange={(event) =>
              onChange(row.bound, inputToOptionalNumber(event.target.value))
            }
          />
          {row.amounts ? (
            <p
              id={`${id}-${row.bound}-n`}
              className="mt-1 text-xs text-muted-foreground"
            >
              {row.amounts}
            </p>
          ) : null}
        </div>
      ))}
      {error ? <RulesNotice tone="error">{error}</RulesNotice> : null}
      <RulesHint>
        {enabled
          ? `Husdyrgødning på hele bedriften pr. år. Tomt betyder ingen grænse.${content ? ` ${content}` : ''}`
          : NOT_USED_TEXT}
      </RulesHint>
    </div>
  )
}
