import type { MeasureAreaLimit } from '@/api/types'
import { WinterCoverSwatch } from '@/components/farm/WinterCoverBand'
import { Input } from '@/components/ui/input'
import {
  measureAreaLimit,
  MEASURES,
  withMeasureBound,
  type MeasureChoices,
} from '@/lib/measure-area-limits'
import { cn } from '@/lib/utils'

type MeasureAreaLimitInputsProps = {
  limits: MeasureAreaLimit[]
  choices: MeasureChoices
  onChange: (limits: MeasureAreaLimit[]) => void
}

// Three fixed rows. A type switched off under Dyrkningspraksis is greyed out,
// and its limit does not apply.
export const MeasureAreaLimitInputs = ({
  limits,
  choices,
  onChange,
}: MeasureAreaLimitInputsProps) => (
  <fieldset className="space-y-2 rounded-md border p-3">
    <legend className="px-1 text-sm font-medium">
      Arealgrænser for efterafgrøder, mellemafgrøder og tidlig såning (ha)
    </legend>
    {MEASURES.map(({ type, label, choice, cover }) => {
      const enabled = choices[choice]
      const limit = measureAreaLimit(limits, type)
      return (
        <div
          key={type}
          className="grid grid-cols-[1fr_6rem_6rem] items-end gap-2"
        >
          <span
            className={cn(
              'flex items-start gap-2 pb-2 text-sm',
              !enabled && 'text-muted-foreground',
            )}
          >
            <WinterCoverSwatch
              cover={cover}
              className={cn('mt-px', !enabled && 'opacity-50')}
            />
            <span>
              {label}
              {enabled ? null : (
                <span className="block text-xs">
                  Slået fra under Dyrkningspraksis
                </span>
              )}
            </span>
          </span>
          {(['minAreaHa', 'maxAreaHa'] as const).map((bound, index) => {
            const boundLabel = index === 0 ? 'Minimum' : 'Maksimum'
            return (
              <label key={bound} className="space-y-1 text-xs">
                {boundLabel}
                <Input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Ingen"
                  disabled={!enabled}
                  aria-label={`${boundLabel} for ${label.toLowerCase()} i ha`}
                  value={limit?.[bound] ?? ''}
                  onChange={(event) =>
                    onChange(
                      withMeasureBound(
                        limits,
                        type,
                        bound,
                        event.target.value === ''
                          ? null
                          : Number(event.target.value),
                      ),
                    )
                  }
                />
              </label>
            )
          })}
        </div>
      )
    })}
  </fieldset>
)
