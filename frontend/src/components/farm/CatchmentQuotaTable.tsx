import { ChevronRight } from 'lucide-react'
import { useId, useState } from 'react'

import { CatchmentYearCurves } from '@/components/farm/CatchmentYearCurves'
import {
  ComparisonColumnsTable,
  ComparisonFigureRow,
} from '@/components/farm/ComparisonColumnsTable'
import {
  BEST_TEXT_CLASS,
  columnFigure,
  completeFigure,
  figureCellClass,
  highlightHandlers,
  LABEL_CELL_CLASS,
  type ComparedColumn,
  type OnHighlight,
} from '@/components/farm/comparison-column'
import { GlossaryInfo } from '@/components/GlossaryInfo'
import { LoadError } from '@/components/ui/load-error'
import { TableCell, TableHead, TableRow } from '@/components/ui/table'
import {
  formatSigned,
  formatWholeNumber,
  QUOTA_STATUS_STYLES,
} from '@/lib/field-domain'
import {
  bestColumnIndex,
  comparisonCalendar,
  coveredYearCount,
  describeCatchmentYearsOver,
  formatFeedUnits,
  formatKgN,
  formatYears,
  summarizeCatchmentComparison,
  type ComparedCatchment,
  type FeedUnitRequirementPlacement,
} from '@/lib/simulation-comparison'
import type { CatchmentYearStatus } from '@/lib/simulation-overview'
import {
  describeAfterTrade,
  limitAfterTradesFor,
} from '@/lib/quota-trade-result'
import { cn } from '@/lib/utils'

const statusClass = (status: CatchmentYearStatus) =>
  status.level === 'over'
    ? QUOTA_STATUS_STYLES.over.text
    : status.level === 'ok' || status.level === 'near'
      ? BEST_TEXT_CLASS
      : 'text-muted-foreground'

type CatchmentRowProps = {
  catchment: ComparedCatchment
  columns: ComparedColumn[]
  calendarYears: number[]
  quotaKgN: number | undefined
  open: boolean
  onToggle: () => void
  highlightedKey: string | null
  onHighlight: OnHighlight
  hoveredYear: number | null
  onHoverYear: (index: number | null) => void
  bestKey: string | null
  overlay: boolean
  onToggleOverlay: () => void
}

const CatchmentRow = ({
  catchment,
  columns,
  calendarYears,
  quotaKgN,
  open,
  onToggle,
  highlightedKey,
  onHighlight,
  hoveredYear,
  onHoverYear,
  bestKey,
  overlay,
  onToggleOverlay,
}: CatchmentRowProps) => {
  const detailId = useId()
  const trades = columns.map((column) =>
    column.quotaTrades.find(
      (trade) => trade.catchmentId === catchment.catchmentId,
    ),
  )
  const afterTrades = trades.map((trade) =>
    trade ? describeAfterTrade(trade, null) : '',
  )
  const comparisons = columns.map((column, index) =>
    column.catchments === undefined
      ? undefined
      : summarizeCatchmentComparison(
          catchment.catchmentId,
          column.catchments,
          column.partialQuotas.get(catchment.catchmentId),
          column.quotaTrades.length > 0
            ? limitAfterTradesFor(column.quotaTrades)
            : undefined,
          trades[index] !== undefined,
          calendarYears,
        ),
  )
  return (
    <>
      <TableRow
        className="cursor-pointer border-border hover:bg-transparent has-aria-expanded:bg-transparent"
        onClick={onToggle}
      >
        <TableHead scope="row" className={cn(LABEL_CELL_CLASS, 'py-3.5')}>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            onClick={(event) => {
              event.stopPropagation()
              onToggle()
            }}
            className="flex items-start gap-2 rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <ChevronRight
              aria-hidden="true"
              className={cn(
                'mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                open && 'rotate-90',
              )}
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold">
                {catchment.label}
              </span>
              {quotaKgN === undefined ? null : (
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Kvote {formatKgN(quotaKgN)} pr. år
                </span>
              )}
            </span>
          </button>
        </TableHead>
        {columns.map((column, index) => {
          const comparison = comparisons[index]
          return (
            <TableCell
              key={column.key}
              className={cn(figureCellClass(column, highlightedKey), 'py-3')}
              {...highlightHandlers(column.key, onHighlight)}
            >
              {comparison === undefined ? (
                <div onClick={(event) => event.stopPropagation()}>
                  <LoadError
                    message="Kunne ikke hente tallene."
                    onRetry={column.onRetry}
                    retrying={column.retrying}
                  />
                </div>
              ) : comparison === null ? (
                <span className="text-sm text-muted-foreground">
                  Ingen kvote
                </span>
              ) : (
                <>
                  <span className="block font-display text-2xl leading-tight tabular-nums">
                    {formatYears(comparison.status.overYears.length)}
                  </span>
                  <span
                    className={cn(
                      'mt-1 block text-xs font-semibold',
                      statusClass(comparison.status),
                    )}
                  >
                    {describeCatchmentYearsOver(
                      comparison.status,
                      afterTrades[index],
                      coveredYearCount(comparison.years),
                    )}
                  </span>
                </>
              )}
            </TableCell>
          )
        })}
      </TableRow>
      {open ? (
        <TableRow className="border-border hover:bg-transparent">
          <TableCell colSpan={columns.length + 1} className="p-0">
            <CatchmentYearCurves
              id={detailId}
              calendarYears={calendarYears}
              hoveredYear={hoveredYear}
              onHoverYear={onHoverYear}
              highlightedKey={highlightedKey}
              onHighlight={onHighlight}
              bestKey={bestKey}
              overlay={overlay}
              onToggleOverlay={onToggleOverlay}
              rows={columns.map((column, index) => ({
                key: column.key,
                title: column.title,
                history: column.history,
                years: comparisons[index]?.years ?? null,
                averagePct: comparisons[index]?.average?.quotaPct ?? null,
                status: comparisons[index]?.status ?? null,
                afterTrade: afterTrades[index],
              }))}
            />
          </TableCell>
        </TableRow>
      ) : null}
    </>
  )
}

