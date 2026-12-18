import { getAccessToken, refreshAccessToken } from '@/api/auth'
import { fromWire, toWire } from '@/api/wire'

export const API_BASE = '/api/v0'

export class ApiError extends Error {
  readonly status: number
  readonly detail: unknown

  constructor(status: number, message: string, detail?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

export const saveErrorMessage = (caught: unknown, fallback: string) =>
  caught instanceof ApiError && (caught.status === 409 || caught.status === 422)
    ? caught.message
    : fallback

type FastApiValidationError = {
  loc?: (string | number)[]
  msg?: string
  type?: string
  ctx?: Record<string, unknown>
}

// Pydantic's own validation-error `type` codes, translated to Danish. Built
// from `type`/`ctx` rather than translating the English `msg` string, since
// `ctx` carries the actual limit value (e.g. {le: 120}) needed to phrase it.
const describeValidationError = (item: FastApiValidationError): string | undefined => {
  const ctx = item.ctx ?? {}
  switch (item.type) {
    case 'missing':
      return 'skal udfyldes'
    case 'less_than_equal':
      return `skal være mindre end eller lig med ${ctx.le}`
    case 'greater_than_equal':
      return `skal være større end eller lig med ${ctx.ge}`
    case 'less_than':
      return `skal være mindre end ${ctx.lt}`
    case 'greater_than':
      return `skal være større end ${ctx.gt}`
    case 'string_too_short':
      return `skal være mindst ${ctx.min_length} tegn`
    case 'string_too_long':
      return `må højst være ${ctx.max_length} tegn`
    case 'int_type':
    case 'int_parsing':
      return 'skal være et helt tal'
    case 'float_type':
    case 'float_parsing':
      return 'skal være et tal'
    case 'string_type':
      return 'skal være tekst'
    case 'bool_type':
    case 'bool_parsing':
      return 'skal være sand/falsk'
    case 'value_error':
      // Our own domain ValueError messages are already Danish — Pydantic
      // just prefixes them with "Value error, ".
      return item.msg?.replace(/^Value error,\s*/, '')
    default:
      return item.msg
  }
}

// FastAPI's own automatic request-validation errors (as opposed to a route's
// own `HTTPException(detail="...")`) return `detail` as an array of
// {loc, msg, type} objects, not a string — stringifying that array directly
// (e.g. via `new Error(detail)`) renders as "[object Object]" in the UI.
const formatErrorDetail = (detail: unknown): string => {
  if (typeof detail === 'string') return detail

  if (Array.isArray(detail)) {
    const messages = detail
      .map((item: FastApiValidationError) => {
        const loc = item.loc?.filter((part) => part !== 'body').join('.')
        const description = describeValidationError(item)
        return loc && description ? `${loc}: ${description}` : description
      })
      .filter((message): message is string => Boolean(message))
    if (messages.length > 0) return messages.join('\n')
  }

  if (
    detail &&
    typeof detail === 'object' &&
    'message' in detail &&
    typeof detail.message === 'string'
  ) {
    return detail.message
  }

  if (detail && typeof detail === 'object') {
    try {
      return JSON.stringify(detail)
    } catch {
      // Fall through to the generic status message.
    }
  }

  return ''
}

const readError = async (response: Response) => {
  let detail: unknown
  try {
    const body = (await response.json()) as { detail?: unknown }
    detail = fromWire(body.detail)
  } catch {
    // Fall through to the generic status message.
  }

  const message =
    formatErrorDetail(detail) ||
    `API-kald fejlede med status ${response.status}`
  return new ApiError(response.status, message, detail)
}

const request = async (path: string, init: RequestInit = {}, canRetry = true): Promise<Response> => {
  const token = getAccessToken()
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  })
  if (response.status === 401 && canRetry && !path.startsWith('/auth/')) {
    const refreshed = await refreshAccessToken()
    if (refreshed) return request(path, init, false)
    window.dispatchEvent(new Event('auth:expired'))
  }
  return response
}

export const fetcher = async <T>(path: string, signal?: AbortSignal): Promise<T> => {
  const response = await request(path, { signal })

  if (!response.ok) {
    throw await readError(response)
  }

  return fromWire<T>(await response.json())
}

export const postJson = async <TResponse, TBody>(
  path: string,
  body: TBody,
): Promise<TResponse> => {
  const response = await request(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(toWire(body)),
  })

  if (!response.ok) {
    throw await readError(response)
  }

  return fromWire<TResponse>(await response.json())
}

export const patchJson = async <TResponse, TBody>(
  path: string,
  body: TBody,
): Promise<TResponse> => {
  const response = await request(path, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(toWire(body)),
  })

  if (!response.ok) {
    throw await readError(response)
  }

  return fromWire<TResponse>(await response.json())
}

export const deleteJson = async (path: string): Promise<void> => {
  const response = await request(path, {
    method: 'DELETE',
  })

  if (!response.ok) {
    throw await readError(response)
  }
}
