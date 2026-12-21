import { ArrowDownToLine, Coins, Droplets } from 'lucide-react'
import { useState } from 'react'

import { useCropCodes } from '@/api/hooks'
import type { FieldRecord, DisplayYearValue } from '@/api/types'
import { CropGroupTile, CropYearBlock } from '@/components/farm/CropGroupTile'
import { AppTooltip } from '@/components/ui/app-tooltip'
import {
  WinterCoverLegend,
  WinterCoverSwatch,
} from '@/components/farm/WinterCoverBand'
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '@/components/ui/segmented-control'
import { cropGroupFor, shortCropName } from '@/lib/crop-groups'
import { cropLabel } from '@/lib/crop-label'
import {
  CURRENT_CALENDAR_YEAR,
  formatPerHa,
  NO_ECONOMICS,
  perHaUnit,
  rotationEconomicsMissing,
  yearEconomicsMissing,
  yearNLoadKgHa,
} from '@/lib/field-domain'
import { cn } from '@/lib/utils'
import {
  presentWinterCovers,
  fixedWinterCoverCategories,
  rotationCovers,
  shownUndersownCropLabel,
  shownUndersownCropName,
} from '@/lib/winter-cover'

type YearMetric = 'nLoad' | 'leaching' | 'db2'

const METRIC_OPTIONS: SegmentedControlOption<YearMetric>[] = [
  { value: 'nLoad', label: 'Udledning', icon: Droplets },
  { value: 'leaching', label: 'Udvaskning', icon: ArrowDownToLine },
  { value: 'db2', label: 'DB2', icon: Coins },
]

const metricValue = (
  metric: YearMetric,
  yearValue: DisplayYearValue,
  field: FieldRecord,
): number | null => {
  if (metric === 'leaching') return yearValue.leachingKgNHa
  if (metric === 'nLoad') {
    return yearNLoadKgHa(yearValue.leachingKgNHa, field.retention)
  }
  return yearEconomicsMissing(yearValue) ? null : yearValue.dbDkkHa
}

const describeMetric = (metric: YearMetric, value: number | null): string => {
  if (value === null) return NO_ECONOMICS
  if (metric === 'db2') return `DB2 ${formatPerHa(value, 'db2')}`
  if (metric === 'leaching') {
    return `Udvaskning ${formatPerHa(value, 'leaching')}`
  }
  return `Udledning ${formatPerHa(value, 'nLoad')}`
}

type ColumnScale = {
  unit: string
  maximumFractionDigits: number
}

const columnScale = (
  metric: YearMetric,
  values: (number | null)[],
): ColumnScale => {
  const maxAbs = Math.max(
    0,
    ...values.flatMap((value) => (value === null ? [] : [Math.abs(value)])),
  )
  return {
    unit: perHaUnit(metric),
    maximumFractionDigits: metric === 'db2' || maxAbs >= 100 ? 0 : 1,
  }
}

const formatColumnValue = (value: number, scale: ColumnScale): string =>
  new Intl.NumberFormat('da-DK', {
    maximumFractionDigits: scale.maximumFractionDigits,
  }).format(value)

type FieldYearStripProps = {
  field: FieldRecord
  yearValues?: DisplayYearValue[]
  startYear: number
  selectedIndex: number | null
  onSelect?: (index: number | null) => void
  hideEconomics?: boolean
}

