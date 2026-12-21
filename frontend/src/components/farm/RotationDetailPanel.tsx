import { useEffect, useRef } from 'react'
import { mutate } from 'swr'

import { ApiError } from '@/api/client'
import {
  simulationFieldCandidateDetailKey,
  useSimulationFieldCandidateDetail,
} from '@/api/hooks'
import { LoadingSkeleton } from '@/components/farm/LoadingSkeleton'
import { RotationYearsDetail } from '@/components/farm/RotationYearsDetail'
import { LoadError } from '@/components/ui/load-error'

type RotationDetailPanelProps = {
  farmId: string
  startCalendarYear: number
  simulationId: string
  fieldId: string
  // The field's CURRENT assigned candidate (from the already-fresh field list).
  // The panel can remain open during an "Optimér" run, and
  // SWR reloads candidate detail only on mount/remount, not automatically when
  // the field receives a new assignment. A change in this value triggers the
  // reload without revalidating all previously opened panels' keys at once
  // (which was the source of the fixed burst of 422 responses).
  assignmentKey: string
  areaHa: number
  deductionAreaHa?: number | null
  retention: number | null
  selectedYearIndex?: number
  onSelectedYearIndexChange?: (index: number) => void
}

export const RotationDetailPanel = ({
  farmId,
  startCalendarYear,
  simulationId,
  fieldId,
  assignmentKey,
  areaHa,
  deductionAreaHa,
  retention,
  selectedYearIndex,
  onSelectedYearIndexChange,
}: RotationDetailPanelProps) => {
  const {
    data: detail,
    error,
    isLoading,
    isValidating,
    mutate: retry,
  } = useSimulationFieldCandidateDetail(farmId, simulationId, fieldId)

  const previousAssignment = useRef(assignmentKey)
  useEffect(() => {
    if (previousAssignment.current !== assignmentKey) {
      previousAssignment.current = assignmentKey
      void mutate(simulationFieldCandidateDetailKey(farmId, simulationId, fieldId))
    }
  }, [assignmentKey, farmId, simulationId, fieldId])

  if (isLoading) {
    return <LoadingSkeleton message="Henter beregningsdetaljer..." />
  }

  if (error) {
    return (
      <LoadError
        className="m-4"
        message={
          error instanceof ApiError
            ? `Kunne ikke hente beregningsdetaljer: ${error.message}`
            : 'Kunne ikke hente beregningsdetaljer.'
        }
        onRetry={() => void retry()}
        retrying={isValidating}
      />
    )
  }

  if (!detail) return null

  const years = detail.years.slice(0, detail.activeLen)
  const highlightIndex =
    selectedYearIndex !== undefined && selectedYearIndex < years.length
      ? selectedYearIndex
      : undefined

  return (
    <div className="p-4">
      <RotationYearsDetail
        years={years}
        startCalendarYear={startCalendarYear}
        followingCropName={detail.followingCrop?.cropName}
        areaHa={areaHa}
        deductionAreaHa={deductionAreaHa}
        retention={retention}
        selectedYearIndex={highlightIndex}
        onSelectedYearIndexChange={onSelectedYearIndexChange}
      />
    </div>
  )
}
