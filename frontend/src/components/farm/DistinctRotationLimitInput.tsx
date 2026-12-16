import { useId } from 'react'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function DistinctRotationLimitInput({
  value,
  onChange,
}: {
  value: number | null
  onChange: (value: number | null) => void
}) {
  const id = useId()
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Maks. antal forskellige sædskifter</Label>
      <Input
        id={id}
        aria-describedby={`${id}-hint`}
        className="max-w-40"
        type="number"
        min="0"
        step="1"
        placeholder="Ingen grænse"
        value={value ?? ''}
        onChange={(event) =>
          onChange(event.target.value === '' ? null : event.target.valueAsNumber)
        }
      />
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        Gælder for hele bedriften, også låste marker. Samme sædskifte tæller
        kun én gang. Marker med samme hovedafgrøde hvert år tæller ikke med.
      </p>
    </div>
  )
}
