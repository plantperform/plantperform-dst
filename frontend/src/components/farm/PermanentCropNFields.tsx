import type { PermanentCropOption } from '@/api/types'
import { FieldError } from '@/components/ui/field-error'
import { GlossaryInfo } from '@/components/GlossaryInfo'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cropLabel } from '@/lib/crop-label'
import { formatNumber, formatWholeNumber } from '@/lib/field-domain'
import {
  permanentCropNDraftFor,
  withPermanentCropNDraft,
  type PermanentCropNDraft,
} from '@/lib/simulation-form'

const normRange = ({ normMinKgNHa, normMaxKgNHa }: PermanentCropOption) =>
  normMinKgNHa === normMaxKgNHa
    ? formatWholeNumber(normMinKgNHa)
    : `${formatWholeNumber(normMinKgNHa)}–${formatWholeNumber(normMaxKgNHa)}`

const ROW_GRID =
  'grid gap-x-3 gap-y-1.5 @lg:grid-cols-[minmax(0,1fr)_5.5rem_6rem_minmax(0,1.4fr)] @lg:items-center'

// What the amount does not change: the yield of a crop with a udbyttenorm,
// and the economics of a crop without any.
const cropNote = (crop: PermanentCropOption): string | null => {
  if (crop.yieldNorm !== null) {
    const unit = crop.yieldUnit ? ` ${crop.yieldUnit}` : ''
    return `Udbyttenormen er ${formatNumber(crop.yieldNorm)}${unit} og påvirkes ikke af ændringen.`
  }
  if (!crop.hasEconomics) {
    return 'Afgrøden indgår ikke i økonomien, så ændringen påvirker kun udvaskningen og gødningsregnskabet.'
  }
  return null
}

type PermanentCropRowProps = {
  crop: PermanentCropOption
  draft: PermanentCropNDraft
  onChange: (draft: PermanentCropNDraft) => void
}

const PermanentCropRow = ({ crop, draft, onChange }: PermanentCropRowProps) => {
  const label = cropLabel(crop.cropCode, crop.name)
  const note = cropNote(crop)
  return (
    <li className={`${ROW_GRID} border-t py-2 text-sm`}>
      <span className="min-w-0 font-medium break-words">{label}</span>
      <span className="text-xs text-muted-foreground tabular-nums @lg:text-sm">
        <span className="@lg:hidden">Norm </span>
        {normRange(crop)}
        <span className="@lg:hidden"> kg N/ha</span>
      </span>
      <Input
        type="number"
        min="0"
        max={crop.maxKgNHa}
        inputMode="decimal"
        placeholder={normRange(crop)}
        aria-label={`Kg N/ha til ${label}`}
        className="h-8 w-24"
        value={draft.kgNHa}
        onChange={(event) => onChange({ ...draft, kgNHa: event.target.value })}
      />
      {note ? (
        <span className="text-xs text-muted-foreground">{note}</span>
      ) : (
        <span />
      )}
    </li>
  )
}

type PermanentCropNFieldsProps = {
  crops: PermanentCropOption[]
  loading: boolean
  loadFailed: boolean
  enabled: boolean
  drafts: PermanentCropNDraft[]
  error?: string
  onEnabledChange: (enabled: boolean) => void
  onDraftsChange: (drafts: PermanentCropNDraft[]) => void
}

export const PermanentCropNFields = ({
  crops,
  loading,
  loadFailed,
  enabled,
  drafts,
  error,
  onEnabledChange,
  onDraftsChange,
}: PermanentCropNFieldsProps) => (
  <div className="@container space-y-2">
    <div className="flex items-center gap-1">
      <Label>Permanente afgrøder</Label>
      <GlossaryInfo term="permanentCropN" />
    </div>
    <label className="flex items-start gap-3 rounded-md border bg-background p-3 text-sm">
      <input
        type="checkbox"
        className="mt-1"
        checked={enabled}
        onChange={(event) => onEnabledChange(event.target.checked)}
      />
      <span>
        <span className="font-medium">
          Rediger N-normer for permanente afgrøder
        </span>
        <span className="block text-xs text-muted-foreground">
          Marker låst til en permanent afgrøde og Permanent græs, meget lavt
          udbytte i de valgte sædskifter gødes ellers med normen. Mængden
          tæller med i gødningsregnskabet som al anden tildeling.
        </span>
      </span>
    </label>

    {enabled ? (
      <div className="space-y-2">
        {loading ? (
          <p className="text-xs text-muted-foreground">Henter afgrøder...</p>
        ) : loadFailed ? (
          <p className="text-xs text-warning-strong">
            Kunne ikke hente afgrøderne. Prøv igen senere.
          </p>
        ) : crops.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Bedriften har ingen marker låst til en permanent afgrøde, og de
            valgte sædskifter har ikke Permanent græs, meget lavt udbytte.
          </p>
        ) : (
          <>
            <div
              className={`${ROW_GRID} hidden text-xs text-muted-foreground @lg:grid`}
            >
              <span>Afgrøde</span>
              <span>Norm (kg N/ha)</span>
              <span>Kg N/ha</span>
              <span />
            </div>
            <ul>
              {crops.map((crop) => (
                <PermanentCropRow
                  key={crop.cropCode}
                  crop={crop}
                  draft={permanentCropNDraftFor(drafts, crop)}
                  onChange={(draft) =>
                    onDraftsChange(withPermanentCropNDraft(drafts, draft))
                  }
                />
              ))}
            </ul>
            <FieldError id="scenario-permanent-n-error" message={error} />
          </>
        )}
      </div>
    ) : null}
  </div>
)
