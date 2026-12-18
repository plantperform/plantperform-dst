import { AlertTriangle, Lock, LockOpen, Pencil, Search } from 'lucide-react'
import { Fragment, useEffect, useId, useRef, useState } from 'react'

import { saveErrorMessage } from '@/api/client'
import type { CropCodeOption, FieldCropRules, FieldRecord } from '@/api/types'
import { useFarmReadOnly } from '@/components/farm/farm-access-context'
import { SmallFieldExemptionButton } from '@/components/farm/FieldRestrictionDialogs'
import {
  DEFAULT_FIELDS_SORT,
  type FieldsSortKey,
  type FieldsSortState,
} from '@/components/farm/field-list-state'
import {
  RULES_CARD_CLASS,
  RULES_CARD_HEAD_CLASS,
} from '@/components/farm/rules-ui'
import { SortHeaderButton } from '@/components/farm/SortableColumnHeaderContent'
import { AppTooltip } from '@/components/ui/app-tooltip'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import {
  compactCropSequenceLabel,
  fieldDisplayName,
  fieldMatchesQuery,
  formatNumber,
  isFieldLocked,
  ROTATION_START_CALENDAR_YEAR,
} from '@/lib/field-domain'
import { compareFields } from '@/lib/field-sort'
import { cropLabel } from '@/lib/crop-label'
import { permanentCropOf } from '@/lib/simulation-form'
import { cn } from '@/lib/utils'

const ROW_GRID_CLASS =
  'grid grid-cols-[112px_64px_112px_minmax(200px,240px)_336px] items-center justify-between gap-3 px-5'

const NO_ROTATION_TITLE =
  'Kør Optimér for denne mark, før du kan binde et sædskifte.'

const TOOLTIP_TRIGGER_CLASS =
  'rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

const NO_CROPS: CropCodeOption[] = []
const NO_ROTATIONS: string[] = []

const rotationByYear = (field: FieldRecord) =>
  field.cropRotation.map(({ cropCode, cropName }, index) => ({
    year: ROTATION_START_CALENDAR_YEAR + index,
    name: cropName,
    label: cropLabel(cropCode, cropName),
  }))

type FieldRuleRowProps = {
  field: FieldRecord
  forbiddenCrops: CropCodeOption[]
  allowedRotationCount: number | null
  allowedRotations: string[]
  blocked: boolean
  permanent: boolean
  smallField: 'covered' | 'exempt' | null
  hovered: boolean
  locking: boolean
  exempting: boolean
  actionsDisabled: boolean
  registerRow: (fieldId: string, element: HTMLDivElement | null) => void
  onHoveredFieldChange: (fieldId: string | null) => void
  onToggleLock: (field: FieldRecord) => void
  onToggleExemption: (fieldId: string, exempt: boolean) => void
  onBindRotation: (field: FieldRecord) => void
  onEditCropRule: (field: FieldRecord) => void
  onEditAllowedRotations: (field: FieldRecord) => void
}

