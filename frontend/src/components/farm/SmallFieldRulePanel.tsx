import { AlertTriangle, CircleCheck, Pencil } from 'lucide-react'
import { useId, useState } from 'react'

import { ApiError } from '@/api/client'
import type {
  CropCodeOption,
  FieldCropRules,
  FieldRecord,
  RotationOption,
  SmallFieldRule,
} from '@/api/types'
import { useFarmReadOnly } from '@/components/farm/farm-access-context'
import {
  AllowedRotationsDialog,
  ForbiddenCropsDialog,
} from '@/components/farm/FieldRestrictionDialogs'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { describeNames, formatNameList } from '@/lib/economics'
import {
  allowRotations,
  combinedRule,
  describeSmallFieldRule,
  effectiveRules,
  fieldsWithoutRotations,
  forbidCrops,
  formatAreaLimit,
  smallFields,
  withSmallFieldRule,
  type RotationCrops,
} from '@/lib/field-crop-rules'
import { fieldDisplayName, formatFieldCount } from '@/lib/field-domain'
import { parsePrice } from '@/lib/quota-trade'

type SmallFieldRulePanelProps = {
  className?: string
  titleClassName?: string
  fields: FieldRecord[]
  rule: SmallFieldRule | null | undefined
  rules: FieldCropRules
  options: RotationOption[]
  rotations: RotationCrops[]
  crops: CropCodeOption[]
  offeredCodes: number[]
  excludedCodes: number[]
  loading?: boolean
  loadError?: boolean
  onRetry?: () => void
  onChange: (rule: SmallFieldRule | null) => void | Promise<void>
}

