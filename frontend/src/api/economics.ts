import useSWR from 'swr'

import { deleteJson, fetcher, patchJson, postJson } from '@/api/client'
import { addMember } from '@/api/members'
import type {
  EconomicsModule,
  EconomicsOverrides,
  FarmingSystem,
  FarmMember,
  MembershipRole,
  Simulation,
} from '@/api/types'
import {
  COST_CATEGORIES,
  type CostCategory,
  type CrossCropPrice,
  type EconomicsAssumptions,
  type EconomicsLine,
  type SoilVariant,
  type StandardManure,
} from '@/lib/economics'

type BudgetLine = Omit<EconomicsLine, 'id' | 'priceId'> & {
  category: string
  priceId: string | null
}

type CropBudget = {
  cropCode: number
  cropName: string
  precedingCropValueKgNHa: number
  unirrigatedYield: number | null
  irrigatedYield: number | null
  revenue: BudgetLine[]
  subsidies: BudgetLine[]
  costs: BudgetLine[]
}

type CropBudgets = {
  jbNr: number | null
  farmingSystem: FarmingSystem
  irrigated?: boolean
  prices: {
    id: string
    label: string
    unit: string
    value: number
    source: string | null
  }[]
  manureSpreadingPriceId: string | null
  manurePurchasePriceId: string | null
  crossCropPrices?: CrossCropPrice[]
  standardManure: StandardManure | null
  crops: CropBudget[]
  soilVariants: Record<string, SoilVariant[]>
}

type BudgetScope =
  | { farmingSystem: FarmingSystem; irrigated?: boolean }
  | { simulationId: string }

const farmBudgetsKey = (farmId: string | undefined, scope: BudgetScope) => {
  if (!farmId) return null
  const query =
    'simulationId' in scope
      ? `simulationId=${encodeURIComponent(scope.simulationId)}`
      : `farmingSystem=${encodeURIComponent(scope.farmingSystem)}${scope.irrigated ? '&irrigated=true' : ''}`
  return `/farms/${encodeURIComponent(farmId)}/economics/budgets?${query}`
}

const toLines = (lines: BudgetLine[]): EconomicsLine[] =>
  lines.flatMap((line) =>
    line.priceId === null
      ? []
      : [
          {
            id: line.quantityId ?? line.priceId,
            label: line.label,
            quantity: line.quantity,
            quantityUnit: line.quantityUnit,
            quantityId: line.quantityId,
            priceId: line.priceId,
            followsYield: line.followsYield,
          },
        ],
  )

const toAssumptions = (budgets: CropBudgets): EconomicsAssumptions => ({
  soilTypeNumber: budgets.jbNr,
  farmingSystem: budgets.farmingSystem,
  irrigated: budgets.irrigated ?? false,
  prices: budgets.prices.map(({ value, ...price }) => ({
    ...price,
    valueDkk: value,
  })),
  manureSpreadingPriceId: budgets.manureSpreadingPriceId,
  manurePurchasePriceId: budgets.manurePurchasePriceId,
  crossCropPrices: budgets.crossCropPrices ?? [],
  standardManure: budgets.standardManure,
  crops: budgets.crops.map((crop) => ({
    cropCode: crop.cropCode,
    cropName: crop.cropName,
    precedingCropValueKgNHa: crop.precedingCropValueKgNHa,
    unirrigatedYield: crop.unirrigatedYield,
    irrigatedYield: crop.irrigatedYield,
    revenue: toLines(crop.revenue),
    subsidies: toLines(crop.subsidies),
    costs: Object.fromEntries(
      COST_CATEGORIES.map(({ id, label }) => [
        id,
        toLines(crop.costs.filter((line) => line.category === label)),
      ]),
    ) as Record<CostCategory, EconomicsLine[]>,
  })),
  soilVariants: budgets.soilVariants,
})

export const economicsModulesKey = '/economics-modules'

const modulePath = (moduleId: string) =>
  `${economicsModulesKey}/${encodeURIComponent(moduleId)}`

export const useEconomicsModules = () =>
  useSWR<EconomicsModule[]>(economicsModulesKey, fetcher, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
  })

export const duplicateEconomicsModule = (moduleId: string, name: string) =>
  postJson<EconomicsModule, { name: string }>(
    `${modulePath(moduleId)}/duplicate`,
    { name },
  )

export const createEconomicsModule = (
  name: string,
  overrides: EconomicsOverrides,
) =>
  postJson<EconomicsModule, { name: string; overrides: EconomicsOverrides }>(
    economicsModulesKey,
    { name, overrides },
  )

export const updateEconomicsModule = (
  moduleId: string,
  input: {
    expectedRevision: number
    name?: string
    overrides?: EconomicsOverrides
  },
) => patchJson<EconomicsModule, typeof input>(modulePath(moduleId), input)

export const deleteEconomicsModule = (moduleId: string) =>
  deleteJson(modulePath(moduleId))

export const economicsModuleMembersPath = (moduleId: string) =>
  `${modulePath(moduleId)}/memberships`

const MODULES_MEMBERS_KEY = 'economics-modules-members'

const fetchModulesMembers = async (
  moduleIds: string[],
): Promise<Record<string, FarmMember[]>> =>
  Object.fromEntries(
    await Promise.all(
      moduleIds.map(async (moduleId) => {
        const members = await fetcher<FarmMember[]>(
          economicsModuleMembersPath(moduleId),
        ).catch((): FarmMember[] => [])
        return [moduleId, members] as const
      }),
    ),
  )

export const useEconomicsModulesMembers = (moduleIds: string[]) =>
  useSWR<Record<string, FarmMember[]>>(
    moduleIds.length > 0
      ? [MODULES_MEMBERS_KEY, [...moduleIds].sort().join(',')]
      : null,
    ([, ids]: [string, string]) => fetchModulesMembers(ids.split(',')),
  )

export const addEconomicsModuleMember = (
  moduleId: string,
  email: string,
  role: MembershipRole,
) => addMember(economicsModuleMembersPath(moduleId), email, role)

const simulationEconomicsPath = (farmId: string, simulationId: string) =>
  `/farms/${encodeURIComponent(farmId)}/simulations/${encodeURIComponent(simulationId)}/economics`

export const selectSimulationEconomics = (
  farmId: string,
  simulation: Pick<Simulation, 'id' | 'revision'>,
  economicsModuleId: string,
) =>
  patchJson<
    Simulation,
    { expectedRevision: number; economicsModuleId: string }
  >(simulationEconomicsPath(farmId, simulation.id), {
    expectedRevision: simulation.revision,
    economicsModuleId,
  })

export const recalculateSimulationEconomics = (
  farmId: string,
  simulation: Pick<Simulation, 'id' | 'revision'>,
  requestId: string,
) =>
  postJson<Simulation, { expectedRevision: number; requestId: string }>(
    `${simulationEconomicsPath(farmId, simulation.id)}/recalculate`,
    { expectedRevision: simulation.revision, requestId },
  )

export const retrySimulationEconomics = (
  farmId: string,
  simulationId: string,
) =>
  postJson<Simulation, Record<string, never>>(
    `${simulationEconomicsPath(farmId, simulationId)}/recalculate/retry`,
    {},
  )

export const useFarmBudgets = (
  farmId: string | undefined,
  scope: BudgetScope,
) => {
  // A changed scope (driftsform, vanding) keeps the budgets on screen until
  // the new ones arrive, so the guide keeps its step and draft meanwhile.
  const response = useSWR<CropBudgets>(farmBudgetsKey(farmId, scope), fetcher, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  })
  const data = response.data ? toAssumptions(response.data) : undefined
  return { ...response, data }
}
