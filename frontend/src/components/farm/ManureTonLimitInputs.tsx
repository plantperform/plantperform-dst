import { useId } from 'react'

import type { FertiliserSettings } from '@/api/types'
import { Input } from '@/components/ui/input'
import {
  MANURE_TON_BOUNDS,
  manureContentText,
  manureLimitNText,
  usesManure,
  type ManureTonLimits,
} from '@/lib/manure-ton-limits'

type ManureTonLimitInputsProps = {
  limits: ManureTonLimits
  // The husdyrgødning chosen in the Kvælstof step.
  fertiliser: FertiliserSettings
  // Whether a limit holds in each year, or for the average of the years.
  yearly: boolean
  onChange: (limits: ManureTonLimits) => void
}

// The wizard's min. and maks. tonnes of husdyrgødning, each with the N it holds
// underneath. Without husdyrgødning the fields are greyed out.
export const ManureTonLimitInputs = ({
  limits,
  fertiliser,
  yearly,
  onChange,
}: ManureTonLimitInputsProps) => {
  const id = useId()
  const enabled = usesManure(fertiliser)
  const content = manureContentText(fertiliser)

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 items-start gap-3">
        {MANURE_TON_BOUNDS.map(({ bound, label }) => {
          const amounts = enabled
            ? manureLimitNText(limits[bound], fertiliser)
            : null
          return (
            <div key={bound} className="space-y-1">
              <label className="block space-y-1 text-sm">
                {label}
                <Input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Ingen grænse"
                  disabled={!enabled}
                  aria-describedby={amounts ? `${id}-${bound}` : undefined}
                  value={limits[bound] ?? ''}
                  onChange={(event) =>
                    onChange({
                      minManureTons: limits.minManureTons,
                      maxManureTons: limits.maxManureTons,
                      [bound]:
                        event.target.value === ''
                          ? null
                          : Number(event.target.value),
                    })
                  }
                />
              </label>
              {amounts ? (
                <p
                  id={`${id}-${bound}`}
                  className="text-xs text-muted-foreground"
                >
                  {amounts}
                </p>
              ) : null}
            </div>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        {enabled
          ? `Husdyrgødning på hele bedriften, ${yearly ? 'i hvert år' : 'i gennemsnit pr. år'}, inkl. låste marker.${content ? ` ${content}` : ''}`
          : 'Gælder kun, når der bruges husdyrgødning. Vælg den under Kvælstof.'}
      </p>
    </div>
  )
}