export const FieldYearStrip = ({
  field,
  yearValues,
  startYear,
  selectedIndex,
  onSelect,
  hideEconomics = false,
}: FieldYearStripProps) => {
  const crops = useCropCodes(field.farmId)
  const metricOptions = METRIC_OPTIONS.filter((option) =>
    option.value === 'db2'
      ? !hideEconomics && !rotationEconomicsMissing(yearValues ?? [])
      : field.quotaEligible,
  )
  const [chosenMetric, setMetric] = useState<YearMetric>('nLoad')
  const metric = metricOptions.some((option) => option.value === chosenMetric)
    ? chosenMetric
    : (metricOptions.at(0)?.value ?? chosenMetric)
  const hasValues =
    metricOptions.length > 0 &&
    yearValues !== undefined &&
    yearValues.length > 0
  const years = field.cropRotation.map((_, index) =>
    hasValues ? yearValues?.[index] : undefined,
  )
  const values = years.map((yearValue) =>
    yearValue ? metricValue(metric, yearValue, field) : null,
  )
  const counted = values.filter((value): value is number => value !== null)
  const maxValue = Math.max(0, ...counted)
  const averaged = years.flatMap((yearValue) =>
    yearValue ? [metricValue(metric, yearValue, field) ?? 0] : [],
  )
  const meanValue =
    averaged.length > 0
      ? averaged.reduce((sum, value) => sum + value, 0) / averaged.length
      : null
  const scale = columnScale(metric, values)
  const yearCovers = rotationCovers(
    field.cropRotation,
    yearValues?.map((yearValue) =>
      'winterCover' in yearValue
        ? yearValue.winterCover
        : yearValue.leachingDetail,
    ) ?? [],
    fixedWinterCoverCategories(crops.data),
  )
  const presentCovers = presentWinterCovers(yearCovers ?? [])
  const distinctCrops = field.cropRotation.filter(
    (year, index, all) =>
      all.findIndex((candidate) => candidate.cropName === year.cropName) ===
      index,
  )
  const selectedYear =
    selectedIndex !== null ? field.cropRotation[selectedIndex] : undefined
  const selectedUndersownCropName = selectedYear
    ? shownUndersownCropName(selectedYear)
    : null
  const selectedValue =
    selectedIndex !== null ? yearValues?.[selectedIndex] : undefined
  const otherMetrics = metricOptions.filter((option) => option.value !== metric)

  return (
    <div>
      {hasValues ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pt-2.5">
          <SegmentedControl
            value={metric}
            options={metricOptions}
            onValueChange={setMetric}
            aria-label="Vis"
            labelClassName="inline"
          />
          <span className="text-[11px] leading-[14px] text-muted-foreground tabular-nums">
            {meanValue !== null ? (
              <span className="@min-[560px]:hidden">
                Gns. {formatColumnValue(meanValue, scale)}{' '}
              </span>
            ) : null}
            {scale.unit}
          </span>
        </div>
      ) : null}
      <div className="relative @min-[560px]:pr-14">
        {hasValues && meanValue !== null && meanValue > 0 && maxValue > 0 ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-3.5 h-14 @min-[560px]:h-[72px]"
          >
            <div
              className="absolute inset-x-0 flex translate-y-1/2 items-center gap-1.5"
              style={{
                bottom: `calc((100% - 16px) * ${Math.min(meanValue / maxValue, 1)})`,
              }}
            >
              <span className="h-0 flex-1 border-t border-dashed border-foreground/40" />
              <span className="hidden w-12 shrink-0 text-right text-[10px] leading-3 text-muted-foreground tabular-nums @min-[560px]:block">
                gns. {formatColumnValue(meanValue, scale)}
              </span>
            </div>
          </div>
        ) : null}
        <div
          role={onSelect ? 'group' : undefined}
          aria-label={onSelect ? 'Vælg år' : undefined}
          className="grid gap-x-0.5 pt-2.5 @min-[560px]:gap-x-1"
          style={{
            gridTemplateColumns: `repeat(${field.cropRotation.length}, minmax(0, 1fr))`,
          }}
        >
          {field.cropRotation.map((year, index) => {
            const value = values[index]
            const covers = yearCovers?.[index] ?? []
            const isSelected = selectedIndex === index
            const calendarYear = startYear + index
            const isCurrentYear = calendarYear === CURRENT_CALENDAR_YEAR
            const group = cropGroupFor(year.cropCode, year.cropName)
            const undersownLabel = shownUndersownCropLabel(year)
            const title = `${calendarYear}${isCurrentYear ? ' (i år)' : ''}: ${cropLabel(
              year.cropCode,
              year.cropName,
            )}${
              undersownLabel !== null ? ` (udlæg: ${undersownLabel})` : ''
            }${covers.map((yearCover) => ` · ${yearCover.cover.label}`).join('')}${
              years[index] ? ` · ${describeMetric(metric, value)}` : ''
            }`
            const ratio =
              value !== null && maxValue > 0 ? Math.max(0, value) / maxValue : 0
            const content = (
              <>
                {hasValues ? (
                  <span
                    aria-hidden="true"
                    className="flex h-14 flex-col items-center justify-end border-b border-border @min-[560px]:h-[72px]"
                  >
                    <span
                      className={cn(
                        'relative mb-0.5 rounded-sm px-0.5 whitespace-nowrap text-[12px] leading-[14px] tabular-nums',
                        isSelected
                          ? 'bg-muted font-semibold text-foreground'
                          : 'bg-card text-muted-foreground',
                      )}
                    >
                      {value !== null ? formatColumnValue(value, scale) : '-'}
                    </span>
                    <span
                      className={cn(
                        'w-4 rounded-t-[3px] transition-colors @min-[560px]:w-7',
                        isSelected
                          ? 'bg-primary'
                          : 'bg-primary/40 group-hover:bg-primary/60',
                      )}
                      style={{
                        height:
                          value !== null
                            ? `max(2px, calc((100% - 16px) * ${ratio}))`
                            : 0,
                      }}
                    />
                  </span>
                ) : null}
                <CropYearBlock
                  group={group}
                  covers={yearCovers?.[index]}
                  showCoverTooltip={false}
                  size="md"
                  className="mt-[3px]"
                />
                <span
                  className={cn(
                    'mt-1 text-[12px] leading-4 font-semibold tabular-nums',
                    isSelected ? 'text-foreground' : 'text-muted-foreground',
                    isCurrentYear &&
                      'underline decoration-dotted underline-offset-2',
                  )}
                >
                  {calendarYear}
                </span>
                <span
                  className={cn(
                    'mt-px hidden truncate text-[11px] leading-[14px] @min-[560px]:block',
                    isSelected ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {shortCropName(year.cropName)}
                </span>
              </>
            )
            const className = cn(
              'group flex min-w-0 flex-col rounded-[6px] border px-0.5 py-1 text-center @min-[560px]:px-1',
              isSelected ? 'border-primary bg-muted' : 'border-transparent',
              onSelect &&
                'cursor-pointer transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              onSelect && !isSelected && 'hover:bg-muted/60',
            )
            return onSelect ? (
              <AppTooltip key={index} content={isSelected ? null : title}>
                <button
                  key={index}
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={title}
                  onClick={() => onSelect(isSelected ? null : index)}
                  className={className}
                >
                  {content}
                </button>
              </AppTooltip>
            ) : (
              <AppTooltip key={index} content={title}>
                <div className={className}>{content}</div>
              </AppTooltip>
            )
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 text-[11px] leading-[14px] text-muted-foreground @min-[560px]:hidden">
        <span className="font-medium text-foreground">Afgrøder</span>
        {distinctCrops.map((year) => (
          <span
            key={year.cropName}
            className="inline-flex items-center gap-1.5"
          >
            <CropGroupTile group={cropGroupFor(year.cropCode, year.cropName)} />
            {shortCropName(year.cropName)}
          </span>
        ))}
      </div>
      {presentCovers.length > 0 ? (
        <WinterCoverLegend
          covers={presentCovers}
          className="pt-2 text-[11px] leading-[14px]"
        />
      ) : null}
      {selectedYear && selectedIndex !== null ? (
        <div className="space-y-1.5 pt-2 text-xs leading-4">
          <p className="tabular-nums text-pretty">
            <span className="font-semibold">{startYear + selectedIndex}</span> ·{' '}
            {cropLabel(selectedYear.cropCode, selectedYear.cropName)}
            {selectedUndersownCropName !== null
              ? ` · udlæg: ${shortCropName(selectedUndersownCropName)}`
              : ''}
            {selectedValue
              ? otherMetrics
                  .map(
                    (option) =>
                      ` · ${describeMetric(option.value, metricValue(option.value, selectedValue, field))}`,
                  )
                  .join('')
              : ''}
          </p>
          {(yearCovers?.[selectedIndex] ?? []).map((yearCover) => (
            <p
              key={yearCover.cover.id}
              className="flex items-start gap-1.5 text-muted-foreground"
            >
              <WinterCoverSwatch cover={yearCover.cover} className="size-4" />
              <span>
                <span className="font-medium text-foreground">
                  {yearCover.cover.label}.
                </span>{' '}
                {yearCover.description}
              </span>
            </p>
          ))}
        </div>
      ) : null}
    </div>
  )
}
