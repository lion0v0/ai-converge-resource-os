import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../lib/api'
import { initialWorkbenchQueryState, refreshWorkbenchQuery } from './workbench'

const summary = {
  recovery_queue: [],
  active_queue: [{
    task: {
      task_id: 'task_001',
      title: 'Public operating systems notes',
      task_type: 'keyword' as const,
      source_url: null,
      status: 'reviewing' as const,
      current_stage: 'candidate_review',
      risk_level: 'info' as const,
      created_at: '2026-07-11T00:00:00Z',
      updated_at: '2026-07-11T00:01:00Z',
    },
    candidate_ids: ['cand_001'],
    run_ids: [],
    resource_ids: [],
    archive_ids: [],
    correlation_status: 'complete' as const,
    missing_links: [],
    blockers: [],
    next_action: 'review_candidates',
    last_durable_event_id: 'audit_001',
  }],
  counts: { total: 1, recovery: 0, active: 1, partial: 0 },
  server_time: '2026-07-11T00:02:00Z',
}

describe('workbench query state', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('reports first-load failure as unavailable without demo data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })))

    const state = await refreshWorkbenchQuery(initialWorkbenchQueryState)

    expect(state.status).toBe('unavailable')
    if (state.status !== 'unavailable') return
    expect(state.error).toBeInstanceOf(ApiError)
    expect(state).not.toHaveProperty('data')
  })

  it('retains the last validated snapshot as stale after refresh failure', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-11T01:00:00Z'))
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(summary), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: {
          code: 'WORKBENCH_REFRESH_FAILED',
          message: 'workbench refresh failed',
          retryable: true,
        },
      }), { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)

    const ready = await refreshWorkbenchQuery(initialWorkbenchQueryState)
    expect(ready.status).toBe('ready')
    if (ready.status !== 'ready') return

    vi.setSystemTime(new Date('2026-07-11T01:05:00Z'))
    const stale = await refreshWorkbenchQuery(ready)

    expect(stale.status).toBe('stale')
    if (stale.status !== 'stale') return
    expect(stale.data).toBe(ready.data)
    expect(stale.lastSuccessAt).toBe('2026-07-11T01:00:00.000Z')
    expect(stale.error).toMatchObject({ code: 'WORKBENCH_REFRESH_FAILED', retryable: true })
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/workbench/summary')
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/workbench/summary')
  })
})
