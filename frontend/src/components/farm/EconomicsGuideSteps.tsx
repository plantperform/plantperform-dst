import { useId, useState, type ReactNode } from 'react'

import { CHOICE_SELECTED_CLASS } from '@/components/farm/choice-styles'
import { CropGroupTile } from '@/components/farm/CropGroupTile'
import {
  GRID_HEAD_CLASS,
  RestoreButton,
  TEXT_LINK_CLASS,
} from '@/components/farm/economics-ui'
import {
  EconomicsNumberField,
  YieldPctField,
} from '@/components/farm/EconomicsNumberField'
import {
  CrossCropPrices,
  PriceRow,
  PRICES_GRID_CLASS,
} from '@/components/farm/EconomicsCrossCropPrices'
import { EconomicsProfileChanges } from '@/components/farm/EconomicsProfileChanges'
import { useFarmReadOnly } from '@/components/farm/farm-access-context'
import { useSharedPriceConfirm } from '@/components/farm/shared-price-confirm'
import { SharedPriceConfirm } from '@/components/farm/SharedPriceConfirm'
import { FieldError } from '@/components/ui/field-error'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cropGroupFor } from '@/lib/crop-groups'
import { cropLabel } from '@/lib/crop-label'
import {
  budgetSoilType,
  cropYieldPct,
  describePriceCrops,
  findPrice,
  formatDbDkk,
  formatEconomicsNumber,
  guideFertiliserPrices,
  isPriceCustomised,
  lineAmountDkkHa,
  lineQuantity,
  mineralFertiliserPrices,
  priceValue,
  quantityUnitLabel,
  saleLine,
  SOIL_VARIANTS_NOTE,
  adjustedYield,
  hasIrrigatedYields,
  standardYield,
  withPriceOverride,
  withYieldPct,
  yieldLines,
  type CropEconomics,
  type EconomicsAssumptions,
  type EconomicsOverrides,
  type OverridesChange,
  type ProfileChange,
} from '@/lib/economics'
import { cn } from '@/lib/utils'

const FOOT_CLASS = 'bg-muted/30 px-5 py-2.5 text-xs text-muted-foreground'

type StepProps = {
  assumptions: EconomicsAssumptions
  overrides: EconomicsOverrides
  onChange: (change: OverridesChange) => void
}

type CropNameProps = {
  crop: CropEconomics
  children?: ReactNode
}

const CropName = ({ crop, children }: CropNameProps) => (
  <span className="flex min-w-0 items-center gap-2">
    <CropGroupTile group={cropGroupFor(crop.cropCode, crop.cropName)} />
    <span className="min-w-0">
      <span className="block">{cropLabel(crop.cropCode, crop.cropName)}</span>
      {children}
    </span>
  </span>
)

type GuidePricesStepProps = StepProps & {
  onOpenCrop: (cropCode: number) => void
}

export const GuidePricesStep = ({
  assumptions,
  overrides,
  onChange,
  onOpenCrop,
}: GuidePricesStepProps) => {
  const sharedPrice = useSharedPriceConfirm(assumptions, onChange)

  return (
    <div className="overflow-x-auto">
      <div className="min-w-130">
        <div className={cn(PRICES_GRID_CLASS, GRID_HEAD_CLASS)}>
          <span>Afgrøde</span>
          <span className="text-right">Standardens pris</span>
          <span className="text-right">Din pris</span>
        </div>
        {assumptions.crops.map((crop) => {
          const sales = yieldLines(crop).flatMap((line) => {
            const price = findPrice(assumptions, line.priceId)
            return price ? [{ line, price }] : []
          })
          if (sales.length === 0) return null
          const [first] = sales
          const label = cropLabel(crop.cropCode, crop.cropName)
          return (
            <div key={crop.cropCode} className="border-b">
              {sales.map(({ line, price }) => (
                <div key={line.id}>
                  <PriceRow
                    price={price}
                    value={sharedPrice.shownPrice(
                      price.id,
                      priceValue(assumptions, overrides, price.id),
                    )}
                    label={`Din salgspris for ${label}${sales.length > 1 ? `, ${line.label.toLowerCase()},` : ''} i ${price.unit}`}
                    onCommit={(value) =>
                      sharedPrice.commitPrice(price.id, value)
                    }
                  >
                    {line === first.line ? (
                      <CropName crop={crop}>
                        {sales.length > 1 ? (
                          <span className="block text-xs text-muted-foreground">
                            {line.label}
                          </span>
                        ) : null}
                        <button
                          type="button"
                          aria-label={`Se alle poster for ${label}`}
                          className={cn(TEXT_LINK_CLASS, 'text-left text-xs')}
                          onClick={() => onOpenCrop(crop.cropCode)}
                        >
                          Se alle poster
                        </button>
                      </CropName>
                    ) : (
                      <span className="pl-[26px] text-xs text-muted-foreground">
                        {line.label}
                      </span>
                    )}
                  </PriceRow>
                  <SharedPriceConfirm
                    assumptions={assumptions}
                    overrides={overrides}
                    sharedPrice={sharedPrice}
                    priceId={price.id}
                    className="px-5 pb-3"
                  />
                </div>
              ))}
            </div>
          )
        })}
        <p className={FOOT_CLASS}>Et tomt felt bruger standardens pris.</p>
      </div>
    </div>
  )
}

