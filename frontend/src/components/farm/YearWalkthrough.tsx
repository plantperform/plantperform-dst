import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react'
import { CalendarRange, Droplets, Layers, Repeat, Wheat } from 'lucide-react'

import type {
  CatchmentYearlyNLoadCaps,
  FieldRecord,
  FieldYearValues,
  OptimizeSimulationResponse,
  RotationOption,
  SimulationQuotaTrade,
  YearlySummaryEntry,
} from '@/api/types'
import { GlossaryInfo, type GlossaryTerm } from '@/components/GlossaryInfo'
import { CHOICE_SELECTED_CLASS } from '@/components/farm/choice-styles'
import { CropDistribution } from '@/components/farm/CropDistribution'
import { CropGroupIcon } from '@/components/farm/CropGroupTile'
import { useOverviewCards } from '@/components/farm/overview-cards'
import { RotationDistribution } from '@/components/farm/RotationDistribution'
import { AppTooltip } from '@/components/ui/app-tooltip'
import {
  SegmentedControl,
  type SegmentedControlOption,
} from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { useViewportShorterThan } from '@/hooks/use-viewport-height'
import {
  firstCalendarYear,
  formatCompactDkk,
  formatFieldCount,
  formatNumber,
  formatQuotaAmount,
  formatQuotaPercent,
  formatWholeNumber,
  NUM_HISTORY_YEARS,
  NUM_ROTATION_YEARS,
  QUOTA_STATUS_LABELS,
  QUOTA_STATUS_STYLES,
  quotaLineHeightPct,
  quotaStatusLevel,
  resolveFarmQuota,
  summarizeCropDistribution,
  type CatchmentQuota,
  type CatchmentTotalsByYear,
  type CropShare,
  type CropShareLevel,
  type FarmQuota,
  type QuotaStatusLevel,
} from '@/lib/field-domain'
import { cropEdgeColor, readableTextColor } from '@/lib/crop-groups'
import { optimizationStatusLabel } from '@/lib/optimization-run'
import {
  averageLimitAfterTradesFor,
  db2IncludingQuotaTrades,
  describeQuotaTradeAmount,
  describeQuotaTradePeriod,
  limitAfterTradeKgN,
  limitAfterTradesFor,
  QUOTA_TRADE_BAND_STYLES,
  QUOTA_TRADE_LABELS,
  quotaBarHeights,
  quotaTradeBand,
  quotaLimitLinePct,
  quotaTradeKgIn,
  quotaTradeKind,
  tradePriceDkkPerKg,
  type QuotaTradeKind,
  type TradedLimit,
  yearLimitKgN,
} from '@/lib/quota-trade-result'
import {
  summarizeRotationDistribution,
  type RotationShare,
} from '@/lib/rotation-overview'
import { cn } from '@/lib/utils'
import {
  summarizeWinterCover,
  type WinterCoverShare,
} from '@/lib/winter-cover-overview'

const PLACEHOLDER_BAR_HEIGHTS = [34, 46, 28, 52, 38, 48, 32, 44]

const COMPACT_VIEWPORT_HEIGHT = 960

const NO_ROTATION_OPTIONS: RotationOption[] = []

// The cap under Grænser where it differs from the kvote.
const CAP_LINE_CLASS = 'border-t-[1.5px] border-dotted border-sky-700'

const LIMIT_LINE_CLASS = 'border-t-2 border-foreground'

// The bands' colours, darker so text in them stays readable.
const QUOTA_TRADE_TEXT_CLASSES: Record<QuotaTradeKind, string> = {
  bought: 'text-warning-strong',
  sold: 'text-success-strong',
}

type PanelView = 'nLoad' | CropShareLevel | 'rotation'

const CROP_LEVEL_OPTIONS: SegmentedControlOption<PanelView>[] = [
  { value: 'group', label: 'Grupper', icon: Layers },
  { value: 'crop', label: 'Afgrøder', icon: Wheat },
]

const ROTATION_OPTION: SegmentedControlOption<PanelView> = {
  value: 'rotation',
  label: 'Sædskifter',
  icon: Repeat,
}

const PANEL_VIEW_OPTIONS: SegmentedControlOption<PanelView>[] = [
  { value: 'nLoad', label: 'Udledning', icon: Droplets },
  ...CROP_LEVEL_OPTIONS,
]

// The crop history has no rotations, so it has no Sædskifter tab.
const panelViewOptions = (
  options: SegmentedControlOption<PanelView>[],
  history: boolean,
) => (history ? options : [...options, ROTATION_OPTION])

const isCropLevel = (view: PanelView): view is CropShareLevel =>
  view === 'group' || view === 'crop'

type YearColumn = {
  index: number
  calendarYear: number
  entry: YearlySummaryEntry | null
}

const buildColumns = (
  entries: YearlySummaryEntry[] | undefined,
  history: boolean,
): YearColumn[] => {
  const startCalendarYear = firstCalendarYear(history)
  const yearCount = history ? NUM_HISTORY_YEARS : NUM_ROTATION_YEARS
  const entriesByIndex = new Map<number, YearlySummaryEntry>()
  for (const entry of entries ?? []) {
    const index = history ? entry.year - startCalendarYear : entry.year - 1
    if (index >= 0 && index < yearCount) entriesByIndex.set(index, entry)
  }
  if (!history && entriesByIndex.size > 0) {
    return [...entriesByIndex.entries()]
      .sort(([left], [right]) => left - right)
      .map(([index, entry]) => ({
        index,
        calendarYear: startCalendarYear + index,
        entry,
      }))
  }
  return Array.from({ length: yearCount }, (_, index) => ({
    index,
    calendarYear: startCalendarYear + index,
    entry: entriesByIndex.get(index) ?? null,
  }))
}

type CatchmentYear = {
  catchment: CatchmentQuota
  nLoadKg: number
  // The kvote, the legal limit: the bars are drawn to it and the percentage
  // is of it.
  quotaKgN: number
  // The opland's cap under Grænser in the year, or the kvote where none is
  // set. It is what the optimization was held to, shown for information
  // only: a cap above the kvote does not make udledning over the kvote
  // acceptable.
  capKgN: number
  // The kvote after trading, independent of the cap under Grænser.
  statusLimitKgN: number
  // Status and red bars measure against statusLimitKgN.
  level: QuotaStatusLevel
  // Kvote the run bought (> 0) or sold (< 0) in this year, or on average per
  // year for the whole period.
  tradeKg: number
  // The kvote a trading opland traded from and the trade that moved it;
  // null when the opland does not trade.
  tradedLimit: TradedLimit | null
  // The opland's kvotehandel; null when it does not trade.
  trade: SimulationQuotaTrade | null
  // The average per year over the period, not one year.
  average: boolean
}

const catchmentYearLevel = (
  nLoadKg: number,
  quotaKgN: number,
  statusLimitKgN: number,
  yearFieldCount: number,
  expectedFieldCount: number,
  traded: boolean,
): QuotaStatusLevel => {
  if (yearFieldCount === 0) return 'uncalculated'
  if (quotaKgN <= 0) return 'noData'
  if (nLoadKg > statusLimitKgN) return 'over'
  if (yearFieldCount < expectedFieldCount) return 'partial'
  return traded ? 'ok' : quotaStatusLevel(nLoadKg, statusLimitKgN, true)
}

type TradeLedger = { boughtKg: number; soldKg: number }

const tradeLedger = (row: CatchmentYear): TradeLedger => {
  if (!row.average)
    return {
      boughtKg: Math.max(0, row.tradeKg),
      soldKg: Math.max(0, -row.tradeKg),
    }
  const kgs = row.trade ? Object.values(row.trade.tradeKgByYear) : []
  const perYear = (kgOf: (kg: number) => number) =>
    kgs.length === 0
      ? 0
      : kgs.reduce((sum, kg) => sum + kgOf(kg), 0) / kgs.length
  return {
    boughtKg: perYear((kg) => Math.max(0, kg)),
    soldKg: perYear((kg) => Math.max(0, -kg)),
  }
}

