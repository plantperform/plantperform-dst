import { useState } from 'react'

import type { FieldRecord, MeasureAreaLimit, MeasureType } from '@/api/types'
import {
  LimitValue,
  RulesHint,
  RulesNotice,
  SummaryRow,
} from '@/components/farm/rules-ui'
import { WinterCoverSwatch } from '@/components/farm/WinterCoverBand'
import { Input } from '@/components/ui/input'
import {
  cropAreaLimitError,
  cropAreaLimitParts,
  cropAreaLimitWarning,
  currentCropAreaLabel,
  fieldAreaSums,
  formatAreaHa,
} from '@/lib/crop-area-limits'
import {
  currentMeasureAreaHa,
  inputsFromMeasureAreaLimits,
  isEmptyMeasureAreaInput,
  measureAreaDraft,
  MEASURES,
  type MeasureAreaInput,
  type MeasureAreaInputs,
  type MeasureChoices,
} from '@/lib/measure-area-limits'
import { cn } from '@/lib/utils'

const SWITCHED_OFF_TEXT = 'Slået fra i simuleringens grundlag'

type MeasureAreaLimitRulesProps = {
  inputs: MeasureAreaInputs
  savedLimits: MeasureAreaLimit[]
  choices: MeasureChoices
  fields: FieldRecord[]
  totalAreaHa: number
  showErrors: boolean
  editing: boolean
  onChange: (measureType: MeasureType, input: MeasureAreaInput) => void
}

// The Grænser tab's three fixed rows: efterafgrøde, mellemafgrøde and tidlig
// såning. A type the simulation has switched off is greyed out.
export const MeasureAreaLimitRules = ({
  inputs,
  savedLimits,
  choices,
  fields,
  totalAreaHa,
  showErrors,
  editing,
  onChange,
}: MeasureAreaLimitRulesProps) => {
  const [touched, setTouched] = useState<ReadonlySet<MeasureType>>(
    () => new Set(),
  )
  const sums = fieldAreaSums(fields)
  const saved = inputsFromMeasureAreaLimits(savedLimits)

  const rows = MEASURES.map(({ type, label, choice, cover }) => {
    const input = inputs[type]
    const enabled = choices[choice]
    const draft = measureAreaDraft(input)
    const empty = isEmptyMeasureAreaInput(input)
    const error =
      enabled && !empty && (showErrors || touched.has(type))
        ? cropAreaLimitError(draft)
        : null
    const warning =
      enabled && !empty ? cropAreaLimitWarning(draft, totalAreaHa, sums) : null
    return {
      type,
      label,
      cover,
      enabled,
      input,
      note: enabled
        ? currentCropAreaLabel(currentMeasureAreaHa(fields, type))
        : SWITCHED_OFF_TEXT,
      changed: input.min !== saved[type].min || input.max !== saved[type].max,
      error,
      warning,
    }
  })

  const notices = (row: (typeof rows)[number], className: string) =>
    row.error || row.warning ? (
      <div
        id={`rules-measure-${row.type}-notices`}
        className={cn('space-y-1', className)}
      >
        {row.error ? <RulesNotice tone="error">{row.error}</RulesNotice> : null}
        {row.warning ? (
          <RulesNotice tone="warning">{row.warning}</RulesNotice>
        ) : null}
      </div>
    ) : null

  if (!editing) {
    return (
      <div className="mt-1.5 grid gap-x-8 @3xl:grid-cols-3">
        {rows.map((row) => {
          const parts = cropAreaLimitParts({ ...row.input, unit: 'ha' })
          return (
            <div key={row.type} className={cn(!row.enabled && 'opacity-60')}>
              <SummaryRow
                icon={<WinterCoverSwatch cover={row.cover} className="mt-px" />}
                label={row.label}
                note={row.note}
                value={
                  parts ? (
                    <LimitValue {...parts} />
                  ) : (
                    <LimitValue amount={null} unit="ha" />
                  )
                }
                changed={row.changed}
              >
                {notices(row, 'mt-1.25')}
              </SummaryRow>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2 pt-2.5 pb-2">
      <div className="grid items-start gap-2 @3xl:grid-cols-3">
        {rows.map((row) => {
          const describedBy =
            row.error || row.warning
              ? `rules-measure-${row.type}-notices`
              : undefined
          return (
            <div
              key={row.type}
              className={cn(
                'rounded-md border px-3 py-2.5',
                !row.enabled && 'opacity-60',
              )}
            >
              <div className="flex items-center gap-2 text-[13px] font-semibold">
                <WinterCoverSwatch cover={row.cover} />
                {row.label}
              </div>
              <div className="text-xs text-muted-foreground">{row.note}</div>
              <div
                role="group"
                aria-label={`Areal med ${row.label.toLowerCase()}`}
                className="mt-2 grid grid-cols-[minmax(0,1fr)_12px_minmax(0,1fr)_auto] items-center gap-1.5"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    setTouched((current) => new Set(current).add(row.type))
                  }
                }}
              >
                {(['min', 'max'] as const).map((bound) => (
                  <Input
                    key={bound}
                    type="number"
                    min="0"
                    step="any"
                    value={row.input[bound]}
                    disabled={!row.enabled}
                    placeholder={bound === 'min' ? 'Min.' : 'Maks.'}
                    aria-label={`${bound === 'min' ? 'Min.' : 'Maks.'} for ${row.label.toLowerCase()} i ha`}
                    aria-describedby={describedBy}
                    className={cn(
                      'row-start-1 h-9 px-2.5',
                      bound === 'min' ? 'col-start-1' : 'col-start-3',
                    )}
                    onChange={(event) =>
                      onChange(row.type, {
                        ...row.input,
                        [bound]: event.target.value,
                      })
                    }
                  />
                ))}
                <span
                  aria-hidden="true"
                  className="col-start-2 row-start-1 text-center text-muted-foreground"
                >
                  –
                </span>
                <span className="col-start-4 row-start-1 text-xs text-muted-foreground">
                  ha
                </span>
              </div>
              {notices(row, 'mt-2')}
            </div>
          )
        })}
      </div>
      <RulesHint>
        Areal med virkemidlet pr. år, ud af {formatAreaHa(totalAreaHa)} ha. Tomt
        betyder ingen grænse.
      </RulesHint>
    </div>
  )
}
