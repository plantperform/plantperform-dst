import { ChevronLeft, ChevronRight, RotateCw } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { mutate } from 'swr'

import {
  simulationFieldCandidateDetailKey,
  simulationViewKey,
  useCropCodes,
  useRotationCandidateOptions,
  useRotationCategories,
  useSimulationFieldCandidateDetail,
  useUndersownCropCodes,
} from '@/api/hooks'
import { applyFieldRotation, previewFieldRotation } from '@/api/mutations'
import { useOptimizationRunActions } from '@/api/optimization-runs'
import { useLibraryRotationDefinitions } from '@/api/own-rotations'
import type {
  CropCodeOption,
  FieldRecord,
  RotationCandidateEvaluation,
  RotationCandidateOption,
  RotationCandidateRef,
  RotationCategoryOption,
  RotationDefinition,
  RotationPositionOverride,
  Simulation,
} from '@/api/types'
import { useSimulationView } from '@/api/views'
import { CropYearBlock } from '@/components/farm/CropGroupTile'
import { LoadingSkeleton } from '@/components/farm/LoadingSkeleton'
import {
  BigMetricTile,
  RotationYearsDetail,
} from '@/components/farm/RotationYearsDetail'
import { SearchableCropPickerList } from '@/components/farm/SearchableCropPickerList'
import { WinterCoverLegend } from '@/components/farm/WinterCoverBand'
import { AppTooltip } from '@/components/ui/app-tooltip'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { LoadError } from '@/components/ui/load-error'
import {
  compactCropSequenceLabel,
  fieldDisplayName,
  NO_ECONOMICS,
  ROTATION_START_CALENDAR_YEAR,
  rotationEconomicsMissing,
} from '@/lib/field-domain'
import { cropGroupColor, cropGroupFor } from '@/lib/crop-groups'
import { cropLabel, rotationYearLabel } from '@/lib/crop-label'
import {
  allowsCrop,
  allowsRotationVariant,
  effectiveRules,
} from '@/lib/field-crop-rules'
import { nNormLevelNote, nNormLevelOf } from '@/lib/n-norm-level'
import {
  allowedUndersownAt,
  libraryCropOptions,
  ownRotationErrorText,
  ownVariantOf,
  ownVariantToken,
  rotationErrorMessage,
} from '@/lib/own-rotations'
import { presentWinterCovers, rotationCovers } from '@/lib/winter-cover'

type ManualRotationEditorProps = {
  farmId: string
  simulationId: string
  field: FieldRecord
  simulation: Simulation
  intent?: 'edit' | 'lock'
  open: boolean
  onOpenChange: (open: boolean) => void
  onError: (message: string | null) => void
}

const fmt = (value: number, digits = 1) =>
  new Intl.NumberFormat('da-DK', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value)

const refsEqual = (a: RotationCandidateRef, b: RotationCandidateRef) =>
  a.rotationVariant === b.rotationVariant &&
  a.variant === b.variant &&
  a.nNormPct === b.nNormPct

const chipClassName = (selected: boolean) =>
  `rounded-full border px-3 py-1.5 text-sm transition-colors ${
    selected
      ? 'border-primary bg-primary text-primary-foreground'
      : 'bg-background hover:bg-muted'
  }`

const CHANGED_PILL_CLASSES =
  'rounded-full border border-changed bg-changed/40 text-foreground'

const NO_UNDERSOWN_CROP_KEY = 'none'

const NO_CATEGORIES: RotationCategoryOption[] = []
const NO_CANDIDATE_OPTIONS: RotationCandidateOption[] = []
const NO_CROP_CODES: CropCodeOption[] = []
const NO_LIBRARY: RotationDefinition[] = []

const MAIZE_CATCH_CROP_CODES = new Set([953, 954])