const tradeWord = ({ boughtKg, soldKg }: TradeLedger): string | null =>
  boughtKg > 0 && soldKg > 0
    ? 'kvotehandel'
    : boughtKg > 0
      ? 'køb'
      : soldKg > 0
        ? 'salg'
        : null

const afterTrade = (row: CatchmentYear): string => {
  const word = tradeWord(tradeLedger(row))
  return word ? ` efter ${word}` : ''
}

const overAfterTrade = (row: CatchmentYear): string => {
  const word = tradeWord(tradeLedger(row))
  if (word === null) return ''
  return word === 'salg' ? ' efter salg' : `, også efter ${word}`
}

const coveredByTrade = (row: CatchmentYear): boolean =>
  row.tradedLimit !== null &&
  row.level === 'ok' &&
  row.nLoadKg > row.tradedLimit.capKgN

const COVERED = 'dækket af købt kvote'

const describeQuotaStatus = (row: CatchmentYear): string => {
  if (!row.tradedLimit || !['ok', 'near', 'over'].includes(row.level)) {
    return QUOTA_STATUS_LABELS[row.level].toLowerCase()
  }
  if (row.level === 'over') return `over kvoten${overAfterTrade(row)}`
  return coveredByTrade(row)
    ? `over kvoten, ${COVERED}`
    : `under kvoten${afterTrade(row)}`
}

const describeQuotaAmount = (row: CatchmentYear): string =>
  row.tradedLimit
    ? `${formatWholeNumber(row.nLoadKg)} af ${formatWholeNumber(row.statusLimitKgN)} kg N${afterTrade(row)}`
    : formatQuotaAmount(row.nLoadKg, row.quotaKgN, formatWholeNumber)

const describeQuotaPercent = (row: CatchmentYear): string =>
  formatQuotaPercent(
    row.nLoadKg,
    row.tradedLimit ? row.statusLimitKgN : row.quotaKgN,
  )

const describeTradeNote = (row: CatchmentYear): string | null => {
  const trade = row.trade
  if (!trade) return null
  if (row.average) return describeQuotaTradePeriod(trade)
  const kind = quotaTradeKind(row.tradeKg)
  if (kind === null) return 'Ingen handel i året'
  const kg = Math.abs(row.tradeKg)
  const price = tradePriceDkkPerKg(trade, row.tradeKg)
  return `${kind === 'bought' ? 'Købt' : 'Solgt'} ${formatWholeNumber(kg)} kg N til ${formatNumber(price)} kr = ${formatWholeNumber(kg * price)} kr`
}

const WIDE_BAR_YEAR_COUNT = 4

const barWidthClass = (count: number, wide: boolean): string => {
  if (!wide) {
    return count > 6 ? 'w-1.5' : count > 4 ? 'w-2.5' : count > 3 ? 'w-3' : 'w-4'
  }
  return cn(
    'min-w-1.5 flex-1',
    count > 4 ? 'max-w-[22px]' : count > 2 ? 'max-w-8' : 'max-w-10',
  )
}

const quotaRatio = (row: CatchmentYear): number => row.nLoadKg / row.quotaKgN

// A cap under Grænser other than the kvote: shown as information, since the
// status measures against the kvote after trading.
const capDiffers = (row: CatchmentYear) =>
  row.trade === null &&
  row.quotaKgN > 0 &&
  Math.abs(row.capKgN - row.quotaKgN) > 0.5

// The highest part of a year's bar as a share of its kvote: the bar, the top
// of a trade's band or the cap under Grænser, so the scale leaves room for all.
const drawnRatio = (row: CatchmentYear): number =>
  Math.max(
    quotaRatio(row),
    row.tradedLimit ? limitAfterTradeKgN(row.tradedLimit) / row.quotaKgN : 0,
    capDiffers(row) ? row.capKgN / row.quotaKgN : 0,
  )

const describeYearQuota = (
  quotaCatchmentCount: number,
  overCount: number,
  coveredCount: number,
): string => {
  if (quotaCatchmentCount === 0) return ''
  if (quotaCatchmentCount === 1) {
    return overCount > 0
      ? ', over kvoten'
      : coveredCount > 0
        ? `, over kvoten, ${COVERED}`
        : ', under kvoten'
  }
  return overCount > 0
    ? `, ${overCount} af ${quotaCatchmentCount} oplande over kvoten`
    : coveredCount > 0
      ? `, ${coveredCount} af ${quotaCatchmentCount} oplande over kvoten, ${COVERED}`
      : ', alle oplande under kvoten'
}

const describeCatchmentYear = (label: string, row: CatchmentYear): string => {
  if (row.tradedLimit) {
    const trade = describeQuotaTradeAmount(row.tradeKg)
    return `${label}: udledning ${formatWholeNumber(row.nLoadKg)} kg N, kvote ${formatWholeNumber(row.tradedLimit.capKgN)} kg N, ${
      trade ? `${trade[0].toLowerCase()}${trade.slice(1)}` : 'ingen handel'
    }, må udlede ${formatWholeNumber(row.statusLimitKgN)} kg N`
  }
  return `${label}: ${describeQuotaAmount(row)}${
    row.quotaKgN > 0 ? ` (${describeQuotaPercent(row)})` : ', ingen kvote'
  }`
}

type QuotaBarProps = {
  row: CatchmentYear
  title: string
  colorClass: string
  widthClass: string
  quotaLinePct: number
}

const QuotaBar = ({
  row,
  title,
  colorClass,
  widthClass,
  quotaLinePct,
}: QuotaBarProps) => {
  if (row.quotaKgN === 0) return null
  // Scale by the original kvote, but mark only the excess after trading.
  const { heightPct, overPct } = quotaBarHeights(
    row.nLoadKg,
    row.quotaKgN,
    quotaLinePct,
    row.statusLimitKgN,
  )
  const band = row.tradedLimit
    ? quotaTradeBand(row.quotaKgN, row.tradedLimit, quotaLinePct)
    : null
  return (
    <span
      className={cn(
        'relative flex h-full items-end justify-center',
        widthClass,
      )}
    >
      {band ? (
        <span
          data-trade-band={band.kind}
          className="pointer-events-none absolute inset-x-0 z-0"
          style={{
            ...QUOTA_TRADE_BAND_STYLES[band.kind],
            bottom: `${band.bottomPct}%`,
            height: `${band.heightPct}%`,
          }}
        />
      ) : null}
      <AppTooltip content={title}>
        <span
          className={cn(
            'relative z-10 flex w-full flex-col overflow-hidden rounded-t-[3px] motion-safe:transition-[height] motion-safe:duration-300',
            colorClass,
            heightPct > 0 && 'min-h-0.5',
          )}
          style={{ height: `${heightPct}%` }}
        >
          {overPct > 0 ? (
            <span
              className="bg-destructive"
              style={{ height: `${overPct}%` }}
            />
          ) : null}
        </span>
      </AppTooltip>
      {row.tradedLimit && band ? (
        <span
          data-limit-line=""
          className={cn(
            'pointer-events-none absolute inset-x-0 z-20',
            LIMIT_LINE_CLASS,
          )}
          style={{
            bottom: `${quotaLimitLinePct(
              row.quotaKgN,
              { capKgN: limitAfterTradeKgN(row.tradedLimit), tradeKg: 0 },
              quotaLinePct,
            )}%`,
          }}
        />
      ) : null}
      {capDiffers(row) ? (
        <span
          data-cap-line=""
          className={cn(
            'pointer-events-none absolute -inset-x-0.5 z-30',
            CAP_LINE_CLASS,
          )}
          style={{
            bottom: `${quotaLimitLinePct(
              row.quotaKgN,
              { capKgN: row.capKgN, tradeKg: 0 },
              quotaLinePct,
            )}%`,
          }}
        />
      ) : null}
    </span>
  )
}