export const SmallFieldRulePanel = ({
  className,
  titleClassName = 'font-medium',
  fields,
  rule,
  rules,
  options,
  rotations,
  crops,
  offeredCodes,
  excludedCodes,
  loading = false,
  loadError = false,
  onRetry,
  onChange,
}: SmallFieldRulePanelProps) => {
  const id = useId()
  const readOnly = useFarmReadOnly()
  const [limitText, setLimitText] = useState(
    rule ? formatAreaLimit(rule.areaBelowHa) : '',
  )
  const [dialog, setDialog] = useState<'crops' | 'rotations' | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (readOnly && !rule) return null

  const limit = parsePrice(limitText) || null
  const targets = smallFields(fields, limit, crops)
  const ready = !loading && !loadError
  const blocked =
    ready && rule
      ? fieldsWithoutRotations(
          smallFields(fields, rule.areaBelowHa, crops),
          effectiveRules(fields, rules, rule, crops),
          rotations,
          excludedCodes,
        )
      : []
  const generalRules: FieldCropRules = rule
    ? Object.fromEntries(targets.map((field) => [field.id, rule]))
    : {}
  const withOwnRules = (next: FieldCropRules): FieldCropRules => ({
    ...rules,
    ...Object.fromEntries(
      targets.flatMap((field) =>
        next[field.id]
          ? [[field.id, combinedRule(rules[field.id], next[field.id])]]
          : [],
      ),
    ),
  })

  const change = async (next: SmallFieldRule | null) => {
    setError(null)
    try {
      await onChange(next)
      return true
    } catch (caught) {
      setError(
        caught instanceof ApiError &&
          (caught.status === 409 || caught.status === 422)
          ? caught.message
          : 'Kunne ikke gemme reglen for små marker.',
      )
      return false
    }
  }
  const saveLimit = () => {
    if (!rule) return
    if (!limit) setLimitText(formatAreaLimit(rule.areaBelowHa))
    else if (limit !== rule.areaBelowHa)
      void change({ ...rule, areaBelowHa: limit })
  }
  const dialogProps = {
    fields: targets,
    rules: generalRules,
    rotations,
    excludedCodes,
    target: `marker under ${formatAreaLimit(limit ?? 0)} ha`,
    resolve: withOwnRules,
    loading,
    loadError,
    onRetry,
    onClose: () => setDialog(null),
  }

  return (
    <section aria-labelledby={`${id}-title`} className={className}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3 id={`${id}-title`} className={titleClassName}>
          Regel for små marker
        </h3>
        <div className="flex items-center gap-2">
          <label htmlFor={`${id}-limit`}>Marker under</label>
          <Input
            id={`${id}-limit`}
            inputMode="decimal"
            value={limitText}
            disabled={readOnly}
            placeholder="fx 2"
            aria-describedby={`${id}-targets`}
            className="h-9 w-16 tabular-nums"
            onChange={(event) => setLimitText(event.target.value)}
            onBlur={saveLimit}
          />
          <span>ha</span>
        </div>
        <span
          id={`${id}-targets`}
          className="min-w-48 flex-1 text-muted-foreground"
        >
          {limit === null
            ? limitText.trim()
              ? 'Skriv et tal over 0, for eksempel 2,5.'
              : 'Låste og permanente marker er ikke med.'
            : targets.length === 0
              ? 'Ingen frie marker er under grænsen.'
              : `${formatFieldCount(targets.length)}: ${describeNames(targets.map(fieldDisplayName), '', 6)}`}
        </span>
        {readOnly ? null : (
          <div className="ml-auto flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!ready || targets.length === 0}
              onClick={() => setDialog('crops')}
            >
              Udeluk afgrøder…
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!ready || targets.length === 0}
              onClick={() => setDialog('rotations')}
            >
              Vælg tilladte sædskifter…
            </Button>
          </div>
        )}
      </div>
      {rule ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="flex items-start gap-1.5">
            <CircleCheck
              className="mt-0.5 size-3.5 shrink-0 text-success"
              aria-hidden="true"
            />
            {describeSmallFieldRule(rule, options, crops)}
          </p>
          {readOnly ? null : (
            <>
              {rule.allowedRotationVariants ? (
                <Button
                  variant="ghost"
                  size="xs"
                  className="gap-1.5 px-2"
                  disabled={!ready || targets.length === 0}
                  onClick={() => setDialog('rotations')}
                >
                  <Pencil className="size-3" aria-hidden="true" />
                  {rule.cropCodes.length > 0 ? 'Rediger sædskifter' : 'Rediger'}
                </Button>
              ) : null}
              {rule.cropCodes.length > 0 ? (
                <Button
                  variant="ghost"
                  size="xs"
                  className="gap-1.5 px-2"
                  disabled={!ready || targets.length === 0}
                  onClick={() => setDialog('crops')}
                >
                  <Pencil className="size-3" aria-hidden="true" />
                  {rule.allowedRotationVariants
                    ? 'Rediger afgrøder'
                    : 'Rediger'}
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="xs"
                className="text-muted-foreground"
                onClick={async () => {
                  if (await change(null)) setLimitText('')
                }}
              >
                Fjern reglen
              </Button>
            </>
          )}
        </div>
      ) : null}
      {blocked.length > 0 ? (
        <p className="flex items-start gap-1.5 text-warning-strong">
          <AlertTriangle
            className="mt-0.5 size-3.5 shrink-0"
            aria-hidden="true"
          />
          {`${formatNameList(blocked.map(fieldDisplayName))} kan ikke få noget sædskifte med reglerne.`}
        </p>
      ) : null}
      <FieldError id={`${id}-error`} message={error} />

      {dialog === 'crops' && limit ? (
        <ForbiddenCropsDialog
          {...dialogProps}
          crops={crops}
          offeredCodes={offeredCodes}
          onApply={async (cropCodes) => {
            await onChange(
              withSmallFieldRule(rule, limit, forbidCrops(cropCodes)),
            )
            setDialog(null)
          }}
        />
      ) : null}
      {dialog === 'rotations' && limit ? (
        <AllowedRotationsDialog
          {...dialogProps}
          options={options}
          onApply={async (allowed) => {
            await onChange(
              withSmallFieldRule(rule, limit, allowRotations(allowed)),
            )
            setDialog(null)
          }}
        />
      ) : null}
    </section>
  )
}
