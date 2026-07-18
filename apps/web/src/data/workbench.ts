import { loadWorkbenchSummary, toApiError, type ApiError } from '../lib/api'
import type { WorkbenchSummary } from '../lib/schemas'

export type QueryState<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T; lastSuccessAt: string }
  | { status: 'stale'; data: T; error: ApiError; lastSuccessAt: string }
  | { status: 'unavailable'; error: ApiError }

export type WorkbenchQueryState = QueryState<WorkbenchSummary>

export const initialWorkbenchQueryState: WorkbenchQueryState = { status: 'loading' }

export async function refreshWorkbenchQuery(
  previous: WorkbenchQueryState = initialWorkbenchQueryState,
): Promise<WorkbenchQueryState> {
  try {
    const data = await loadWorkbenchSummary()
    return {
      status: 'ready',
      data,
      lastSuccessAt: new Date().toISOString(),
    }
  } catch (reason) {
    const error = toApiError(reason)
    if (previous.status === 'ready' || previous.status === 'stale') {
      return {
        status: 'stale',
        data: previous.data,
        error,
        lastSuccessAt: previous.lastSuccessAt,
      }
    }
    return { status: 'unavailable', error }
  }
}
