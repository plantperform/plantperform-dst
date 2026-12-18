import { AlertTriangle, ChevronDown, Pencil, Trash2, Undo2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'

import { saveErrorMessage } from '@/api/client'
import type {
  CropCodeOption,
  FieldCropRule,
  FieldCropRules,
  FieldRecord,
  RotationOption,
} from '@/api/types'
import { CropGroupChecklist } from '@/components/farm/CropGroupChecklist'
import { FarmSearchInput } from '@/components/farm/FarmSearchInput'
import { RotationCheckboxRow } from '@/components/farm/RotationPicker'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { FieldError } from '@/components/ui/field-error'
import { LoadError } from '@/components/ui/load-error'
import { cropNameByCode } from '@/lib/crop-label'
import {
  fieldsRotationCount,
  fieldsWithoutRotations,
  ruleKey,
  sharedAllowedRotations,
  sharedForbiddenCrops,
  withAllowedRotations,
  withForbiddenCrops,
  type RotationCrops,
} from '@/lib/field-crop-rules'
import { formatNameList } from '@/lib/economics'
import { fieldDisplayName, formatFieldCount } from '@/lib/field-domain'
import { rotationLabel } from '@/lib/rotation-overview'
import { toggleValue } from '@/lib/simulation-form'
import { cn } from '@/lib/utils'

const SAVE_FAILED_MESSAGE = 'Kunne ikke gemme begrænsningerne.'

type RestrictionDialogBaseProps = {
  fields: FieldRecord[]
  rules: FieldCropRules
  rotations: RotationCrops[]
  excludedCodes: number[]
  loading?: boolean
  loadError?: boolean
  onRetry?: () => void
  onClose: () => void
  target?: string
  note?: string | null
  general?: FieldCropRule | null
  resolve: (rules: FieldCropRules) => FieldCropRules
}

type RestrictionDialogProps<Choice> = RestrictionDialogBaseProps & {
  onApply: (choice: Choice) => void | Promise<void>
}

const fieldsWord = (fields: FieldRecord[]) =>
  fields.length === 1 ? 'marken' : 'markerne'

const targetName = (fields: FieldRecord[]) =>
  fields.length === 1
    ? fieldDisplayName(fields[0])
    : formatFieldCount(fields.length)

const RestrictionDialog = ({
  fields,
  rules,
  rotations,
  excludedCodes,
  loading = false,
  loadError = false,
  onRetry,
  onClose,
  note = null,
  resolve,
  next,
  nothingAllowed = false,
  title,
  description,
  mixedNote,
  status,
  clearLabel,
  onClear,
  onSave,
  children,
}: RestrictionDialogBaseProps & {
  next: FieldCropRules
  nothingAllowed?: boolean
  title: string
  description: string
  mixedNote: string | null
  status: ReactNode
  clearLabel: string
  onClear: (() => void) | null
  onSave: () => void | Promise<void>
  children: ReactNode
}) => {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ready = !loading && !loadError
  const blocked = nothingAllowed
    ? fields
    : fieldsWithoutRotations(fields, resolve(next), rotations, excludedCodes)
  const changed = fields.some(
    (field) => ruleKey(next[field.id]) !== ruleKey(rules[field.id]),
  )

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      await onSave()
    } catch (caught) {
      setError(saveErrorMessage(caught, SAVE_FAILED_MESSAGE))
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose()
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {loadError ? (
          <LoadError
            message="Kunne ikke hente simuleringens sædskifter."
            onRetry={onRetry}
          />
        ) : loading ? (
          <p className="text-sm text-muted-foreground">Henter sædskifter...</p>
        ) : (
          <>
            {[mixedNote, note].map((text) =>
              text ? (
                <p
                  key={text}
                  className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
                >
                  {text}
                </p>
              ) : null,
            )}
            {children}
            <p
              role="status"
              className={cn(
                'flex items-start gap-1.5 text-sm',
                blocked.length > 0
                  ? 'text-warning-strong'
                  : 'text-muted-foreground',
              )}
            >
              {blocked.length > 0 ? (
                <>
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  {`${formatNameList(blocked.map(fieldDisplayName))} kan ikke få noget sædskifte med dette valg.`}
                </>
              ) : (
                status
              )}
            </p>
          </>
        )}
        <FieldError id="field-restriction-error" message={error} />
        <DialogFooter>
          {ready && onClear ? (
            <Button
              variant="outline"
              className="sm:mr-auto"
              disabled={saving}
              onClick={onClear}
            >
              <Undo2 className="size-4" aria-hidden="true" />
              {clearLabel}
            </Button>
          ) : null}
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Annuller
          </Button>
          <Button
            loading={saving}
            disabled={!ready || !changed || blocked.length > 0}
            onClick={() => void save()}
          >
            Gem
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export const ForbiddenCropsDialog = ({
  crops,
  offeredCodes,
  onApply,
  ...base
}: RestrictionDialogProps<number[]> & {
  crops: CropCodeOption[]
  offeredCodes: number[]
}) => {
  const { fields, rules } = base
  const fieldIds = fields.map((field) => field.id)
  const stored = sharedForbiddenCrops(fieldIds, rules, offeredCodes)
  const ruledOut = base.general?.cropCodes ?? []
  const [edited, setEdited] = useState<number[] | null>(null)
  const forbidden = edited ?? stored.cropCodes
  const listedCodes = [
    ...offeredCodes,
    ...stored.cropCodes.filter((code) => !offeredCodes.includes(code)),
  ]
  const next = withForbiddenCrops(rules, fieldIds, forbidden)
  const { usable, total } = fieldsRotationCount(
    fields,
    base.resolve(next),
    base.rotations,
    base.excludedCodes,
  )
  const name = base.target ?? targetName(fields)

  return (
    <RestrictionDialog
      {...base}
      next={next}
      title={`Udeluk afgrøder på ${name}`}
      description={`Fjern fluebenet ved de afgrøder, der ikke må dyrkes. Optimeringen giver så kun ${fieldsWord(fields)} sædskifter uden dem.${
        ruledOut.length > 0
          ? ' Afgrøder, som reglen for små marker udelukker, er grå.'
          : ''
      }`}
      mixedNote={
        stored.mixed
          ? 'Markerne har ikke de samme afgrøder udelukket. Alle er taget med her, og Gem giver markerne de samme.'
          : null
      }
      status={
        <span>
          <span className="font-semibold text-foreground tabular-nums">
            {usable} af {total}
          </span>{' '}
          sædskifter kan bruges på {fieldsWord(fields)}.
        </span>
      }
      clearLabel="Tillad alle afgrøder"
      onClear={forbidden.length > 0 ? () => setEdited([]) : null}
      onSave={() => onApply(forbidden)}
    >
      <div className="max-h-[50vh] overflow-y-auto rounded-md border p-2">
        <CropGroupChecklist
          label={`Afgrøder, der må dyrkes på ${name}`}
          items={listedCodes.map((code) => ({
            key: String(code),
            code,
            name: cropNameByCode(code, crops),
          }))}
          selected={listedCodes
            .filter(
              (code) => !forbidden.includes(code) && !ruledOut.includes(code),
            )
            .map(String)}
          disabled={ruledOut.map(String)}
          onChange={(selected) =>
            setEdited(
              listedCodes.filter(
                (code) =>
                  !selected.includes(String(code)) &&
                  (!ruledOut.includes(code) || forbidden.includes(code)),
              ),
            )
          }
        />
      </div>
    </RestrictionDialog>
  )
}

export const AllowedRotationsDialog = ({
  options,
  onApply,
  ...base
}: RestrictionDialogProps<string[]> & { options: RotationOption[] }) => {
  const { fields, rules } = base
  const fieldIds = fields.map((field) => field.id)
  const stored = sharedAllowedRotations(fieldIds, rules)
  const limit = base.general?.allowedRotationVariants ?? null
  const permitted = options
    .map((option) => option.rotationVariant)
    .filter((variant) => !limit || limit.includes(variant))
  const [edited, setEdited] = useState<string[] | null>(null)
  const [query, setQuery] = useState('')
  const allowed =
    edited ??
    (limit && stored.rotationVariants.length === 0
      ? permitted
      : stored.rotationVariants.filter((variant) =>
          permitted.includes(variant),
        ))
  const own = limit && allowed.length === permitted.length ? [] : allowed
  const name = base.target ?? targetName(fields)
  const needle = query.trim().toLocaleLowerCase('da')
  const shown = options.filter((option) =>
    [
      rotationLabel(option.rotationVariant, option.name ?? null),
      ...option.cropSequence,
    ].some((text) => text.toLocaleLowerCase('da').includes(needle)),
  )

  return (
    <RestrictionDialog
      {...base}
      next={withAllowedRotations(rules, fieldIds, own)}
      nothingAllowed={limit !== null && allowed.length === 0}
      title={`Tilladte sædskifter på ${name}`}
      description={`Sæt flueben ved de sædskifter, ${fieldsWord(fields)} må få. Optimeringen vælger så kun mellem dem. ${
        limit
          ? 'Sædskifter, som reglen for små marker ikke tillader, er grå.'
          : `Uden flueben må ${fieldsWord(fields)} få alle simuleringens sædskifter.`
      }`}
      mixedNote={
        stored.mixed
          ? 'Markerne har ikke de samme tilladte sædskifter. Alle er taget med her, og Gem giver markerne de samme.'
          : null
      }
      status={
        <span>
          <span className="font-semibold text-foreground tabular-nums">
            {limit || own.length > 0
              ? `${allowed.length} af ${options.length}`
              : `Alle ${options.length}`}
          </span>{' '}
          sædskifter er tilladt.
        </span>
      }
      clearLabel="Tillad alle sædskifter"
      onClear={own.length > 0 ? () => setEdited(limit ? permitted : []) : null}
      onSave={() => onApply(own)}
    >
      <div className="space-y-2">
        <FarmSearchInput
          value={query}
          onChange={setQuery}
          placeholder="Søg på nummer, navn eller afgrøde"
          label="Søg i sædskifter"
        />
        <ul
          aria-label="Sædskifter"
          className="max-h-[45vh] divide-y overflow-y-auto rounded-md border"
        >
          {shown.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              Ingen sædskifter matcher søgningen.
            </li>
          ) : (
            shown.map((option) => (
              <RotationCheckboxRow
                key={option.rotationVariant}
                rotation={option}
                checked={allowed.includes(option.rotationVariant)}
                disabled={!permitted.includes(option.rotationVariant)}
                onChange={() =>
                  setEdited(toggleValue(allowed, option.rotationVariant))
                }
              />
            ))
          )}
        </ul>
      </div>
    </RestrictionDialog>
  )
}

type RestrictionKind = 'crops' | 'rotations'

const RESTRICTION_KINDS: RestrictionKind[] = ['crops', 'rotations']
const RESTRICTION_KIND_LABELS: Record<RestrictionKind, string> = {
  crops: 'Udelukkede afgrøder',
  rotations: 'Tilladte sædskifter',
}
const ACTION_CLASS = 'h-6 gap-1 px-1.5 text-xs'

export const SmallFieldExemptionButton = ({
  field,
  exempt,
  loading = false,
  className,
  onToggle,
}: {
  field: FieldRecord
  exempt: boolean
  loading?: boolean
  className?: string
  onToggle: (exempt: boolean) => void
}) => (
  <Button
    type="button"
    variant="ghost"
    size="xs"
    className={cn(ACTION_CLASS, 'shrink-0 font-semibold', className)}
    loading={loading}
    aria-label={
      exempt
        ? `Medtag ${fieldDisplayName(field)} i reglen for små marker`
        : `Undlad reglen for små marker på ${fieldDisplayName(field)}`
    }
    onClick={() => onToggle(!exempt)}
  >
    {exempt ? 'Medtag' : 'Undlad'}
  </Button>
)

export const RestrictionActions = ({
  target,
  kinds,
  editDisabled,
  removeLabel,
  onEdit,
  onRemove,
}: {
  target: string
  kinds: Record<RestrictionKind, boolean>
  editDisabled: boolean
  removeLabel: string
  onEdit: (kind: RestrictionKind) => void
  onRemove: () => void
}) => {
  const editable = RESTRICTION_KINDS.filter((kind) => kinds[kind])
  const editButton = (kind?: RestrictionKind) => (
    <Button
      key={kind}
      variant="ghost"
      size="xs"
      className={ACTION_CLASS}
      disabled={editDisabled}
      aria-label={`Rediger ${kind ? RESTRICTION_KIND_LABELS[kind].toLowerCase() : 'begrænsningerne'} på ${target}`}
      onClick={kind ? () => onEdit(kind) : undefined}
    >
      <Pencil className="size-3" aria-hidden="true" />
      Rediger
      {kind ? null : <ChevronDown className="size-3" aria-hidden="true" />}
    </Button>
  )
  return (
    <div className="-mr-1.5 flex shrink-0 items-center">
      {editable.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={editDisabled}>
            {editButton()}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {editable.map((kind) => (
              <DropdownMenuItem key={kind} onSelect={() => onEdit(kind)}>
                {RESTRICTION_KIND_LABELS[kind]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        editable.map((kind) => editButton(kind))
      )}
      <Button
        variant="ghost"
        size="xs"
        className={`${ACTION_CLASS} text-muted-foreground hover:text-destructive`}
        aria-label={removeLabel}
        onClick={onRemove}
      >
        <Trash2 className="size-3" aria-hidden="true" />
        Fjern
      </Button>
    </div>
  )
}
