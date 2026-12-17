import { Lock } from 'lucide-react'
import { Marker } from 'react-map-gl/maplibre'

import type { FieldRecord } from '@/api/types'
import { fieldDisplayName } from '@/lib/field-domain'
import { fieldLabelPoint } from '@/lib/geo'

export const LockedFieldMarker = ({ field }: { field: FieldRecord }) => {
  const point = fieldLabelPoint(field)
  if (point === null) return null
  return (
    <Marker
      longitude={point[0]}
      latitude={point[1]}
      anchor="center"
      style={{ pointerEvents: 'none' }}
    >
      <span
        role="img"
        aria-label={`Låst mark ${fieldDisplayName(field)}`}
        className="flex h-7 w-7 items-center justify-center rounded-full border border-locked/50 bg-white/95 shadow-md"
      >
        <Lock
          className="h-4 w-4 text-locked"
          strokeWidth={2.5}
          aria-hidden="true"
        />
      </span>
    </Marker>
  )
}
