import type { FeatureCollection } from 'geojson'
import { useRef, useState } from 'react'
import MapView, {
  Layer,
  NavigationControl,
  Source,
  type MapLayerMouseEvent,
} from 'react-map-gl/maplibre'

import type { FieldRecord } from '@/api/types'
import { loadMaplibre, MAP_STYLE_URL } from '@/components/farm/maplibre'
import { BRAND_COLORS, UI_COLORS } from '@/lib/brand-colors'
import { fieldDisplayName, formatNumber } from '@/lib/field-domain'
import { getFieldsBounds } from '@/lib/geo'
import { cn } from '@/lib/utils'

export type FieldRestrictionState = 'selected' | 'restricted' | 'free' | 'fixed'

const FIELD_RESTRICTION_COLORS: Record<FieldRestrictionState, string> = {
  selected: BRAND_COLORS.waterTertiary,
  restricted: BRAND_COLORS.sun,
  free: BRAND_COLORS.forest,
  fixed: UI_COLORS.slate,
}

const LEGEND: { state: FieldRestrictionState; label: string }[] = [
  { state: 'selected', label: 'Valgt' },
  { state: 'restricted', label: 'Har begrænsninger' },
  { state: 'free', label: 'Uden begrænsninger' },
  { state: 'fixed', label: 'Kan ikke vælges' },
]

const WIDE_LAYOUT = '(min-width: 64rem)'
const PANEL_PADDING = { top: 24, right: 376, bottom: 88, left: 320 }

const fitPadding = () =>
  window.matchMedia(WIDE_LAYOUT).matches ? PANEL_PADDING : 24

export const RestrictionSwatch = ({
  state,
}: {
  state: FieldRestrictionState
}) => (
  <span
    aria-hidden="true"
    className="size-3 shrink-0 rounded-sm border border-black/10"
    style={{ backgroundColor: FIELD_RESTRICTION_COLORS[state] }}
  />
)

export const FieldRestrictionsLegend = ({
  showFixed,
  className,
}: {
  showFixed: boolean
  className?: string
}) => (
  <ul
    className={cn(
      'flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground',
      className,
    )}
  >
    {LEGEND.filter(({ state }) => showFixed || state !== 'fixed').map(
      ({ state, label }) => (
        <li key={state} className="flex items-center gap-1.5">
          <RestrictionSwatch state={state} />
          {label}
        </li>
      ),
    )}
  </ul>
)

type FieldRestrictionsMapProps = {
  fields: FieldRecord[]
  stateOf: (field: FieldRecord) => FieldRestrictionState
  onToggle: (fieldId: string) => void
}

const fieldIdOf = (event: MapLayerMouseEvent): string | null => {
  const id: unknown = event.features?.[0]?.properties?.id
  return typeof id === 'string' ? id : null
}

export const FieldRestrictionsMap = ({
  fields,
  stateOf,
  onToggle,
}: FieldRestrictionsMapProps) => {
  const [mapLib] = useState(loadMaplibre)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [bounds] = useState(() => getFieldsBounds(fields))
  const userMoved = useRef(false)
  const hovered = fields.find((field) => field.id === hoveredId)
  const data: FeatureCollection = {
    type: 'FeatureCollection',
    features: fields.flatMap((field) =>
      field.geometry
        ? [
            {
              type: 'Feature',
              geometry: field.geometry,
              properties: { id: field.id, state: stateOf(field) },
            },
          ]
        : [],
    ),
  }
  if (bounds === null) {
    return (
      <p className="flex size-full items-center justify-center p-4 text-center text-sm text-muted-foreground">
        Markerne har ingen omrids, der kan vises på kortet. Vælg dem i listen.
      </p>
    )
  }

  return (
    <div className="relative size-full">
      <MapView
        mapLib={mapLib}
        mapStyle={MAP_STYLE_URL}
        initialViewState={{
          bounds,
          fitBoundsOptions: { padding: fitPadding() },
        }}
        interactiveLayerIds={['field-restrictions-fill']}
        cursor={hoveredId ? 'pointer' : 'grab'}
        dragRotate={false}
        doubleClickZoom={false}
        onMouseMove={(event) => setHoveredId(fieldIdOf(event))}
        onMouseLeave={() => setHoveredId(null)}
        onMoveStart={(event) => {
          if (event.originalEvent) userMoved.current = true
        }}
        onResize={(event) => {
          if (!userMoved.current)
            event.target.fitBounds(bounds, {
              padding: fitPadding(),
              duration: 0,
            })
        }}
        onClick={(event) => {
          const id = fieldIdOf(event)
          if (id) onToggle(id)
        }}
        style={{ width: '100%', height: '100%' }}
      >
        <NavigationControl position="bottom-right" showCompass={false} />
        <Source id="field-restrictions" type="geojson" data={data}>
          <Layer
            id="field-restrictions-fill"
            type="fill"
            filter={['!=', ['get', 'state'], 'fixed']}
            paint={{
              'fill-color': [
                'match',
                ['get', 'state'],
                'selected',
                FIELD_RESTRICTION_COLORS.selected,
                'restricted',
                FIELD_RESTRICTION_COLORS.restricted,
                FIELD_RESTRICTION_COLORS.free,
              ],
              'fill-opacity': [
                'match',
                ['get', 'state'],
                'selected',
                0.6,
                'restricted',
                0.7,
                0.4,
              ],
            }}
          />
          <Layer
            id="field-restrictions-fixed"
            type="fill"
            filter={['==', ['get', 'state'], 'fixed']}
            paint={{
              'fill-color': FIELD_RESTRICTION_COLORS.fixed,
              'fill-opacity': 0.45,
            }}
          />
          <Layer
            id="field-restrictions-outline"
            type="line"
            paint={{
              'line-color': [
                'match',
                ['get', 'state'],
                'selected',
                BRAND_COLORS.water,
                UI_COLORS.forestDark,
              ],
              'line-width': ['match', ['get', 'state'], 'selected', 2.5, 1],
            }}
          />
        </Source>
      </MapView>
      {hovered ? (
        <p className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-md border bg-card/95 px-2 py-1 text-xs shadow-sm">
          <span className="font-semibold">{fieldDisplayName(hovered)}</span>{' '}
          <span className="text-muted-foreground">
            {formatNumber(hovered.areaHa)} ha
          </span>
        </p>
      ) : null}
    </div>
  )
}