const ScopedFact = ({
  label,
  value,
  term,
}: {
  label: string
  value: string
  term?: GlossaryTerm
}) => (
  <div className="min-w-0">
    <dt className="flex items-center gap-1 text-[11px] text-muted-foreground">
      {label}
      {term ? <GlossaryInfo term={term} /> : null}
    </dt>
    <dd className="text-[13px] font-medium tabular-nums">{value}</dd>
  </div>
)

const QuotaLedger = ({
  row,
  overYearCount,
  coveredYearCount,
  yearCount,
}: {
  row: CatchmentYear
  overYearCount: number
  coveredYearCount: number
  yearCount: number
}) => {
  if (!row.tradedLimit) return null
  const ledger = tradeLedger(row)
  const over = row.level === 'over' || (row.average && overYearCount > 0)
  const partial = !over && row.level === 'partial'
  const style = QUOTA_STATUS_STYLES[over ? 'over' : partial ? 'partial' : 'ok']
  const status = over
    ? row.average
      ? `Over kvoten i ${overYearCount} af ${yearCount} år${overAfterTrade(row)}`
      : `Over kvoten${overAfterTrade(row)}`
    : partial
      ? QUOTA_STATUS_LABELS.partial
      : row.average
        ? coveredYearCount > 0
          ? `Over kvoten i ${coveredYearCount} af ${yearCount} år, ${COVERED}`
          : `Under kvoten alle ${yearCount} år${afterTrade(row)}`
        : coveredByTrade(row)
          ? `Over kvoten, ${COVERED}`
          : `Under kvoten${afterTrade(row)}`
  const perYear = row.average ? ' gns.' : ''
  const difference = row.statusLimitKgN - row.nLoadKg
  const kg = (value: number) => `${formatWholeNumber(value)} kg N`
  const note = describeTradeNote(row)
  const label = 'py-px text-left font-normal'
  const value = 'py-px text-right whitespace-nowrap'
  return (
    <div className="flex flex-col gap-1.5">
      <p
        className={cn(
          'flex items-center gap-1.5 text-[13px] font-semibold',
          style.text,
        )}
      >
        <span
          aria-hidden="true"
          className={cn('size-2 shrink-0 rounded-full', style.dot)}
        />
        {status}
      </p>
      <table className="w-full text-[13px] tabular-nums">
        <caption className="sr-only">Kvoteregnskab</caption>
        <tbody>
          <tr className="text-muted-foreground">
            <th scope="row" className={label}>
              Kvote
            </th>
            <td className={value}>{kg(row.tradedLimit.capKgN)}</td>
          </tr>
          {ledger.boughtKg > 0 ? (
            <tr>
              <th scope="row" className={label}>
                Købt{perYear}
              </th>
              <td className={cn(value, QUOTA_TRADE_TEXT_CLASSES.bought)}>
                +{kg(ledger.boughtKg)}
              </td>
            </tr>
          ) : null}
          {ledger.soldKg > 0 ? (
            <tr>
              <th scope="row" className={label}>
                Solgt{perYear}
              </th>
              <td className={cn(value, QUOTA_TRADE_TEXT_CLASSES.sold)}>
                −{kg(ledger.soldKg)}
              </td>
            </tr>
          ) : null}
          {ledger.boughtKg === 0 && ledger.soldKg === 0 ? (
            <tr className="text-muted-foreground">
              <th scope="row" className={label}>
                Handel
              </th>
              <td className={value}>{kg(0)}</td>
            </tr>
          ) : null}
          <tr className="font-semibold">
            <th
              scope="row"
              className="border-t border-foreground pt-1 pb-px text-left"
            >
              Må udlede
            </th>
            <td className="border-t border-foreground pt-1 pb-px text-right whitespace-nowrap">
              {kg(row.statusLimitKgN)}
            </td>
          </tr>
          <tr>
            <th scope="row" className={label}>
              Udledning
              {row.tradedLimit.capKgN > 0 ? (
                <span className="text-muted-foreground">
                  {' '}
                  ({formatQuotaPercent(row.nLoadKg, row.tradedLimit.capKgN)} af
                  kvoten)
                </span>
              ) : null}
            </th>
            <td className={value}>{kg(row.nLoadKg)}</td>
          </tr>
          <tr
            className={
              difference < 0
                ? QUOTA_STATUS_STYLES.over.text
                : 'text-muted-foreground'
            }
          >
            <th scope="row" className={label}>
              {difference < 0 ? 'Over' : 'Tilbage'}
            </th>
            <td className={value}>{kg(Math.abs(difference))}</td>
          </tr>
        </tbody>
      </table>
      {note ? (
        <p className="text-[11px] leading-4 text-pretty text-muted-foreground">
          {note}
        </p>
      ) : null}
    </div>
  )
}

type ScopedSummaryProps = {
  row: CatchmentYear
  column: YearColumn | null
  db2: number | null
  overYearCount: number
  coveredYearCount: number
  yearCount: number
}