export const GuideFertiliserStep = ({
  assumptions,
  overrides,
  onChange,
}: StepProps) => {
  const mineral = mineralFertiliserPrices(assumptions)
  const prices = guideFertiliserPrices(assumptions)

  return (
    <div className="overflow-x-auto">
      <div className="min-w-130">
        <div className={cn(PRICES_GRID_CLASS, GRID_HEAD_CLASS)}>
          <span>Gødning</span>
          <span className="text-right">Standardens pris</span>
          <span className="text-right">Din pris</span>
        </div>
        {prices.map((price) => (
          <div key={price.id} className="border-b">
            <PriceRow
              price={price}
              value={priceValue(assumptions, overrides, price.id)}
              label={`Din pris for ${price.label} i ${price.unit}`}
              onCommit={(value) =>
                onChange((current) =>
                  withPriceOverride(assumptions, current, price.id, value),
                )
              }
            >
              <span>{price.label}</span>
            </PriceRow>
          </div>
        ))}
        <p className={FOOT_CLASS}>
          {mineral.length > 0
            ? 'Handelsgødningen følger afgrødens kvælstofnorm. I en simulering med husdyrgødning dækker den en del af normen. Husdyrgødningens udbringning og købspris er pr. ton og gælder både for konventionel og økologisk drift, når en simulering bruger husdyrgødning.'
            : 'Husdyrgødningen dækker hele kvælstofnormen. Udbringning og købspris er pr. ton. Udbringning af handelsgødning gælder kun konventionel drift.'}{' '}
          Standardens købspris er 0 kr/ton.
        </p>
      </div>
    </div>
  )
}

export const GuideCrossCropStep = ({
  assumptions,
  overrides,
  onChange,
}: StepProps) => (
  <div>
    <CrossCropPrices
      assumptions={assumptions}
      overrides={overrides}
      groups={['catchCrops', 'fieldWork', 'irrigation']}
      onChange={onChange}
    />
    <p className={FOOT_CLASS}>
      Et tomt felt bruger standardens pris. Gødningens priser rettes under
      Gødning. Priserne her står ikke i afgrødernes egne budgetter, så de ændrer
      ikke dækningsbidraget i guiden. De tæller med i simuleringerne.
    </p>
  </div>
)

const YIELD_GRID_CLASS =
  'grid grid-cols-[minmax(9rem,1fr)_11rem_11rem] items-center gap-x-4 px-5'
const IRRIGATED_YIELD_GRID_CLASS =
  'grid grid-cols-[minmax(9rem,1fr)_8rem_8rem_11rem] items-center gap-x-4 px-5'

type YieldNormProps = {
  overrides: EconomicsOverrides
  crop: CropEconomics
  norm: number | null
  unit: string
  note?: string
}

// The norm, and under it the yield the crop's percentage makes of it.
const YieldNorm = ({ overrides, crop, norm, unit, note }: YieldNormProps) => (
  <span className="text-right tabular-nums">
    <span className="block text-muted-foreground">
      {norm === null ? '–' : `${formatEconomicsNumber(norm)} ${unit}`}
      {note ? ` ${note}` : null}
    </span>
    {norm === null || cropYieldPct(overrides, crop) === 0 ? null : (
      <span className="block font-medium">
        <span className="sr-only">Med din procent: </span>
        {formatEconomicsNumber(adjustedYield(overrides, crop, norm))} {unit}
      </span>
    )}
  </span>
)

