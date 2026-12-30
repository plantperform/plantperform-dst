import { useId, useState } from 'react'

import { useCropCodes, useCropsInRotations } from '@/api/hooks'
import type {
  FertiliserSettings,
  FieldRecord,
  OptimizationConstraints,
  OptimizationSettings,
} from '@/api/types'
import {
  useCatchmentOptions,
  catchmentKey,
  sameCapEveryYear,
  withCommonCap,
} from '@/components/farm/catchment-options'
import { CropGroupChecklist } from '@/components/farm/CropGroupChecklist'
import { DistinctRotationLimitInput } from '@/components/farm/DistinctRotationLimitInput'
import { ManureTonLimitInputs } from '@/components/farm/ManureTonLimitInputs'
import { MeasureAreaLimitInputs } from '@/components/farm/MeasureAreaLimitInputs'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadError } from '@/components/ui/load-error'
import { cropLabel, cropLabelByCode } from '@/lib/crop-label'
import type { MeasureChoices } from '@/lib/measure-area-limits'
import { excludedCropCodesAfter } from '@/lib/simulation-form'
import { configuredCalendarYears } from '@/lib/simulation-settings'

// One cap for every year, unless "Forskellig grænse pr. år" is ticked. The
// one cap is the maks. udledning under Regler (onEveryYearChange). A cap saved
// with different years opens with the box ticked.
function YearlyCatchmentCap({
  label,
  calendarYears,
  maxNLoadByYear,
  onChange,
  onEveryYearChange,
}: {
  label: string
  calendarYears: number[]
  maxNLoadByYear: Record<number, number>
  onChange: (maxNLoadByYear: Record<number, number>) => void
  onEveryYearChange: (maxNLoadKg: number | null) => void
}) {
  const id = useId()
  const firstYear = maxNLoadByYear[calendarYears[0]]
  const [perYear, setPerYear] = useState(
    () => !sameCapEveryYear(maxNLoadByYear, calendarYears),
  )
  const setEveryYear = (text: string) =>
    onEveryYearChange(text === '' ? null : Number(text))

  return (
    <fieldset className="space-y-2 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">
        Årligt udledningsloft: {label}
      </legend>
      {perYear ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {calendarYears.map((year) => (
            <label key={year} className="space-y-1 text-xs">
              {year}
              <Input
                type="number"
                min="0"
                placeholder="Ingen grænse"
                value={maxNLoadByYear[year] ?? ''}
                onChange={(event) => {
                  const next = { ...maxNLoadByYear }
                  if (event.target.value === '') delete next[year]
                  else next[year] = Number(event.target.value)
                  onChange(next)
                }}
              />
            </label>
          ))}
        </div>
      ) : (
        <div className="space-y-1">
          <Label htmlFor={`${id}-every-year`} className="text-xs font-normal">
            Kg N i hvert år
          </Label>
          <Input
            id={`${id}-every-year`}
            type="number"
            min="0"
            placeholder="Ingen grænse"
            value={firstYear ?? ''}
            onChange={(event) => setEveryYear(event.target.value)}
          />
        </div>
      )}
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={perYear}
          onChange={(event) => {
            setPerYear(event.target.checked)
            // Back to one cap: every year takes the first year's.
            if (!event.target.checked) setEveryYear(String(firstYear ?? ''))
          }}
        />
        Forskellig grænse pr. år
      </label>
    </fieldset>
  )
}

type Props = {
  farmId: string
  fields: FieldRecord[]
  variants: string[]
  nNormPercentages: string[]
  settings: OptimizationSettings
  constraints: OptimizationConstraints
  measureChoices: MeasureChoices
  fertiliser: FertiliserSettings
  onSettingsChange: (settings: OptimizationSettings) => void
  onConstraintsChange: (constraints: OptimizationConstraints) => void
}