const ScopedSummary = ({
  row,
  column,
  db2,
  overYearCount,
  coveredYearCount,
  yearCount,
}: ScopedSummaryProps) => {
  const style = QUOTA_STATUS_STYLES[row.level]
  const { fieldCount, areaHa, calculationAreaHa } = row.catchment.totals
  const difference = formatWholeNumber(Math.abs(row.nLoadKg - row.quotaKgN))
  const over = row.nLoadKg > row.quotaKgN
  return (
    <div className="flex flex-col gap-3 border-t pt-2.5">
      {row.tradedLimit ? (
        <QuotaLedger
          row={row}
          overYearCount={overYearCount}
          coveredYearCount={coveredYearCount}
          yearCount={yearCount}
        />
      ) : (
        <div className="flex flex-col gap-1">
          <div className={cn('flex items-baseline gap-2', style.text)}>
            <span className="font-display text-3xl leading-none tabular-nums">
              {formatQuotaPercent(row.nLoadKg, row.quotaKgN)}
            </span>
            <span className="text-xs font-medium">
              {describeQuotaStatus(row)}
            </span>
          </div>
          <p className="text-xs text-pretty text-muted-foreground tabular-nums">
            {describeQuotaAmount(row)}
            {over
              ? `, skal ned med ${difference} kg N`
              : `, ${difference} kg N tilbage`}
          </p>
          {capDiffers(row) ? (
            // What the optimization was held to; the status ignores it.
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
              <span
                aria-hidden="true"
                className={cn('w-3.5', CAP_LINE_CLASS)}
              />
              Loft under Grænser: {formatWholeNumber(row.capKgN)} kg N
              {column ? '' : ' gns. pr. år'}
            </p>
          ) : null}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-2.5">
        <ScopedFact
          label="Marker"
          value={`${formatFieldCount(fieldCount)} · ${formatNumber(areaHa)} ha`}
        />
        <ScopedFact
          label="Kvote pr. ha"
          term="quota"
          value={
            calculationAreaHa > 0
              ? `${formatNumber(row.catchment.totals.nLoadQuotaKgN / calculationAreaHa)} kg N/ha`
              : '-'
          }
        />
        {db2 === null ? null : (
          <ScopedFact
            label={`${column ? 'DB2' : 'DB2 gns. pr. år'}${row.trade ? ' inkl. kvotehandel' : ''}`}
            term="db2"
            value={formatCompactDkk(
              db2IncludingQuotaTrades(
                db2,
                row.trade ? [row.trade] : [],
                column?.calendarYear ?? null,
              ),
            )}
          />
        )}
        <ScopedFact
          label={row.tradedLimit ? 'År over efter handel' : 'År over kvoten'}
          value={`${overYearCount} af ${yearCount}`}
        />
      </dl>
    </div>
  )
}

type PanelRowProps = {
  row: CatchmentYear
  label: string
  colorClass: string
}

const PanelRow = ({ row, label, colorClass }: PanelRowProps) => {
  const style = QUOTA_STATUS_STYLES[row.level]
  const calculated = row.level !== 'uncalculated'
  const hasQuota = row.quotaKgN > 0
  const traded = calculated && row.tradedLimit !== null
  const note = traded ? describeTradeNote(row) : null
  return (
    <div className="border-t py-2">
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 items-start gap-2">
          <span
            aria-hidden="true"
            className={cn(
              'mt-[5px] size-2.5 shrink-0 rounded-[3px]',
              colorClass,
            )}
          />
          <span className="min-w-0">
            <span className="block text-[13px] leading-5 text-pretty">
              {label}
            </span>
            <span className="block text-[11px] leading-4 text-muted-foreground tabular-nums">
              {!calculated
                ? 'ikke beregnet'
                : `${describeQuotaAmount(row)}${hasQuota ? '' : ', ingen kvote'}`}
            </span>
            {note ? (
              <span className="mt-0.5 block text-[11px] leading-4 text-pretty text-muted-foreground">
                {note}
              </span>
            ) : null}
          </span>
        </span>
        {calculated && hasQuota ? (
          <span
            className={cn(
              'shrink-0 text-right text-[13px] leading-5 font-semibold tabular-nums',
              style.text,
            )}
          >
            {traded
              ? row.level === 'over'
                ? 'Over'
                : row.level === 'partial'
                  ? 'Delvist'
                  : coveredByTrade(row)
                    ? 'Dækket af køb'
                    : 'Under'
              : formatQuotaPercent(row.nLoadKg, row.quotaKgN)}
          </span>
        ) : null}
      </div>
    </div>
  )
}

const worstYearLevel = (rows: CatchmentYear[]): QuotaStatusLevel | null => {
  for (const level of ['over', 'near', 'ok'] as const) {
    if (rows.some((row) => row.quotaKgN > 0 && row.level === level)) {
      return level
    }
  }
  return null
}

const describeCollapsedFallback = (
  rows: CatchmentYear[],
  column: YearColumn | null,
) => {
  if (column !== null && column.entry === null) return 'Ingen årstal for året'
  if (rows.every((row) => row.level === 'uncalculated')) {
    return 'Ikke beregnet endnu'
  }
  return QUOTA_STATUS_LABELS.noData
}

type CollapsedQuotaMeterProps = {
  row: CatchmentYear
  label: string
  colorClass: string
  showLevel: boolean
}

const CollapsedQuotaMeter = ({
  row,
  label,
  colorClass,
  showLevel,
}: CollapsedQuotaMeterProps) => {
  const style = QUOTA_STATUS_STYLES[row.level]
  const limit = row.tradedLimit ? row.statusLimitKgN : row.quotaKgN
  const ratio = limit > 0 ? row.nLoadKg / limit : 1
  const percent = describeQuotaPercent(row)
  return (
    <AppTooltip
      content={`${label}: ${describeQuotaAmount(row)} · ${describeQuotaStatus(row)}`}
    >
      <span className="flex min-w-0 items-center gap-2 text-[13px]">
        <span
          aria-hidden="true"
          className={cn('size-2.5 shrink-0 rounded-[3px]', colorClass)}
        />
        <span className="max-w-44 truncate font-medium">{label}</span>
        <span
          aria-hidden="true"
          className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted"
        >
          <span
            className={cn(
              'block h-full rounded-full motion-safe:transition-[width] motion-safe:duration-300',
              row.level === 'over' ? 'bg-destructive' : colorClass,
            )}
            style={{ width: `${Math.min(1, ratio) * 100}%` }}
          />
        </span>
        <span className={cn('font-medium tabular-nums', style.text)}>
          {showLevel
            ? row.tradedLimit
              ? describeQuotaStatus(row)
              : `${percent} ${describeQuotaStatus(row)}`
            : percent}
        </span>
      </span>
    </AppTooltip>
  )
}

const formatSharePercent = (share: number) =>
  `${formatWholeNumber(share * 100)} %`

const CollapsedCropBar = ({ shares }: { shares: CropShare[] }) => {
  const totalHa = shares.reduce((sum, entry) => sum + entry.areaHa, 0)
  return (
    <span className="flex min-w-40 flex-1 items-center gap-2.5">
      <span
        role="img"
        aria-label={`Afgrøder: ${shares
          .map((entry) => `${entry.label} ${formatSharePercent(entry.share)}`)
          .join(', ')}`}
        className="flex h-5 min-w-0 flex-1 gap-px overflow-hidden rounded-md bg-muted"
      >
        {shares.map((entry) => (
          <AppTooltip
            key={entry.id}
            content={`${entry.label} · ${formatNumber(entry.areaHa)} ha · ${formatSharePercent(entry.share)}`}
          >
            <span
              className="@container flex h-full min-w-0 basis-0 items-center justify-center motion-safe:transition-[flex-grow] motion-safe:duration-300"
              style={{
                flexGrow: entry.share,
                backgroundColor: entry.color,
                color: readableTextColor(entry.color),
                boxShadow: `inset 0 0 0 1px ${cropEdgeColor(entry.color)}`,
              }}
            >
              <span className="hidden min-w-0 items-center gap-1 px-1 text-[11px] leading-none font-medium whitespace-nowrap tabular-nums @min-[1.25rem]:flex">
                <CropGroupIcon
                  group={entry.group}
                  className="size-3 shrink-0"
                />
                <span className="hidden truncate @min-[9rem]:inline">
                  {entry.label}
                </span>
                <span className="hidden @min-[4rem]:inline">
                  {formatSharePercent(entry.share)}
                </span>
              </span>
            </span>
          </AppTooltip>
        ))}
      </span>
      <span className="text-[11px] whitespace-nowrap text-muted-foreground tabular-nums">
        {formatWholeNumber(totalHa)} ha
      </span>
    </span>
  )
}

type YearPanelProps = {
  loading: boolean
  column: YearColumn | null
  rows: CatchmentYear[]
  quota: FarmQuota
  scopeLabel: string | null
  catchmentLabel: (catchmentId: number | null) => string
  catchmentColor: (catchmentId: number | null) => string
  yearCount: number
  overYearCount: number
  coveredYearCount: number
  fieldCount: number
  yearFieldCount: number | null
  cropShares: CropShare[]
  winterCoverShares: WinterCoverShare[]
  rotationShares: RotationShare[]
  rotationColors: Map<string, string> | undefined
  lastRun: OptimizeSimulationResponse | null
  history: boolean
  unavailableMessage: string | null
  view: PanelView
  viewOptions?: SegmentedControlOption<PanelView>[]
  onViewChange?: (view: PanelView) => void
  style?: CSSProperties
}

const YearPanel = ({
  loading,
  column,
  rows,
  quota,
  scopeLabel,
  catchmentLabel,
  catchmentColor,
  yearCount,
  overYearCount,
  coveredYearCount,
  fieldCount,
  yearFieldCount,
  cropShares,
  winterCoverShares,
  rotationShares,
  rotationColors,
  lastRun,
  history,
  unavailableMessage,
  view,
  viewOptions,
  onViewChange,
  style,
}: YearPanelProps) => {
  const showCrops = isCropLevel(view)
  const showRotations = view === 'rotation'
  const canShowNLoad =
    viewOptions?.some((option) => option.value === 'nLoad') ?? false
  const canShowRotations =
    viewOptions?.some((option) => option.value === 'rotation') ?? false
  const fixedPanel = view !== 'nLoad' && !canShowNLoad
  const entry = column?.entry ?? null
  const scoped = scopeLabel !== null
  const pending =
    column !== null ? entry === null : quota.level === 'uncalculated'
  const hasQuota = rows.some((row) => row.quotaKgN > 0)
  const scopedRow =
    scoped &&
    !pending &&
    rows.length === 1 &&
    rows[0].quotaKgN > 0 &&
    rows[0].level !== 'uncalculated'
      ? rows[0]
      : null

  // A field has one rotation, so the rotation shares do not follow the year.
  const title = showRotations
    ? (scopeLabel ?? 'Hele bedriften')
    : column
      ? String(column.calendarYear)
      : (scopeLabel ?? (yearCount > 0 ? `Alle ${yearCount} år` : 'Alle år'))
  const levelLabel = view === 'crop' ? 'afgrøde' : 'afgrødegruppe'
  const dataSubtitle = pending
    ? column
      ? 'Ingen årstal for året'
      : 'Ikke beregnet endnu'
    : showCrops
      ? column
        ? scoped
          ? `Areal og udledning pr. ${levelLabel} i ${scopeLabel}`
          : `Areal og udledning pr. ${levelLabel}`
        : 'Gennemsnitligt areal og udledning pr. år'
      : column
        ? scoped
          ? `${scopeLabel} mod sin kvote`
          : 'Udledning mod hvert oplands kvote'
        : scoped
          ? 'Gennemsnit pr. år mod kvoten'
          : 'Gennemsnit pr. år mod hvert oplands kvote'
  const ringNote =
    showCrops && !pending && winterCoverShares.length > 0
      ? ', indre ring: vinterdække'
      : ''
  const subtitle = showRotations
    ? scoped
      ? `Areal pr. sædskifte i ${scopeLabel}, andel af oplandets areal`
      : 'Areal pr. sædskifte, andel af bedriftens areal'
    : `${dataSubtitle}${ringNote}`

  const pendingNote = column
    ? history
      ? `Ingen historik for ${column.calendarYear}.`
      : `Ingen årstal for ${column.calendarYear} endnu.`
    : 'Ingen marker er beregnet endnu.'
  const dataMessage = pending
    ? fixedPanel
      ? null
      : (unavailableMessage ?? pendingNote)
    : showCrops
      ? null
      : !hasQuota
        ? 'Markerne har ingen udledningsgrænse.'
        : column
          ? null
          : unavailableMessage
  const message = showRotations ? null : dataMessage

  return (
    <aside
      aria-label={
        canShowNLoad
          ? 'Oversigt over årene'
          : view === 'nLoad'
            ? 'Udledning'
            : showRotations
              ? 'Sædskifter'
              : 'Afgrøder'
      }
      className="@container flex max-w-full min-w-72 flex-[1_1_18rem] flex-col rounded-2xl border bg-card px-4 pt-3.5 pb-3"
      style={style}
    >
      <div
        key={
          loading
            ? 'loading'
            : showRotations
              ? 'rotation'
              : (column?.index ?? 'all')
        }
        role={fixedPanel ? undefined : 'status'}
        aria-live={fixedPanel ? undefined : 'polite'}
        className="flex min-h-0 flex-1 flex-col gap-2.5 motion-safe:animate-rise-in"
      >
        {loading ? (
          <>
            <span className="sr-only">Indlæser årstal</span>
            <Skeleton className="h-6 w-28" />
            <Skeleton className="h-3 w-40" />
            <div className="space-y-2 pt-1">
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-1.5 w-full" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-1.5 w-full" />
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <h3 className="font-display text-xl leading-tight font-normal">
                  {title}
                </h3>
                <p className="text-xs text-pretty text-muted-foreground">
                  {subtitle}
                </p>
              </div>
              {viewOptions && onViewChange ? (
                <SegmentedControl
                  aria-label={`Vis ${[
                    ...(canShowNLoad ? ['udledning'] : []),
                    'afgrødegrupper',
                    'afgrøder',
                    ...(canShowRotations ? ['sædskifter'] : []),
                  ]
                    .join(', ')
                    .replace(/, ([^,]+)$/, ' eller $1')}`}
                  value={view}
                  options={viewOptions}
                  onValueChange={onViewChange}
                  labelClassName="hidden @lg:inline"
                />
              ) : null}
            </div>

            <div className="relative min-h-24 flex-1">
              <div className="absolute inset-0 -mr-1.5 flex flex-col overflow-y-auto pr-1.5">
                {message ? (
                  <p className="pb-1.5 text-[11px] leading-4 text-pretty text-muted-foreground">
                    {message}
                  </p>
                ) : null}
                {showRotations ? (
                  rotationShares.length > 0 ? (
                    <RotationDistribution
                      shares={rotationShares}
                      colors={rotationColors}
                    />
                  ) : (
                    <p className="text-[11px] leading-4 text-muted-foreground">
                      Ingen marker at vise.
                    </p>
                  )
                ) : showCrops ? (
                  cropShares.length > 0 ? (
                    <CropDistribution
                      shares={cropShares}
                      winterCover={winterCoverShares}
                    />
                  ) : !pending ? (
                    <p className="text-[11px] leading-4 text-muted-foreground">
                      Ingen afgrøder at vise.
                    </p>
                  ) : null
                ) : scopedRow ? (
                  <ScopedSummary
                    row={scopedRow}
                    column={column}
                    db2={history ? null : (entry?.totalDb2 ?? quota.totals.db2)}
                    overYearCount={overYearCount}
                    coveredYearCount={coveredYearCount}
                    yearCount={yearCount}
                  />
                ) : !pending ? (
                  rows.map((row) => (
                    <PanelRow
                      key={row.catchment.catchmentId}
                      row={row}
                      label={catchmentLabel(row.catchment.catchmentId)}
                      colorClass={catchmentColor(row.catchment.catchmentId)}
                    />
                  ))
                ) : null}
                {view === 'nLoad' &&
                entry &&
                yearFieldCount !== null &&
                yearFieldCount < fieldCount ? (
                  <p className="border-t pt-1.5 text-[11px] leading-4 text-muted-foreground">
                    Kun {yearFieldCount} af {fieldCount} marker har data for
                    året.
                  </p>
                ) : null}
                {lastRun && !column && view === 'nLoad' ? (
                  <p className="border-t pt-1.5 text-[11px] leading-4 text-muted-foreground">
                    Sidste kørsel: {optimizationStatusLabel(lastRun)} - DB2
                    {lastRun.quotaTrades?.length
                      ? ' inkl. kvotehandel'
                      : ''}{' '}
                    {formatCompactDkk(
                      db2IncludingQuotaTrades(
                        lastRun.objectiveDb2,
                        lastRun.quotaTrades ?? [],
                      ),
                    )}
                    , udledning {formatWholeNumber(lastRun.totalNLoadKg)} kg N,
                    udvaskning {formatWholeNumber(lastRun.totalLeachingKg)} kg
                    N, {formatWholeNumber(lastRun.totalFeedUnits)} FE
                  </p>
                ) : null}
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  )
}

type YearWalkthroughProps = {
  entries: YearlySummaryEntry[] | undefined
  loading: boolean
  fields: FieldRecord[]
  selectedYearIndex: number | null
  onSelectedYearIndexChange: (index: number | null) => void
  catchmentLabel: (catchmentId: number | null) => string
  catchmentColor: (catchmentId: number | null) => string
  lastRun: OptimizeSimulationResponse | null
  history?: boolean
  unavailableMessage?: string | null
  scopeLabel?: string | null
  catchmentTotalsByYear?: CatchmentTotalsByYear
  yearValues?: FieldYearValues
  rotationOptions?: RotationOption[]
  // The colour of each rotation across the whole farm, as on the map.
  rotationColors?: Map<string, string>
  splitPanels?: boolean
  collapsed: boolean
  // Kvotehandel of the simulation's latest run, drawn next to the kvote.
  quotaTrades?: SimulationQuotaTrade[]
  // The yearly caps under Grænser that the trades moved.
  quotaCaps?: CatchmentYearlyNLoadCaps[]
}

const NO_QUOTA_TRADES: SimulationQuotaTrade[] = []
const NO_QUOTA_CAPS: CatchmentYearlyNLoadCaps[] = []

export const YearWalkthrough = ({
  entries,
  loading,
  fields,
  selectedYearIndex,
  onSelectedYearIndexChange,
  catchmentLabel,
  catchmentColor,
  lastRun,
  history = false,
  unavailableMessage = null,
  scopeLabel = null,
  catchmentTotalsByYear,
  yearValues,
  rotationOptions = NO_ROTATION_OPTIONS,
  rotationColors,
  splitPanels = false,
  collapsed,
  quotaTrades = NO_QUOTA_TRADES,
  quotaCaps = NO_QUOTA_CAPS,
}: YearWalkthroughProps) => {
  const compact = useViewportShorterThan(COMPACT_VIEWPORT_HEIGHT)
  const cellRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [chosenPanelView, setPanelView] = useState<PanelView>('nLoad')
  // The rotation tab is hidden in the crop history, so fall back from it.
  const panelView: PanelView =
    history && chosenPanelView === 'rotation' ? 'nLoad' : chosenPanelView
  const cropLevel: CropShareLevel = isCropLevel(panelView) ? panelView : 'group'

  const columns = useMemo(
    () => buildColumns(loading ? undefined : entries, history),
    [entries, loading, history],
  )
  const quota = useMemo(
    () => resolveFarmQuota(fields, !history),
    [fields, history],
  )
  const catchments = quota.catchments
  const scopedTrades = history
    ? []
    : quotaTrades.filter((trade) =>
        catchments.some(
          (catchment) => catchment.catchmentId === trade.catchmentId,
        ),
      )
  const db2Label = scopedTrades.length > 0 ? 'DB2 inkl. kvotehandel' : 'DB2'
  const yearDb2 = (entry: YearlySummaryEntry, calendarYear: number) =>
    db2IncludingQuotaTrades(entry.totalDb2, scopedTrades, calendarYear)
  const quotaCatchmentCount = catchments.filter(
    (catchment) => catchment.totals.nLoadQuotaKgN > 0,
  ).length
  const tradeFor = (catchmentId: number | null) =>
    scopedTrades.find((trade) => trade.catchmentId === catchmentId)
  const limitForYear = limitAfterTradesFor(scopedTrades)
  const averageLimitFor = averageLimitAfterTradesFor(scopedTrades)
  // calendarYear null: the average per year over the period.
  const tradeKgFor = (
    catchmentId: number | null,
    calendarYear: number | null,
  ) => {
    const trade = tradeFor(catchmentId)
    return trade ? quotaTradeKgIn(trade, calendarYear) : 0
  }
  // Only the oplande shown here, so a scoped view names only its own trade. A
  // trade chosen year by year can buy in one year and sell in another.
  const tradeKinds = (['bought', 'sold'] as const).filter((kind) =>
    catchments.some((catchment) => {
      const trade = tradeFor(catchment.catchmentId)
      return (
        catchment.totals.nLoadQuotaKgN > 0 &&
        trade !== undefined &&
        Object.values(trade.tradeKgByYear).some(
          (kg) => quotaTradeKind(kg) === kind,
        )
      )
    }),
  )
  const catchmentYears = (entry: YearlySummaryEntry | null): CatchmentYear[] =>
    catchments.map((catchment) => {
      // A simulation's entries count rotation years from 1.
      const calendarYear =
        entry === null
          ? null
          : history
            ? entry.year
            : firstCalendarYear(false) + entry.year - 1
      const tradeKg = tradeKgFor(catchment.catchmentId, calendarYear)
      const trade = tradeFor(catchment.catchmentId) ?? null
      const tradedLimitFor = (quotaKgN: number): TradedLimit | null =>
        trade === null || quotaKgN <= 0
          ? null
          : { capKgN: Math.round(quotaKgN), tradeKg }
      const capFor = (quotaKgN: number) =>
        history
          ? quotaKgN
          : yearLimitKgN(
              quotaCaps,
              catchment.catchmentId,
              calendarYear,
              quotaKgN,
            )
      const statusLimitFor = (quotaKgN: number) =>
        quotaKgN <= 0
          ? quotaKgN
          : calendarYear === null
            ? averageLimitFor(catchment.catchmentId, quotaKgN)
            : limitForYear(catchment.catchmentId, calendarYear, quotaKgN)
      if (entry === null) {
        const quotaKgN = catchment.totals.nLoadQuotaKgN
        const tradedLimit = tradedLimitFor(quotaKgN)
        const nLoadKg = catchment.totals.nLoad
        const statusLimitKgN = statusLimitFor(quotaKgN)
        return {
          catchment,
          nLoadKg,
          quotaKgN,
          capKgN: capFor(quotaKgN),
          statusLimitKgN,
          level: catchmentYearLevel(
            nLoadKg,
            quotaKgN,
            statusLimitKgN,
            catchment.totals.calculatedCount,
            catchment.totals.fieldCount,
            tradedLimit !== null,
          ),
          tradeKg,
          tradedLimit,
          trade,
          average: true,
        }
      }
      const yearTotals = catchmentTotalsByYear?.get(catchment.catchmentId)?.[
        entry.year
      ]
      const nLoadKg = yearTotals?.nLoadKg ?? 0
      const quotaKgN = yearTotals?.quotaKgN ?? 0
      const statusLimitKgN = statusLimitFor(quotaKgN)
      // No kvote, no limit: neither a cap nor a trade makes one.
      const tradedLimit = quotaKgN > 0 ? tradedLimitFor(quotaKgN) : null
      return {
        catchment,
        nLoadKg,
        quotaKgN,
        capKgN: quotaKgN > 0 ? capFor(quotaKgN) : 0,
        statusLimitKgN,
        level: catchmentYearLevel(
          nLoadKg,
          quotaKgN,
          statusLimitKgN,
          yearTotals?.fieldCount ?? 0,
          catchment.totals.fieldCount,
          tradedLimit !== null,
        ),
        tradeKg,
        tradedLimit,
        trade,
        average: false,
      }
    })

  const countFieldsWithYearValues = (year: number): number => {
    let count = 0
    catchmentTotalsByYear?.forEach((byYear) => {
      count += byYear[year]?.fieldCount ?? 0
    })
    return count
  }

  const selectedPosition = columns.findIndex(
    (column) => column.index === selectedYearIndex,
  )
  const lastPosition = columns.length - 1
  const selectedColumn =
    selectedPosition >= 0 ? columns[selectedPosition] : null
  const allYearsSelected = selectedColumn === null
  const cropShares = useMemo(
    () =>
      summarizeCropDistribution(
        fields,
        yearValues,
        selectedColumn?.index ?? null,
        cropLevel,
      ),
    [fields, yearValues, selectedColumn, cropLevel],
  )
  const winterCoverShares = useMemo(
    () =>
      summarizeWinterCover(fields, yearValues, selectedColumn?.index ?? null),
    [fields, yearValues, selectedColumn],
  )
  const rotationShares = useMemo(
    () => summarizeRotationDistribution(fields, rotationOptions),
    [fields, rotationOptions],
  )

  const selectYear = (index: number | null) => {
    onSelectedYearIndexChange(index)
  }

  const moveTo = (position: number) => {
    const clamped = Math.max(0, Math.min(lastPosition, position))
    selectYear(columns[clamped].index)
    cellRefs.current[clamped]?.focus()
  }

  const handleYearKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (columns.length === 0) return
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault()
        moveTo(selectedPosition < 0 ? 0 : selectedPosition + 1)
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault()
        moveTo(selectedPosition < 0 ? lastPosition : selectedPosition - 1)
        break
      case 'Home':
        event.preventDefault()
        moveTo(0)
        break
      case 'End':
        event.preventDefault()
        moveTo(lastPosition)
        break
      case 'Escape':
        event.preventDefault()
        selectYear(null)
        break
      default:
        break
    }
  }

  // Named in the legend when any year shown has a cap other than its kvote.
  const showCapLines = columns.some(
    (column) =>
      column.entry !== null && catchmentYears(column.entry).some(capDiffers),
  )
  const yearCount = columns.filter((column) => column.entry !== null).length
  // Years in which a shown opland is over its kvote, measured like the
  // panel's status: after the trade in that year.
  const overYearCount = columns.filter(
    (column) =>
      column.entry !== null &&
      catchmentYears(column.entry).some((row) => row.level === 'over'),
  ).length
  const coveredYearCount = columns.filter(
    (column) =>
      column.entry !== null &&
      catchmentYears(column.entry).some(coveredByTrade),
  ).length
  const barAreaHeight = compact ? 'h-30' : 'h-40'
  const wideBars = columns.length <= WIDE_BAR_YEAR_COUNT
  const barWidth = barWidthClass(catchments.length, wideBars)
  const quotaLinePct = quotaLineHeightPct(
    columns.flatMap((column) =>
      column.entry
        ? catchmentYears(column.entry)
            .filter((row) => row.quotaKgN > 0)
            .map(drawnRatio)
        : [],
    ),
  )
  const periodLabel =
    columns.length > 0
      ? `${columns[0].calendarYear}-${columns[columns.length - 1].calendarYear}`
      : ''
  const chartHint = scopeLabel ? null : 'Hvert opland mod sin egen kvote'
  const yearTitle = (column: YearColumn) => {
    const entry = column.entry
    if (loading) return `${column.calendarYear}: indlæser årstal`
    if (!entry) {
      return history
        ? `${column.calendarYear}: ingen historik`
        : `${column.calendarYear}: ingen årstal endnu`
    }
    const overCount = catchmentYears(entry).filter(
      (row) => row.level === 'over',
    ).length
    const coveredCount = catchmentYears(entry).filter(coveredByTrade).length
    const emission = `udledning ${formatWholeNumber(entry.totalNLoadKg)} kg N${describeYearQuota(quotaCatchmentCount, overCount, coveredCount)}${quotaCatchmentCount > 0 && scopedTrades.length > 0 && coveredCount === 0 ? ' efter kvotehandel' : ''}`
    return history
      ? `${column.calendarYear}: ${emission}`
      : `${column.calendarYear}: ${db2Label} ${formatCompactDkk(yearDb2(entry, column.calendarYear))}, ${emission}`
  }
  const yearTabIndex = (position: number) =>
    columns[position].index === selectedYearIndex ||
    (selectedPosition < 0 && position === 0)
      ? 0
      : -1
  const panelProps: Omit<
    YearPanelProps,
    'view' | 'viewOptions' | 'onViewChange' | 'style'
  > = {
    loading,
    column: selectedColumn,
    rows:
      selectedColumn === null
        ? catchmentYears(null)
        : selectedColumn.entry
          ? catchmentYears(selectedColumn.entry)
          : [],
    quota,
    scopeLabel,
    catchmentLabel,
    catchmentColor,
    yearCount,
    overYearCount,
    coveredYearCount,
    fieldCount: fields.length,
    yearFieldCount: selectedColumn?.entry
      ? countFieldsWithYearValues(selectedColumn.entry.year)
      : null,
    cropShares,
    winterCoverShares,
    rotationShares,
    rotationColors,
    lastRun,
    history,
    unavailableMessage,
  }

  const { measureRow, rowStyle, groupStyle, cardStyle, handles } =
    useOverviewCards(
      splitPanels ? 'threeCards' : 'twoCards',
      splitPanels
        ? ['Årsgennemgang', 'udledning', 'afgrøder']
        : ['Årsgennemgang', 'årsoversigten'],
    )

  const meterRows = panelProps.rows.filter(
    (row) => row.quotaKgN > 0 && row.level !== 'uncalculated',
  )

  if (collapsed) {
    return (
      <section
        aria-label="Gennemgang af årrække"
        aria-busy={loading}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border bg-card px-4 py-1.5"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <button
            type="button"
            aria-pressed={allYearsSelected}
            onClick={() => selectYear(null)}
            className={cn(
              'cursor-pointer rounded-md border px-2 py-0.5 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              allYearsSelected
                ? cn(CHOICE_SELECTED_CLASS, 'text-foreground')
                : 'border-transparent text-muted-foreground hover:bg-muted',
            )}
          >
            Alle år
          </button>
          <div
            role="radiogroup"
            aria-label="Vælg år"
            onKeyDown={handleYearKeyDown}
            className="flex flex-wrap items-center gap-0.5"
          >
            {columns.map((column, position) => {
              const isSelected = selectedYearIndex === column.index
              const title = yearTitle(column)
              const level =
                !loading && column.entry
                  ? worstYearLevel(catchmentYears(column.entry))
                  : null
              return (
                <AppTooltip key={column.index} content={title}>
                  <button
                    ref={(element) => {
                      cellRefs.current[position] = element
                    }}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={title}
                    tabIndex={yearTabIndex(position)}
                    onClick={() => selectYear(isSelected ? null : column.index)}
                    className={cn(
                      'relative cursor-pointer rounded-md border px-1.5 py-0.5 text-xs font-semibold tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      isSelected
                        ? cn(CHOICE_SELECTED_CLASS, 'text-foreground')
                        : 'border-transparent text-muted-foreground hover:bg-muted',
                    )}
                  >
                    {column.calendarYear}
                    {level ? (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute inset-x-1.5 bottom-0 h-0.5 rounded-full',
                          QUOTA_STATUS_STYLES[level].dot,
                        )}
                      />
                    ) : null}
                  </button>
                </AppTooltip>
              )
            })}
          </div>
        </div>
        <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
        <div
          role="status"
          aria-live="polite"
          className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1"
        >
          {loading ? (
            <>
              <span className="sr-only">Indlæser årstal</span>
              <Skeleton className="h-3.5 w-48" />
            </>
          ) : meterRows.length > 0 ? (
            meterRows.map((row) => (
              <CollapsedQuotaMeter
                key={row.catchment.catchmentId}
                row={row}
                label={scopeLabel ?? catchmentLabel(row.catchment.catchmentId)}
                colorClass={catchmentColor(row.catchment.catchmentId)}
                showLevel={meterRows.length === 1}
              />
            ))
          ) : (
            <span className="flex min-w-0 items-baseline gap-1.5 text-[13px]">
              {scopeLabel ? (
                <>
                  <span className="truncate font-medium">{scopeLabel}</span>
                  <span aria-hidden="true" className="text-muted-foreground">
                    ·
                  </span>
                </>
              ) : null}
              <span className="font-medium whitespace-nowrap text-muted-foreground">
                {describeCollapsedFallback(panelProps.rows, selectedColumn)}
              </span>
            </span>
          )}
        </div>
        {!loading && cropShares.length > 0 ? (
          <>
            <span aria-hidden="true" className="h-4 w-px shrink-0 bg-border" />
            <CollapsedCropBar shares={cropShares} />
          </>
        ) : null}
      </section>
    )
  }

  return (
    <div
      ref={measureRow}
      className="flex min-w-0 flex-1 basis-[36rem] flex-wrap gap-3"
      style={rowStyle}
    >
      <section
        aria-label="Gennemgang af årrække"
        aria-busy={loading}
        className="flex min-w-0 flex-[2_1_28rem] flex-col gap-3 rounded-2xl border bg-card px-4.5 pt-3.5 pb-3"
        style={cardStyle(0)}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h2 className="text-[13px] font-semibold">Årsgennemgang</h2>
            {chartHint ? (
              <p className="truncate text-xs text-muted-foreground">
                {chartHint}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-muted-foreground">
            {catchments.map((catchment) => (
              <span
                key={catchment.catchmentId}
                className="inline-flex min-w-0 items-center gap-1.5"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'h-2 w-3 shrink-0 rounded-[2px]',
                    catchmentColor(catchment.catchmentId),
                  )}
                />
                <span className="max-w-40 truncate">
                  {catchmentLabel(catchment.catchmentId)}
                </span>
              </span>
            ))}
            {quotaCatchmentCount > 0 ? (
              <>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="w-3.5 border-t-[1.5px] border-dashed border-foreground/50"
                  />
                  {tradeKinds.length > 0
                    ? 'Kvote'
                    : quotaCatchmentCount === 1
                      ? 'Oplandets kvote'
                      : 'Egen kvote'}
                </span>
                {tradeKinds.length > 0 ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={cn('w-3.5', LIMIT_LINE_CLASS)}
                    />
                    Må udlede
                  </span>
                ) : null}
                {tradeKinds.map((kind) => (
                  <span key={kind} className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-2 w-3 rounded-[2px]"
                      style={QUOTA_TRADE_BAND_STYLES[kind]}
                    />
                    {QUOTA_TRADE_LABELS[kind]}
                  </span>
                ))}
                {showCapLines ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={cn('w-3.5', CAP_LINE_CLASS)}
                    />
                    Loft under Grænser
                  </span>
                ) : null}
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="h-2 w-3 rounded-[2px] bg-destructive"
                  />
                  Over kvoten
                </span>
              </>
            ) : null}
          </div>
        </div>

        <div className="grid grid-cols-[78px_minmax(0,1fr)] gap-3.5">
          <button
            type="button"
            aria-pressed={allYearsSelected}
            onClick={() => selectYear(null)}
            className={cn(
              'flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border px-1.5 pt-1.5 pb-[7px] transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              allYearsSelected
                ? cn(CHOICE_SELECTED_CLASS, 'text-secondary-foreground')
                : 'bg-card text-muted-foreground hover:bg-muted',
            )}
          >
            <span className="flex w-full flex-1 flex-col items-center justify-center gap-1.5 pt-3">
              <CalendarRange className="size-[18px]" aria-hidden="true" />
              <span className="text-xs font-semibold">Alle år</span>
              <span className="text-[11px] text-muted-foreground tabular-nums">
                {periodLabel}
              </span>
            </span>
            <span
              aria-hidden="true"
              className="text-[11px] whitespace-nowrap text-muted-foreground"
            >
              {history ? 'Udledning' : 'DB2'}
            </span>
          </button>

          <div className="min-w-0">
            <div
              role="radiogroup"
              aria-label="Vælg år"
              onKeyDown={handleYearKeyDown}
              className="grid gap-1.5"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, columns.length)}, minmax(0, 1fr))`,
              }}
            >
              {columns.map((column, position) => {
                const isSelected = selectedYearIndex === column.index
                const entry = column.entry
                const rows = entry ? catchmentYears(entry) : []
                const overCount = rows.filter(
                  (row) => row.level === 'over',
                ).length
                const title = yearTitle(column)
                const tabIndex = yearTabIndex(position)
                const dimmed = selectedPosition >= 0 && !isSelected
                return (
                  <AppTooltip key={column.index} content={title}>
                    <button
                      ref={(element) => {
                        cellRefs.current[position] = element
                      }}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      aria-label={title}
                      tabIndex={tabIndex}
                      onClick={() =>
                        selectYear(isSelected ? null : column.index)
                      }
                      className={cn(
                        'flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-md border px-1 pt-1.5 pb-[7px] transition-[background-color,border-color,opacity] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        isSelected
                          ? 'border-primary bg-muted'
                          : 'border-transparent hover:bg-muted/60',
                        dimmed && 'opacity-45',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'relative flex w-full items-end justify-center border-b border-border/70',
                          wideBars ? 'gap-1.5 px-[8%]' : 'gap-1',
                          barAreaHeight,
                        )}
                      >
                        {quotaCatchmentCount > 0 && !loading ? (
                          <span
                            className="pointer-events-none absolute inset-x-0 z-30 border-t-[1.5px] border-dashed border-foreground/45 motion-safe:transition-[bottom] motion-safe:duration-300"
                            style={{ bottom: `${quotaLinePct}%` }}
                          />
                        ) : null}
                        {loading
                          ? catchments.map((catchment, index) => (
                              <span
                                key={catchment.catchmentId}
                                className={cn(
                                  'rounded-t-[3px] bg-muted-foreground/20 motion-safe:animate-pulse',
                                  barWidth,
                                )}
                                style={{
                                  height: `${PLACEHOLDER_BAR_HEIGHTS[(position + index) % PLACEHOLDER_BAR_HEIGHTS.length]}%`,
                                }}
                              />
                            ))
                          : rows.map((row) => (
                              <QuotaBar
                                key={row.catchment.catchmentId}
                                row={row}
                                title={`${column.calendarYear} · ${describeCatchmentYear(
                                  catchmentLabel(row.catchment.catchmentId),
                                  row,
                                )}`}
                                colorClass={catchmentColor(
                                  row.catchment.catchmentId,
                                )}
                                widthClass={barWidth}
                                quotaLinePct={quotaLinePct}
                              />
                            ))}
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          'text-[13px] font-semibold tabular-nums',
                          isSelected
                            ? 'text-foreground'
                            : 'text-muted-foreground',
                        )}
                      >
                        {column.calendarYear}
                      </span>
                      <span
                        aria-hidden="true"
                        className="text-[11px] whitespace-nowrap text-muted-foreground tabular-nums"
                      >
                        {loading ? (
                          <span className="inline-block h-3 w-10 rounded bg-muted-foreground/20 motion-safe:animate-pulse" />
                        ) : !entry ? (
                          '-'
                        ) : history ? (
                          <>
                            {formatWholeNumber(entry.totalNLoadKg)} kg N
                            {overCount > 0 ? (
                              <span className={QUOTA_STATUS_STYLES.over.text}>
                                {' · '}
                                {quotaCatchmentCount === 1
                                  ? 'over kvoten'
                                  : `${overCount} ${overCount === 1 ? 'opland' : 'oplande'} over kvoten`}
                              </span>
                            ) : null}
                          </>
                        ) : (
                          formatCompactDkk(yearDb2(entry, column.calendarYear))
                        )}
                      </span>
                    </button>
                  </AppTooltip>
                )
              })}
            </div>
          </div>
        </div>
      </section>

      {splitPanels ? (
        <div
          className="flex min-w-0 flex-[1_1_37.5rem] flex-wrap gap-3"
          style={groupStyle}
        >
          <YearPanel {...panelProps} view="nLoad" style={cardStyle(1)} />
          <YearPanel
            {...panelProps}
            view={panelView === 'nLoad' ? cropLevel : panelView}
            viewOptions={panelViewOptions(CROP_LEVEL_OPTIONS, history)}
            onViewChange={setPanelView}
            style={cardStyle(2)}
          />
        </div>
      ) : (
        <YearPanel
          {...panelProps}
          view={panelView}
          viewOptions={panelViewOptions(PANEL_VIEW_OPTIONS, history)}
          onViewChange={setPanelView}
          style={cardStyle(1)}
        />
      )}
      {handles}
    </div>
  )
}
