import { AlertTriangle, Lock } from 'lucide-react'
import { useState } from 'react'

import type {
  CropCodeOption,
  FieldCropRules,
  FieldRecord,
  RotationOption,
  SmallFieldRule,
} from '@/api/types'
import { FarmSearchInput } from '@/components/farm/FarmSearchInput'
import {
  AllowedRotationsDialog,
  ForbiddenCropsDialog,
  RestrictionActions,
  SmallFieldExemptionButton,
} from '@/components/farm/FieldRestrictionDialogs'
import {
  FieldRestrictionsLegend,
  FieldRestrictionsMap,
  type FieldRestrictionsColor,
  RestrictionSwatch,
  type FieldRestrictionState,
} from '@/components/farm/FieldRestrictionsMap'
import { SmallFieldRulePanel } from '@/components/farm/SmallFieldRulePanel'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field-error'
import { LoadError } from '@/components/ui/load-error'
import { cropNameByCode } from '@/lib/crop-label'
import { describeNames } from '@/lib/economics'
import {
  coveringSmallFieldRule,
  describeRotation,
  effectiveRules,
  exemptSmallFields,
  fieldsByRule,
  fieldsWithoutRotations,
  forbiddenCropCodes,
  hasRestrictions,
  offeredCropCodes,
  smallFieldRuleNote,
  smallFields,
  withAllowedRotations,
  withForbiddenCrops,
  withoutRules,
  withSmallFieldExemption,
  type RotationCrops,
} from '@/lib/field-crop-rules'
import {
  fieldDisplayName,
  fieldMatchesQuery,
  formatFieldCount,
  formatHectares,
  formatNumber,
  isFieldLocked,
} from '@/lib/field-domain'
import { permanentCropOf, toggleValue } from '@/lib/simulation-form'
import { cn } from '@/lib/utils'

type FieldRestrictionsStepProps = {
  fields: FieldRecord[]
  rules: FieldCropRules
  smallFieldRule: SmallFieldRule | null | undefined
  options: RotationOption[]
  rotations: RotationCrops[]
  crops: CropCodeOption[]
  excludedCodes: number[]
  loading: boolean
  loadError: boolean
  onRetry: () => void
  error: string | null
  onRulesChange: (rules: FieldCropRules) => void
  onSmallFieldRuleChange: (rule: SmallFieldRule | null) => void
  // Unlocks a field at once, like Lås op under Regler. Absent until the
  // simulation has fields of its own to unlock.
  onUnlock?: (field: FieldRecord) => void
  unlockingFieldId?: string | null
  fullscreen?: boolean
}

