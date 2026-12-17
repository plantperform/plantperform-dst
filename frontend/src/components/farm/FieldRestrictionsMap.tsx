import type { FeatureCollection } from 'geojson'
import { Lock } from 'lucide-react'
import { useRef, useState } from 'react'
import MapView, {
  Layer,
  NavigationControl,
  Popup,
  Source,
  type MapLayerMouseEvent,
} from 'react-map-gl/maplibre'

import type { FieldRecord } from '@/api/types'
import { FieldTooltip, type HoveredField } from '@/components/farm/FieldTooltip'
import { LockedFieldMarker } from '@/components/farm/LockedFieldMarker'
import { loadMaplibre, MAP_STYLE_URL } from '@/components/farm/maplibre'
import { BRAND_COLORS, UI_COLORS } from '@/lib/brand-colors'
import { fieldDisplayName, isFieldLocked } from '@/lib/field-domain'
import { fieldsToFeatureCollection, getFieldsBounds } from '@/lib/geo'
import { buildFillColor, COLOR_SPECS, legendEntries } from '@/lib/map-coloring'
import { cn } from '@/lib/utils'

export type FieldRestrictionState = 'selected' | 'restricted' | 'free' | 'fixed'

const FIELD_RESTRICTION_COLORS: Record<FieldRestrictionState, string> = {
  selected: BRAND_COLORS.waterTertiary,
  restricted: BRAND_COLORS.sun,
  free: BRAND_COLORS.forest,
  fixed: UI_COLORS.slate,
}

const SELECTED_EDGE = BRAND_COLORS.water
const RESTRICTED_EDGE = BRAND_COLORS.sun

const LEGEND: { state: FieldRestrictionState; label: string }[] = [
  { state: 'selected', label: 'Valgt' },
  { state: 'restricted', label: 'Har begrænsninger' },
  { state: 'free', label: 'Uden begrænsninger' },
  { state: 'fixed', label: 'Kan ikke vælges' },
]

const FIELD_DATA_COLORS = [
  'retention',
  'soilTypeNumber',
  'nLoadLimitKgNHa',
  'quotaEligible',
  'inTakeoutPlan',
] as const

export type FieldRestrictionsColor = 'none' | (typeof FIELD_DATA_COLORS)[number]

const colorSpecOf = (colorBy: FieldRestrictionsColor) =>
  colorBy === 'none' ? null : COLOR_SPECS[colorBy]

const WIDE_LAYOUT = '(min-width: 64rem)'
const PANEL_PADDING = { top: 24, right: 376, bottom: 88, left: 320 }

const fitPadding = () =>
  window.matchMedia(WIDE_LAYOUT).matches ? PANEL_PADDING : 24

const Swatch = ({ color, edge = false }: { color: string; edge?: boolean }) => (
  <span
    aria-hidden="true"
    className={cn(
      'size-3 shrink-0 rounded-sm',
      edge ? 'border-2' : 'border border-black/10',
    )}
    style={edge ? { borderColor: color } : { backgroundColor: color }}
  />
)

export const RestrictionSwatch = ({
  state,
}: {
  state: FieldRestrictionState
}) => <Swatch color={FIELD_RESTRICTION_COLORS[state]} />