const toggled = (ids: ReadonlySet<number>, id: number): ReadonlySet<number> => {
  const next = new Set(ids)
  if (!next.delete(id)) next.add(id)
  return next
}

type CatchmentQuotaTableProps = {
  columns: ComparedColumn[]
  catchments: ComparedCatchment[]
  quotaByCatchment: ReadonlyMap<number, number>
  showFeedUnits: boolean
  feedUnitRequirements: FeedUnitRequirementPlacement
  highlightedKey: string | null
  onHighlight: OnHighlight
  bestBalanceKey: string | null
}

export const CatchmentQuotaTable = ({
  columns,
  catchments,
  quotaByCatchment,
  showFeedUnits,
  feedUnitRequirements,
  highlightedKey,
  onHighlight,
  bestBalanceKey,
}: CatchmentQuotaTableProps) => {
  const [hoveredYear, setHoveredYear] = useState<number | null>(null)
  const calendarYears = comparisonCalendar(columns)
  const [openIds, setOpenIds] = useState<ReadonlySet<number>>(
    () => new Set(catchments.slice(0, 1).map(({ catchmentId }) => catchmentId)),
  )
  const [overlayIds, setOverlayIds] = useState<ReadonlySet<number>>(
    () => new Set(),
  )
  const feedUnits = columns.map((column) =>
    columnFigure(column, column.totals.feedUnits),
  )
  const bestFeedUnits = bestColumnIndex(
    columns.map((column, index) => completeFigure(column, feedUnits[index])),
    'highest',
    formatFeedUnits,
  )
  const historyFeedUnits = feedUnits[0]
  return (
    <ComparisonColumnsTable
      label={
        <span className="inline-flex items-center gap-1">
          Opland
          <GlossaryInfo term="catchment" />
        </span>
      }
      columns={columns}
      highlightedKey={highlightedKey}
      onHighlight={onHighlight}
    >
      {catchments.length === 0 ? (
        <TableRow className="hover:bg-transparent">
          <TableCell
            colSpan={columns.length + 1}
            className="px-4.5 py-4 text-sm text-muted-foreground"
          >
            Ingen af markerne ligger i et opland med kvote.
          </TableCell>
        </TableRow>
      ) : null}
      {catchments.map((catchment) => (
        <CatchmentRow
          key={catchment.catchmentId}
          catchment={catchment}
          columns={columns}
          calendarYears={calendarYears}
          quotaKgN={quotaByCatchment.get(catchment.catchmentId)}
          open={openIds.has(catchment.catchmentId)}
          onToggle={() =>
            setOpenIds((ids) => toggled(ids, catchment.catchmentId))
          }
          highlightedKey={highlightedKey}
          onHighlight={onHighlight}
          hoveredYear={hoveredYear !== null && hoveredYear < calendarYears.length ? hoveredYear : null}
          onHoverYear={setHoveredYear}
          bestKey={bestBalanceKey}
          overlay={overlayIds.has(catchment.catchmentId)}
          onToggleOverlay={() =>
            setOverlayIds((ids) => toggled(ids, catchment.catchmentId))
          }
        />
      ))}
      {showFeedUnits ? (
        <ComparisonFigureRow
          label={
            <span className="inline-flex items-center gap-1">
              Foderenheder pr. år
              <GlossaryInfo term="feedUnits" />
            </span>
          }
          note={feedUnitRequirements.label}
          columns={columns}
          highlightedKey={highlightedKey}
          onHighlight={onHighlight}
        >
          {(column, index) => {
            const value = feedUnits[index]
            const best = index === bestFeedUnits
            const note = feedUnitRequirements.cells[index]
            return value === null ? (
              <span className="text-sm text-muted-foreground">Ingen tal</span>
            ) : (
              <>
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span
                    className={cn(
                      'font-display text-xl leading-tight tabular-nums',
                      best && BEST_TEXT_CLASS,
                    )}
                  >
                    {formatFeedUnits(value)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {column.history || historyFeedUnits === null
                      ? null
                      : `${formatSigned(Math.round(value - historyFeedUnits), formatWholeNumber)} FE`}
                    {best ? (
                      <>
                        {column.history || historyFeedUnits === null
                          ? null
                          : ' · '}
                        <span className={cn('font-semibold', BEST_TEXT_CLASS)}>
                          højest
                        </span>
                      </>
                    ) : null}
                  </span>
                </span>
                {note ? (
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {note}
                  </span>
                ) : null}
              </>
            )
          }}
        </ComparisonFigureRow>
      ) : null}
      <ComparisonFigureRow
        label="Marker ændret"
        note="i forhold til afgrødehistorikken"
        columns={columns}
        highlightedKey={highlightedKey}
        onHighlight={onHighlight}
      >
        {(column) =>
          column.changedCount === null ? (
            <span className="font-display text-xl text-muted-foreground">
              -
            </span>
          ) : (
            <span className="font-display text-xl leading-tight tabular-nums">
              {column.changedCount} af {column.fields.length}
            </span>
          )
        }
      </ComparisonFigureRow>
    </ComparisonColumnsTable>
  )
}
