import { Fragment, type ReactNode } from 'react'

import type { FieldRecord } from '@/api/types'
import {
  EXCLUDED_FROM_CALCULATION,
  fieldFigure,
  formatNumber,
  formatQuotaAmount,
  formatWholeNumber,
  getFieldQuotaStatus,
  isFieldCalculated,
  QUOTA_STATUS_STYLES,
  type QuotaStatusLevel,
} from '@/lib/field-domain'
import {
  COLOR_SPECS,
  colorLegendLabel,
  describeSpecValue,
  excludedFromSpec,
  followsSelectedYear,
  soilTypeLabel,
  registryPropertyFor,
  specColorFor,
  toFiniteNumber,
  yearQuotaStatusLabel,
  type ColorAttribute,
  type ColorSpec,
} from '@/lib/map-coloring'
import { cn } from '@/lib/utils'

export type HoveredField = {
  longitude: number
  latitude: number
  primary: string
  fieldId: string | null
  properties: Record<string, unknown>
  registry: boolean
  hasRotation: boolean
  yearCrop: string | null
  yearNLoadKgHa: number | null
  yearQuotaStatus: number | null
}

type TooltipRow = {
  key: string
  label: string
  value: ReactNode
  level?: QuotaStatusLevel
}

const describeYearQuotaStatus = (status: number | null): string => {
  const label = yearQuotaStatusLabel(status)
  if (label === null) return ''
  return ` - ${label.charAt(0).toLowerCase()}${label.slice(1)}`
}

// Sædskifte has a block of its own in the tooltip, so no row.
const tooltipSpecFor = (attribute: ColorAttribute): ColorSpec | null =>
  attribute === 'none' ||
  attribute === 'catchment' ||
  attribute === 'rotation' ||
  attribute === 'yearCrop' ||
  attribute === 'yearNLoad'
    ? null
    : COLOR_SPECS[attribute]

const rawSpecValue = (spec: ColorSpec, hovered: HoveredField): unknown => {
  const property = hovered.registry ? registryPropertyFor(spec) : spec.property
  return property ? hovered.properties[property] : undefined
}

// As on the map, a field that is not kvotegivende has no value on a scheme
// that only covers the quota.
const excludedFromColour = (spec: ColorSpec, hovered: HoveredField) =>
  excludedFromSpec(spec, rawSpecValue(COLOR_SPECS.quotaEligible, hovered))

const colourRowKey = (colorBy: ColorAttribute, calendarYear: number | null) =>
  followsSelectedYear(colorBy, calendarYear)
    ? `${colorBy}-${calendarYear}`
    : colorBy

const buildRows = (
  hovered: HoveredField,
  field: FieldRecord | null,
  colorBy: ColorAttribute,
  isSimulationView: boolean,
  selectedCalendarYear: number | null,
): TooltipRow[] => {
  const rows: TooltipRow[] = []
  if (field) {
    const status = getFieldQuotaStatus(field, isSimulationView)
    const calculated = isFieldCalculated(field, isSimulationView)
    const note = (text: string | null | undefined) =>
      text ? (
        <span className="font-normal text-muted-foreground"> {text}</span>
      ) : null
    const nLoadNote =
      colorBy === 'nLoad' && selectedCalendarYear === null
        ? describeSpecValue(
            COLOR_SPECS.nLoad,
            rawSpecValue(COLOR_SPECS.nLoad, hovered),
          )
        : null
    rows.push({
      key: 'nLoad',
      label: 'Udledning',
      level: status.level,
      value:
        status.level === 'excluded' ? (
          EXCLUDED_FROM_CALCULATION
        ) : calculated ? (
          <>
            {formatQuotaAmount(status.nLoad, status.quotaKgn)}
            {note(nLoadNote)}
          </>
        ) : (
          'ikke beregnet'
        ),
    })
    if (isSimulationView) {
      const db2Figure = fieldFigure(field, 'db2')
      rows.push({
        key: 'db2',
        label: 'DB2',
        value: calculated ? (
          <>
            {db2Figure.value}
            {note(db2Figure.total)}
          </>
        ) : (
          '-'
        ),
      })
    }
  } else {
    const limit = toFiniteNumber(hovered.properties.udledningsgraense_kgn_ha)
    rows.push({
      key: 'nLoadLimitKgNHa',
      label: 'Udledningsgrænse',
      value: excludedFromColour(COLOR_SPECS.nLoadLimitKgNHa, hovered)
        ? EXCLUDED_FROM_CALCULATION
        : limit === null
          ? 'ukendt'
          : `${formatNumber(limit)} kg N/ha`,
    })
  }
  const retention = field
    ? field.retention
    : toFiniteNumber(hovered.properties.retention)
  rows.push({
    key: 'retention',
    label: 'Retention',
    value: retention === null ? 'ukendt' : `${formatWholeNumber(retention)} %`,
  })
  const soilTypeNumber = field
    ? field.soilTypeNumber
    : toFiniteNumber(hovered.properties.jbnr)
  const soil = soilTypeNumber === null ? null : soilTypeLabel(soilTypeNumber)
  rows.push({
    key: 'soilTypeNumber',
    label: 'JB nr.',
    value:
      soilTypeNumber === null ? (
        'ukendt'
      ) : (
        <>
          JB {soilTypeNumber}
          {soil ? (
            <span className="font-normal text-muted-foreground"> {soil}</span>
          ) : null}
        </>
      ),
  })
  const extraSpec = tooltipSpecFor(colorBy)
  const colourKey = colourRowKey(colorBy, selectedCalendarYear)
  if (extraSpec && !rows.some((row) => row.key === colourKey)) {
    rows.push({
      key: colourKey,
      label: colorLegendLabel(extraSpec, colorBy, selectedCalendarYear),
      value: excludedFromColour(extraSpec, hovered)
        ? EXCLUDED_FROM_CALCULATION
        : (describeSpecValue(extraSpec, rawSpecValue(extraSpec, hovered)) ??
          'ingen værdi'),
    })
  }
  return rows
}