export const FieldRestrictionsLegend = ({
  colorBy,
  onColorByChange,
  showFixed,
  showLocked,
  className,
}: {
  colorBy: FieldRestrictionsColor
  onColorByChange: (colorBy: FieldRestrictionsColor) => void
  showFixed: boolean
  showLocked: boolean
  className?: string
}) => {
  const spec = colorSpecOf(colorBy)
  const states = LEGEND.filter(
    ({ state }) =>
      (showFixed || state !== 'fixed') && (spec === null || state !== 'free'),
  )
  return (
    <div className={cn('space-y-2 text-xs text-muted-foreground', className)}>
      <label className="flex items-center gap-2">
        Farvelæg
        <select
          className="h-7 min-w-0 flex-1 rounded-md border bg-card px-1.5 text-xs text-foreground"
          value={colorBy}
          onChange={(event) =>
            onColorByChange(event.target.value as FieldRestrictionsColor)
          }
        >
          <option value="none">Begrænsninger</option>
          {FIELD_DATA_COLORS.map((key) => (
            <option key={key} value={key}>
              {COLOR_SPECS[key].label}
            </option>
          ))}
        </select>
      </label>
      {spec ? (
        <ul
          aria-label={spec.label}
          className="flex max-h-24 flex-wrap gap-x-3 gap-y-1 overflow-y-auto"
        >
          {legendEntries(spec).map(({ color, label }) => (
            <li key={label} className="flex items-center gap-1.5">
              <Swatch color={color} />
              {label}
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {states.map(({ state, label }) => {
          const edge = !spec
            ? null
            : state === 'selected'
              ? SELECTED_EDGE
              : state === 'restricted'
                ? RESTRICTED_EDGE
                : null
          return (
            <li key={state} className="flex items-center gap-1.5">
              {edge ? (
                <Swatch color={edge} edge />
              ) : (
                <RestrictionSwatch state={state} />
              )}
              {label}
            </li>
          )
        })}
        {showLocked ? (
          <li className="flex items-center gap-1.5">
            <Lock className="size-3 text-locked" aria-hidden="true" />
            Låst
          </li>
        ) : null}
      </ul>
    </div>
  )
}

type FieldRestrictionsMapProps = {
  fields: FieldRecord[]
  colorBy: FieldRestrictionsColor
  stateOf: (field: FieldRecord) => FieldRestrictionState
  describeField: (field: FieldRecord) => string[]
  onToggle: (fieldId: string) => void
}

const fieldIdOf = (event: MapLayerMouseEvent): string | null => {
  const id: unknown = event.features?.[0]?.properties?.fieldId
  return typeof id === 'string' ? id : null
}

const hoveredFieldOf = (
  event: MapLayerMouseEvent,
  fields: FieldRecord[],
): HoveredField | null => {
  const field = fields.find(({ id }) => id === fieldIdOf(event))
  return field
    ? {
        longitude: event.lngLat.lng,
        latitude: event.lngLat.lat,
        primary: fieldDisplayName(field),
        fieldId: field.id,
        properties: event.features?.[0]?.properties ?? {},
        registry: false,
        hasRotation: false,
        yearCrop: null,
        yearNLoadKgHa: null,
        yearQuotaStatus: null,
      }
    : null
}

export const FieldRestrictionsMap = ({
  fields,
  colorBy,
  stateOf,
  describeField,
  onToggle,
}: FieldRestrictionsMapProps) => {
  const [mapLib] = useState(loadMaplibre)
  const [hovered, setHovered] = useState<HoveredField | null>(null)
  const [bounds] = useState(() => getFieldsBounds(fields))
  const userMoved = useRef(false)
  const hoveredField = fields.find((field) => field.id === hovered?.fieldId)
  const spec = colorSpecOf(colorBy)
  const stateById = new Map(fields.map((field) => [field.id, stateOf(field)]))
  const fieldData = fieldsToFeatureCollection(fields, false)
  const data: FeatureCollection = {
    type: 'FeatureCollection',
    features: fieldData.features.map((feature) => ({
      ...feature,
      properties: {
        ...feature.properties,
        state: stateById.get(feature.properties?.fieldId),
      },
    })),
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
        interactiveLayerIds={[
          'field-restrictions-fill',
          'field-restrictions-fixed',
        ]}
        cursor={
          hoveredField && stateById.get(hoveredField.id) !== 'fixed'
            ? 'pointer'
            : 'grab'
        }
        dragRotate={false}
        doubleClickZoom={false}
        onMouseMove={(event) => setHovered(hoveredFieldOf(event, fields))}
        onMouseLeave={() => setHovered(null)}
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
              'fill-color': spec
                ? buildFillColor(spec)
                : [
                    'match',
                    ['get', 'state'],
                    'selected',
                    FIELD_RESTRICTION_COLORS.selected,
                    'restricted',
                    FIELD_RESTRICTION_COLORS.restricted,
                    FIELD_RESTRICTION_COLORS.free,
                  ],
              'fill-opacity': spec
                ? 0.7
                : [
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
                SELECTED_EDGE,
                UI_COLORS.forestDark,
              ],
              'line-width': ['match', ['get', 'state'], 'selected', 2.5, 1],
            }}
          />
          <Layer
            id="field-restrictions-restricted-casing"
            type="line"
            filter={['==', ['get', 'state'], 'restricted']}
            layout={{ visibility: spec ? 'visible' : 'none' }}
            paint={{ 'line-color': UI_COLORS.forestDark, 'line-width': 4.5 }}
          />
          <Layer
            id="field-restrictions-restricted-edge"
            type="line"
            filter={['==', ['get', 'state'], 'restricted']}
            layout={{ visibility: spec ? 'visible' : 'none' }}
            paint={{ 'line-color': RESTRICTED_EDGE, 'line-width': 2.5 }}
          />
        </Source>
        {fields.filter(isFieldLocked).map((field) => (
          <LockedFieldMarker key={field.id} field={field} />
        ))}
        {hovered && hoveredField ? (
          <Popup
            longitude={hovered.longitude}
            latitude={hovered.latitude}
            closeButton={false}
            closeOnClick={false}
            anchor="top"
            offset={8}
            maxWidth="none"
            className="field-tooltip"
          >
            <FieldTooltip
              hovered={hovered}
              field={hoveredField}
              rotationName={null}
              colorBy={colorBy}
              rotationSpec={null}
              rotationCropSequence={null}
              isSimulationView={false}
              selectedCalendarYear={null}
              yearValuesLoading={false}
              compact
            />
            <ul className="max-w-72 space-y-0.5 border-t px-3 py-2 text-xs">
              {describeField(hoveredField).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Popup>
        ) : null}
      </MapView>
    </div>
  )
}
