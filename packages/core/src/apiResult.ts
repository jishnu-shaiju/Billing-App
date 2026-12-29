import type { ApiResponse } from './types'

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string }

/** A readable message from anything thrown, or the fallback. */
export function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message
  if (typeof error === 'string' && error.trim()) return error
  return fallback
}

/**
 * Runs an API call and returns one result shape for every outcome: success,
 * a `{ success: false }` response, a response without data, or a thrown error
 * (for example the IPC channel failing). Screens can then handle failures the
 * same way instead of some ignoring them and some crashing.
 */
export async function callApi<T>(call: () => Promise<ApiResponse<T>>, fallback: string): Promise<ApiResult<T>> {
  try {
    const response = await call()
    if (response?.success && response.data !== undefined && response.data !== null) {
      return { ok: true, data: response.data }
    }
    return { ok: false, error: response?.error?.trim() || fallback }
  } catch (error) {
    return { ok: false, error: errorText(error, fallback) }
  }
}
