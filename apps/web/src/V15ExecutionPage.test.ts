import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import * as executionPageModule from './V15ExecutionPage'
import { cancellableRunAction } from './lib/interactionClosure'
import { buildExecutionLogs } from './lib/executionPresentation'
import { mockDashboard } from './lib/mockData'
import type { Candidate, Dashboard, SearchRelaySourceResult } from './lib/schemas'

const apiMocks = vi.hoisted(() => ({
  attachSearchRelaySource: vi.fn(),
}))

vi.mock('./lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./lib/api')>()
  return {
    ...actual,
    attachSearchRelaySource: apiMocks.attachSearchRelaySource,
  }
})

type ExecutionPageProps = {
  dashboard: Dashboard
  onDashboardChange: () => Promise<void>
  workItemContext: { task?: string; candidate?: string; run?: string; resource?: string }
  onAttachedCandidate: (result: SearchRelaySourceResult) => void
}

type ExecutionPageExports = {
  V15ExecutionPage: ComponentType<ExecutionPageProps>
  completeSearchRelayAttachment?: (input: {
    taskId: string
    sourceUrl: string
    onDashboardChange: () => Promise<void>
    onAttachedCandidate: (result: SearchRelaySourceResult) => void
  }) => Promise<SearchRelaySourceResult>
  validatePublicRelayUrl?: (value: string) => { value: string | null; error: string }
  canOfferLocalFileContinuation?: (
    candidate: Candidate | null,
    confirmation: { candidate_id: string } | null,
  ) => boolean
}

const executionPage = executionPageModule as unknown as ExecutionPageExports

function waitingWechatDashboard(): Dashboard {
  const dashboard = structuredClone(mockDashboard)
  const task = {
    ...dashboard.tasks[0],
    task_id: 'task_wechat_waiting',
    title: '去微信公众号“牛南山”搜索“王道教材”',
    task_type: 'keyword' as const,
    status: 'waiting_human' as const,
    current_stage: '等待公众号人工接力',
    search_intent: {
      mode: 'platform_specific' as const,
      platforms: ['wechat' as const],
      account_or_source: '牛南山',
      keywords: ['王道教材'],
      resource_types: ['book' as const],
      language: 'zh',
      time_range: null,
      include_local: true,
      access_expectation: 'manual_relay_allowed' as const,
      parse_confidence: 98,
      needs_user_review: false,
    },
  }
  const searchPlan = {
    plan_id: 'plan_wechat_waiting',
    task_id: task.task_id,
    intent: task.search_intent,
    steps: [{
      step_id: 'step_wechat_relay',
      source_id: 'wechat_manual_relay',
      display_name: '微信公众号人工接力',
      target_platform: 'wechat' as const,
      connector_kind: 'manual_relay' as const,
      execution_mode: 'manual' as const,
      activation: 'on_empty_or_unavailable' as const,
      query_summary: '牛南山 王道教材',
      reason: '公开索引不可用后由用户完成平台搜索。',
      fallback: null,
      availability: 'ready' as const,
      route_status: 'manual_required' as const,
      candidate_count: 0,
      safe_error_code: null,
      safe_error_summary: null,
      next_action: '打开微信公众号公开搜索',
      action_url: 'https://weixin.sogou.com/weixin?type=2&query=%E7%8E%8B%E9%81%93%E6%95%99%E6%9D%90',
    }],
    created_at: '2026-07-16T00:00:00Z',
    warnings: [],
    requires_user_review: false,
  }
  const run = {
    run_id: 'run_wechat_waiting',
    task_id: task.task_id,
    status: 'waiting_human' as const,
    current_step: 'manual_relay',
    retry_count: 0,
    started_at: '2026-07-16T00:00:00Z',
    finished_at: '2026-07-16T00:01:00Z',
    updated_at: '2026-07-16T00:01:00Z',
    run_type: 'discovery' as const,
    search_plan: searchPlan,
  }
  dashboard.tasks = [task]
  dashboard.candidates = [{
    ...mockDashboard.candidates[0],
    candidate_id: 'cand_other_task',
    task_id: 'task_other',
  }]
  dashboard.focused_discovery = {
    task,
    run,
    candidates: [],
    adapter_outcomes: [],
    general_web_configured: false,
    search_plan: searchPlan,
    local_matches: [],
  }
  return dashboard
}

describe('execution audit presentation', () => {
  it('includes an imported resource audit event when the resource is correlated to the selected task and candidate', () => {
    const dashboard = {
      audit_events: [{
        event_id: 'audit_import_001',
        timestamp: '2026-07-11T00:00:00Z',
        actor: 'user',
        action: 'manual_relay_file_imported',
        task_or_resource: 'res_import_001',
        result: 'ok',
        duration_ms: 0,
        redacted: true,
        detail: 'Manual relay file imported.',
      }],
      resources: [{
        resource_id: 'res_import_001',
        task_id: 'task_001',
        candidate_id: 'cand_001',
      }],
    } as Dashboard

    const rows = buildExecutionLogs(dashboard, 'task_001', 'cand_001')

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ task: 'import_001', status: '已完成' })
    expect(rows[0]?.type).toBe('人工接力文件已导入')
  })
})

