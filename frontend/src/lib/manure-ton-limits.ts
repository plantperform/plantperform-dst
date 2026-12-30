import type { FertiliserSettings, OptimizationConstraints } from '@/api/types'
import { formatNumber, formatWholeNumber } from '@/lib/field-domain'

// Min. and maks. tonnes of husdyrgødning on the whole farm in a year. The
// husdyrgødning on a mark is calculated as it is without a limit, so only the
// choice of sædskifte and N-niveau moves the farm's tonnage.

export type ManureTonLimits = Pick<
  OptimizationConstraints,
  'minManureTons' | 'maxManureTons'
>

export type ManureTonBound = keyof ManureTonLimits

export const MANURE_TON_BOUNDS: readonly {
  bound: ManureTonBound
  label: string
  shortLabel: string
}[] = [
  { bound: 'minManureTons', label: 'Min. ton gylle', shortLabel: 'Min.' },
  { bound: 'maxManureTons', label: 'Maks. ton gylle', shortLabel: 'Maks.' },
]

// As GodningSettings.bruger_husdyrgodning in the backend: økologisk covers the
// N-norm with husdyrgødning, konventionel spreads it up to the allowed N.
export const usesManure = ({
  farmingSystem,
  orgMineralN,
}: Pick<FertiliserSettings, 'farmingSystem' | 'orgMineralN'>): boolean =>
  farmingSystem === 'Økologisk' || orgMineralN > 0

// The chosen husdyrgødning's content, as set in the Kvælstof step.
export type ManureContent = Pick<
  FertiliserSettings,
  'mineralSharePct' | 'nContentKgPerTon'
>

// The N in an amount of the chosen husdyrgødning, in kg. A part that cannot be
// worked out from what is filled in is null.
export const manureN = (
  tons: number,
  { nContentKgPerTon, mineralSharePct }: ManureContent,
): { utilisedKgN: number | null; totalKgN: number | null } => {
  const utilisedKgN = nContentKgPerTon > 0 ? tons * nContentKgPerTon : null
  return {
    utilisedKgN,
    totalKgN:
      utilisedKgN !== null && mineralSharePct > 0
        ? utilisedKgN / (mineralSharePct / 100)
        : null,
  }
}

const amountsOfN = (
  { utilisedKgN, totalKgN }: ReturnType<typeof manureN>,
  format: (value: number) => string,
): string | null => {
  if (utilisedKgN === null) return null
  const utilised = `${format(utilisedKgN)} kg udnyttet N`
  return totalKgN === null
    ? utilised
    : `${utilised} og ${format(totalKgN)} kg total-N`
}

// The text under a limit: what the tonnes hold.
export const manureLimitNText = (
  tons: number | null,
  content: ManureContent,
): string | null => {
  if (tons === null || !Number.isFinite(tons) || tons < 0) return null
  const amounts = amountsOfN(manureN(tons, content), formatWholeNumber)
  return amounts === null ? null : `Svarer til ${amounts}`
}

export const manureContentText = (content: ManureContent): string | null => {
  const amounts = amountsOfN(manureN(1, content), formatNumber)
  return amounts === null ? null : `Et ton indeholder ${amounts}.`
}

export const manureTonLimitsError = ({
  minManureTons,
  maxManureTons,
}: ManureTonLimits): string | null => {
  if (
    [minManureTons, maxManureTons].some(
      (value) => value !== null && (!Number.isFinite(value) || value < 0),
    )
  )
    return 'Grænserne skal være tal på mindst 0.'
  if (
    minManureTons !== null &&
    maxManureTons !== null &&
    minManureTons > maxManureTons
  )
    return 'Min. ton gylle er større end maks.'
  return null
}

// Without husdyrgødning the limits cannot be edited, so ones that could not be
// saved are left out. Valid ones are kept for when husdyrgødning is chosen
// again.
export const storableManureTonLimits = (
  limits: ManureTonLimits,
): ManureTonLimits =>
  manureTonLimitsError(limits) === null
    ? {
        minManureTons: limits.minManureTons,
        maxManureTons: limits.maxManureTons,
      }
    : { minManureTons: null, maxManureTons: null }