const FieldRuleRow = ({
  field,
  forbiddenCrops,
  allowedRotationCount,
  allowedRotations,
  blocked,
  permanent,
  smallField,
  hovered,
  locking,
  exempting,
  actionsDisabled,
  registerRow,
  onHoveredFieldChange,
  onToggleLock,
  onToggleExemption,
  onBindRotation,
  onEditCropRule,
  onEditAllowedRotations,
}: FieldRuleRowProps) => {
  const readOnly = useFarmReadOnly()
  const locked = isFieldLocked(field)
  const noRotation = field.rotationId === null
  const years = rotationByYear(field)
  const conflict =
    !noRotation &&
    field.cropRotation.some((year) =>
      forbiddenCrops.some((crop) => crop.code === year.cropCode),
    )
  const actionClass = 'h-7.5 px-2 text-xs font-semibold text-muted-foreground'
  const allowedLabel = (
    <span
      className={cn(
        allowedRotationCount === null && 'text-muted-foreground',
        allowedRotationCount === 0 && 'text-warning-strong',
      )}
    >
      {allowedRotationCount === null
        ? permanent
          ? 'Permanent afgrøde'
          : 'Alle i simuleringen'
        : allowedRotationCount === 0
          ? 'Ingen'
          : `${allowedRotationCount} valgt`}
    </span>
  )
  return (
    <div
      ref={(element) => registerRow(field.id, element)}
      tabIndex={-1}
      className={cn(
        ROW_GRID_CLASS,
        'border-b text-[13px] focus:ring-2 focus:ring-ring focus:outline-none focus:ring-inset',
        locked
          ? cn('py-2', hovered ? 'bg-rules/10' : 'bg-rules/5')
          : cn('py-1.5', hovered ? 'bg-muted/40' : 'bg-card'),
      )}
      onMouseEnter={() => onHoveredFieldChange(field.id)}
      onMouseLeave={() => onHoveredFieldChange(null)}
    >
      <span className="min-w-0">
        <span className="block truncate font-semibold">
          {fieldDisplayName(field)}
        </span>
        <span className="block text-xs text-muted-foreground">
          {formatNumber(field.areaHa)} ha
        </span>
      </span>
      {locked ? (
        <span className="inline-flex items-center gap-1.5 font-semibold text-rules">
          <Lock className="size-3.5" aria-hidden="true" />
          Låst
        </span>
      ) : (
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <LockOpen className="size-3.5" aria-hidden="true" />
          Fri
        </span>
      )}
      <AppTooltip
        className="max-w-80"
        content={
          allowedRotations.length > 0 ? (
            <span className="grid gap-0.5">
              {allowedRotations.map((rotation) => (
                <span key={rotation}>{rotation}</span>
              ))}
            </span>
          ) : null
        }
      >
        {locked || readOnly || permanent ? (
          allowedRotations.length > 0 ? (
            <span tabIndex={0} className={cn('w-fit', TOOLTIP_TRIGGER_CLASS)}>
              {allowedLabel}
            </span>
          ) : (
            allowedLabel
          )
        ) : (
          <Button
            type="button"
            variant="ghost"
            className="-ml-2 h-auto justify-start gap-1.5 px-2 py-1 text-left text-[13px] font-normal whitespace-normal"
            onClick={() => onEditAllowedRotations(field)}
          >
            <span className="sr-only">
              Vælg tilladte sædskifter på {fieldDisplayName(field)}:
            </span>
            {allowedLabel}
            <Pencil
              className="size-3 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </Button>
        )}
      </AppTooltip>
      <span className="min-w-0">
        {locked && years.length > 0 ? (
          <AppTooltip
            className="max-w-80"
            content={
              <span className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5">
                {years.map(({ year, label }) => (
                  <Fragment key={year}>
                    <span className="tabular-nums opacity-70">{year}</span>
                    <span>{label}</span>
                  </Fragment>
                ))}
              </span>
            }
          >
            <span
              tabIndex={0}
              className={cn('line-clamp-2', TOOLTIP_TRIGGER_CLASS)}
            >
              {compactCropSequenceLabel(years.map(({ name }) => name))}
            </span>
          </AppTooltip>
        ) : blocked ? (
          <span className="flex items-center gap-1.5 text-warning-strong">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            Kan ikke få noget sædskifte
          </span>
        ) : allowedRotations.length === 1 ? (
          <span className="line-clamp-2">Kun {allowedRotations[0]}</span>
        ) : (
          <span className="block text-muted-foreground">
            Optimeringen vælger
          </span>
        )}
        {forbiddenCrops.length > 0 ? (
          <AppTooltip
            content={
              conflict
                ? locked
                  ? 'Marken er låst til et sædskifte med en afgrøde, der ikke må dyrkes her. Lås marken op, før du kører Optimér.'
                  : 'Marken har stadig en afgrøde, der ikke må dyrkes her. Kør Optimér igen.'
                : `Må ikke dyrkes: ${forbiddenCrops
                    .map((crop) => cropLabel(crop.code, crop.name))
                    .join(', ')}`
            }
          >
            <span
              tabIndex={0}
              className={cn(
                'mt-0.5 flex min-w-0 items-center gap-1 text-xs',
                TOOLTIP_TRIGGER_CLASS,
                conflict ? 'text-warning-strong' : 'text-muted-foreground',
              )}
            >
              {conflict ? (
                <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
              ) : null}
              <span className="truncate">
                Må ikke dyrkes:{' '}
                <span className={conflict ? undefined : 'text-foreground'}>
                  {forbiddenCrops.map((crop) => crop.name).join(', ')}
                </span>
              </span>
            </span>
          </AppTooltip>
        ) : null}
        {smallField ? (
          <span className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            <span className="truncate">
              {smallField === 'exempt'
                ? 'Regel for små marker undladt'
                : 'Regel for små marker'}
            </span>
            {readOnly ? null : (
              <SmallFieldExemptionButton
                field={field}
                exempt={smallField === 'exempt'}
                loading={exempting}
                onToggle={(exempt) => onToggleExemption(field.id, exempt)}
              />
            )}
          </span>
        ) : null}
      </span>
      {readOnly ? null : (
        <span className="flex justify-end gap-0.5">
          {locked ? null : (
            <Button
              type="button"
              variant="ghost"
              className={actionClass}
              aria-label={`Udeluk afgrøder på ${fieldDisplayName(field)}`}
              onClick={() => onEditCropRule(field)}
            >
              Udeluk afgrøder
            </Button>
          )}
          <span
            className={cn(
              'flex gap-0.5',
              actionsDisabled && 'pointer-events-none opacity-50',
            )}
          >
            <AppTooltip content={noRotation ? NO_ROTATION_TITLE : undefined}>
              <span className="inline-flex">
                <Button
                  type="button"
                  variant="ghost"
                  className={actionClass}
                  disabled={noRotation || actionsDisabled}
                  onClick={() => onBindRotation(field)}
                >
                  Vælg og lås sædskifte
                </Button>
              </span>
            </AppTooltip>
            <AppTooltip content={noRotation ? NO_ROTATION_TITLE : undefined}>
              <span className="inline-flex">
                <Button
                  type="button"
                  variant="ghost"
                  className={cn(
                    actionClass,
                    'gap-1.5',
                    locked && 'text-rules hover:bg-rules/10 hover:text-rules',
                  )}
                  disabled={noRotation || actionsDisabled}
                  loading={locking}
                  aria-label={`${locked ? 'Lås op' : 'Lås'} ${fieldDisplayName(field)}`}
                  onClick={() => onToggleLock(field)}
                >
                  {locked || locking ? null : (
                    <Lock className="size-3" aria-hidden="true" />
                  )}
                  {locked ? 'Lås op' : 'Lås'}
                </Button>
              </span>
            </AppTooltip>
          </span>
        </span>
      )}
    </div>
  )
}