export const GuideYieldStep = ({
  assumptions,
  overrides,
  onChange,
}: StepProps) => {
  // On JB 1-4 the norm is given both without and with irrigation; the latter
  // is what a vandingsmark gets. Elsewhere there is one norm.
  const irrigable = hasIrrigatedYields(assumptions)
  const gridClass = irrigable ? IRRIGATED_YIELD_GRID_CLASS : YIELD_GRID_CLASS
  return (
    <div className="overflow-x-auto">
      <div className="min-w-142">
        <div className={cn(gridClass, GRID_HEAD_CLASS)}>
          <span>Afgrøde</span>
          {irrigable ? (
            <>
              <span className="text-right">Uden vanding</span>
              <span className="text-right">Med vanding</span>
            </>
          ) : (
            <span className="text-right">Normen</span>
          )}
          <span className="text-right">I forhold til normen</span>
        </div>
        {assumptions.crops.map((crop) => {
          const grain = saleLine(crop)
          if (!grain) return null
          return (
            <div
              key={crop.cropCode}
              className={cn(gridClass, 'border-b py-2.5 text-[13px]')}
            >
              <CropName crop={crop} />
              <YieldNorm
                overrides={overrides}
                crop={crop}
                norm={
                  irrigable
                    ? (crop.unirrigatedYield ?? standardYield(crop))
                    : standardYield(crop)
                }
                unit={grain.quantityUnit}
                note={
                  irrigable ? undefined : `på ${budgetSoilType(assumptions)}`
                }
              />
              {irrigable ? (
                <YieldNorm
                  overrides={overrides}
                  crop={crop}
                  norm={crop.irrigatedYield}
                  unit={grain.quantityUnit}
                />
              ) : null}
              <YieldPctField
                pct={cropYieldPct(overrides, crop)}
                cropLabel={cropLabel(crop.cropCode, crop.cropName)}
                onCommit={(value) =>
                  onChange((current) => withYieldPct(current, crop, value))
                }
              />
            </div>
          )
        })}
        <p className={FOOT_CLASS}>
          {irrigable
            ? `Normerne gælder ${budgetSoilType(assumptions)}, bedriftens mest udbredte jordtype. Med vanding er normen for en vandingsmark. `
            : ''}
          Procenten lægges oven på hver marks eget udbytte, som afhænger af
          jordtype og vanding. Den ændrer mængden af kerne og halm og de
          omkostninger, der afhænger af mængden, som tørring, halmpresning,
          rensning, sortering og fragt. De andre omkostninger ændrer sig ikke.
        </p>
      </div>
    </div>
  )
}

const MACHINES_GRID_CLASS =
  'grid grid-cols-[minmax(0,11rem)_minmax(6rem,1fr)_auto_4rem] items-center gap-x-4 px-5'

