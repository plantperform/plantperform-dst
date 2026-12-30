import type {
  FertiliserSettings,
  OptimizationConstraints,
  OptimizationSettings,
} from '@/api/types'
import { cropAreaLimitError } from '@/lib/crop-area-limits'
import { ROTATION_CALENDAR_YEARS } from '@/lib/field-domain'
import { manureTonLimitsError, usesManure } from '@/lib/manure-ton-limits'
import {
  measureAreaLimitsError,
  type MeasureChoices,
} from '@/lib/measure-area-limits'
import { PERIOD_AVERAGE_OFFERED } from '@/lib/optimization-run'

// A new simulation starts with the kvote as a ceiling in each year. Stored
// simulations keep the kind they were saved with while PERIOD_AVERAGE_OFFERED
// is on.
export const DEFAULT_OPTIMIZATION_SETTINGS: OptimizationSettings = {
  kind: 'yearly',
  longSimulation: false,
  excludedCropCodes: [],
  maxNLoadByCatchment: [],
  db2SwingPct: null,
  quotaTrades: [],
}

// Only the settings form needs the calendar before optimization.
export const configuredCalendarYears = (
  settings: OptimizationSettings = DEFAULT_OPTIMIZATION_SETTINGS,
) => settings.longSimulation ? ROTATION_CALENDAR_YEARS : ROTATION_CALENDAR_YEARS.slice(0, 4)

export const DEFAULT_SIMULATION_CONSTRAINTS: OptimizationConstraints = {
  maxNLoadByCatchment: [],
  minFeedUnits: null,
  maxFeedUnits: null,
  minManureTons: null,
  maxManureTons: null,
  maxFieldsWithNewRotation: null,
  maxDistinctRotations: null,
  cropPercentages: [],
  cropAreaLimits: [],
  measureAreaLimits: [],
  // Seeded from DEFAULT_CROP_INTERVAL_RULES as crops are chosen in the dialog.
  cropIntervalRules: [],
  globallyAllowedRotationIds: null,
}

export function optimizationSettingsError(
  settings: OptimizationSettings,
): string | null {
  const limits = [
    settings.db2SwingPct,
    ...settings.maxNLoadByCatchment.flatMap((cap) =>
      Object.values(cap.maxNLoadByYear),
    ),
  ]
  if (
    limits.some(
      (value) => value !== null && (!Number.isFinite(value) || value < 0),
    )
  )
    return 'Grænserne skal være tal på mindst 0.'
  return null
}

// Select supported settings explicitly: old API responses may contain obsolete
// duration fields even when the TypeScript type no longer declares them.
export const optimizationSettingsInput = (
  settings: OptimizationSettings,
): OptimizationSettings => ({
  kind: PERIOD_AVERAGE_OFFERED ? settings.kind : 'yearly',
  longSimulation: settings.longSimulation,
  excludedCropCodes: settings.excludedCropCodes,
  maxNLoadByCatchment: settings.maxNLoadByCatchment,
  db2SwingPct: settings.db2SwingPct,
  // Settings saved before kvotehandel have none.
  quotaTrades: settings.quotaTrades ?? [],
  ...(settings.fieldCropRules
    ? { fieldCropRules: settings.fieldCropRules }
    : {}),
  ...(settings.smallFieldRule !== undefined
    ? { smallFieldRule: settings.smallFieldRule }
    : {}),
})

export const distinctRotationLimitError = (
  limit: number | null,
): string | null =>
  limit != null && (!Number.isSafeInteger(limit) || limit < 0)
    ? 'Maks. antal forskellige sædskifter skal være et helt tal på mindst 0.'
    : null

export function simulationLimitsError(
  settings: OptimizationSettings,
  constraints: OptimizationConstraints,
  choices: MeasureChoices,
  fertiliser: Pick<FertiliserSettings, 'farmingSystem' | 'orgMineralN'>,
): string | null {
  const settingsError = optimizationSettingsError(settings)
  if (settingsError) return settingsError
  const rotationLimitError = distinctRotationLimitError(
    constraints.maxDistinctRotations,
  )
  if (rotationLimitError) return rotationLimitError
  const limits = [
    constraints.minFeedUnits,
    constraints.maxFeedUnits,
    ...constraints.maxNLoadByCatchment.map((cap) => cap.maxNLoadKg),
  ]
  if (
    limits.some(
      (value) => value !== null && (!Number.isFinite(value) || value < 0),
    )
  )
    return 'Grænserne skal være tal på mindst 0.'
  if (
    constraints.minFeedUnits !== null &&
    constraints.maxFeedUnits !== null &&
    constraints.minFeedUnits > constraints.maxFeedUnits
  )
    return 'Min. foderenheder er større end maks.'
  // Without husdyrgødning the limits cannot be edited and do not apply.
  if (usesManure(fertiliser)) {
    const error = manureTonLimitsError(constraints)
    if (error) return error
  }
  for (const limit of constraints.cropAreaLimits) {
    const error = cropAreaLimitError({
      minHa: limit.minAreaHa === null ? '' : String(limit.minAreaHa),
      maxHa: limit.maxAreaHa === null ? '' : String(limit.maxAreaHa),
    })
    if (error) return `Arealgrænse for afgrøde ${limit.cropCode}: ${error}`
  }
  return measureAreaLimitsError(constraints.measureAreaLimits, choices)
}