type FieldTooltipProps = {
  hovered: HoveredField
  field: FieldRecord | null
  rotationName: string | null
  catchmentLabel?: (catchmentId: number | null) => string
  colorBy: ColorAttribute
  // The scheme of the Sædskifte colouring, which depends on the farm's fields.
  rotationSpec: ColorSpec | null
  // The crops of the hovered field's sædskifte, shown with the Sædskifte colouring.
  rotationCropSequence: string[] | null
  isSimulationView: boolean
  selectedCalendarYear: number | null
  yearValuesLoading: boolean
  compact?: boolean
}

const COMPACT_ROWS = ['retention', 'soilTypeNumber']

export const FieldTooltip = ({
  hovered,
  field,
  rotationName,
  catchmentLabel,
  colorBy,
  rotationSpec,
  rotationCropSequence,
  isSimulationView,
  selectedCalendarYear,
  yearValuesLoading,
  compact = false,
}: FieldTooltipProps) => {
  const areaHa = field
    ? field.areaHa
    : toFiniteNumber(hovered.properties.area_ha)
  const catchmentId = field
    ? field.catchmentId
    : toFiniteNumber(hovered.properties.kystvand_id)
  const colourKey = colourRowKey(colorBy, selectedCalendarYear)
  const rows = buildRows(
    hovered,
    field,
    colorBy,
    isSimulationView,
    selectedCalendarYear,
  ).filter(
    (row) =>
      !compact || row.key === colourKey || COMPACT_ROWS.includes(row.key),
  )
  const rotationRaw =
    colorBy === 'rotation' && rotationSpec && field
      ? rawSpecValue(rotationSpec, hovered)
      : undefined
  const rotationBlock =
    rotationSpec && rotationRaw !== undefined
      ? {
          color:
            specColorFor(rotationSpec, rotationRaw) ??
            rotationSpec.fallbackColor,
          label: describeSpecValue(rotationSpec, rotationRaw) ?? 'ingen værdi',
        }
      : null

  return (
    <div className="min-w-60 text-xs whitespace-nowrap">
      <div className="px-3 pt-2.5 pb-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="truncate text-sm font-semibold">
            {hovered.primary}
          </span>
          {areaHa !== null ? (
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {formatNumber(areaHa)} ha
            </span>
          ) : null}
        </div>
        {catchmentLabel ? (
          <div className="truncate text-muted-foreground">
            {catchmentLabel(catchmentId)}
          </div>
        ) : null}
        {rotationName ? (
          <div className="truncate text-muted-foreground">
            Sædskifte: {rotationName}
          </div>
        ) : null}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t px-3 py-2">
        {rows.map((row) => {
          const highlighted = row.key === colourKey
          const spec = highlighted ? tooltipSpecFor(colorBy) : null
          const swatch = spec
            ? excludedFromColour(spec, hovered)
              ? spec.fallbackColor
              : specColorFor(spec, rawSpecValue(spec, hovered))
            : null
          return (
            <Fragment key={row.key}>
              <dt
                className={cn(
                  'text-muted-foreground',
                  highlighted && 'font-semibold text-primary',
                )}
              >
                {row.label}
              </dt>
              <dd
                className={cn(
                  'flex items-center justify-end gap-1.5 text-right font-medium tabular-nums',
                  row.level && QUOTA_STATUS_STYLES[row.level].text,
                )}
              >
                {swatch ? (
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-sm"
                    style={{ backgroundColor: swatch }}
                  />
                ) : null}
                {row.level ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      QUOTA_STATUS_STYLES[row.level].dot,
                    )}
                  />
                ) : null}
                <span>{row.value}</span>
              </dd>
            </Fragment>
          )
        })}
      </dl>
      {rotationBlock ? (
        <div className="max-w-72 border-t px-3 py-2 whitespace-normal">
          <div className="flex items-center gap-1.5 font-semibold text-primary">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-sm"
              style={{ backgroundColor: rotationBlock.color }}
            />
            {rotationBlock.label}
          </div>
          {rotationCropSequence ? (
            <div className="mt-1 text-muted-foreground">
              {rotationCropSequence.map((crop, index) => (
                <Fragment key={index}>
                  {index > 0 ? ' → ' : null}
                  <span className="whitespace-nowrap">
                    {index + 1}. {crop}
                  </span>
                </Fragment>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {selectedCalendarYear !== null ? (
        <div className="border-t px-3 py-2">
          <div className="font-medium">
            {selectedCalendarYear}:{' '}
            {hovered.yearCrop ?? 'ingen afgrøde for året'}
          </div>
          <div className="text-muted-foreground">
            {field && !field.quotaEligible
              ? `Udledning: ${EXCLUDED_FROM_CALCULATION.toLowerCase()}`
              : hovered.yearNLoadKgHa !== null
                ? `Udledning ${formatNumber(hovered.yearNLoadKgHa)} kg N/ha${describeYearQuotaStatus(hovered.yearQuotaStatus)}`
                : yearValuesLoading
                  ? 'Henter udledning for året...'
                  : hovered.hasRotation
                    ? 'Uden for markens rotationscyklus'
                    : 'Ingen udledning beregnet for året'}
          </div>
        </div>
      ) : null}
    </div>
  )
}
