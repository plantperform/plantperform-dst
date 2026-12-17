// Coefficients and labels for "Beregningsdetaljer pr. år", ported from
// c:\plantperform-nles\streamlit_app.py (lines ~1250-1281), which in turn
// reflects the NLES5 engine's Bilag 2 coefficients (services/nles5/engine.py).

export const M_LABELS: Record<number, string> = {
  1: 'Vintersæd',
  2: 'Vårsæd',
  3: 'Bælgsæd-korn blanding',
  4: 'Græs og kløvergræs',
  5: 'Frøgræs',
  6: 'Brak',
  7: 'Sukkerroer og foderroer',
  8: 'Majshelsæd og kartofler',
  9: 'Vinterraps',
  10: 'Vintersæd efter græs',
  11: 'Majshelsæd efter græs',
  12: 'Vårsæd efter græs',
  13: 'Bælgsæd og vårraps',
}

export const MP_LABELS: Record<number, string> = {
  1: 'Vintersæd',
  2: 'Andre afgrøder',
  3: 'Græs, kløvergræs, frøgræs og brak',
  4: 'Vår-/vinterafgrøder efter græs',
}

export const WP_LABELS: Record<number, string> = {
  1: 'Vintersæd',
  2: 'Bar jord og spildkorn',
  3: 'Græs og kløvergræs',
  4: 'Efterafgrøder',
  5: 'Frøgræs og brak',
  6: 'Sukkerroer, foderroer og hamp',
  7: 'Bar jord efter majs/kartofler',
  8: 'Vinterraps',
  9: 'Bar jord/vinsæd efter græs (forårspløjet)',
  10: 'Bar jord/vinsæd efter græs (efterårspløjet)',
}

export const M_P: Record<number, number> = {
  1: 0, 2: -6.744, 3: -7.279, 4: -13.493, 5: -17.478, 6: -11.192, 7: -0.64,
  8: 3.534, 9: -7.319, 10: -1.248, 11: 19.524, 12: -6.229, 13: -2.866,
}

export const W_P: Record<number, number> = {
  1: 0, 2: -2.055, 3: -0.456, 4: -15.959, 5: -3.792,
  6: -14.596, 7: -1.049, 8: -21.06,
}

// MP4 is the NLES5 report's 1.160 (tabel 10 prints 1.166), as in engine.py's C_func.
export const MP_P: Record<number, number> = { 1: 0, 2: 2.847, 3: 0.664, 4: 1.16 }

export const WP_P: Record<number, number> = {
  1: 0, 2: 9.704, 3: 10.601, 4: 9.354, 5: 13.241,
  6: 5.483, 7: -1.572, 8: 7.413, 9: 7.396, 10: 10.975,
}

// ηwp for a WP outside WP1-10, such as the afgrøde table's WP11 placeholder
// (matches engine.py's WP_FALLBACK, the fixed 2027 "WP" constant).
export const WP_FALLBACK = 7.2595

// Coefficients (beta values) for the N-theta formula and the theta2 correction;
// mirrors engine.py's N_func: the NLES5 report's table 3.2 throughout. Where
// BEK 1231/2026, bilag 2, tabel 12 differs (budb/bf0 swapped, bf1 0.025499,
// bg1 0.0265) SGAV confirmed in December 2026 that the report is right.
export const NTHETA_COEFFICIENTS = {
  bt: 0.456793,
  bCS: 0.04957,
  bCA: 0.157044,
  budb: 0.038245,
  bm1M: 0.026499,
  bf0: 0.016314,
  bf1: 0.026499,
  bg0: 0.014099,
  bg1: 0.026499,
  theta2: 1.205144,
}

// Constants for the L formula (NLES5: L = τ·(Y−1991) + (μ+Nθ+C)^κ · (P·S)^ρ).
export const L_FORMULA_CONSTANTS = {
  tau: -0.1108,
  mu: 23.51,
  kappa: 1.5,
  rho: 1.085,
}

// Sowing date/establishment interval for catch crop (EEA), ported from
// streamlit_app.py (lines 75-92) and engine.py's FDATO_EFFECT_BY_DATE/
// FDATO_STEP_RATES, which the backend (bridge_v2.py) actually uses.
// Applies as a scenario-wide setting to every year with catch crop.

// Section 37: standard (non-precision) establishment intervals, label -> representative date.
export const SOWING_DATE_INTERVALS: { label: string; date: string }[] = [
  { label: 'Til og med 20. august (45%)', date: '20/8' },
  { label: '21.-24. august (42%)', date: '24/8' },
  { label: '25.-28. august (40%)', date: '28/8' },
  { label: '29. august - 7. september (33%)', date: '7/9' },
]

