import { AlertTriangle, CircleCheck, Plus } from 'lucide-react'
import { useId, useState } from 'react'

import { saveErrorMessage } from '@/api/client'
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
  RestrictionActions,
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
  exemptSmallFields,
  fieldsWithoutRotations,
  forbidCrops,
  formatAreaLimit,
  smallFields,
  withSmallFieldRule,
  type RotationCrops,
} from '@/lib/field-crop-rules'
import { fieldDisplayName, formatFieldCount } from '@/lib/field-domain'
import { parsePrice } from '@/lib/quota-trade'
import { cn } from '@/lib/utils'

type SmallFieldRulePanelProps = {
  className?: string
  titleClassName?: string
  stacked?: boolean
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
  stacked = false,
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
  const targets = smallFields(fields, limit, crops, rules)
  const exempt = exemptSmallFields(fields, limit, crops, rules)
  const ready = !loading && !loadError
  const blocked =
    ready && rule
      ? fieldsWithoutRotations(
          smallFields(fields, rule.areaBelowHa, crops, rules),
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
        saveErrorMessage(caught, 'Kunne ikke gemme reglen for små marker.'),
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
  const openButton = (
    kind: 'crops' | 'rotations',
    variant: 'outline' | 'ghost' = 'outline',
  ) => (
    <Button
      variant={variant}
      size={stacked ? 'xs' : 'sm'}
      className={
        stacked
          ? variant === 'ghost'
            ? 'h-6 gap-1.5 px-2'
            : 'h-7 px-2.5 text-xs'
          : undefined
      }
      disabled={!ready || targets.length === 0}
      onClick={() => setDialog(kind)}
    >
      {variant === 'ghost' ? (
        <Plus className="size-3" aria-hidden="true" />
      ) : null}
      {kind === 'crops' ? 'Udeluk afgrøder' : 'Vælg tilladte sædskifter'}
    </Button>
  )
  const remove = async () => {
    if (await change(null)) setLimitText('')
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
  const actions =
    rule && !readOnly ? (
      <RestrictionActions
        target={dialogProps.target}
        kinds={{
          crops: rule.cropCodes.length > 0,
          rotations: Boolean(rule.allowedRotationVariants),
        }}
        editDisabled={!ready || targets.length === 0}
        removeLabel="Fjern reglen for små marker"
        onEdit={setDialog}
        onRemove={remove}
      />
    ) : null

  const title = (
    <h3 id={`${id}-title`} className={titleClassName}>
      Regel for små marker
    </h3>
  )

  return (
    <section aria-labelledby={`${id}-title`} className={className}>
      <div
        className={
          stacked
            ? 'space-y-1.5'
            : 'flex flex-wrap items-center gap-x-4 gap-y-2'
        }
      >
        {stacked ? (
          <div className="flex items-center justify-between gap-2">
            {title}
            {actions}
          </div>
        ) : (
          title
        )}
        <div className="flex items-center gap-2">
          <label htmlFor={`${id}-limit`}>Marker under</label>
          <Input
            id={`${id}-limit`}
            inputMode="decimal"
            value={limitText}
            disabled={readOnly}
            placeholder="fx 2"
            aria-describedby={`${id}-targets`}
            className={cn('tabular-nums', stacked ? 'h-7 w-14' : 'h-9 w-16')}
            onChange={(event) => setLimitText(event.target.value)}
            onBlur={saveLimit}
          />
          <span>ha</span>
        </div>
        <span
          id={`${id}-targets`}
          className={
            stacked
              ? 'block text-xs text-muted-foreground'
              : 'min-w-48 flex-1 text-muted-foreground'
          }
        >
          {limit === null
            ? limitText.trim()
              ? 'Skriv et tal over 0, for eksempel 2,5.'
              : 'Låste og permanente marker er ikke med.'
            : targets.length + exempt.length === 0
              ? 'Ingen frie marker er under grænsen.'
              : [
                  targets.length > 0
                    ? `${formatFieldCount(targets.length)}: ${describeNames(targets.map(fieldDisplayName), '', 6)}`
                    : null,
                  exempt.length > 0
                    ? `Undladt: ${describeNames(exempt.map(fieldDisplayName), '', 6)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join('. ')}
        </span>
        {readOnly || (stacked && rule) ? null : (
          <div
            className={stacked ? 'flex flex-wrap gap-2' : 'ml-auto flex gap-2'}
          >
            {openButton('crops')}
            {openButton('rotations')}
          </div>
        )}
      </div>
      {rule ? (
        stacked ? (
          <p>
            <CircleCheck
              className="mr-1.5 inline size-3.5 align-[-2px] text-success"
              aria-hidden="true"
            />
            {describeSmallFieldRule(rule, options, crops)}{' '}
            {readOnly || rule.allowedRotationVariants
              ? null
              : openButton('rotations', 'ghost')}
            {readOnly || rule.cropCodes.length > 0
              ? null
              : openButton('crops', 'ghost')}
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="flex items-start gap-1.5">
              <CircleCheck
                className="mt-0.5 size-3.5 shrink-0 text-success"
                aria-hidden="true"
              />
              {describeSmallFieldRule(rule, options, crops)}
            </p>
            {actions}
          </div>
        )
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