export const GuideMachinesStep = ({
  assumptions,
  overrides,
  onChange,
}: StepProps) => {
  const sharedPrice = useSharedPriceConfirm(assumptions, onChange)
  const selectId = useId()
  const crops = assumptions.crops.filter(
    (entry) => entry.costs.fieldWork.length > 0,
  )
  const [cropCode, setCropCode] = useState(crops[0]?.cropCode)
  const crop = crops.find((entry) => entry.cropCode === cropCode)

  if (!crop) return null

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
        <Label
          htmlFor={selectId}
          className="text-xs font-normal text-muted-foreground"
        >
          Markarbejdet for
        </Label>
        <select
          id={selectId}
          className="rounded-md border bg-background px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-ring"
          value={crop.cropCode}
          onChange={(event) => setCropCode(Number(event.target.value))}
        >
          {crops.map((entry) => (
            <option key={entry.cropCode} value={entry.cropCode}>
              {cropLabel(entry.cropCode, entry.cropName)}
            </option>
          ))}
        </select>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-166">
          <div className={cn(MACHINES_GRID_CLASS, GRID_HEAD_CLASS)}>
            <span>Markarbejde</span>
            <span>Gælder for</span>
            <span className="text-right">Mængde × pris</span>
            <span className="text-right">kr/ha</span>
          </div>
          {crop.costs.fieldWork.map((line) => {
            const price = findPrice(assumptions, line.priceId)
            if (!price) return null
            const quantity = lineQuantity(overrides, crop, line)
            return (
              <div key={line.id} className="border-b">
                <div className={cn(MACHINES_GRID_CLASS, 'py-2.5 text-[13px]')}>
                  <span className="flex min-w-0 items-center gap-1">
                    <span className="min-w-0">{line.label}</span>
                    {isPriceCustomised(overrides, price.id) ? (
                      <RestoreButton
                        label={line.label}
                        onRestore={() => sharedPrice.restorePrice(price.id)}
                      />
                    ) : null}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {describePriceCrops(assumptions, price.id)}
                  </span>
                  <span className="flex items-start justify-end gap-1.5 leading-7 whitespace-nowrap text-muted-foreground">
                    <span className="text-foreground tabular-nums">
                      {formatEconomicsNumber(quantity)}
                    </span>
                    <span>
                      {quantityUnitLabel(line.quantityUnit, quantity)}
                    </span>
                    <span aria-hidden="true">×</span>
                    <EconomicsNumberField
                      value={sharedPrice.shownPrice(
                        price.id,
                        priceValue(assumptions, overrides, price.id),
                      )}
                      standard={price.valueDkk}
                      label={`Prisen for ${line.label} i ${price.unit}`}
                      onCommit={(value) =>
                        sharedPrice.commitPrice(price.id, value)
                      }
                    />
                    <span>{price.unit}</span>
                  </span>
                  <span className="text-right tabular-nums">
                    {formatDbDkk(
                      lineAmountDkkHa(assumptions, overrides, crop, line),
                    )}
                  </span>
                </div>
                <SharedPriceConfirm
                  assumptions={assumptions}
                  overrides={overrides}
                  sharedPrice={sharedPrice}
                  priceId={price.id}
                  className="px-5 pb-3"
                />
              </div>
            )
          })}
          <p className={FOOT_CLASS}>
            Tallene er for {cropLabel(crop.cropCode, crop.cropName)}. En fælles
            pris gælder for alle de afgrøder, der står ved den. Mængderne rettes
            på profilens side. {SOIL_VARIANTS_NOTE}
          </p>
        </div>
      </div>
    </div>
  )
}

export type GuideUseOption = {
  id: string
  label: string
  note: string
  checked: boolean
}

type GuideReviewStepProps = {
  name: string
  nameError: string | null
  changes: ProfileChange[]
  usageOptions: GuideUseOption[]
  onNameChange: (name: string) => void
  onRestore: (change: ProfileChange) => void
  onRestoreAll: () => void
  onToggleUse: (id: string) => void
}

export const GuideReviewStep = ({
  name,
  nameError,
  changes,
  usageOptions,
  onNameChange,
  onRestore,
  onRestoreAll,
  onToggleUse,
}: GuideReviewStepProps) => {
  const id = useId()
  const readOnly = useFarmReadOnly()

  return (
    <div>
      <div className="space-y-1.5 border-t px-5 py-4">
        <Label htmlFor={`${id}-name`}>Profilens navn</Label>
        <Input
          id={`${id}-name`}
          autoComplete="off"
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? `${id}-name-error` : undefined}
          className="max-w-sm"
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
        />
        <FieldError id={`${id}-name-error`} message={nameError} />
      </div>
      <EconomicsProfileChanges
        className="border-t"
        changes={changes}
        onRestore={onRestore}
        onRestoreAll={onRestoreAll}
      />
      {readOnly ? null : (
        <div
          role="group"
          aria-labelledby={`${id}-use`}
          className="border-t px-5 py-4"
        >
          <p id={`${id}-use`} className="text-sm font-semibold">
            Brug profilen i
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {usageOptions.length > 0
              ? 'Vælg de simuleringer, der skal regne med profilen. Tallene skifter, når økonomien er genberegnet. Vælger du ingen, kan profilen vælges senere under Regler i en simulering.'
              : 'Bedriften har ingen simuleringer endnu. Profilen kan vælges, når den første er oprettet.'}
          </p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {usageOptions.map((option) => (
              <label
                key={option.id}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-2.5 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring',
                  option.checked ? CHOICE_SELECTED_CLASS : 'hover:bg-muted/50',
                )}
              >
                <input
                  type="checkbox"
                  className="mt-1 accent-primary"
                  checked={option.checked}
                  onChange={() => onToggleUse(option.id)}
                />
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold">
                    {option.label}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {option.note}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