export const ManualRotationEditor = ({
  farmId,
  simulationId,
  field,
  simulation,
  intent = 'edit',
  open,
  onOpenChange,
  onError,
}: ManualRotationEditorProps) => {
  const { markStale } = useOptimizationRunActions()
  const {
    data: current,
    isLoading: isLoadingCurrent,
    isValidating: isValidatingCurrent,
    error: currentError,
    mutate: retryCurrent,
  } = useSimulationFieldCandidateDetail(farmId, simulationId, field.id)
  const {
    data: categories = NO_CATEGORIES,
    isLoading: isLoadingCategories,
    isValidating: isValidatingCategories,
    error: categoriesError,
    mutate: retryCategories,
  } = useRotationCategories(farmId)
  const {
    data: allRefs = NO_CANDIDATE_OPTIONS,
    isLoading: isLoadingAllRefs,
    isValidating: isValidatingAllRefs,
    error: allRefsError,
    mutate: retryAllRefs,
  } = useRotationCandidateOptions(
    farmId,
    simulation.rotationVariants,
    simulation.nNormPercentages,
  )
  const {
    data: cropCodes = NO_CROP_CODES,
    isLoading: isLoadingCropCodes,
    isValidating: isValidatingCropCodes,
    error: cropCodesError,
    mutate: retryCropCodes,
  } = useCropCodes(farmId)
  const {
    data: library = NO_LIBRARY,
    isLoading: isLoadingLibrary,
    isValidating: isValidatingLibrary,
    error: libraryError,
    mutate: retryLibrary,
  } = useLibraryRotationDefinitions()
  const { data: view } = useSimulationView(farmId, simulationId)
  const rotationGroups = {
    ...view?.data?.savedResult?.rotationGroups,
    ...view?.simulation.rotationGroups,
  }
  const baseVariantFor = (rotationVariant: string) => {
    const firstVariant = rotationGroups[rotationVariant]?.variants[0]
    return firstVariant ? ownVariantToken(firstVariant) : '1'
  }
  const isLoadingCandidates =
    isLoadingCurrent ||
    isLoadingCategories ||
    isLoadingAllRefs ||
    isLoadingCropCodes ||
    isLoadingLibrary
  const candidatesError =
    currentError ??
    categoriesError ??
    allRefsError ??
    cropCodesError ??
    libraryError
  const isRetryingCandidates =
    isValidatingCurrent ||
    isValidatingCategories ||
    isValidatingAllRefs ||
    isValidatingCropCodes ||
    isValidatingLibrary
  const retryCandidates = () => {
    if (currentError) void retryCurrent()
    if (categoriesError) void retryCategories()
    if (allRefsError) void retryAllRefs()
    if (cropCodesError) void retryCropCodes()
    if (libraryError) void retryLibrary()
  }

  const [baseRef, setBaseRef] = useState<RotationCandidateRef | null>(null)
  const [selectedCategoryName, setSelectedCategoryName] = useState<
    string | null
  >(null)
  const [overrides, setOverrides] = useState<RotationPositionOverride[]>([])
  const [startYear, setStartYear] = useState(1)
  const [baselineStartYear, setBaselineStartYear] = useState(1)
  const [activeYearIndex, setActiveYearIndex] = useState<number | null>(null)
  const [preview, setPreview] = useState<RotationCandidateEvaluation | null>(
    null,
  )
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [shiftAnimation, setShiftAnimation] = useState<'left' | 'right' | null>(
    null,
  )
  const requestId = useRef(0)
  const pendingShiftDirectionRef = useRef<'left' | 'right' | null>(null)

  const allowedVariants = new Set(simulation.rotationVariants)
  const availableCategories = categories
    .map((k) => ({
      ...k,
      rotations: k.rotations.filter((s) =>
        allowedVariants.has(s.rotationVariant),
      ),
    }))
    .filter((k) => k.rotations.some((s) => s.rotationVariant !== '1'))

  const seedEditor = useEffectEvent((seed: RotationCandidateEvaluation) => {
    const ref = seed.baseRef ?? seed.ref
    const seededStartYear = seed.startYear ?? 1
    setBaseRef(ref)
    setOverrides(seed.overrides ?? [])
    setStartYear(seededStartYear)
    setBaselineStartYear(seededStartYear)
    const category = availableCategories.find((k) =>
      k.rotations.some((s) => s.rotationVariant === ref.rotationVariant),
    )
    setSelectedCategoryName(
      category?.category ?? availableCategories[0]?.category ?? null,
    )
  })

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open && current) seedEditor(current)
  }, [open, current])

  const selectedCategory =
    availableCategories.find((k) => k.category === selectedCategoryName) ??
    availableCategories[0]

  const codeByCropName = new Map(cropCodes.map((a) => [a.name, a.code]))

  const colorForCropName = (name: string) =>
    cropGroupColor(codeByCropName.get(name) ?? 0, name)

  const categoryPickerItems = (selectedCategory?.rotations ?? []).map((s) => ({
    key: s.rotationVariant,
    label: s.name ?? compactCropSequenceLabel(s.cropSequence),
    title: [
      ...(s.name ? [s.name] : []),
      s.cropSequence
        .map((name) => cropLabel(codeByCropName.get(name), name))
        .join(' · '),
    ].join(': '),
    colors: s.cropSequence.map(colorForCropName),
    meta: `${s.cropSequence.length} år`,
  }))

  // A year gets only the crops of the library's sædskifter in the
  // simulation's driftsform, plus the crop it has now, so an earlier choice
  // outside them is still shown.
  const pickableCrops = libraryCropOptions(
    cropCodes,
    library,
    simulation.fertiliser.farmingSystem,
  )
  const cropPickerItemsFor = (currentCropCode: number | undefined) =>
    [
      ...pickableCrops,
      ...cropCodes.filter(
        (a) =>
          a.code === currentCropCode &&
          !pickableCrops.some((crop) => crop.code === a.code),
      ),
    ].map((a) => ({
      key: String(a.code),
      label: cropLabel(a.code, a.name),
      title: cropLabel(a.code, a.name),
      colors: [cropGroupColor(a.code, a.name)],
    }))

  const variantsForRotation = baseRef
    ? Array.from(
        new Set(
          allRefs
            .filter((r) => r.ref.rotationVariant === baseRef.rotationVariant)
            .map((r) => r.ref.variant),
        ),
      )
    : []

  const nNormsForVariant = baseRef
    ? Array.from(
        new Set(
          allRefs
            .filter(
              (r) =>
                r.ref.rotationVariant === baseRef.rotationVariant &&
                r.ref.variant === baseRef.variant,
            )
            .map((r) => r.ref.nNormPct),
        ),
      ).filter((n) => simulation.nNormPercentages.includes(n))
    : []

  const runPreview = useEffectEvent(
    (
      ref: RotationCandidateRef,
      overrideList: RotationPositionOverride[],
      year: number,
    ) => {
      const id = ++requestId.current
      setIsPreviewing(true)
      setPreviewError(null)
      previewFieldRotation(farmId, simulationId, field.id, {
        baseRef: ref,
        overrides: overrideList,
        startYear: year,
      })
        .then((result) => {
          if (id !== requestId.current) return
          setPreview(result)
          setShiftAnimation(pendingShiftDirectionRef.current)
          pendingShiftDirectionRef.current = null
        })
        .catch((error: unknown) => {
          if (id !== requestId.current) return
          pendingShiftDirectionRef.current = null
          setPreview(null)
          setPreviewError(
            rotationErrorMessage(error, 'Kunne ikke genberegne rotationen.'),
          )
        })
        .finally(() => {
          if (id === requestId.current) setIsPreviewing(false)
        })
    },
  )

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (baseRef) runPreview(baseRef, overrides, startYear)
  }, [baseRef, overrides, startYear])

  useEffect(() => {
    if (!shiftAnimation) return
    const timeoutId = window.setTimeout(() => setShiftAnimation(null), 2000)
    return () => window.clearTimeout(timeoutId)
  }, [shiftAnimation])

  const changeBase = (next: RotationCandidateRef) => {
    if (baseRef && refsEqual(baseRef, next)) return
    pendingShiftDirectionRef.current = null
    setShiftAnimation(null)
    setBaseRef(next)
    setOverrides([])
    setStartYear(1)
    setBaselineStartYear(1)
    setActiveYearIndex(null)
  }

  const selectCategory = (categoryName: string) => {
    setSelectedCategoryName(categoryName)
    const category = availableCategories.find(
      (k) => k.category === categoryName,
    )
    const first =
      category?.rotations.find((s) => s.rotationVariant !== '1') ??
      category?.rotations[0]
    if (first) {
      changeBase({
        rotationVariant: first.rotationVariant,
        variant: baseVariantFor(first.rotationVariant),
        nNormPct: simulation.nNormPercentages[0] ?? '100',
      })
    }
  }

  const setPositionOverride = (position: number, cropCode: number) => {
    setOverrides((prev) => {
      const existing = prev.find((o) => o.position === position)
      return [
        ...prev.filter((o) => o.position !== position),
        { ...existing, position, cropCode },
      ]
    })
  }

  const setUndersownCropOverride = (
    position: number,
    cropCode: number,
    undersownCropCode: number | null,
    undersownCropName: string | null,
  ) => {
    setOverrides((prev) => [
      ...prev.filter((o) => o.position !== position),
      {
        position,
        cropCode,
        undersownCropCode,
        undersownCropName,
        undersownCropSet: true,
      },
    ])
  }

  const resetOverrides = () => {
    setOverrides([])
    setActiveYearIndex(null)
  }

  const shiftStartYear = (delta: number) => {
    pendingShiftDirectionRef.current =
      years.length > 1 && Math.abs(delta) === 1
        ? delta > 0
          ? 'right'
          : 'left'
        : null
    setShiftAnimation(null)
    setStartYear((prev) => prev + delta)
    setOverrides([])
    setActiveYearIndex(null)
  }

  const close = () => {
    setPreview(null)
    setPreviewError(null)
    onOpenChange(false)
  }

  const save = async () => {
    if (!baseRef) return
    setIsSaving(true)
    try {
      await applyFieldRotation(
        farmId,
        simulationId,
        field.id,
        {
          baseRef,
          overrides,
          startYear,
        },
      )
      await mutate(simulationViewKey(farmId, simulationId))
      void mutate(
        simulationFieldCandidateDetailKey(farmId, simulationId, field.id),
      )
      markStale(simulationId)
      onError(null)
      close()
    } catch (error) {
      onError(
        rotationErrorMessage(error, 'Kunne ikke gemme den manuelle rettelse.'),
      )
    }
    setIsSaving(false)
  }

  const years = preview ? preview.years.slice(0, preview.activeLen) : []
  const cropRule = effectiveRules(
    [field],
    simulation.optimizationSettings?.fieldCropRules ?? {},
    simulation.optimizationSettings?.smallFieldRule,
    cropCodes,
  )[field.id]
  const isExcluded = (code: number) =>
    cropRule !== undefined && !allowsCrop(cropRule, code)
  const excludedCrops = [
    ...new Set(
      years
        .filter((y) => isExcluded(y.year.cropCode))
        .map((y) => cropLabel(y.year.cropCode, y.year.cropName)),
    ),
  ]
  const rotationNotAllowed =
    baseRef !== null &&
    !allowsRotationVariant(cropRule, baseRef.rotationVariant)
  const nNormNote = nNormLevelNote(nNormLevelOf(years, null))
  const yearCovers = rotationCovers(
    years.map((y) => y.year),
    years.map((y) => y.leachingDetail),
  )
  const activeYear =
    activeYearIndex !== null ? years[activeYearIndex] : undefined
  // Mellemafgrøde and tidlig såning depend on next year's afgrøde too.
  const nextCropCode =
    activeYearIndex === null
      ? undefined
      : (years[activeYearIndex + 1]?.year.cropCode ?? preview?.followingCrop?.cropCode)

  const { data: eligibleUndersownCropCodes } = useUndersownCropCodes(
    farmId,
    activeYear?.year.cropCode,
    simulation.fertiliser.farmingSystem,
    nextCropCode,
  )
  const ownGroup = baseRef ? rotationGroups[baseRef.rotationVariant] : undefined
  const ownVariant =
    ownGroup && baseRef ? ownVariantOf(ownGroup, baseRef.variant) : undefined
  const variantChoices = ownGroup
    ? ownGroup.variants.map((variant, index) => ({
        token: ownVariantToken(variant),
        text: String(index + 1),
        selected: variant.id === ownVariant?.id,
      }))
    : variantsForRotation.map((v) => ({
        token: v,
        text: v,
        selected: baseRef?.variant === v,
      }))
  const ownAllowedUndersown =
    ownVariant && activeYearIndex !== null
      ? new Set(allowedUndersownAt(ownVariant, startYear, activeYearIndex))
      : null
  const undersownCropCodes = ownAllowedUndersown
    ? eligibleUndersownCropCodes?.filter((option) =>
        ownAllowedUndersown.has(option.code),
      )
    : eligibleUndersownCropCodes
  const undersownCropPickerItems = [
    {
      key: NO_UNDERSOWN_CROP_KEY,
      name: null,
      label: 'Intet udlæg',
      title: 'Intet udlæg',
      colors: [],
    },
    ...(undersownCropCodes ?? []).map((option) => ({
      key: String(option.code),
      name: option.name,
      label: cropLabel(option.code, option.name),
      title: cropLabel(option.code, option.name),
      colors: [cropGroupColor(option.code, option.name)],
    })),
  ]

  const activeUndersownCropCode = activeYear?.year.undersownCropCode ?? null
  const maizeCatchCropNoLongerValid =
    activeYearIndex !== null &&
    activeYear !== undefined &&
    undersownCropCodes !== undefined &&
    activeUndersownCropCode !== null &&
    MAIZE_CATCH_CROP_CODES.has(activeUndersownCropCode) &&
    !undersownCropCodes.some(
      (option) => option.code === activeUndersownCropCode,
    ) &&
    !overrides.some(
      (override) =>
        override.position === activeYearIndex &&
        override.undersownCropSet === true &&
        override.undersownCropCode === null,
    )
  if (maizeCatchCropNoLongerValid) {
    setUndersownCropOverride(
      activeYearIndex,
      activeYear.year.cropCode,
      null,
      null,
    )
  }

  const rotationLength = preview?.activeLen ?? 0
  const startYearOffset =
    rotationLength > 0
      ? (((startYear - baselineStartYear) % rotationLength) + rotationLength) %
        rotationLength
      : 0
  const slideAnimationClassName = shiftAnimation
    ? 'motion-safe:animate-[slide-in_280ms_ease-out]'
    : ''
  const slideAnimationKey = `shift-${startYear}`
  const wrapCell =
    shiftAnimation && rotationLength > 0 && rotationLength === years.length
      ? shiftAnimation === 'right'
        ? { index: rotationLength - 1, fromYear: ROTATION_START_CALENDAR_YEAR }
        : {
            index: 0,
            fromYear: ROTATION_START_CALENDAR_YEAR + rotationLength - 1,
          }
      : null

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
    >
      <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {intent === 'lock' ? 'Lås sædskifte' : 'Rediger sædskifte'} -{' '}
            {fieldDisplayName(field)}
          </DialogTitle>
          <DialogDescription>
            {intent === 'lock'
              ? 'Når du gemmer, låses marken til dette sædskifte, og Optimér ændrer den ikke.'
              : 'Vælg evt. et andet sædskifte, eller ret enkelte års afgrøde direkte - udvaskning og dækningsbidrag genberegnes med det samme. Intet gemmes før du trykker "Gem".'}
          </DialogDescription>
        </DialogHeader>

        {candidatesError ? (
          <LoadError
            message={
              ownRotationErrorText(candidatesError) ??
              'Kunne ikke hente sædskifter.'
            }
            onRetry={retryCandidates}
            retrying={isRetryingCandidates}
          />
        ) : isLoadingCandidates ? (
          <LoadingSkeleton message="Henter sædskifter..." />
        ) : (
          <div className="space-y-4">
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="space-y-4">
                <h3 className="text-sm font-semibold">Vælg sædskifte</h3>

                <div className="space-y-1.5">
                  <Label>Kategori</Label>
                  <div className="flex flex-wrap gap-2">
                    {availableCategories.map((k) => (
                      <button
                        key={k.category}
                        type="button"
                        aria-pressed={selectedCategory?.category === k.category}
                        onClick={() => selectCategory(k.category)}
                        className={chipClassName(
                          selectedCategory?.category === k.category,
                        )}
                      >
                        {k.category}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label>Sædskifte</Label>
                  <SearchableCropPickerList
                    key={selectedCategory?.category ?? 'none'}
                    items={categoryPickerItems}
                    selectedKey={baseRef?.rotationVariant ?? null}
                    onSelect={(key) =>
                      changeBase({
                        rotationVariant: key,
                        variant: baseVariantFor(key),
                        nNormPct: simulation.nNormPercentages[0] ?? '100',
                      })
                    }
                    searchLabel="Søg i sædskifter"
                    searchPlaceholder="Søg i sædskifter..."
                    emptyMessage="Ingen sædskifter matcher søgningen"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {variantChoices.length > 1 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-muted-foreground">
                        {ownGroup ? 'Udgave' : 'Variant'}
                      </span>
                      {variantChoices.map((choice) => (
                        <button
                          key={choice.token}
                          type="button"
                          aria-pressed={choice.selected}
                          onClick={() => {
                            if (!baseRef) return
                            changeBase({ ...baseRef, variant: choice.token })
                          }}
                          className={chipClassName(choice.selected)}
                        >
                          {choice.text}
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {nNormsForVariant.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-muted-foreground">
                        N-norm
                      </span>
                      {nNormsForVariant.map((n) => (
                        <button
                          key={n}
                          type="button"
                          aria-pressed={baseRef?.nNormPct === n}
                          onClick={() => {
                            if (!baseRef) return
                            changeBase({ ...baseRef, nNormPct: n })
                          }}
                          className={chipClassName(baseRef?.nNormPct === n)}
                        >
                          {n}%
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>

                <p className="text-xs text-muted-foreground">
                  {ownGroup
                    ? 'Et eget sædskifte har det virkemiddel, der er valgt i hvert år af sædskiftet. Du kan fjerne det år for år herunder. N-norm er andelen af fuld kvælstofnorm.'
                    : 'Varianter har samme afgrøder - forskellen er hvor mange efterafgrøder og andre virkemidler der er lagt ind. N-norm er andelen af fuld kvælstofnorm.'}
                </p>
                {nNormNote ? (
                  <p className="text-xs text-muted-foreground">{nNormNote}</p>
                ) : null}
              </div>

              <div className="space-y-4">
                <h3 className="text-sm font-semibold">Resultat</h3>

                <div className="relative">
                  <div
                    className={`space-y-4 transition-opacity ${
                      isPreviewing ? 'pointer-events-none opacity-50' : ''
                    }`}
                    aria-busy={isPreviewing}
                  >
                    <div className="grid grid-cols-2 gap-3">
                      <BigMetricTile
                        label="Udvaskning"
                        value={`${preview ? fmt(preview.avgLeachingKgNHa, 1) : '-'} kg N/ha`}
                      />
                      <BigMetricTile
                        label="DB2"
                        value={
                          rotationEconomicsMissing(years)
                            ? NO_ECONOMICS
                            : `${preview ? fmt(preview.avgDbDkkHa, 0) : '-'} kr/ha`
                        }
                        caption={
                          preview && preview.avgFeedUnits > 0
                            ? `${fmt(preview.avgFeedUnits, 0)} FE/ha`
                            : undefined
                        }
                      />
                    </div>

                    {previewError ? (
                      <p className="text-sm text-destructive">{previewError}</p>
                    ) : null}
                    {excludedCrops.length > 0 ? (
                      <p className="text-sm text-destructive">
                        {excludedCrops.join(', ')} er udelukket på marken. Vælg
                        en anden afgrøde i de røde år, før du gemmer.
                      </p>
                    ) : null}
                    {rotationNotAllowed ? (
                      <p className="text-sm text-destructive">
                        Marken må ikke få dette sædskifte. Vælg et af de
                        tilladte sædskifter, før du gemmer.
                      </p>
                    ) : null}

                    {years.length > 0 ? (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <Label>Sædskifte år for år</Label>
                          <div className="flex items-center gap-2">
                            {startYearOffset !== 0 ? (
                              <div
                                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs ${CHANGED_PILL_CLASSES}`}
                              >
                                <span>Forskudt +{startYearOffset} år</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    shiftStartYear(
                                      baselineStartYear - startYear,
                                    )
                                  }
                                  className="font-medium text-foreground underline hover:no-underline"
                                >
                                  Nulstil
                                </button>
                              </div>
                            ) : null}
                            {overrides.length > 0 ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={resetOverrides}
                              >
                                Nulstil rettelser
                              </Button>
                            ) : null}
                          </div>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Klik et år for at se og rette det.
                        </p>
                        <div className="grid grid-cols-4 gap-2">
                          {years.map((y, index) => {
                            const calendarYear =
                              ROTATION_START_CALENDAR_YEAR + index
                            const isOverridden = overrides.some(
                              (o) => o.position === index,
                            )
                            const isActive = activeYearIndex === index
                            const excluded = isExcluded(y.year.cropCode)
                            const cellWrap =
                              wrapCell && wrapCell.index === index
                                ? wrapCell
                                : null
                            const group = cropGroupFor(
                              y.year.cropCode,
                              y.year.cropName,
                            )
                            const cellTitle = excluded
                              ? `${cropLabel(y.year.cropCode, y.year.cropName)} er udelukket på marken`
                              : cellWrap
                                ? `Afgrøden rullede rundt fra ${cellWrap.fromYear}`
                                : rotationYearLabel(y.year)
                            return (
                              <AppTooltip key={index} content={cellTitle}>
                                <button
                                  type="button"
                                  aria-pressed={isActive}
                                  onClick={() =>
                                    setActiveYearIndex(isActive ? null : index)
                                  }
                                  className={`relative flex flex-col items-start gap-1 overflow-hidden rounded-md border px-2 py-1.5 text-xs transition-colors ${
                                    isActive
                                      ? 'border-primary bg-primary text-primary-foreground'
                                      : excluded
                                        ? 'border-destructive bg-destructive/10'
                                        : isOverridden
                                          ? 'border-primary bg-primary/10'
                                          : 'bg-background hover:bg-muted'
                                  }`}
                                >
                                  <span
                                    className={`text-[11px] ${
                                      isActive
                                        ? 'text-primary-foreground/80'
                                        : 'text-muted-foreground'
                                    }`}
                                  >
                                    {calendarYear}
                                  </span>
                                  <span
                                    key={slideAnimationKey}
                                    className={`flex w-full min-w-0 items-center gap-1.5 ${slideAnimationClassName}`}
                                    style={
                                      shiftAnimation
                                        ? ({
                                            '--slide-from':
                                              shiftAnimation === 'left'
                                                ? '-100%'
                                                : '100%',
                                          } as React.CSSProperties)
                                        : undefined
                                    }
                                  >
                                    <CropYearBlock
                                      group={group}
                                      covers={yearCovers?.[index]}
                                    />
                                    <span className="min-w-0 truncate">
                                      {cropLabel(
                                        y.year.cropCode,
                                        y.year.cropName,
                                      )}
                                    </span>
                                  </span>
                                  {cellWrap ? (
                                    <span
                                      className={`pointer-events-none absolute right-1 top-1 flex items-center gap-0.5 px-1.5 text-[10px] ${CHANGED_PILL_CLASSES}`}
                                    >
                                      <RotateCw
                                        className="h-2.5 w-2.5"
                                        aria-hidden="true"
                                      />
                                      fra {cellWrap.fromYear}
                                    </span>
                                  ) : null}
                                </button>
                              </AppTooltip>
                            )
                          })}
                        </div>
                        {yearCovers ? (
                          <WinterCoverLegend
                            covers={presentWinterCovers(yearCovers)}
                            className="text-xs"
                          />
                        ) : null}

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-muted-foreground">
                            Ryk alle afgrøder
                          </span>
                          <AppTooltip content="Ryk hele sædskiftet et år tilbage">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => shiftStartYear(1)}
                            >
                              <ChevronLeft
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                              Et år tilbage
                            </Button>
                          </AppTooltip>
                          <AppTooltip content="Ryk hele sædskiftet et år frem">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => shiftStartYear(-1)}
                            >
                              Et år frem
                              <ChevronRight
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            </Button>
                          </AppTooltip>
                        </div>

                        {startYearOffset !== 0 ? (
                          <p className="text-xs text-muted-foreground">
                            Samme rækkefølge - kun startåret flytter sig.
                            Gennemsnittet påvirkes ikke.
                          </p>
                        ) : null}

                        {activeYearIndex !== null && activeYear ? (
                          <SearchableCropPickerList
                            key={activeYearIndex}
                            items={cropPickerItemsFor(activeYear.year.cropCode)}
                            selectedKey={String(activeYear.year.cropCode)}
                            onSelect={(key) =>
                              setPositionOverride(activeYearIndex, Number(key))
                            }
                            searchLabel="Søg afgrøde"
                            searchPlaceholder="Søg afgrøde..."
                            emptyMessage="Ingen afgrøder matcher søgningen"
                            maxHeightClassName="max-h-[200px]"
                          />
                        ) : null}

                        {activeYearIndex !== null && activeYear ? (
                          <div className="space-y-1">
                            <Label className="text-xs text-muted-foreground">
                              Sekundær afgrøde (udlæg)
                            </Label>
                            <SearchableCropPickerList
                              key={`undersown-crop-${activeYearIndex}`}
                              items={undersownCropPickerItems}
                              selectedKey={
                                activeYear.year.undersownCropCode !== null
                                  ? String(activeYear.year.undersownCropCode)
                                  : NO_UNDERSOWN_CROP_KEY
                              }
                              onSelect={(key) => {
                                const item = undersownCropPickerItems.find(
                                  (i) => i.key === key,
                                )
                                setUndersownCropOverride(
                                  activeYearIndex,
                                  activeYear.year.cropCode,
                                  key === NO_UNDERSOWN_CROP_KEY
                                    ? null
                                    : Number(key),
                                  key === NO_UNDERSOWN_CROP_KEY
                                    ? null
                                    : (item?.name ?? null),
                                )
                              }}
                              searchLabel="Søg sekundær afgrøde"
                              searchPlaceholder="Søg udlæg..."
                              emptyMessage="Ingen udlæg matcher søgningen"
                              maxHeightClassName="max-h-[200px]"
                            />
                          </div>
                        ) : null}

                        {activeYearIndex !== null && activeYear ? (
                          <div className="@container rounded-md border bg-muted/20 p-4">
                            <RotationYearsDetail
                              years={years}
                              followingCropName={preview?.followingCrop?.cropName}
                              areaHa={field.areaHa}
                              retention={field.retention}
                              selectedYearIndex={activeYearIndex}
                              hideYearSelector
                            />
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {isPreviewing ? (
                    <div className="pointer-events-none absolute inset-0 flex items-start justify-center">
                      <div className="sticky top-[40%]">
                        <div
                          role="status"
                          aria-live="polite"
                          className="flex items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground shadow-lg"
                        >
                          <span
                            className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary"
                            aria-hidden="true"
                          />
                          Genberegner...
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Button
                onClick={() => void save()}
                disabled={
                  !preview ||
                  isLoadingCandidates ||
                  excludedCrops.length > 0 ||
                  rotationNotAllowed
                }
                loading={isSaving}
              >
                {isSaving
                  ? 'Gemmer...'
                  : intent === 'lock'
                    ? 'Gem og lås'
                    : 'Gem'}
              </Button>
              <Button variant="outline" onClick={close} disabled={isSaving}>
                Annuller
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