export function SimulationOptimizationOptions({
  farmId,
  fields,
  variants,
  nNormPercentages,
  settings,
  constraints,
  measureChoices,
  fertiliser,
  onSettingsChange,
  onConstraintsChange,
}: Props) {
  const catchments = useCatchmentOptions(fields)
  const calendarYears = configuredCalendarYears(settings)
  const crops = useCropCodes(farmId)
  const listed = useCropsInRotations(farmId, variants, nNormPercentages)
  const patch = (value: Partial<OptimizationSettings>) =>
    onSettingsChange({ ...settings, ...value })
  const setIncludedCrops = (included: string[]) =>
    patch({
      excludedCropCodes: excludedCropCodesAfter(
        settings.excludedCropCodes,
        listed.crops.map((crop) => crop.code),
        included.map(Number),
      ),
    })
  const setYearlyCap = (
    catchmentId: number | null,
    maxNLoadByYear: Record<number, number>,
  ) =>
    patch({
      maxNLoadByCatchment: [
        ...settings.maxNLoadByCatchment.filter(
          (cap) => cap.catchmentId !== catchmentId,
        ),
        { catchmentId, maxNLoadByYear },
      ],
    })
  // The maks. udledning under Regler.
  const setAverageCap = (
    catchmentId: number | null,
    maxNLoadKg: number | null,
  ) =>
    onConstraintsChange({
      ...constraints,
      maxNLoadByCatchment: [
        ...constraints.maxNLoadByCatchment.filter(
          (cap) => cap.catchmentId !== catchmentId,
        ),
        { catchmentId, maxNLoadKg },
      ],
    })
  return (
    <div className="space-y-5">
      {settings.kind === 'yearly' ? (
        <>
          <div className="space-y-2">
            <Label htmlFor="simulation-db2-swing">
              Maks. udsving i DB2 mellem år (%)
            </Label>
            <Input
              id="simulation-db2-swing"
              type="number"
              min="0"
              placeholder="Ingen grænse"
              value={settings.db2SwingPct ?? ''}
              onChange={(event) =>
                patch({
                  db2SwingPct:
                    event.target.value === ''
                      ? null
                      : Number(event.target.value),
                })
              }
            />
          </div>
          {catchments.map((catchment) => {
            const cap = settings.maxNLoadByCatchment.find(
              (cap) => cap.catchmentId === catchment.catchmentId,
            )
            return (
              <YearlyCatchmentCap
                key={`${catchmentKey(catchment.catchmentId)}:${calendarYears.length}`}
                calendarYears={calendarYears}
                label={catchment.label}
                maxNLoadByYear={cap?.maxNLoadByYear ?? {}}
                onChange={(maxNLoadByYear) =>
                  setYearlyCap(catchment.catchmentId, maxNLoadByYear)
                }
                onEveryYearChange={(maxNLoadKg) => {
                  setYearlyCap(
                    catchment.catchmentId,
                    withCommonCap(cap?.maxNLoadByYear ?? {}, maxNLoadKg, calendarYears),
                  )
                  setAverageCap(catchment.catchmentId, maxNLoadKg)
                }}
              />
            )
          })}
        </>
      ) : (
        catchments.map((catchment) => (
          <label
            key={catchmentKey(catchment.catchmentId)}
            className="block space-y-1 text-sm"
          >
            Maks. gennemsnitlig udledning: {catchment.label} (kg N)
            <Input
              type="number"
              min="0"
              placeholder={
                constraints.maxNLoadByCatchment.some(
                  (cap) => cap.catchmentId === catchment.catchmentId,
                )
                  ? 'Ingen grænse'
                  : 'Bedriftens kvote'
              }
              value={
                constraints.maxNLoadByCatchment.find(
                  (cap) => cap.catchmentId === catchment.catchmentId,
                )?.maxNLoadKg ?? ''
              }
              onChange={(event) =>
                setAverageCap(
                  catchment.catchmentId,
                  event.target.value === '' ? null : Number(event.target.value),
                )
              }
            />
          </label>
        ))
      )}
      <div className="grid grid-cols-2 gap-3">
        {(['minFeedUnits', 'maxFeedUnits'] as const).map((key, index) => (
          <label key={key} className="space-y-1 text-sm">
            {index === 0 ? 'Min. foderenheder' : 'Maks. foderenheder'}
            <Input
              type="number"
              min="0"
              placeholder="Ingen grænse"
              value={constraints[key] ?? ''}
              onChange={(event) =>
                onConstraintsChange({
                  ...constraints,
                  [key]:
                    event.target.value === ''
                      ? null
                      : Number(event.target.value),
                })
              }
            />
          </label>
        ))}
      </div>
      <ManureTonLimitInputs
        limits={constraints}
        fertiliser={fertiliser}
        yearly={settings.kind === 'yearly'}
        onChange={(manureTons) =>
          onConstraintsChange({ ...constraints, ...manureTons })
        }
      />
      <DistinctRotationLimitInput
        value={constraints.maxDistinctRotations}
        onChange={(maxDistinctRotations) =>
          onConstraintsChange({ ...constraints, maxDistinctRotations })
        }
      />
      <fieldset className="space-y-2 rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">
          Arealgrænser for afgrøder (ha)
        </legend>
        {constraints.cropAreaLimits.map((limit) => (
          <div
            key={limit.cropCode}
            className="grid grid-cols-[1fr_6rem_6rem_auto] items-end gap-2"
          >
            <span className="text-sm">
              {cropLabelByCode(limit.cropCode, crops.data ?? [])}
            </span>
            {(['minAreaHa', 'maxAreaHa'] as const).map((key, index) => (
              <label key={key} className="space-y-1 text-xs">
                {index === 0 ? 'Minimum' : 'Maksimum'}
                <Input
                  type="number"
                  min="0"
                  placeholder="Ingen"
                  value={limit[key] ?? ''}
                  onChange={(event) =>
                    onConstraintsChange({
                      ...constraints,
                      cropAreaLimits: constraints.cropAreaLimits.map((value) =>
                        value.cropCode === limit.cropCode
                          ? {
                              ...value,
                              [key]:
                                event.target.value === ''
                                  ? null
                                  : Number(event.target.value),
                            }
                          : value,
                      ),
                    })
                  }
                />
              </label>
            ))}
            <button
              type="button"
              className="px-2 py-2 text-sm underline"
              onClick={() =>
                onConstraintsChange({
                  ...constraints,
                  cropAreaLimits: constraints.cropAreaLimits.filter(
                    (value) => value.cropCode !== limit.cropCode,
                  ),
                })
              }
            >
              Fjern
            </button>
          </div>
        ))}
        <select
          aria-label="Tilføj arealgrænse for en afgrøde"
          value=""
          className="w-full rounded-md border bg-background px-3 py-2 text-sm"
          onChange={(event) => {
            if (event.target.value)
              onConstraintsChange({
                ...constraints,
                cropAreaLimits: [
                  ...constraints.cropAreaLimits,
                  {
                    cropCode: Number(event.target.value),
                    minAreaHa: 0,
                    maxAreaHa: null,
                  },
                ],
              })
          }}
        >
          <option value="">Tilføj afgrøde...</option>
          {listed.crops
            .filter(
              (crop) =>
                !constraints.cropAreaLimits.some(
                  (limit) => limit.cropCode === crop.code,
                ),
            )
            .map((crop) => (
              <option key={crop.code} value={crop.code}>
                {cropLabel(crop.code, crop.name)}
              </option>
            ))}
        </select>
      </fieldset>
      <MeasureAreaLimitInputs
        limits={constraints.measureAreaLimits}
        choices={measureChoices}
        onChange={(measureAreaLimits) =>
          onConstraintsChange({ ...constraints, measureAreaLimits })
        }
      />
      <div className="space-y-2">
        <Label className="leading-snug">
          Afgrøder i de valgte sædskifter{' '}
          <span className="font-normal text-muted-foreground">
            (fjern fluebenet, hvis afgrøden ikke skal indgå i simuleringen)
          </span>
        </Label>
        {listed.error ? (
          <LoadError
            message="Kunne ikke hente afgrøder."
            onRetry={listed.retry}
          />
        ) : null}
        {listed.isLoading ? (
          <p className="text-sm text-muted-foreground">Henter afgrøder...</p>
        ) : null}
        <div className="max-h-72 overflow-y-auto rounded-md border p-2">
          <CropGroupChecklist
            label="Afgrøder i de valgte sædskifter"
            items={listed.crops.map((crop) => ({
              key: String(crop.code),
              code: crop.code,
              name: crop.name,
            }))}
            selected={listed.crops
              .filter((crop) => !settings.excludedCropCodes.includes(crop.code))
              .map((crop) => String(crop.code))}
            onChange={setIncludedCrops}
          />
        </div>
      </div>
    </div>
  )
}
