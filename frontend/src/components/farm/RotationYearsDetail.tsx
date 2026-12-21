import { useContext, useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { useCropCodes } from '@/api/hooks'
import type { RotationCandidateYearResult, RotationYear } from '@/api/types'
import { GlossaryInfo, type GlossaryTerm } from '@/components/GlossaryInfo'
import { TEXT_LINK_CLASS } from '@/components/farm/economics-ui'
import { FieldEconomicsContext } from '@/components/farm/field-economics'
import { WinterCoverSwatch } from '@/components/farm/WinterCoverBand'
import { AppTooltip } from '@/components/ui/app-tooltip'
import { DisclosureButton } from '@/components/ui/disclosure-button'
import { shortCropName } from '@/lib/crop-groups'
import { rotationYearLabel } from '@/lib/crop-label'
import {
  customisedBreakdownLine,
  type BreakdownRow,
  type BreakdownTarget,
} from '@/lib/economics'
import {
  firstCalendarYear,
  nNormTargetKgNHa,
  NO_ECONOMICS,
  yearEconomicsMissing,
  yearNLoadKgHa,
  yieldResponse,
} from '@/lib/field-domain'
import {
  L_FORMULA_CONSTANTS,
  M_LABELS,
  M_P,
  MP_LABELS,
  MP_P,
  NTHETA_COEFFICIENTS,
  W_P,
  WP_FALLBACK,
  WP_LABELS,
  WP_P,
  maizeHarvestLabel,
} from '@/lib/nles5-detail-labels'
import {
  CATCH_CROP,
  EARLY_SOWING,
  INTERMEDIATE_CROP,
  INTERMEDIATE_OR_EARLY_SOWING,
  UNDERSOWN_OR_FALLOW,
  fixedWinterCoverCategories,
  fixedWinterCoverOf,
  isIntermediateOrEarlySowingYear,
  measureCover,
  yearCoverForW,
  yearCoversFromDetail,
  type FixedWinterCoverContext,
  type WinterCoverDefinition,
  type YearCover,
} from '@/lib/winter-cover'

const num = (value: unknown): number =>
  typeof value === 'number' ? value : Number(value ?? 0)

const hasValue = (value: unknown): value is number => typeof value === 'number'

const fmt = (value: unknown, digits = 2) =>
  new Intl.NumberFormat('da-DK', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(num(value))

const fmtSigned = (value: unknown, digits = 3) => {
  const n = num(value)
  return `${n >= 0 ? '+' : ''}${fmt(n, digits)}`
}

const SHORT_TAB_LABEL_MAX_LENGTH = 24
const UNDERSOWN_ABBREVIATION_LENGTH = 10
// abbreviate() would shorten it to "Mellemafg." and drop tidlig såning.
const INTERMEDIATE_OR_EARLY_SOWING_ABBREVIATION = 'Mellem/tidlig'

const abbreviate = (name: string) =>
  name.length > UNDERSOWN_ABBREVIATION_LENGTH
    ? `${name.slice(0, UNDERSOWN_ABBREVIATION_LENGTH - 1)}.`
    : name

const lowerFirst = (text: string) =>
  text.charAt(0).toLocaleLowerCase('da-DK') + text.slice(1)

// The W row's text. A crop with a fixed W (bilag 2, tabel 7) keeps it next
// to an efterafgrøde, a mellemafgrøde or an udlæg, which count through their
// own terms. What the W stands for is left out there: "jorden ligger bar" next
// to an efterafgrøde reads as if none could be sown. Without a fixed W, a
// chosen efterafgrøde is shown as the cover and W as what the formula used
// instead.
const wRowText = (
  shown: WinterCoverDefinition,
  wCover: YearCover,
  wUsed: number,
  context: FixedWinterCoverContext,
): string => {
  const fixed = context.fixed
  if (fixed && fixed.w === wUsed) {
    const measure =
      shown === CATCH_CROP
        ? 'Efterafgrøden tæller via EEA, ikke via W.'
        : shown === INTERMEDIATE_CROP
          ? 'Mellemafgrøden tæller via EMA, ikke via W.'
          : context.undersownCover === UNDERSOWN_OR_FALLOW
            ? 'Udlægget ændrer ikke W.'
            : context.undersownCover === EARLY_SOWING
              ? 'Tidlig såning tæller via ETS, ikke via W.'
              : null
    if (measure) {
      return `Fast W for ${fixed.cropName} (bilag 2, tabel 7). ${measure}`
    }
  }
  return shown === CATCH_CROP
    ? `Regnet som om der ikke var efterafgrøde: ${lowerFirst(wCover.description)}`
    : wCover.description
}

const shortTabLabel = (year: RotationYear): string => {
  const crop = shortCropName(year.cropName)
  if (!year.undersownCropName) return crop
  const undersownCrop = isIntermediateOrEarlySowingYear(year)
    ? INTERMEDIATE_OR_EARLY_SOWING_ABBREVIATION
    : abbreviate(shortCropName(year.undersownCropName))
  const withUndersownCrop = `${crop} (${undersownCrop})`
  return withUndersownCrop.length <= SHORT_TAB_LABEL_MAX_LENGTH
    ? withUndersownCrop
    : crop
}

const fullTabLabel = (
  year: RotationYear,
  index: number,
  calendarYear: number,
): string => `År ${index + 1} (${calendarYear}) - ${rotationYearLabel(year)}`

const calculateNLoad = (
  lNuar: number,
  retention: number | null,
  areaHa: number,
): { nLoadPerHa: number; nLoadField: number } => {
  const nLoadPerHa = yearNLoadKgHa(lNuar, retention)
  return { nLoadPerHa, nLoadField: nLoadPerHa * areaHa }
}

type Row = {
  label: React.ReactNode
  detail?: React.ReactNode
  value: string
  strong?: boolean
}

const DetailTable = ({ rows }: { rows: Row[] }) => (
  <table className="w-full border-collapse text-xs">
    <tbody>
      {rows.map((row, index) => (
        <tr key={index} className="border-t first:border-t-0">
          <td className="py-1.5 pr-2 align-top text-muted-foreground">
            {row.label}
          </td>
          {row.detail !== undefined ? (
            <td className="py-1.5 pr-2 align-top text-muted-foreground">
              {row.detail}
            </td>
          ) : null}
          <td
            className={`py-1.5 text-right align-top tabular-nums ${row.strong ? 'font-semibold' : ''}`}
          >
            {row.value}
          </td>
        </tr>
      ))}
    </tbody>
  </table>
)

const Callout = ({ children }: { children: React.ReactNode }) => (
  <div className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-foreground">
    {children}
  </div>
)

const SectionHeading = ({ children }: { children: React.ReactNode }) => (
  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
    {children}
  </h4>
)

export const BigMetricTile = ({
  label,
  value,
  caption,
  term,
}: {
  label: string
  value: string
  caption?: string
  term?: GlossaryTerm
}) => (
  <div className="rounded-lg border bg-background p-3.5">
    <div className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
      {label}
      {term ? <GlossaryInfo term={term} /> : null}
    </div>
    <p className="mt-1 text-2xl font-bold leading-tight tabular-nums text-foreground">
      {value}
    </p>
    {caption ? (
      <p className="mt-1 text-xs leading-snug text-muted-foreground">
        {caption}
      </p>
    ) : null}
  </div>
)

const DefinitionRow = ({
  label,
  value,
  title,
  muted,
  strong,
  term,
  note,
}: {
  label: string
  value: string
  title?: string
  term?: GlossaryTerm
  muted?: boolean
  strong?: boolean
  // Shown in muted text before the value, e.g. a breakdown or share.
  note?: string
}) => (
  <div className="flex items-baseline justify-between gap-3 border-t py-1.5 text-xs first:border-t-0">
    <span
      className={
        strong ? 'font-medium text-foreground' : 'text-muted-foreground'
      }
    >
      {label}
      {term ? <GlossaryInfo term={term} /> : null}
    </span>
    <span className="flex shrink-0 items-baseline gap-2">
      {note ? (
        <span className="font-normal text-muted-foreground">{note}</span>
      ) : null}
      <AppTooltip content={title}>
        <span
          className={`shrink-0 tabular-nums ${
            muted
              ? 'text-muted-foreground'
              : strong
                ? 'font-semibold'
                : 'font-medium'
          }`}
        >
          {value}
        </span>
      </AppTooltip>
    </span>
  </div>
)

const HISTORY_MANURE_NOTE =
  'Afgrødehistorikken skiller ikke den mineralske del af organisk gødning ud. Den står under Handelsgødning'

// The key figures layer shows the same annual metrics as the old app
// (Normudbytte, Forfrugt FV, Tildelt N), plus DB and feed units, which DST2
// already calculates but did not previously collect in one place. The full
// formula walkthrough (M/W/MP/WP, N-theta, L_nuar, DB2 items) is layer 2,
// expanded from here rather than shown by default.
const KeyMetricsSection = ({
  year,
  nextCropName,
  calendarYear,
  areaHa,
  retention,
  hideNNormLevel,
  hideEconomics,
  history,
  footer,
}: {
  year: RotationCandidateYearResult
  nextCropName?: string
  calendarYear: number
  areaHa: number
  retention: number | null
  hideNNormLevel: boolean
  hideEconomics: boolean
  history: boolean
  footer?: React.ReactNode
}) => {
  const [showMineralSplit, setShowMineralSplit] = useState(false)
  const mineralSplitId = useId()
  const yieldAmount = num(year.dbDetail.yieldAmount)
  const yieldUnit = String(year.dbDetail.yieldUnit ?? '')
  const isFodderCrop = yieldUnit === 'FE/ha'
  const economicsMissing = yearEconomicsMissing(year)
  const precedingCropValue = year.precedingCropValueKgNHa
  // Manure has two parts: a utilised/mineral part that counts toward
  // satisfying the norm like mineral fertiliser, and an organically bound part
  // that does not (but still enters the leaching calculation as G0).
  const manureUtilised = year.appliedManureUtilisedKgNHa
  const mineralFertiliser = year.appliedMineralFertiliserKgNHa
  const organicBound = year.manureOrganicBoundKgNHa
  const autumnAllocated = year.autumnAllocatedKgNHa ?? 0
  const autumnForNextCrop = num(year.leachingDetail.MNCA)
  const appliedFertiliser = manureUtilised + mineralFertiliser
  const availableN = precedingCropValue + appliedFertiliser

  const response = yieldResponse(yieldAmount, year.dbDetail.yieldFactor)
  const hasYieldResponse = year.dbDetail.hasYieldResponse === true
  const cropNorm = year.cropNormKgNHa

  const leaching = year.leachingKgNHa
  const { nLoadPerHa: nLoad } = calculateNLoad(leaching, retention, areaHa)

  const retentionText =
    retention === null
      ? 'retention ikke sat, regner med 0%'
      : `${fmt(retention, 1)}% tilbageholdes (retention)`

  const tonsTotal = year.manureTonsPerHa * areaHa
  const tonsPerHa = year.manureTonsPerHa
  const showFeedUnits = isFodderCrop && yieldAmount > 0

  return (
    <div className="grid gap-4 @2xl:grid-cols-12">
      <div className="space-y-3 @2xl:col-span-5">
        <BigMetricTile
          label={`Udledning (${calendarYear})`}
          term="nLoad"
          value={`${fmt(nLoad, 1)} kg N/ha`}
          caption={`Udvaskning ${fmt(leaching, 1)} kg N/ha - ${retentionText}`}
        />
        {hideEconomics ? (
          <BigMetricTile
            label={`Udbytte (${calendarYear})`}
            value={yieldAmount ? `${fmt(yieldAmount, 0)} ${yieldUnit}` : '-'}
            caption={
              !yieldAmount
                ? undefined
                : response
                  ? `${fmt(response.factor * 100, 1)} % af normudbytte ${fmt(response.normYield, 0)}`
                  : 'Normudbytte'
            }
          />
        ) : (
          <BigMetricTile
            label={`DB2 (${calendarYear})`}
            term="db2"
            value={
              economicsMissing ? NO_ECONOMICS : `${fmt(year.dbDkkHa, 0)} kr/ha`
            }
            caption={
              economicsMissing
                ? undefined
                : !yieldAmount
                  ? 'Normudbytte -'
                  : response
                    ? `Udbytte ${fmt(yieldAmount, 0)} ${yieldUnit} - ${fmt(response.factor * 100, 1)} % af normudbytte ${fmt(response.normYield, 0)}`
                    : `Normudbytte ${fmt(yieldAmount, 0)} ${yieldUnit}`
            }
          />
        )}
      </div>

      <div className="rounded-lg border bg-background p-3.5 @2xl:col-span-7">
        <div className="flex items-center justify-between gap-3 border-b pb-2">
          <SectionHeading>Gødning</SectionHeading>
          <span className="text-xs text-muted-foreground">
            {shortCropName(year.year.cropName)} {calendarYear}
          </span>
        </div>
        <div>
          <DefinitionRow
            label="Afgrøde-norm"
            term="nNorm"
            value={cropNorm !== null ? `${fmt(cropNorm, 0)} kg N/ha` : '-'}
          />
          {cropNorm !== null && cropNorm > 0 && !hideNNormLevel ? (
            <DefinitionRow
              label="N-norm%"
              term="nNormLevel"
              value={
                hasYieldResponse
                  ? `${fmt(year.nNormPct, 0)} % = ${fmt(nNormTargetKgNHa(cropNorm, year.nNormPct), 0)} kg N/ha`
                  : '100 % (ingen udbyttekurve)'
              }
            />
          ) : null}
          <DefinitionRow
            label="Forfrugtsværdi"
            value={`${fmt(precedingCropValue, 0)} kg N/ha`}
          />
          <DisclosureButton
            open={showMineralSplit}
            onToggle={() => setShowMineralSplit((open) => !open)}
            label="Tildelt mineralsk N"
            aria-controls={mineralSplitId}
            trailing={
              <span className="font-semibold tabular-nums">
                {`${fmt(appliedFertiliser, 0)} kg N/ha`}
              </span>
            }
            className="w-full rounded-none border-t py-1.5 text-xs"
          />
          {showMineralSplit ? (
            <div id={mineralSplitId} className="pl-6">
              <DefinitionRow
                label="Handelsgødning"
                value={`${fmt(mineralFertiliser, 0)} kg N/ha`}
                muted
              />
              <DefinitionRow
                label="Org. NH₄-N"
                value={history ? '-' : `${fmt(manureUtilised, 0)} kg N/ha`}
                muted
                title={
                  history
                    ? HISTORY_MANURE_NOTE
                    : 'Mineralsk andel af organisk gødning. Tæller med i normen'
                }
              />
              <DefinitionRow
                label="Org. bundet N"
                value={`${fmt(organicBound, 0)} kg N/ha`}
                note="ikke i normen"
                muted
                title="Organisk bundet andel af organisk gødning. Tæller ikke med i tildelt mineralsk N eller normen, men indgår i udvaskningen"
              />
              <DefinitionRow
                label="Total org. N"
                value={
                  history
                    ? '-'
                    : `${fmt(manureUtilised + organicBound, 0)} kg N/ha`
                }
                muted
                title={
                  history
                    ? HISTORY_MANURE_NOTE
                    : `Org. NH₄-N ${fmt(manureUtilised, 0)} + org. bundet N ${fmt(organicBound, 0)}`
                }
              />
            </div>
          ) : null}
          {autumnAllocated > 0 ? (
            <DefinitionRow
              label={`Heraf efterårstildeling ${calendarYear - 1}`}
              term="autumnAllocation"
              value={`${fmt(autumnAllocated, 0)} kg N/ha`}
              muted
              title="Tæller med i normen for dette år, men i udvaskningen for året før (MNCA)"
            />
          ) : null}
          <DefinitionRow
            label="Tilgængeligt N"
            value={`${fmt(availableN, 0)} kg N/ha`}
            note={
              cropNorm
                ? `${fmt((availableN / cropNorm) * 100, 0)} % af normen`
                : undefined
            }
            title={
              history
                ? `Forfrugt ${fmt(precedingCropValue, 0)} + handelsgødning ${fmt(mineralFertiliser, 0)}`
                : `Forfrugt ${fmt(precedingCropValue, 0)} + org. NH₄-N ${fmt(manureUtilised, 0)} + handelsgødning ${fmt(mineralFertiliser, 0)}`
            }
          />
          {autumnForNextCrop > 0 ? (
            <DefinitionRow
              label={`Efterårstildeling ${calendarYear}`}
              term="autumnAllocation"
              value={`${fmt(autumnForNextCrop, 0)} kg N/ha`}
              note={
                nextCropName
                  ? `til ${shortCropName(nextCropName)} ${calendarYear + 1}`
                  : 'til næste afgrøde'
              }
              title="Tæller med i normen for næste afgrøde, men i udvaskningen for dette år (MNCA)"
            />
          ) : null}
          {response ? (
            <DefinitionRow
              label="Udbytte"
              value={`${fmt(response.factor * 100, 1)} % af normudbytte`}
              title={`${fmt(yieldAmount, 1)} af ${fmt(response.normYield, 1)} ${yieldUnit}`}
            />
          ) : null}
          {showFeedUnits ? (
            <DefinitionRow
              label="Foderenheder"
              term="feedUnits"
              value={`${fmt(yieldAmount, 0)} FE/ha`}
            />
          ) : null}
          <DefinitionRow
            label="Ton gødning"
            value={`${fmt(tonsTotal, 1)} ton - ${fmt(tonsPerHa, 2)} ton/ha`}
            muted
          />
        </div>
        {footer ? <div className="border-t pt-2">{footer}</div> : null}
      </div>
    </div>
  )
}

const StepRow = ({
  text,
  value,
  strong,
}: {
  text: React.ReactNode
  value: React.ReactNode
  strong?: boolean
}) => (
  <div className="flex items-baseline justify-between gap-3">
    <p className={`text-sm ${strong ? 'font-semibold' : ''}`}>{text}</p>
    <span
      className={`shrink-0 tabular-nums text-sm ${strong ? 'font-semibold' : ''}`}
    >
      {value}
    </span>
  </div>
)

type Measure = { name: string; cover?: WinterCoverDefinition; pct: number }

const CalculationStepsSection = ({
  detail,
  areaHa,
  retention,
  coverContext,
}: {
  detail: Record<string, unknown>
  areaHa: number
  retention: number | null
  coverContext: FixedWinterCoverContext
}) => {
  const l = num(detail.L)
  const lNuar = num(detail.L_nuar)
  const { nLoadPerHa, nLoadField } = calculateNLoad(lNuar, retention, areaHa)

  const [winterCover] = yearCoversFromDetail(detail, coverContext)
  const allMeasures: Measure[] = [
    {
      name: 'Efterafgrøde',
      cover: CATCH_CROP,
      pct: num(detail.EEA) * num(detail.Fdato_factor) * 100,
    },
    ...(winterCover?.cover === INTERMEDIATE_OR_EARLY_SOWING
      ? [
          {
            name: INTERMEDIATE_OR_EARLY_SOWING.label,
            cover: INTERMEDIATE_OR_EARLY_SOWING,
            pct: (num(detail.EMA) + num(detail.ETS)) * 100,
          },
        ]
      : [
          {
            name: 'Mellemafgrøde',
            cover: INTERMEDIATE_CROP,
            pct: num(detail.EMA) * 100,
          },
          {
            name: 'Tidlig såning',
            cover: EARLY_SOWING,
            pct: num(detail.ETS) * 100,
          },
        ]),
    { name: 'Præcisionsjordbrug', pct: num(detail.EPJ) * 100 },
  ]
  const measures = allMeasures.filter((v) => v.pct > 0.001)

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <SectionHeading>1. Udvaskning fra rodzonen</SectionHeading>
        {winterCover ? (
          <StepRow
            text={winterCover.description}
            value={
              <span className="inline-flex items-center gap-1.5">
                <WinterCoverSwatch cover={winterCover.cover} />
                {winterCover.cover.label}
              </span>
            }
          />
        ) : null}
        <StepRow
          text="Ud fra afgrøderne, jordtypen og gødningen er udvaskningen beregnet til"
          value={`${fmt(l, 1)} kg N pr. ha`}
        />
      </div>

      <div className="space-y-1.5 border-t pt-3">
        <SectionHeading>2. Virkemidler</SectionHeading>
        {measures.length > 0 ? (
          <div className="space-y-1">
            {measures.map((v) => (
              <StepRow
                key={v.name}
                text={
                  v.cover ? (
                    <span className="inline-flex items-center gap-1.5">
                      <WinterCoverSwatch cover={v.cover} />
                      {v.name} reducerer med
                    </span>
                  ) : (
                    `${v.name} reducerer med`
                  )
                }
                value={`${fmt(v.pct, 1)}%`}
              />
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Ingen virkemidler på denne mark
          </p>
        )}
        <StepRow
          text="Udvaskning efter virkemidler"
          value={`${fmt(lNuar, 1)} kg N pr. ha`}
          strong
        />
      </div>

      <div className="space-y-1.5 border-t pt-3">
        <SectionHeading>3. Retention</SectionHeading>
        <p className="text-sm">
          {retention === null
            ? 'Retention er ikke sat for marken - der regnes med 0%'
            : `${fmt(retention, 1)}% af kvælstoffet tilbageholdes naturligt på vejen mod kysten`}
        </p>
      </div>

      <div className="space-y-1.5 border-t pt-3">
        <SectionHeading>4. Markens udledning</SectionHeading>
        <Callout>
          {fmt(nLoadPerHa, 1)} kg N pr. ha gange arealet på {fmt(areaHa, 1)} ha
          = <strong>{fmt(nLoadField, 1)} kg N</strong>
        </Callout>
      </div>
    </div>
  )
}

const LeachingDetailSection = ({
  detail,
  areaHa,
  retention,
  coverContext,
}: {
  detail: Record<string, unknown>
  areaHa: number
  retention: number | null
  coverContext: FixedWinterCoverContext
}) => {
  const m = num(detail.M)
  const wUsed = num(detail.W_used ?? detail.W)
  const mp = num(detail.MP)
  const wp = num(detail.WP)
  const wc = num(detail.WC)
  const wCover = yearCoverForW(wUsed)
  const wState = yearCoversFromDetail(detail, coverContext)[0] ?? wCover

  const mCoef = M_P[m] ?? 0
  const wCoef = W_P[wUsed] ?? 0
  const mpCoef = MP_P[mp] ?? 0
  const wpCoef = WP_P[wp] ?? WP_FALLBACK
  const cTotal = mCoef + wCoef + mpCoef + wpCoef

  const { bt, bCS, bCA, budb, bm1M, bf0, bf1, bg0, bg1, theta2 } =
    NTHETA_COEFFICIENTS
  const nt = num(detail.NT)
  const mncs = num(detail.MNCS)
  const mnca = num(detail.MNCA)
  const mnudb = num(detail.MNudb)
  const m1 = num(detail.M1)
  const m2 = num(detail.M2)
  const f0 = num(detail.F0)
  const f1 = num(detail.F1)
  const f2 = num(detail.F2)
  const g0 = num(detail.G0)
  const g1 = num(detail.G1)
  const g2 = num(detail.G2)

  const tNT = bt * nt
  const tMNCS = bCS * mncs
  const tMNCA = bCA * mnca
  const tUdb = budb * mnudb
  const tMHist = bm1M * ((m1 + m2) / 2)
  const tF0 = bf0 * f0
  const tFHist = bf1 * ((f1 + f2) / 2)
  const tG0 = bg0 * g0
  const tGHist = bg1 * ((g1 + g2) / 2)
  const nRaw = tNT + tMNCS + tMNCA + tUdb + tMHist + tF0 + tFHist + tG0 + tGHist
  const ntheta = num(detail.Ntheta)

  const p = num(detail.P)
  const s = num(detail.S)
  const y = num(detail.Y) || 2027
  const { tau, mu, kappa, rho } = L_FORMULA_CONSTANTS
  const trend = tau * (y - 1991)
  const base = mu + ntheta + num(detail.C)
  const ps = p * s
  const cropSoil = base ** kappa * ps ** rho
  const lRaw = Math.max(0, trend + cropSoil)
  const l = num(detail.L)
  const lNuar = num(detail.L_nuar)
  const { nLoadPerHa, nLoadField } = calculateNLoad(lNuar, retention, areaHa)

  const fmajsApplied = Boolean(detail.fmajsApplied)
  const eeaRed = num(detail.EEA) * num(detail.Fdato_factor)
  const measureSum = eeaRed + num(detail.EMA) + num(detail.ETS)
  const factor1 = 1 - measureSum
  const factor2 = 1 - num(detail.EPJ)

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <SectionHeading>Afgrødekoder</SectionHeading>
        <DetailTable
          rows={[
            {
              label: `M=${m}`,
              detail: `Hovedafgrøde: ${M_LABELS[m] ?? '-'}`,
              value: fmtSigned(mCoef),
            },
            {
              label: `W=${wUsed}`,
              detail:
                wCover && wState ? (
                  <span className="inline-flex items-start gap-1.5">
                    <WinterCoverSwatch
                      cover={wState.cover}
                      className="size-4"
                    />
                    <span>
                      {wState.cover.label}.{' '}
                      {wRowText(wState.cover, wCover, wUsed, coverContext)}
                    </span>
                  </span>
                ) : (
                  '-'
                ),
              value: fmtSigned(wCoef),
            },
            {
              label: `MP=${mp}`,
              detail: `Forfrugt: ${MP_LABELS[mp] ?? '-'}`,
              value: fmtSigned(mpCoef),
            },
            {
              label: `WP=${wp}`,
              detail: `Forfrugtens vinterdække: ${WP_LABELS[wp] ?? 'ukendt kategori, fast værdi'}`,
              value: fmtSigned(wpCoef),
            },
            {
              label: `WC=${wc}`,
              detail:
                wc === 1
                  ? 'Efterårsoptag: stort N-optag (ingen korrektion)'
                  : `Efterårsoptag: lavt N-optag (× θ₂=${theta2})`,
              value: '-',
            },
          ]}
        />
        <Callout>
          C = {fmtSigned(mCoef)} {fmtSigned(wCoef)} {fmtSigned(mpCoef)}{' '}
          {fmtSigned(wpCoef)} = <strong>{fmt(cTotal, 3)}</strong>
        </Callout>
      </div>

      <div className="space-y-1.5">
        <SectionHeading>Nθ — Kvælstoftilgængelighed</SectionHeading>
        <DetailTable
          rows={[
            {
              label: `β_t · NT`,
              detail: `${bt} × ${fmt(nt, 3)}`,
              value: fmt(tNT, 4),
            },
            {
              label: `β_CS · MNCS`,
              detail: `${bCS} × ${fmt(mncs, 1)}`,
              value: fmt(tMNCS, 4),
            },
            {
              label: `β_CA · MNCA`,
              detail: `${bCA} × ${fmt(mnca, 1)}`,
              value: fmt(tMNCA, 4),
            },
            {
              label: `β_udb · MNudb`,
              detail: `${budb} × ${fmt(mnudb, 1)}`,
              value: fmt(tUdb, 4),
            },
            {
              label: `β_m1 · (M1+M2)/2`,
              detail: `${bm1M} × (${fmt(m1, 1)}+${fmt(m2, 1)})/2`,
              value: fmt(tMHist, 4),
            },
            {
              label: `β_f0 · F0`,
              detail: `${bf0} × ${fmt(f0, 1)}`,
              value: fmt(tF0, 4),
            },
            {
              label: `β_f1 · (F1+F2)/2`,
              detail: `${bf1} × (${fmt(f1, 1)}+${fmt(f2, 1)})/2`,
              value: fmt(tFHist, 4),
            },
            {
              label: `β_g0 · G0`,
              detail: `${bg0} × ${fmt(g0, 1)}`,
              value: fmt(tG0, 4),
            },
            {
              label: `β_g1 · (G1+G2)/2`,
              detail: `${bg1} × (${fmt(g1, 1)}+${fmt(g2, 1)})/2`,
              value: fmt(tGHist, 4),
            },
            { label: 'Sum', detail: '', value: fmt(nRaw, 4), strong: true },
          ]}
        />
        <Callout>
          Nθ = {fmt(nRaw, 4)}
          {wc === 2 ? ` × ${theta2} = ${fmt(nRaw * theta2, 4)}` : ''} ={' '}
          <strong>{fmt(ntheta, 4)}</strong>{' '}
          {wc === 2 ? `(× θ₂, WC=2)` : '(ingen WC-korrektion, WC=1)'}
        </Callout>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <SectionHeading>P — Perkolationsfaktor</SectionHeading>
          <p className="text-xs text-muted-foreground">
            Afstrømningskategori{' '}
            <strong>{String(detail.runoffCategory ?? '—')}</strong>
            {detail.runoffWinterCover ? ', med vinterplantedække' : ''} (Bilag 7
            tabel 1, ud fra afgrøden
            {detail.runoffWinterCover
              ? ' og vinterplantedækket efter den, PUMR felt A64'
              : ''}
            ). Markens egen perkolationsværdi for denne kategori.
            {detail.runoffCategoryUnknown ? (
              <span className="text-warning-strong">
                {' '}
                ⚠️ Afgrødekoden findes ikke i Bilag 7 tabel 1 — kategori 1 er
                brugt som et rent gæt, ikke et opslag.
              </span>
            ) : null}
          </p>
          <Callout>
            {hasValue(detail.P) ? (
              <>
                P = <strong>{fmt(p, 5)}</strong>
              </>
            ) : (
              <span className="text-muted-foreground">
                Ingen perkolationsdata
              </span>
            )}
          </Callout>
        </div>
        <div className="space-y-1.5">
          <SectionHeading>S — Jordfaktor</SectionHeading>
          <p className="text-xs text-muted-foreground">
            Markens egen jordfaktor (S_soil).
          </p>
          <Callout>
            {hasValue(detail.S) ? (
              <>
                S = <strong>{fmt(s, 5)}</strong>
              </>
            ) : (
              <span className="text-muted-foreground">Ingen jorddata</span>
            )}
          </Callout>
        </div>
        <div className="space-y-1.5">
          <SectionHeading>NT — Kvælstof i muldlag</SectionHeading>
          <p className="text-xs text-muted-foreground">
            Markens organiske kvælstof i topjorden (org_n_topsoil).
          </p>
          <Callout>
            {hasValue(detail.NT) ? (
              <>
                NT = <strong>{fmt(nt, 5)}</strong>
              </>
            ) : (
              <span className="text-muted-foreground">Ingen jorddata</span>
            )}
          </Callout>
        </div>
      </div>

      <div className="space-y-1.5">
        <SectionHeading>L — Rå NLES5-udvaskning</SectionHeading>
        <p className="font-mono text-xs text-muted-foreground">
          L = τ·(Y−1991) + (μ + Nθ + C)^κ · (P·S)^ρ
        </p>
        <DetailTable
          rows={[
            {
              label: 'Tidstrend τ·(Y−1991)',
              detail: `${tau}·(${y}−1991)`,
              value: fmt(trend, 4),
            },
            {
              label: 'μ + Nθ + C',
              detail: `${mu} + ${fmt(ntheta, 4)} + ${fmt(num(detail.C), 4)}`,
              value: fmt(base, 4),
            },
            {
              label: '(μ+Nθ+C)^κ',
              detail: `${fmt(base, 4)}^${kappa}`,
              value: fmt(base ** kappa, 4),
            },
            {
              label: 'P·S',
              detail: `${fmt(p, 5)}·${fmt(s, 5)}`,
              value: fmt(ps, 5),
            },
            {
              label: '(P·S)^ρ',
              detail: `${fmt(ps, 5)}^${rho}`,
              value: fmt(ps ** rho, 5),
            },
            {
              label: 'Afgrøde/jord-led',
              detail: `${fmt(base ** kappa, 4)}·${fmt(ps ** rho, 5)}`,
              value: fmt(cropSoil, 4),
            },
          ]}
        />
        <Callout>
          L (før evt. Fmajs-korrektion) = {fmt(trend, 4)} + {fmt(cropSoil, 4)} ={' '}
          <strong>{fmt(lRaw, 3)} kg N/ha</strong>
        </Callout>
      </div>

      {fmajsApplied ? (
        <div className="space-y-1.5">
          <SectionHeading>Majs efter kløvergræs (Fmajs)</SectionHeading>
          <p className="text-xs text-muted-foreground">
            Tabel-korrektionsfaktor baseret på tilført mineralsk N (forår,
            efterår og udegående dyr), trin på 10 kg N/ha.
          </p>
          <DetailTable
            rows={[
              {
                label: 'Mineralsk N i alt',
                value: `${fmt(num(detail.fmajsMineralN), 1)} kg N/ha`,
              },
              {
                label: 'Korrektionsfaktor',
                value: fmt(num(detail.fmajsCorrectionFactor), 3),
                strong: true,
              },
              { label: 'L (før korrektion)', value: `${fmt(lRaw, 3)} kg N/ha` },
              {
                label: 'L (efter korrektion)',
                value: `${fmt(l, 3)} kg N/ha`,
                strong: true,
              },
            ]}
          />
          <Callout>
            L = {fmt(lRaw, 3)} × {fmt(num(detail.fmajsCorrectionFactor), 3)} ={' '}
            <strong>{fmt(l, 3)} kg N/ha</strong> (Fmajs anvendt)
          </Callout>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <SectionHeading>L_nuar — NUAR-justeret udvaskning</SectionHeading>
        <p className="font-mono text-xs text-muted-foreground">
          L_nuar = L · (1 − EEA·Fdato − EMA − ETS) · (1 − EPJ)
        </p>
        <DetailTable
          rows={[
            {
              label: 'Efterafgrøde',
              detail: detail.majs_hoestdato
                ? `EEA=${fmt(num(detail.EEA), 2)} · høstdato for majs: ${maizeHarvestLabel(String(detail.majs_hoestdato))}`
                : `EEA=${fmt(num(detail.EEA), 2)} · Fdato=${fmt(num(detail.Fdato_factor), 3)}`,
              value: fmt(eeaRed, 4),
            },
            ...(wState?.cover === INTERMEDIATE_OR_EARLY_SOWING
              ? [
                  {
                    label: INTERMEDIATE_OR_EARLY_SOWING.label,
                    detail: 'EMA eller ETS',
                    value: fmt(num(detail.EMA) + num(detail.ETS), 4),
                  },
                ]
              : [
                  {
                    label: 'Mellemafgrøde',
                    detail: 'EMA',
                    value: fmt(num(detail.EMA), 4),
                  },
                  {
                    label: 'Tidlig såning',
                    detail: 'ETS',
                    value: fmt(num(detail.ETS), 4),
                  },
                ]),
            { label: 'Sum virkemidler', detail: '', value: fmt(measureSum, 4) },
            {
              label: 'Faktor 1 (virkemidler)',
              detail: `1 − ${fmt(measureSum, 4)}`,
              value: fmt(factor1, 4),
            },
            {
              label: 'Faktor 2 (EPJ)',
              detail: `1 − ${fmt(num(detail.EPJ), 2)}`,
              value: fmt(factor2, 4),
            },
          ]}
        />
        <Callout>
          L_nuar = {fmt(l, 3)} × {fmt(factor1, 4)} × {fmt(factor2, 4)} ={' '}
          <strong>{fmt(lNuar, 3)} kg N/ha</strong>
        </Callout>
        {detail.catchCropNFixation ? (
          <p className="text-xs text-muted-foreground">
            §24 stk. 9: Efterafgrødeblanding med kvælstoffikserende arter — F0
            ovenfor inkluderer allerede +
            {fmt(num(detail.catchCropNFixationBonus), 0)} kg N herfra.
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <SectionHeading>
          Udledning — efter retention og markareal
        </SectionHeading>
        <p className="font-mono text-xs text-muted-foreground">
          Udledning = L_nuar × (1 − retention) ; Udledning (mark) = Udledning ×
          areal
        </p>
        <DetailTable
          rows={[
            { label: 'L_nuar', value: `${fmt(lNuar, 3)} kg N/ha` },
            {
              label: 'Retention',
              detail:
                retention === null
                  ? 'ikke sat — bruger 0%'
                  : `${fmt(retention, 1)}%`,
              value: `× ${fmt((100 - (retention ?? 0)) / 100, 4)}`,
            },
            {
              label: 'Udledning',
              detail: '',
              value: `${fmt(nLoadPerHa, 3)} kg N/ha`,
              strong: true,
            },
            { label: 'Markareal', value: `× ${fmt(areaHa, 2)} ha` },
          ]}
        />
        <Callout>
          Udledning (mark) = {fmt(nLoadPerHa, 3)} × {fmt(areaHa, 2)} ={' '}
          <strong>{fmt(nLoadField, 1)} kg N</strong>
        </Callout>
      </div>
    </div>
  )
}

type CostLine = { category: string; treatment: string; costDkkHa: number }

const useCustomisedLine = (cropCode: number) => {
  const fieldEconomics = useContext(FieldEconomicsContext)
  return (row: BreakdownRow) =>
    fieldEconomics?.assumptions
      ? customisedBreakdownLine(
          fieldEconomics.assumptions,
          fieldEconomics.profile.overrides,
          cropCode,
          row,
        )
      : null
}

const CustomisedLabel = ({
  label,
  cropCode,
  line,
}: {
  label: string
  cropCode: number
  line: BreakdownTarget | null
}) => {
  const fieldEconomics = useContext(FieldEconomicsContext)
  if (!line || !fieldEconomics) return label
  return (
    <>
      {label}
      <span className="block text-[11px] font-normal text-muted-foreground">
        Rettet i {fieldEconomics.profile.name}
      </span>
      {fieldEconomics.profilePath ? (
        <Link
          to={fieldEconomics.profilePath}
          state={{
            cropCode,
            lineId: line.id,
            returnTo: fieldEconomics.returnTo,
          }}
          onClick={fieldEconomics.onOpenProfile}
          className={`${TEXT_LINK_CLASS} block w-fit text-[11px]`}
        >
          Se posten i profilen
        </Link>
      ) : null}
    </>
  )
}

// One category total (for example, "Gødning") with the line items that add up
// to it, expanded on click instead of showing only the aggregated sum.
const CategoryBreakdownRow = ({
  label,
  total,
  lines,
  cropCode,
}: {
  label: string
  total: number
  lines: CostLine[]
  cropCode: number
}) => {
  const hasBreakdown = lines.length > 0
  const customisedLine = useCustomisedLine(cropCode)
  const customisedLines = lines.map((l) =>
    customisedLine({ kind: 'cost', category: label, treatment: l.treatment }),
  )
  const anyCustomised = customisedLines.some((line) => line !== null)
  const [toggled, setToggled] = useState<boolean | null>(null)
  const open = toggled ?? anyCustomised

  return (
    <div className="border-t py-1.5">
      <button
        type="button"
        onClick={() => hasBreakdown && setToggled(!open)}
        className={`flex w-full items-center justify-between gap-2 text-left text-xs ${
          hasBreakdown ? 'cursor-pointer' : 'cursor-default'
        }`}
      >
        <span className="text-muted-foreground">
          {hasBreakdown ? (open ? '▾ ' : '▸ ') : ''}
          {label}
        </span>
        <span className="tabular-nums">−{fmt(total, 0)} kr/ha</span>
      </button>
      {open && hasBreakdown ? (
        <div className="mt-1 space-y-0.5 border-l pl-3">
          {lines.map((l, index) => (
            <div
              key={index}
              className="flex justify-between gap-2 text-xs text-muted-foreground"
            >
              <span>
                <CustomisedLabel
                  label={l.treatment}
                  cropCode={cropCode}
                  line={customisedLines[index]}
                />
              </span>
              <span className="tabular-nums">−{fmt(l.costDkkHa, 0)} kr/ha</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

const EconomicDetailSection = ({
  detail,
  areaHa,
  cropCode,
}: {
  detail: Record<string, unknown>
  areaHa: number
  cropCode: number
}) => {
  const customisedLine = useCustomisedLine(cropCode)
  if (detail.economicsMissing) {
    return (
      <div className="space-y-1.5 border-t pt-3">
        <SectionHeading>5. Dækningsbidrag for marken</SectionHeading>
        <p className="text-sm">
          Afgrøden har ingen økonomi i økonomitallene, så der er ikke beregnet
          et dækningsbidrag.
        </p>
      </div>
    )
  }
  const customisedLabel = (label: string, row: BreakdownRow) => (
    <CustomisedLabel
      label={label}
      cropCode={cropCode}
      line={customisedLine(row)}
    />
  )
  const yieldAmount = num(detail.yieldAmount)
  const unit = String(detail.yieldUnit ?? '')
  const response = yieldResponse(yieldAmount, detail.yieldFactor)
  const salePrice = num(detail.salePrice)
  const culledShare = num(detail.culledShare)
  const culledPrice = num(detail.culledPrice)
  const strawRevenue = num(detail.strawRevenue)
  const priceUnit = `kr/${(unit || 'enhed').replace(/\/ha$/, '')}`
  const revenueFormula = [
    culledShare > 0
      ? 'sorterede × salgspris + frasorterede × salgspris'
      : 'udbytte × salgspris',
    ...(strawRevenue > 0 ? ['halm × halmpris'] : []),
  ].join(' + ')
  const revenue = num(detail.revenue)
  const subsidy = num(detail.subsidy)
  const fertiliserCost = num(detail.fertiliserCost)
  const otherFertilisers = num(detail.otherFertilisers)
  const seed = num(detail.seed)
  const cropProtection = num(detail.cropProtection)
  const fieldWork = num(detail.fieldWork)
  const drying = num(detail.drying)
  const other = num(detail.other)
  const totalCosts = num(detail.totalCosts)
  const db = num(detail.db)

  const lines = Array.isArray(detail.lines) ? (detail.lines as CostLine[]) : []
  const linesFor = (category: string) =>
    lines.filter((l) => l.category === category)

  return (
    <div className="space-y-1.5 border-t pt-3">
      <SectionHeading>5. Dækningsbidrag for marken</SectionHeading>
      <p className="text-sm">
        Indtægt og tilskud, minus omkostninger til gødning, udsæd, planteværn,
        markarbejde, tørring og andet, giver dækningsbidraget (DB2) pr. hektar -
        ganget med markens areal til sidst.
      </p>
      {detail.yieldNormMissing ? (
        <p className="text-xs text-warning-strong">
          Ingen udbyttenorm fundet for denne afgrøde/JB-nr — udbytte og indtægt
          er sat til 0.
        </p>
      ) : null}
      <DetailTable
        rows={[
          {
            label: customisedLabel('Udbytte', { kind: 'yield' }),
            detail: response
              ? `normudbytte ${fmt(response.normYield, 1)} × ${fmt(response.factor * 100, 1)} % (N under normen)`
              : undefined,
            value: `${fmt(yieldAmount, 1)} ${unit}`,
          },
          {
            label: customisedLabel(
              culledShare > 0 ? 'Salgspris, sorterede kartofler' : 'Salgspris',
              { kind: 'salePrice' },
            ),
            value: `${fmt(salePrice, 2)} ${priceUnit}`,
          },
          ...(culledShare > 0
            ? [
                {
                  label: 'Salgspris, frasorterede kartofler',
                  detail: `${fmt(culledShare * 100, 1)} % af udbyttet`,
                  value: `${fmt(culledPrice, 2)} ${priceUnit}`,
                },
              ]
            : []),
          ...(strawRevenue > 0
            ? [{ label: 'Halm', value: `+${fmt(strawRevenue, 0)} kr/ha` }]
            : []),
          {
            label: customisedLabel('Indtægt', { kind: 'revenue' }),
            detail: revenueFormula,
            value: `${fmt(revenue, 0)} kr/ha`,
            strong: true,
          },
          {
            label: customisedLabel('Tilskud', { kind: 'subsidy' }),
            value: `+${fmt(subsidy, 0)} kr/ha`,
          },
        ]}
      />
      <div>
        <CategoryBreakdownRow
          label="Gødning"
          total={fertiliserCost}
          lines={linesFor('Gødning')}
          cropCode={cropCode}
        />
        {otherFertilisers > 0 ? (
          <CategoryBreakdownRow
            label="Andre gødningsstoffer"
            total={otherFertilisers}
            lines={linesFor('Andre gødningsstoffer')}
            cropCode={cropCode}
          />
        ) : null}
        <CategoryBreakdownRow
          label="Udsæd"
          total={seed}
          lines={linesFor('Udsæd')}
          cropCode={cropCode}
        />
        <CategoryBreakdownRow
          label="Planteværn"
          total={cropProtection}
          lines={linesFor('Planteværn')}
          cropCode={cropCode}
        />
        <CategoryBreakdownRow
          label="Markarbejde"
          total={fieldWork}
          lines={linesFor('Markarbejde')}
          cropCode={cropCode}
        />
        <CategoryBreakdownRow
          label="Tørring/lagring"
          total={drying}
          lines={linesFor('Tørring/lagring')}
          cropCode={cropCode}
        />
        {other > 0 ? (
          <CategoryBreakdownRow
            label="Andet"
            total={other}
            lines={linesFor('Andet')}
            cropCode={cropCode}
          />
        ) : null}
      </div>
      <DetailTable
        rows={[
          {
            label: 'Omkostninger i alt',
            value: `−${fmt(totalCosts, 0)} kr/ha`,
            strong: true,
          },
        ]}
      />
      <Callout>
        DB2 = {fmt(revenue, 0)} + {fmt(subsidy, 0)} − {fmt(totalCosts, 0)} ={' '}
        <strong>{fmt(db, 0)} kr/ha</strong>
      </Callout>
      <DetailTable
        rows={[{ label: 'Markareal', value: `× ${fmt(areaHa, 2)} ha` }]}
      />
      <Callout>
        DB2 (mark) = {fmt(db, 0)} × {fmt(areaHa, 2)} ={' '}
        <strong>{fmt(db * areaHa, 0)} kr</strong>
      </Callout>
    </div>
  )
}

type RotationYearsDetailProps = {
  farmId: string
  years: RotationCandidateYearResult[]
  startCalendarYear?: number
  followingCropName?: string
  areaHa: number
  retention: number | null
  selectedYearIndex?: number
  onSelectedYearIndexChange?: (index: number) => void
  hideYearSelector?: boolean
  hideNNormLevel?: boolean
  hideEconomics?: boolean
  history?: boolean
}

export const RotationYearsDetail = ({
  farmId,
  years,
  followingCropName,
  areaHa,
  retention,
  selectedYearIndex,
  onSelectedYearIndexChange,
  hideYearSelector = false,
  hideNNormLevel = false,
  hideEconomics = false,
  history = false,
  startCalendarYear = firstCalendarYear(history),
}: RotationYearsDetailProps) => {
  const fieldEconomics = useContext(FieldEconomicsContext)
  const openAtYearIndex = fieldEconomics?.openAtYearIndex
  const onOpenedAtYear = fieldEconomics?.onOpenedAtYear
  const [internalSelectedYear, setInternalSelectedYear] = useState(
    openAtYearIndex ?? 0,
  )
  const [showFullDetail, setShowFullDetail] = useState(
    openAtYearIndex !== undefined,
  )
  const [showFormulas, setShowFormulas] = useState(false)
  const crops = useCropCodes(farmId)
  const fixedWinterCovers = fixedWinterCoverCategories(crops.data)

  const selectedYear = selectedYearIndex ?? internalSelectedYear
  const tabRowRef = useRef<HTMLDivElement>(null)
  const economicsRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (openAtYearIndex === undefined) return
    economicsRef.current?.scrollIntoView({ block: 'start' })
    onOpenedAtYear?.()
  }, [openAtYearIndex, onOpenedAtYear])

  useEffect(() => {
    const row = tabRowRef.current
    if (!row) return
    const selected = row.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!selected) return
    const margin = 8
    const left = selected.offsetLeft - margin
    const right = selected.offsetLeft + selected.offsetWidth + margin
    if (left < row.scrollLeft) {
      row.scrollLeft = Math.max(0, left)
    } else if (right > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = right - row.clientWidth
    }
  }, [selectedYear])

  const yearIndex = Math.min(selectedYear, years.length - 1)
  const year = years[yearIndex]
  if (!year) return null
  const coverContext: FixedWinterCoverContext = {
    fixed: fixedWinterCoverOf(year.year, fixedWinterCovers),
    undersownCover:
      year.year.undersownCropCode === null
        ? null
        : measureCover(year.year.undersownCropCode),
  }

  return (
    <div className="space-y-4">
      {!hideYearSelector ? (
        <div
          ref={tabRowRef}
          className="relative flex gap-1.5 overflow-x-auto scroll-px-1 pb-1 text-xs"
        >
          {years.map((y, index) => {
            const isSelected = index === selectedYear
            return (
              <AppTooltip
                key={index}
                content={fullTabLabel(y.year, index, startCalendarYear + index)}
              >
                <button
                  type="button"
                  onClick={() =>
                    onSelectedYearIndexChange
                      ? onSelectedYearIndexChange(index)
                      : setInternalSelectedYear(index)
                  }
                  aria-pressed={isSelected}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1 tabular-nums transition-colors ${
                    isSelected
                      ? 'border-primary bg-primary font-medium text-primary-foreground'
                      : 'bg-background hover:bg-muted'
                  }`}
                >
                  {isSelected ? (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-primary-foreground/70"
                      aria-hidden="true"
                    />
                  ) : null}
                  {startCalendarYear + index} {shortTabLabel(y.year)}
                </button>
              </AppTooltip>
            )
          })}
        </div>
      ) : null}

      <KeyMetricsSection
        year={year}
        nextCropName={years[yearIndex + 1]?.year.cropName ?? followingCropName}
        calendarYear={startCalendarYear + yearIndex}
        areaHa={areaHa}
        retention={retention}
        hideNNormLevel={hideNNormLevel}
        hideEconomics={hideEconomics}
        history={history}
        footer={
          <button
            type="button"
            onClick={() => setShowFullDetail((current) => !current)}
            className="text-xs font-medium text-primary hover:underline"
          >
            {showFullDetail ? '▴ Skjul beregning' : '▾ Vis beregning'}
          </button>
        }
      />

      {showFullDetail ? (
        <div className="space-y-4">
          <h4 className="text-sm font-semibold">Sådan er tallet beregnet</h4>
          <CalculationStepsSection
            detail={year.leachingDetail}
            areaHa={areaHa}
            retention={retention}
            coverContext={coverContext}
          />
          {hideEconomics ? null : (
            <div ref={economicsRef}>
              <FieldEconomicsContext.Provider
                value={
                  fieldEconomics && {
                    ...fieldEconomics,
                    returnTo: {
                      ...fieldEconomics.returnTo,
                      calculationYearIndex: yearIndex,
                    },
                  }
                }
              >
                <EconomicDetailSection
                  detail={year.dbDetail}
                  areaHa={areaHa}
                  cropCode={year.year.cropCode}
                />
              </FieldEconomicsContext.Provider>
            </div>
          )}

          <div className="border-t pt-3">
            <button
              type="button"
              onClick={() => setShowFormulas((current) => !current)}
              className="text-[11px] text-muted-foreground hover:underline"
            >
              {showFormulas
                ? '▴ Skjul formler og mellemregninger'
                : '▾ Vis formler og mellemregninger'}
            </button>

            {showFormulas ? (
              <div className="mt-3">
                <LeachingDetailSection
                  detail={year.leachingDetail}
                  areaHa={areaHa}
                  retention={retention}
                  coverContext={coverContext}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
