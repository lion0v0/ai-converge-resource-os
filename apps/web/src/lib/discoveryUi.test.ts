import { describe, expect, it } from 'vitest'
import { mockDashboard } from './mockData'
import type { SearchPlan, SearchRouteStatus, TaskDiscoveryResult } from './schemas'
import {
  completeDiscoveryUiState,
  createPendingDiscoveryUiState,
  discoveryCompletionRoute,
  discoveryUiStateFromSummary,
  failDiscoveryUiState,
  mergeDiscoveryResultIntoDashboard,
} from './discoveryUi'

function wechatSearchPlan(routeStatus: SearchRouteStatus, taskId: string | null = null): SearchPlan {
  const intent = {
    mode: 'platform_specific' as const,
    platforms: ['wechat'] as const,
    account_or_source: 'Niu Nanshan',
    keywords: ['operating systems'],
    resource_types: ['book'] as const,
    language: 'zh',
    time_range: null,
    include_local: true,
    access_expectation: 'manual_relay_allowed' as const,
    parse_confidence: 97,
    needs_user_review: false,
  }

  return {
    plan_id: 'plan_search_001',
    task_id: taskId,
    intent: {
      ...intent,
      platforms: [...intent.platforms],
      resource_types: [...intent.resource_types],
    },
    steps: [{
      step_id: 'plan_search_001_wechat_manual_relay',
      source_id: 'wechat_manual_relay',
      display_name: 'WeChat manual relay',
      target_platform: 'wechat',
      connector_kind: 'manual_relay',
      execution_mode: 'manual',
      activation: 'on_empty_or_unavailable',
      query_summary: 'Niu Nanshan operating systems',
      reason: 'Continue in the public platform search.',
      fallback: null,
      availability: 'ready',
      route_status: routeStatus,
      candidate_count: 0,
      safe_error_code: null,
      safe_error_summary: null,
      next_action: 'Open public WeChat search',
      action_url: 'https://weixin.sogou.com/weixin?type=2&query=operating+systems',
    }],
    created_at: '2026-07-16T00:00:00Z',
    warnings: [],
    requires_user_review: false,
  }
}

function discoveryResult(): TaskDiscoveryResult {
  const task = {
    ...mockDashboard.tasks[0],
    task_id: 'task_discovery_001',
    title: '王道教材',
    status: 'reviewing' as const,
  }
  const candidate = {
    ...mockDashboard.candidates[0],
    candidate_id: 'cand_discovery_001',
    task_id: task.task_id,
    discovery_run_id: 'run_discovery_001',
  }
  const adapterOutcome = {
    adapter_id: 'github_public',
    display_name: 'GitHub',
    status: 'succeeded' as const,
    candidate_count: 1,
    started_at: '2026-07-15T08:00:00Z',
    finished_at: '2026-07-15T08:00:02Z',
    query: task.title,
    error_summary: null,
  }

  return {
    task,
    run: {
      run_id: 'run_discovery_001',
      task_id: task.task_id,
      status: 'succeeded',
      current_step: 'discovery_complete',
      retry_count: 0,
      started_at: adapterOutcome.started_at,
      finished_at: adapterOutcome.finished_at,
      updated_at: adapterOutcome.finished_at,
      run_type: 'discovery',
      adapter_outcomes: [adapterOutcome],
      result_count: 1,
      error_summary: null,
      general_web_configured: false,
    },
    candidates: [candidate],
    adapter_outcomes: [adapterOutcome],
    general_web_configured: false,
    partial_failure: false,
    failures: [],
  }
}

function waitingHumanDiscoveryResult(): TaskDiscoveryResult {
  const base = discoveryResult()
  const searchPlan = wechatSearchPlan('manual_required', base.task.task_id)
  const adapterOutcome = {
    ...base.adapter_outcomes[0],
    adapter_id: 'wechat_manual_relay',
    display_name: 'WeChat manual relay',
    status: 'empty' as const,
    candidate_count: 0,
    route_status: 'manual_required' as const,
    availability: 'ready' as const,
    execution_mode: 'manual' as const,
    next_action: 'Open public WeChat search',
  }

  return {
    ...base,
    task: { ...base.task, status: 'waiting_human' },
    run: {
      ...base.run,
      status: 'waiting_human',
      current_step: 'waiting_manual_search_relay',
      adapter_outcomes: [adapterOutcome],
      result_count: 0,
      search_plan: searchPlan,
      local_result_count: 1,
    },
    candidates: [],
    adapter_outcomes: [adapterOutcome],
    search_plan: searchPlan,
    local_matches: [{
      resource_id: 'res_local_001',
      title: 'Local operating systems notes',
      source_name: 'Local archive',
      resource_type: 'note',
      match_fields: ['title', 'metadata'],
    }],
  }
}