describe('truthful local run cancellation', () => {
  it('only offers cancellation before local execution is running', () => {
    expect(cancellableRunAction({ status: 'queued' })).toEqual({ label: '取消待执行' })
    expect(cancellableRunAction({ status: 'waiting_human' })).toEqual({ label: '取消等待' })
    expect(cancellableRunAction({ status: 'running' })).toBeNull()
    expect(cancellableRunAction({ status: 'succeeded' })).toBeNull()
  })
})

describe('manual search relay', () => {
  it('renders the server action URL and one public URL attachment action without secret controls', () => {
    const dashboard = waitingWechatDashboard()
    const markup = renderToStaticMarkup(createElement(executionPage.V15ExecutionPage, {
      dashboard,
      onDashboardChange: async () => undefined,
      workItemContext: { task: 'task_wechat_waiting', run: 'run_wechat_waiting' },
      onAttachedCandidate: vi.fn(),
    }))

    expect(markup).toContain('打开公众号搜索')
    expect(markup).toContain('href="https://weixin.sogou.com/weixin?type=2&amp;query=%E7%8E%8B%E9%81%93%E6%95%99%E6%9D%90"')
    expect(markup).toContain('target="_blank"')
    expect(markup).toContain('rel="noopener noreferrer"')
    expect(markup).toContain('公开资源 URL')
    expect(markup).toContain('回填公开 URL')

    const inputMarkup = markup.match(/<input\b[^>]*>/g)?.join(' ') ?? ''
    expect(inputMarkup).not.toMatch(/提取码|密码|验证码|captcha|cookie|token|2fa|login/i)
  })

  it('validates public URLs without accepting secret-bearing or non-http values', () => {
    expect(executionPage.validatePublicRelayUrl).toBeTypeOf('function')
    if (!executionPage.validatePublicRelayUrl) return

    expect(executionPage.validatePublicRelayUrl('https://mp.weixin.qq.com/s/public-article')).toEqual({
      value: 'https://mp.weixin.qq.com/s/public-article',
      error: '',
    })
    expect(executionPage.validatePublicRelayUrl('javascript:alert(1)').value).toBeNull()
    expect(executionPage.validatePublicRelayUrl('https://pan.baidu.com/s/public?pwd=secret').value).toBeNull()
  })

  it('attaches through the API, refreshes, and opens the returned Candidate on the original task', async () => {
    expect(executionPage.completeSearchRelayAttachment).toBeTypeOf('function')
    if (!executionPage.completeSearchRelayAttachment) return

    const dashboard = waitingWechatDashboard()
    const task = dashboard.tasks[0]
    const candidate: Candidate = {
      ...mockDashboard.candidates[0],
      candidate_id: 'cand_attached_wechat',
      task_id: task.task_id,
      title: '公众号公开文章',
      source_name: '微信公众号公开文章',
      source_url: 'https://mp.weixin.qq.com/s/public-article',
      target_platform: 'wechat',
      result_origin: 'manual_relay',
      acquisition_method: 'manual_relay',
      authorization_status: 'unknown',
      manual_relay_kind: 'restricted_content',
    }
    const result: SearchRelaySourceResult = { task, candidate }
    apiMocks.attachSearchRelaySource.mockResolvedValueOnce(result)
    const onDashboardChange = vi.fn(async () => undefined)
    const onAttachedCandidate = vi.fn()

    await expect(executionPage.completeSearchRelayAttachment({
      taskId: task.task_id,
      sourceUrl: candidate.source_url,
      onDashboardChange,
      onAttachedCandidate,
    })).resolves.toBe(result)

    expect(apiMocks.attachSearchRelaySource).toHaveBeenCalledWith(task.task_id, candidate.source_url)
    expect(onDashboardChange).toHaveBeenCalledOnce()
    expect(onAttachedCandidate).toHaveBeenCalledWith(result)
  })

  it('offers local file continuation only after a Candidate has a matching relay confirmation', () => {
    expect(executionPage.canOfferLocalFileContinuation).toBeTypeOf('function')
    if (!executionPage.canOfferLocalFileContinuation) return

    const candidate = mockDashboard.candidates[0]
    expect(executionPage.canOfferLocalFileContinuation(null, null)).toBe(false)
    expect(executionPage.canOfferLocalFileContinuation(candidate, null)).toBe(false)
    expect(executionPage.canOfferLocalFileContinuation(candidate, { candidate_id: 'other' })).toBe(false)
    expect(executionPage.canOfferLocalFileContinuation(candidate, { candidate_id: candidate.candidate_id })).toBe(true)
  })
})
