import { AlertTriangle, Lock, Pencil } from 'lucide-react'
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
} from '@/components/farm/FieldRestrictionDialogs'
import {
  FieldRestrictionsLegend,
  FieldRestrictionsMap,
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
  fieldsByRule,
  fieldsWithoutRotations,
  forbiddenCropCodes,
  offeredCropCodes,
  smallFieldRuleNote,
  withAllowedRotations,
  withForbiddenCrops,
  withoutRules,
  type RotationCrops,
} from '@/lib/field-crop-rules'
import {
  fieldDisplayName,
  fieldMatchesQuery,
  formatFieldCount,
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
}: FieldRestrictionsStepProps) => {
  const [selected, setSelected] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<{
    kind: 'crops' | 'rotations'
    ids: string[]
  } | null>(null)

  const fixedReason = (field: FieldRecord) =>
    isFieldLocked(field)
      ? 'Låst'
      : permanentCropOf(field, crops)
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

  const groups = fieldsByRule(fields, rules)
  const restrictedCount = fields.filter((field) => field.id in rules).length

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
    note: smallFieldRuleNote(dialogFields, smallFieldRule, crops),
    general: coveringSmallFieldRule(dialogFields, smallFieldRule, crops),
    resolve: (next: FieldCropRules) =>
      effectiveRules(fields, next, smallFieldRule, crops),
    onClose: () => setDialog(null),
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm text-muted-foreground">
          Klik på en eller flere marker på kortet eller i listen, og vælg så,
          hvad der skal gælde for dem. Uden begrænsninger kan optimeringen give
          en mark alle simuleringens sædskifter.
        </p>
        {fixedCount > 0 ? (
          <p className="text-xs text-muted-foreground">
            {formatFieldCount(fixedCount)} kan ikke vælges, fordi{' '}
            {fixedCount === 1 ? 'den' : 'de'} er låst eller har en permanent
            afgrøde.
          </p>
        ) : null}
      </div>
      <FieldError id="field-restrictions-error" message={error} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="space-y-2">
          <div className="h-72 overflow-hidden rounded-lg border lg:h-[26rem]">
            <FieldRestrictionsMap
              key={fields.length}
              fields={fields}
              stateOf={stateOf}
              onToggle={toggle}
            />
          </div>
          <FieldRestrictionsLegend showFixed={fixedCount > 0} />
        </div>

        <div className="flex h-80 flex-col overflow-hidden rounded-lg border lg:h-[26rem]">
          <div className="space-y-2 border-b p-2">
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
                const rule = effective[field.id]
                const isSelected =
                  reason === null && selected.includes(field.id)
                return (
                  <li key={field.id} className="border-b last:border-b-0">
                    <label
                      className={cn(
                        'flex items-center gap-2.5 px-3 py-1.5 text-sm',
                        reason === null
                          ? 'cursor-pointer hover:bg-muted/40'
                          : 'cursor-default text-muted-foreground',
                        isSelected && 'bg-primary/5',
                      )}
                    >
                      <input
                        type="checkbox"
                        disabled={reason !== null}
                        checked={isSelected}
                        onChange={() => toggle(field.id)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">
                          {fieldDisplayName(field)}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {formatNumber(field.areaHa)} ha
                          {rule ? ' · har begrænsninger' : null}
                        </span>
                      </span>
                      {reason ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs">
                          {reason === 'Låst' ? (
                            <Lock className="size-3" aria-hidden="true" />
                          ) : null}
                          {reason}
                        </span>
                      ) : null}
                    </label>
                  </li>
                )
              })
            )}
          </ul>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2">
        <p className="mr-auto text-sm">
          {selectedFields.length === 0 ? (
            <span className="text-muted-foreground">Ingen marker valgt</span>
          ) : (
            <>
              <span className="font-semibold tabular-nums">
                {formatFieldCount(selectedFields.length)}
              </span>{' '}
              valgt
            </>
          )}
        </p>
        {loading ? (
          <span className="text-xs text-muted-foreground">
            Henter simuleringens sædskifter...
          </span>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          disabled={selectedFields.length === 0 || !ready}
          onClick={() => setDialog({ kind: 'crops', ids: selectedIds })}
        >
          Udeluk afgrøder…
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={selectedFields.length === 0 || !ready}
          onClick={() => setDialog({ kind: 'rotations', ids: selectedIds })}
        >
          Vælg tilladte sædskifter…
        </Button>
      </div>
      {loadError ? (
        <LoadError
          message="Kunne ikke hente simuleringens sædskifter."
          onRetry={onRetry}
        />
      ) : null}

      <SmallFieldRulePanel
        className="space-y-2 rounded-lg border px-3 py-2 text-sm"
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

      <section
        aria-labelledby="field-restrictions-overview"
        className="space-y-2"
      >
        <h3 id="field-restrictions-overview" className="text-sm font-medium">
          Dine begrænsninger
          {restrictedCount > 0 ? (
            <span className="font-normal text-muted-foreground">
              {' '}
              på {formatFieldCount(restrictedCount)}
            </span>
          ) : null}
        </h3>
        {groups.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-3 text-sm text-muted-foreground">
            {smallFieldRule
              ? 'Ingen marker har egne begrænsninger endnu.'
              : 'Ingen marker har begrænsninger endnu.'}
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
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
              const editButton = (
                kind: 'crops' | 'rotations',
                label: string,
              ) => (
                <Button
                  variant="ghost"
                  size="xs"
                  className="h-6 gap-1.5 px-2 text-foreground"
                  aria-label={`${label} på ${namesText}`}
                  disabled={!ready || editableIds.length === 0}
                  onClick={() => setDialog({ kind, ids: editableIds })}
                >
                  <Pencil className="size-3" aria-hidden="true" />
                  Rediger
                </Button>
              )
              return (
                <li
                  key={key}
                  className="flex flex-wrap items-start gap-x-4 gap-y-2 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1 space-y-0.5 text-sm">
                    <p className="font-medium">{namesText}</p>
                    {forbidden.length > 0 ? (
                      <p className="text-muted-foreground">
                        Må ikke dyrkes:{' '}
                        <span className="text-foreground">
                          {forbidden
                            .map((code) => cropNameByCode(code, crops))
                            .join(', ')}
                        </span>{' '}
                        {editButton('crops', 'Rediger udelukkede afgrøder')}
                      </p>
                    ) : null}
                    {rule.allowedRotationVariants ? (
                      <p className="text-muted-foreground">
                        Tilladte sædskifter:{' '}
                        <span className="text-foreground">
                          {rule.allowedRotationVariants
                            .map((variant) =>
                              describeRotation(options, variant),
                            )
                            .join(', ')}
                        </span>{' '}
                        {editButton('rotations', 'Rediger tilladte sædskifter')}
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
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={`Vælg markerne ${namesText}`}
                      disabled={editableIds.length === 0}
                      onClick={() => setSelected(editableIds)}
                    >
                      Vælg markerne
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={`Fjern begrænsningerne på ${namesText}`}
                      onClick={() => onRulesChange(withoutRules(rules, ids))}
                    >
                      Fjern
                    </Button>
                  </div>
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
