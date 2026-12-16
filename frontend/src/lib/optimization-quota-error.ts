import { z } from 'zod'

import { formatNameList } from '@/lib/economics'
import { formatWholeNumber } from '@/lib/field-domain'

// Other run errors, including older saved messages, have no quota detail.
const quotaError = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('quota_trade_no_fields'), catchmentId: z.int() }),
  z.object({
    kind: z.literal('quota_shortfall'),
    shortfalls: z
      .array(
        z.object({
          catchmentId: z.int().nullable(),
          calendarYear: z.int().nullable(),
          minimumLoadKgN: z.number(),
          limitKgN: z.number(),
        }),
      )
      .min(1),
  }),
])

export type OptimizationQuotaError = z.infer<typeof quotaError>

export const quotaErrorFromDetail = (detail: unknown) =>
  detail ? quotaError.safeParse(detail).data : undefined

export const describeQuotaError = (
  error: OptimizationQuotaError,
  catchmentLabel: (id: number | null) => string,
): string => {
  if (error.kind === 'quota_trade_no_fields') {
    return `Kvotehandel er ikke mulig i ${catchmentLabel(error.catchmentId)}: ingen kvotegivende marker.`
  }
  const parts = error.shortfalls.map(
    ({ catchmentId, calendarYear, minimumLoadKgN, limitKgN }) => {
      const name =
        catchmentId === null
          ? 'marker uden kystvandopland'
          : catchmentLabel(catchmentId)
      const when = calendarYear === null ? '' : ` i ${calendarYear}`
      const minimum = formatWholeNumber(Math.ceil(minimumLoadKgN))
      const limit = formatWholeNumber(Math.floor(limitKgN))
      return `${name}${when} (mindst ${minimum} kg N, grænse ${limit} kg N)`
    },
  )
  return `Med de valgte sædskifter kan udledningen ikke komme under grænsen i ${formatNameList(parts)}. Vælg flere sædskifter, eller hæv maks. udledning under Grænser.`
}