// Section 43(3): a catch crop undersown in maize takes its effect from the
// harvest date of the maize, label -> representative date. After 12 October
// there is no effect; the first day without one stands for that interval.
export const MAIZE_HARVEST_INTERVALS: { label: string; date: string }[] = [
  { label: 'Til og med 15. september (28%)', date: '15/9' },
  { label: '16.-29. september (19%)', date: '29/9' },
  { label: '30. september - 12. oktober (10%)', date: '12/10' },
  { label: 'Efter 12. oktober (0%)', date: '13/10' },
]

// The interval a scenario starts with, typical for majshelsæd (engine.py's
// MAJS_HOESTDATO_DEFAULT).
export const DEFAULT_MAIZE_HARVEST_DATE = '29/9'

export const maizeHarvestLabel = (date: string): string =>
  MAIZE_HARVEST_INTERVALS.find((interval) => interval.date === date)?.label ??
  date

// Section 38: Bilag 8's daily curve, tabulated only for 9/8-7/9 (the deadline in section 33(1)(2)).
export const SOWING_DATE_OPTIONS: string[] = [
  '9/8', '10/8', '11/8', '12/8', '13/8', '14/8', '15/8', '16/8', '17/8', '18/8',
  '19/8', '20/8', '21/8', '22/8', '23/8', '24/8', '25/8', '26/8', '27/8', '28/8',
  '29/8', '30/8', '31/8', '1/9', '2/9', '3/9', '4/9', '5/9', '6/9', '7/9',
]

const SOWING_DATE_EFFECT_BY_DATE: Record<string, number> = {
  '9/8': 1.16, '10/8': 1.15, '11/8': 1.13, '12/8': 1.12, '13/8': 1.1,
  '14/8': 1.09, '15/8': 1.07, '16/8': 1.06, '17/8': 1.04, '18/8': 1.03,
  '19/8': 1.01, '20/8': 1.0, '21/8': 0.99, '22/8': 0.97, '23/8': 0.96,
  '24/8': 0.94, '25/8': 0.93, '26/8': 0.91, '27/8': 0.9, '28/8': 0.88,
  '29/8': 0.87, '30/8': 0.85, '31/8': 0.84, '1/9': 0.83, '2/9': 0.81,
  '3/9': 0.8, '4/9': 0.78, '5/9': 0.77, '6/9': 0.75, '7/9': 0.74,
}

const SOWING_DATE_STEP_RATES: { maxMonth: number; maxDay: number; pct: number }[] = [
  { maxMonth: 8, maxDay: 20, pct: 45 },
  { maxMonth: 8, maxDay: 24, pct: 42 },
  { maxMonth: 8, maxDay: 28, pct: 40 },
  { maxMonth: 9, maxDay: 7, pct: 33 },
]

const parseSowingDate = (value: string): [number, number] | null => {
  const [day, month] = value.split('/').map(Number)
  if (!day || !month) return null
  return [month, day]
}

const sowingDateStepFactor = (value: string): number => {
  const parsed = parseSowingDate(value)
  if (!parsed) return 1
  const [month, day] = parsed
  for (const { maxMonth, maxDay, pct } of SOWING_DATE_STEP_RATES) {
    if (month < maxMonth || (month === maxMonth && day <= maxDay)) return pct / 45
  }
  return 0
}

// EEA's fixed strength (matches bridge_v2.py's _EEA_STRENGTH).
const EEA_STRENGTH = 0.45

// Calculated NUAR EEA effect as a percentage for the selected sowing date or
// interval. Uses the same formula as streamlit_app.py's _fdato_effect_pct for
// the preview in the "Nyt scenarie" wizard.
export const sowingDateEffectPercent = (sowingDate: string, precision: boolean): number => {
  const factor = precision ? (SOWING_DATE_EFFECT_BY_DATE[sowingDate] ?? 1) : sowingDateStepFactor(sowingDate)
  return EEA_STRENGTH * factor * 100
}

const MAIZE_HARVEST_STEP_RATES: { maxMonth: number; maxDay: number; pct: number }[] = [
  { maxMonth: 9, maxDay: 15, pct: 28 },
  { maxMonth: 9, maxDay: 29, pct: 19 },
  { maxMonth: 10, maxDay: 12, pct: 10 },
]

// The EEA effect of a catch crop undersown in maize, as a percentage, for the
// selected harvest-date interval (engine.py's majs_hoestdato_effekt). The
// catch crop's own sowing date and the daily basis play no part.
export const maizeHarvestEffectPercent = (harvestDate: string): number => {
  const parsed = parseSowingDate(harvestDate)
  if (!parsed) return maizeHarvestEffectPercent(DEFAULT_MAIZE_HARVEST_DATE)
  const [month, day] = parsed
  for (const { maxMonth, maxDay, pct } of MAIZE_HARVEST_STEP_RATES) {
    if (month < maxMonth || (month === maxMonth && day <= maxDay)) return pct
  }
  return 0
}