export const FieldRestrictionsStep = ({
  fields,
  rules,
  smallFieldRule,
  options,
  rotations,
  crops,
  excludedCodes,
  loading,
  loadError,
  onRetry,
  error,
  onRulesChange,
  onSmallFieldRuleChange,
  onUnlock,
  unlockingFieldId = null,
  fullscreen = false,
}: FieldRestrictionsStepProps) => {
  const [selected, setSelected] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [colorBy, setColorBy] = useState<FieldRestrictionsColor>('none')
  const [dialog, setDialog] = useState<{
    kind: 'crops' | 'rotations'
    ids: string[]
  } | null>(null)

  // A permanent crop locks the field at its first run; unlocked, the field
  // is one like any other.
  const fixedReason = (field: FieldRecord) =>
    isFieldLocked(field)
      ? permanentCropOf(field, crops)
        ? 'Permanent afgrøde'
        : 'Låst'
      : field.rotationId === null && permanentCropOf(field, crops)
        ? 'Permanent afgrøde'
        : null
  const selectable = fields.filter((field) => fixedReason(field) === null)
  const fixedCount = fields.length - selectable.length
  const selectedFields = selectable.filter((field) =>
    selected.includes(field.id),
  )
  const offeredCodes = offeredCropCodes(rotations, excludedCodes, crops)
  const effective = effectiveRules(fields, rules, smallFieldRule, crops)
  const ready = !loading && !loadError
  const shown = fields.filter((field) => fieldMatchesQuery(field, query))
  const shownSelectable = shown.filter((field) => fixedReason(field) === null)

  const stateOf = (field: FieldRecord): FieldRestrictionState =>
    fixedReason(field) !== null
      ? 'fixed'
      : selected.includes(field.id)
        ? 'selected'
        : field.id in effective
          ? 'restricted'
          : 'free'
  const toggle = (fieldId: string) => {
    if (!selectable.some((field) => field.id === fieldId)) return
    setSelected((current) => toggleValue(current, fieldId))
  }

  const smallIds = new Set(
    smallFields(fields, smallFieldRule?.areaBelowHa, crops, rules).map(
      (field) => field.id,
    ),
  )
  const exemptIds = new Set(
    exemptSmallFields(fields, smallFieldRule?.areaBelowHa, crops, rules).map(
      (field) => field.id,
    ),
  )

  const cropNames = (codes: number[]) =>
    codes.map((code) => cropNameByCode(code, crops)).join(', ')
  const rotationNames = (variants: string[]) =>
    variants.map((variant) => describeRotation(options, variant)).join(', ')
  const describeField = (field: FieldRecord): string[] => {
    const reason = fixedReason(field)
    if (reason !== null)
      return [
        `${reason}, kan ikke vælges`,
        ...(isFieldLocked(field) && onUnlock ? ['Lås marken op i listen'] : []),
      ]
    const rule = effective[field.id]
    const forbidden = rule ? forbiddenCropCodes(rule, offeredCodes) : []
    const lines = [
      ...(forbidden.length > 0
        ? [`Må ikke dyrkes: ${cropNames(forbidden)}`]
        : []),
      ...(rule?.allowedRotationVariants
        ? [
            `Tilladte sædskifter: ${rotationNames(rule.allowedRotationVariants)}`,
          ]
        : []),
      ...(exemptIds.has(field.id) ? ['Reglen for små marker er undladt'] : []),
    ]
    if (lines.length > 0) return lines
    return [rule ? 'Har begrænsninger' : 'Uden begrænsninger']
  }

  const groups = fieldsByRule(fields, rules)
  const totalHa = selectedFields.reduce((sum, field) => sum + field.areaHa, 0)

  const selectedIds = selectedFields.map((field) => field.id)
  const apply = (next: FieldCropRules) => {
    onRulesChange(next)
    setDialog(null)
  }
  const dialogFields = selectable.filter((field) =>
    dialog?.ids.includes(field.id),
  )
  const dialogProps = {
    fields: dialogFields,
    rules,
    rotations,
    excludedCodes,
    note: smallFieldRuleNote(dialogFields, smallFieldRule, rules, crops),
    general: coveringSmallFieldRule(dialogFields, smallFieldRule, rules, crops),
    resolve: (next: FieldCropRules) =>
      effectiveRules(fields, next, smallFieldRule, crops),
    onClose: () => setDialog(null),
  }

  return (
    <div
      className={cn(
        'space-y-3 lg:space-y-0 lg:overflow-hidden',
        fullscreen
          ? 'lg:absolute lg:inset-0'
          : 'lg:relative lg:-mx-6 lg:-my-5 lg:h-[clamp(28rem,calc(100dvh-19rem),46rem)]',
      )}
    >
      <div className="h-72 overflow-hidden rounded-lg border lg:absolute lg:inset-0 lg:h-auto lg:rounded-none lg:border-0">
        <FieldRestrictionsMap
          key={fields.length}
          fields={fields}
          colorBy={colorBy}
          stateOf={stateOf}
          describeField={describeField}
          onToggle={toggle}
        />
      </div>

      <div className="space-y-2 lg:absolute lg:top-4 lg:bottom-20 lg:left-4 lg:flex lg:w-72 lg:flex-col lg:gap-2 lg:space-y-0">
        <section
          aria-labelledby="field-restrictions-fields"
          className="flex h-80 flex-col overflow-hidden rounded-lg border bg-card lg:h-auto lg:min-h-0 lg:flex-1 lg:shadow-md"
        >
          <div className="space-y-2 border-b p-3">
            <div className="flex items-baseline justify-between gap-2">
              <h3
                id="field-restrictions-fields"
                className="font-display text-lg"
              >
                Marker
              </h3>
              <span className="text-xs text-muted-foreground tabular-nums">
                {selectedFields.length} af {selectable.length} valgt
              </span>
            </div>
            <FarmSearchInput
              value={query}
              onChange={setQuery}
              placeholder="Søg mark"
              label="Søg mark"
            />
            <div className="flex items-center justify-between gap-2 text-xs">
              <Button
                variant="outline"
                size="xs"
                disabled={shownSelectable.every((field) =>
                  selected.includes(field.id),
                )}
                onClick={() =>
                  setSelected((current) => [
                    ...new Set([
                      ...current,
                      ...shownSelectable.map((field) => field.id),
                    ]),
                  ])
                }
              >
                Vælg {query.trim() ? 'viste' : 'alle'}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                disabled={selected.length === 0}
                onClick={() => setSelected([])}
              >
                Ryd valg
              </Button>
            </div>
          </div>
          <ul aria-label="Marker" className="min-h-0 flex-1 overflow-y-auto">
            {shown.length === 0 ? (
              <li className="px-3 py-2 text-sm text-muted-foreground">
                Ingen marker matcher søgningen.
              </li>
            ) : (
              shown.map((field) => {
                const reason = fixedReason(field)
                const own = rules[field.id]
                const exempt = exemptIds.has(field.id)
                const note =
                  reason ??
                  (own && hasRestrictions(own)
                    ? 'Begrænset'
                    : exempt
                      ? 'Undladt'
                      : smallIds.has(field.id)
                        ? 'Små marker'
                        : null)
                const isSelected =
                  reason === null && selected.includes(field.id)
                return (
                  <li
                    key={field.id}
                    className={cn(
                      'flex items-center border-b last:border-b-0',
                      reason === null && 'hover:bg-muted/40',
                      isSelected && 'bg-primary/10',
                    )}
                  >
                    <label
                      className={cn(
                        'flex min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 text-sm',
                        reason === null
                          ? 'cursor-pointer'
                          : 'cursor-default text-muted-foreground',
                      )}
                    >
                      <input
                        type="checkbox"
                        disabled={reason !== null}
                        checked={isSelected}
                        onChange={() => toggle(field.id)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">
                          {fieldDisplayName(field)}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {formatNumber(field.areaHa)} ha
                        </span>
                      </span>
                      {note ? (
                        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                          {isFieldLocked(field) ? (
                            <Lock className="size-3" aria-hidden="true" />
                          ) : !reason && field.id in effective ? (
                            <RestrictionSwatch state="restricted" />
                          ) : null}
                          {note}
                        </span>
                      ) : null}
                    </label>
                    {isFieldLocked(field) && onUnlock ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="mr-1.5 shrink-0 text-xs font-semibold text-rules hover:bg-rules/10 hover:text-rules"
                        loading={unlockingFieldId === field.id}
                        aria-label={`Lås op ${fieldDisplayName(field)}`}
                        onClick={() => onUnlock(field)}
                      >
                        Lås op
                      </Button>
                    ) : null}
                    {exempt || smallIds.has(field.id) ? (
                      <SmallFieldExemptionButton
                        field={field}
                        exempt={exempt}
                        className="mr-1.5"
                        onToggle={(next) =>
                          onRulesChange(
                            withSmallFieldExemption(rules, [field.id], next),
                          )
                        }
                      />
                    ) : null}
                  </li>
                )
              })
            )}
          </ul>
        </section>
        <FieldRestrictionsLegend
          colorBy={colorBy}
          onColorByChange={setColorBy}
          showFixed={fixedCount > 0}
          showLocked={fields.some(isFieldLocked)}
          className="lg:rounded-lg lg:border lg:bg-card/95 lg:px-3 lg:py-2 lg:shadow-md"
        />
      </div>

      <div
        className={cn(
          'flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm lg:absolute lg:bottom-4 lg:left-1/2 lg:-translate-x-1/2 lg:flex-nowrap lg:whitespace-nowrap lg:shadow-lg',
          selectedFields.length > 0
            ? 'border-primary bg-primary text-primary-foreground'
            : 'bg-card text-muted-foreground',
        )}
      >
        {selectedFields.length === 0 ? (
          <p>Ingen marker valgt. Klik på en mark på kortet eller i listen.</p>
        ) : (
          <>
            <p className="mr-1">
              <span className="font-semibold tabular-nums">
                {formatFieldCount(selectedFields.length)}
              </span>{' '}
              valgt{' '}
              <span className="tabular-nums opacity-80">
                {formatHectares(totalHa)} ha
              </span>
            </p>
            <Button
              variant="outline"
              size="sm"
              className="border-transparent text-foreground"
              disabled={!ready}
              onClick={() => setDialog({ kind: 'crops', ids: selectedIds })}
            >
              Udeluk afgrøder
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="border-transparent text-foreground"
              disabled={!ready}
              onClick={() => setDialog({ kind: 'rotations', ids: selectedIds })}
            >
              Vælg tilladte sædskifter
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="border border-primary-foreground/40 text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
              onClick={() => setSelected([])}
            >
              Ryd valg
            </Button>
          </>
        )}
        {loading ? (
          <span className="text-xs">Henter simuleringens sædskifter...</span>
        ) : null}
      </div>

      <section
        aria-labelledby="field-restrictions-overview"
        className="overflow-hidden rounded-lg border bg-card text-sm lg:absolute lg:top-4 lg:right-4 lg:max-h-[calc(100%-6rem)] lg:w-[21rem] lg:overflow-y-auto lg:shadow-md"
      >
        <div className="space-y-0.5 px-3.5 pt-2.5 pb-2">
          <h3
            id="field-restrictions-overview"
            className="font-display text-lg leading-tight"
          >
            Det gælder i simuleringen
          </h3>
          <p className="text-xs text-muted-foreground">
            Marker uden begrænsninger kan få alle simuleringens sædskifter.
          </p>
        </div>
        {error || loadError ? (
          <div className="space-y-2 border-t px-3.5 py-2.5">
            <FieldError id="field-restrictions-error" message={error} />
            {loadError ? (
              <LoadError
                message="Kunne ikke hente simuleringens sædskifter."
                onRetry={onRetry}
              />
            ) : null}
          </div>
        ) : null}
        <SmallFieldRulePanel
          stacked
          className="space-y-1.5 border-t bg-muted/30 px-3.5 py-2.5"
          titleClassName="font-semibold"
          fields={fields}
          rule={smallFieldRule}
          rules={rules}
          options={options}
          rotations={rotations}
          crops={crops}
          offeredCodes={offeredCodes}
          excludedCodes={excludedCodes}
          loading={loading}
          loadError={loadError}
          onRetry={onRetry}
          onChange={onSmallFieldRuleChange}
        />
        {groups.length === 0 ? (
          <p className="border-t px-3.5 py-2.5 text-muted-foreground">
            {smallFieldRule
              ? 'Ingen marker har egne begrænsninger endnu.'
              : 'Ingen marker har begrænsninger endnu.'}
          </p>
        ) : (
          <ul className="divide-y border-t">
            {groups.map(({ key, rule, fields: groupFields }) => {
              const ids = groupFields.map((field) => field.id)
              const forbidden = forbiddenCropCodes(rule, offeredCodes)
              const blocked =
                ready &&
                fieldsWithoutRotations(
                  groupFields,
                  effective,
                  rotations,
                  excludedCodes,
                ).length > 0
              const namesText = describeNames(
                groupFields.map(fieldDisplayName),
                '',
                6,
              )
              const editableIds = ids.filter((id) =>
                selectable.some((field) => field.id === id),
              )
              return (
                <li key={key} className="space-y-0.5 px-3.5 py-2">
                  <div className="flex items-center gap-2">
                    <RestrictionSwatch state="restricted" />
                    <p className="min-w-0 flex-1 font-semibold">{namesText}</p>
                    <RestrictionActions
                      target={namesText}
                      kinds={{
                        crops: forbidden.length > 0,
                        rotations: Boolean(rule.allowedRotationVariants),
                      }}
                      editDisabled={!ready || editableIds.length === 0}
                      removeLabel={`Fjern begrænsningerne på ${namesText}`}
                      onEdit={(kind) => setDialog({ kind, ids: editableIds })}
                      onRemove={() => onRulesChange(withoutRules(rules, ids))}
                    />
                  </div>
                  {forbidden.length > 0 ? (
                    <p className="text-muted-foreground">
                      Må ikke dyrkes:{' '}
                      <span className="text-foreground">
                        {cropNames(forbidden)}
                      </span>
                    </p>
                  ) : null}
                  {rule.allowedRotationVariants ? (
                    <p className="text-muted-foreground">
                      Tilladte sædskifter:{' '}
                      <span className="text-foreground">
                        {rotationNames(rule.allowedRotationVariants)}
                      </span>
                    </p>
                  ) : null}
                  {blocked ? (
                    <p className="flex items-start gap-1.5 text-warning-strong">
                      <AlertTriangle
                        className="mt-0.5 size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      Ingen af simuleringens sædskifter passer til
                      begrænsningerne.
                    </p>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {dialog?.kind === 'crops' ? (
        <ForbiddenCropsDialog
          {...dialogProps}
          crops={crops}
          offeredCodes={offeredCodes}
          onApply={(forbidden) =>
            apply(withForbiddenCrops(rules, dialog.ids, forbidden))
          }
        />
      ) : null}
      {dialog?.kind === 'rotations' ? (
        <AllowedRotationsDialog
          {...dialogProps}
          options={options}
          onApply={(allowed) =>
            apply(withAllowedRotations(rules, dialog.ids, allowed))
          }
        />
      ) : null}
    </div>
  )
}