type FieldRulesCardProps = {
  active: boolean
  fields: FieldRecord[]
  rules: FieldCropRules
  crops: CropCodeOption[]
  forbiddenCropsByField: Record<string, CropCodeOption[]>
  allowedRotationsByField: Record<string, string[]>
  blockedFieldIds: string[]
  smallFieldIds: string[]
  exemptFieldIds: string[]
  lockingFieldId: string | null
  hoveredFieldId: string | null
  focusRequest?: { fieldId: string; nonce: number }
  onHoveredFieldChange: (fieldId: string | null) => void
  onToggleLock: (field: FieldRecord) => void
  onSmallFieldExemptionChange: (
    fieldId: string,
    exempt: boolean,
  ) => Promise<void>
  onBindRotation: (field: FieldRecord) => void
  onEditCropRule: (field: FieldRecord) => void
  onEditAllowedRotations: (field: FieldRecord) => void
}

export const FieldRulesCard = ({
  active,
  fields,
  rules,
  crops,
  forbiddenCropsByField,
  allowedRotationsByField,
  blockedFieldIds,
  smallFieldIds,
  exemptFieldIds,
  lockingFieldId,
  hoveredFieldId,
  focusRequest,
  onHoveredFieldChange,
  onToggleLock,
  onSmallFieldExemptionChange,
  onBindRotation,
  onEditCropRule,
  onEditAllowedRotations,
}: FieldRulesCardProps) => {
  const id = useId()
  const readOnly = useFarmReadOnly()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<FieldsSortState>(DEFAULT_FIELDS_SORT)
  const rowElements = useRef(new Map<string, HTMLDivElement>())
  const [exemptingFieldId, setExemptingFieldId] = useState<string | null>(null)
  const [exemptionError, setExemptionError] = useState<string | null>(null)
  const focusedNonce = useRef(focusRequest?.nonce ?? null)

  useEffect(() => {
    if (!active || !focusRequest) return
    if (focusRequest.nonce === focusedNonce.current) return
    focusedNonce.current = focusRequest.nonce
    const row = rowElements.current.get(focusRequest.fieldId)
    if (!row) return
    row.focus({ preventScroll: true })
    row.scrollIntoView({ block: 'nearest' })
  }, [active, focusRequest])

  const toggleExemption = async (fieldId: string, exempt: boolean) => {
    setExemptingFieldId(fieldId)
    setExemptionError(null)
    try {
      await onSmallFieldExemptionChange(fieldId, exempt)
    } catch (caught) {
      setExemptionError(
        saveErrorMessage(
          caught,
          'Kunne ikke ændre reglen for små marker på marken.',
        ),
      )
    }
    setExemptingFieldId(null)
  }

  const registerRow = (fieldId: string, element: HTMLDivElement | null) => {
    if (element) rowElements.current.set(fieldId, element)
    else rowElements.current.delete(fieldId)
  }

  const hasRun = fields.some((field) => field.rotationId !== null)
  const normalizedQuery = query.trim().toLowerCase()
  const shown = fields
    .filter((field) => fieldMatchesQuery(field, normalizedQuery))
    .sort((left, right) => compareFields(left, right, sort))
  const lockedFields = shown.filter(isFieldLocked)
  const freeFields = shown.filter((field) => !isFieldLocked(field))
  const lockedCount = fields.filter(isFieldLocked).length
  const ruleCount = fields.filter(
    (field) => (forbiddenCropsByField[field.id]?.length ?? 0) > 0,
  ).length

  const sortHeader = (label: string, key: FieldsSortKey) => {
    const active = sort.key === key
    return (
      <SortHeaderButton
        label={label}
        sorted={active ? sort.direction : false}
        onToggle={() =>
          setSort({
            key,
            direction: active && sort.direction === 'asc' ? 'desc' : 'asc',
          })
        }
      />
    )
  }

  const renderRow = (field: FieldRecord) => (
    <FieldRuleRow
      key={field.id}
      field={field}
      forbiddenCrops={forbiddenCropsByField[field.id] ?? NO_CROPS}
      allowedRotationCount={
        field.allowedRotationIds.length ||
        (rules[field.id]?.allowedRotationVariants?.length ?? null)
      }
      allowedRotations={allowedRotationsByField[field.id] ?? NO_ROTATIONS}
      blocked={blockedFieldIds.includes(field.id)}
      permanent={Boolean(permanentCropOf(field, crops))}
      smallField={
        exemptFieldIds.includes(field.id)
          ? 'exempt'
          : smallFieldIds.includes(field.id)
            ? 'covered'
            : null
      }
      hovered={hoveredFieldId === field.id}
      locking={lockingFieldId === field.id}
      exempting={exemptingFieldId === field.id}
      actionsDisabled={!hasRun}
      registerRow={registerRow}
      onHoveredFieldChange={onHoveredFieldChange}
      onToggleLock={onToggleLock}
      onToggleExemption={(fieldId, exempt) =>
        void toggleExemption(fieldId, exempt)
      }
      onBindRotation={onBindRotation}
      onEditCropRule={onEditCropRule}
      onEditAllowedRotations={onEditAllowedRotations}
    />
  )

  const groupHeadingClass =
    'flex items-center gap-1.5 border-b px-5 pt-2 pb-1 text-xs font-semibold'

  return (
    <section
      className={cn(RULES_CARD_CLASS, 'overflow-hidden')}
      aria-labelledby={`${id}-title`}
    >
      <div className={RULES_CARD_HEAD_CLASS}>
        <div className="min-w-0">
          <h3 id={`${id}-title`} className="text-sm font-semibold">
            Regler pr. mark
          </h3>
          {hasRun ? (
            <p className="mt-1 text-[13px] text-muted-foreground">
              Låste marker beholder deres sædskifte; frie marker må optimeringen
              ændre. På en fri mark kan du vælge de tilladte sædskifter og
              udelukke afgrøder. Det gemmes med det samme.
            </p>
          ) : (
            <p className="mt-1 text-[13px] text-muted-foreground">
              <span className="text-warning-strong">
                Marker kan låses, når Optimér har kørt for simuleringen.
              </span>{' '}
              Tilladte sædskifter og afgrøder, der ikke må dyrkes på en mark,
              kan du vælge allerede nu.
            </p>
          )}
          <FieldError id={`${id}-exemption-error`} message={exemptionError} />
        </div>
        <div className="relative w-55 shrink-0">
          <label htmlFor={`${id}-search`} className="sr-only">
            Find mark
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            id={`${id}-search`}
            type="search"
            value={query}
            placeholder="Find mark…"
            className="h-9 pl-8"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-228">
          <div
            className={cn(
              ROW_GRID_CLASS,
              'border-y bg-muted/30 py-2 text-xs font-semibold text-muted-foreground',
            )}
          >
            <span className="flex flex-col items-start">
              {sortHeader('Mark', 'name')}
              {sortHeader('Areal', 'areaHa')}
            </span>
            <span>Status</span>
            <span>Tilladte sædskifter</span>
            <span>Bundet sædskifte</span>
            {readOnly ? null : <span className="text-right">Handlinger</span>}
          </div>

          {shown.length === 0 ? (
            <p className="px-5 py-4 text-[13px] text-muted-foreground">
              Ingen marker matcher "{query.trim()}".
            </p>
          ) : (
            <>
              {lockedFields.length > 0 ? (
                <>
                  <h4
                    className={cn(groupHeadingClass, 'bg-rules/5 text-rules')}
                  >
                    <Lock className="size-3" aria-hidden="true" />
                    Låste marker · {lockedFields.length}
                  </h4>
                  {lockedFields.map(renderRow)}
                </>
              ) : null}
              {freeFields.length > 0 ? (
                <>
                  <h4
                    className={cn(groupHeadingClass, 'text-muted-foreground')}
                  >
                    <LockOpen className="size-3" aria-hidden="true" />
                    Frie marker · {freeFields.length}
                  </h4>
                  {freeFields.map(renderRow)}
                </>
              ) : null}
            </>
          )}
        </div>
      </div>

      <p className="bg-muted/30 px-5 py-2.5 text-[13px] font-semibold">
        {lockedCount} af {fields.length} marker låst
        {ruleCount > 0 ? ` · ${ruleCount} med udelukkede afgrøder` : null}
      </p>
    </section>
  )
}