describe('discovery UI state', () => {
  it('shows the created task immediately with the configured provider boundary', () => {
    const state = createPendingDiscoveryUiState(
      discoveryResult().task,
      mockDashboard.discovery_scope,
      '2026-07-15T08:00:00Z',
    )

    expect(state).toMatchObject({
      query: '王道教材',
      status: 'running',
      runId: null,
      candidateCount: 0,
      generalWebConfigured: false,
    })
    expect(state.adapterOutcomes.map((outcome) => outcome.display_name)).toEqual(['GitHub', 'arXiv'])
  })

  it('uses the previewed plan for pending source status and next action', () => {
    const task = discoveryResult().task
    const searchPlan = wechatSearchPlan('planned')
    const state = createPendingDiscoveryUiState(
      task,
      mockDashboard.discovery_scope,
      '2026-07-15T08:00:00Z',
      searchPlan,
    )

    expect(state.searchPlan).toEqual(searchPlan)
    expect(state.localMatches).toEqual([])
    expect(state.adapterOutcomes).toEqual([expect.objectContaining({
      adapter_id: 'wechat_manual_relay',
      status: 'planned',
      route_status: 'planned',
      next_action: 'Open public WeChat search',
    })])
  })

  it('moves from completed discovery to a retryable failure without losing ownership', () => {
    const completed = completeDiscoveryUiState(discoveryResult())
    expect(completed).toMatchObject({
      taskId: 'task_discovery_001',
      runId: 'run_discovery_001',
      status: 'succeeded',
      candidateCount: 1,
    })

    const failed = failDiscoveryUiState(completed, '公开来源暂时不可用', '2026-07-15T08:01:00Z')
    expect(failed).toMatchObject({
      taskId: completed.taskId,
      runId: completed.runId,
      status: 'failed',
      errorMessage: '公开来源暂时不可用',
    })
  })

  it('keeps waiting-human state, routed source actions, and local matches after completion', () => {
    const result = waitingHumanDiscoveryResult()
    const state = completeDiscoveryUiState(result)

    expect(state).toMatchObject({
      status: 'waiting_human',
      searchPlan: result.search_plan,
      localMatches: result.local_matches,
    })
    expect(state.adapterOutcomes[0]).toMatchObject({
      status: 'manual_required',
      route_status: 'manual_required',
      next_action: 'Open public WeChat search',
    })
  })

  it('restores the latest persisted run after a page reload', () => {
    const result = discoveryResult()
    const state = discoveryUiStateFromSummary({
      task: result.task,
      run: result.run,
      candidates: result.candidates,
      adapter_outcomes: result.adapter_outcomes,
      general_web_configured: result.general_web_configured,
    })

    expect(state).toMatchObject({
      taskId: result.task.task_id,
      runId: result.run.run_id,
      status: 'succeeded',
      candidateCount: 1,
    })
  })

  it('restores persisted plans and local matches without collapsing route status', () => {
    const result = waitingHumanDiscoveryResult()
    const state = discoveryUiStateFromSummary({
      task: result.task,
      run: result.run,
      candidates: result.candidates,
      adapter_outcomes: result.adapter_outcomes,
      general_web_configured: result.general_web_configured,
      search_plan: result.search_plan,
      local_matches: result.local_matches,
    })

    expect(state.status).toBe('waiting_human')
    expect(state.searchPlan).toEqual(result.search_plan)
    expect(state.localMatches).toEqual(result.local_matches)
    expect(state.adapterOutcomes[0]?.status).toBe('manual_required')
  })
})

describe('discovery dashboard merge', () => {
  it('preserves unrelated history while making the completed run the focused discovery', () => {
    const result = discoveryResult()
    const merged = mergeDiscoveryResultIntoDashboard(mockDashboard, result)

    expect(merged.tasks[0]).toEqual(result.task)
    expect(merged.candidates[0]).toEqual(result.candidates[0])
    expect(merged.candidates.some((candidate) => candidate.task_id !== result.task.task_id)).toBe(true)
    expect(merged.focused_discovery).toEqual({
      task: result.task,
      run: result.run,
      candidates: result.candidates,
      adapter_outcomes: result.adapter_outcomes,
      general_web_configured: result.general_web_configured,
    })
  })

  it('preserves routed plans and local matches in the focused discovery summary', () => {
    const result = waitingHumanDiscoveryResult()
    const merged = mergeDiscoveryResultIntoDashboard(mockDashboard, result)

    expect(merged.focused_discovery?.search_plan).toEqual(result.search_plan)
    expect(merged.focused_discovery?.local_matches).toEqual(result.local_matches)
  })
})

describe('discovery completion routing', () => {
  it('opens manual relay when a waiting run has no candidates or local matches', () => {
    const result = waitingHumanDiscoveryResult()
    result.local_matches = []
    result.run.local_result_count = 0

    expect(discoveryCompletionRoute(result)).toBe('execution')
  })

  it('keeps candidate review when discovery produced candidates or local matches', () => {
    expect(discoveryCompletionRoute(discoveryResult())).toBe('candidates')
    expect(discoveryCompletionRoute(waitingHumanDiscoveryResult())).toBe('candidates')
  })
})
