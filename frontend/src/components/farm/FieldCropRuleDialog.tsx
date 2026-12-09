import { AlertTriangle } from 'lucide-react'
import { useState } from 'react'

import { ApiError } from '@/api/client'
import type { FieldRecord } from '@/api/types'
import { CropGroupChecklist } from '@/components/farm/CropGroupChecklist'
import type { FieldCropRulesState } from '@/components/farm/field-crop-rules-state'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { FieldError } from '@/components/ui/field-error'
import { LoadError } from '@/components/ui/load-error'
import { cropLabel } from '@/lib/crop-label'
import { fieldDisplayName, isFieldLocked } from '@/lib/field-domain'
import { cn } from '@/lib/utils'

const SAVE_FAILED_MESSAGE = 'Kunne ikke gemme afgrøderne for marken.'

type FieldCropRuleDialogProps = {
  field: FieldRecord
  cropRules: FieldCropRulesState
  onClose: () => void
}

export const FieldCropRuleDialog = ({
  field,
  cropRules,
  onClose,
}: FieldCropRuleDialogProps) => {
  const savedCodes = (cropRules.forbiddenCropsByField[field.id] ?? []).map(
    (crop) => crop.code,
  )
  const [editedCodes, setEditedCodes] = useState<number[] | null>(null)
  const forbiddenCodes = editedCodes ?? savedCodes
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = fieldDisplayName(field)
  const listedCodes = [
    ...cropRules.offeredCodes,
    ...savedCodes.filter((code) => !cropRules.offeredCodes.includes(code)),
  ]
  const { usable, total } = cropRules.countFor(field, forbiddenCodes)
  const ready = !cropRules.isLoading && !cropRules.error
  const blocked = ready && total > 0 && usable === 0
  const hasRule = field.id in cropRules.rules
  const changed =
    forbiddenCodes.length !== savedCodes.length ||
    forbiddenCodes.some((code) => !savedCodes.includes(code)) ||
    (hasRule && editedCodes?.length === 0)
  const lockedConflicts = isFieldLocked(field)
    ? [
        ...new Set(
          field.cropRotation
            .filter((year) => forbiddenCodes.includes(year.cropCode))
            .map((year) => cropLabel(year.cropCode, year.cropName)),
        ),
      ]
    : []

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      await cropRules.save(field.id, forbiddenCodes)
      onClose()
    } catch (caught) {
      setError(
        caught instanceof ApiError &&
          (caught.status === 409 || caught.status === 422)
          ? caught.message
          : SAVE_FAILED_MESSAGE,
      )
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
          <DialogTitle>Udeluk afgrøder på {name}</DialogTitle>
          <DialogDescription>
            Fjern fluebenet ved de afgrøder, der ikke må dyrkes på marken.
            Optimeringen giver så kun marken sædskifter uden dem.
          </DialogDescription>
        </DialogHeader>
        {cropRules.error ? (
          <LoadError
            message="Kunne ikke hente simuleringens sædskifter."
            onRetry={cropRules.retry}
          />
        ) : cropRules.isLoading ? (
          <p className="text-sm text-muted-foreground">Henter sædskifter...</p>
        ) : (
          <>
            <div className="max-h-[50vh] overflow-y-auto rounded-md border p-2">
              <CropGroupChecklist
                label={`Afgrøder, der må dyrkes på ${name}`}
                items={listedCodes.map((code) => ({
                  key: String(code),
                  code,
                  name: cropRules.cropOf(code).name,
                }))}
                selected={listedCodes
                  .filter((code) => !forbiddenCodes.includes(code))
                  .map(String)}
                onChange={(selected) =>
                  setEditedCodes(
                    listedCodes.filter(
                      (code) => !selected.includes(String(code)),
                    ),
                  )
                }
              />
            </div>
            <p
              role="status"
              className={cn(
                'flex items-start gap-1.5 text-sm',
                blocked ? 'text-warning-strong' : 'text-muted-foreground',
              )}
            >
              {blocked ? (
                <>
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  Ingen af simuleringens {total} sædskifter kan bruges på marken
                  uden disse afgrøder. Sæt flueben ved flere afgrøder, så marken
                  kan få et sædskifte.
                </>
              ) : (
                <span>
                  <span className="font-semibold text-foreground tabular-nums">
                    {usable} af {total}
                  </span>{' '}
                  sædskifter kan bruges på marken.
                </span>
              )}
            </p>
            {lockedConflicts.length > 0 ? (
              <p className="flex items-start gap-1.5 text-sm text-warning-strong">
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                Marken er låst til et sædskifte med {lockedConflicts.join(', ')}
                . Lås marken op, før du kører Optimér.
              </p>
            ) : null}
          </>
        )}
        <FieldError id="field-crop-rule-error" message={error} />
        <DialogFooter>
          {ready &&
          (forbiddenCodes.length > 0 || (hasRule && editedCodes === null)) ? (
            <Button
              variant="ghost"
              className="sm:mr-auto"
              disabled={saving}
              onClick={() => setEditedCodes([])}
            >
              Tillad alle afgrøder
            </Button>
          ) : null}
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Annuller
          </Button>
          <Button
            loading={saving}
            disabled={!ready || !changed || blocked}
            onClick={() => void save()}
          >
            Gem
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
