import { Children, createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CandidateLedgerRow, filterCandidatesForReference, preserveReferenceSelection, scopeCandidatesForDiscovery, V15CandidateReviewPage } from './V15CandidateReviewPage'
import { mockDashboard } from './lib/mockData'
import { candidateAutoRefreshUnavailableReason } from './lib/candidateActivity'
import type { Candidate, Dashboard } from './lib/schemas'

describe('candidate ledger row interactions', () => {
  it('keeps inspection separate from explicit batch selection', () => {
    const candidate = mockDashboard.candidates[0]
    const onInspect = vi.fn()
    const onToggleBatch = vi.fn()
    const row = CandidateLedgerRow({
      candidate,
      isBatchSelected: false,
      isInspected: false,
      onInspect,
      onToggleBatch,
    }) as ReactElement<{ children: ReactNode; onClick: () => void }>

    row.props.onClick()

    expect(onInspect).toHaveBeenCalledWith(candidate.candidate_id)
    expect(onToggleBatch).not.toHaveBeenCalled()

    const selectionControl = Children.toArray(row.props.children)[0] as ReactElement<{
      'aria-pressed': boolean
      onClick: (event: { stopPropagation: () => void }) => void
    }>
    const stopPropagation = vi.fn()

    selectionControl.props.onClick({ stopPropagation })

    expect(stopPropagation).toHaveBeenCalledOnce()
    expect(onToggleBatch).toHaveBeenCalledWith(candidate.candidate_id)
    expect(onInspect).toHaveBeenCalledOnce()
    expect(selectionControl.props['aria-pressed']).toBe(false)
  })
})

describe('candidate reference selection', () => {
  it('keeps the inspected candidate selected when the compact inspector is closed', () => {
    expect(preserveReferenceSelection('cand-1', false)).toBe('cand-1')
  })
})

describe('candidate reference filters', () => {
  it('combines source, authorization, risk, and duplicate filters without changing the selected row contract', () => {
    const source = mockDashboard.candidates[0].source_name
    const candidates = filterCandidatesForReference(mockDashboard.candidates, {
      source,
      resourceType: 'all',
      authorization: 'all',
      risk: 'all',
      duplicate: 'all',
    })

    expect(candidates).toHaveLength(mockDashboard.candidates.filter((candidate) => candidate.source_name === source).length)
    expect(candidates.every((candidate) => candidate.source_name === source)).toBe(true)
  })
})

describe('candidate discovery scope', () => {
  it('defaults to one task/run and keeps legacy candidates in explicit history', () => {
    const candidates = [
      { ...mockDashboard.candidates[0], candidate_id: 'cand_current', discovery_run_id: 'run_002' },
      { ...mockDashboard.candidates[1], candidate_id: 'cand_previous', discovery_run_id: 'run_001' },
      { ...mockDashboard.candidates[0], candidate_id: 'cand_legacy', discovery_run_id: null },
      { ...mockDashboard.candidates[1], candidate_id: 'cand_other_task', task_id: 'task_other', discovery_run_id: 'run_other' },
    ]
    const context = { task: 'task_408_os_001', run: 'run_002' }

    expect(scopeCandidatesForDiscovery(candidates, context, 'current').map((item) => item.candidate_id))
      .toEqual(['cand_current'])
    expect(scopeCandidatesForDiscovery(candidates, context, 'history').map((item) => item.candidate_id))
      .toEqual(['cand_previous', 'cand_legacy'])
    expect(scopeCandidatesForDiscovery(candidates, context, 'all').map((item) => item.candidate_id))
      .toEqual(['cand_current', 'cand_previous', 'cand_legacy'])
  })

  it('keeps local matches separate and surfaces server candidate evidence for netdisk leads', () => {
    const dashboard = structuredClone(mockDashboard)
    const task = {
      ...dashboard.tasks[0],
      task_id: 'task_baidu_relay',
      title: '百度网盘 王道教材',
      task_type: 'keyword' as const,
      status: 'waiting_human' as const,
    }
    const candidate: Candidate = {
      ...dashboard.candidates[0],
      candidate_id: 'cand_baidu_public_lead',
      task_id: task.task_id,
      discovery_run_id: 'run_baidu_relay',
      title: '王道教材公开分享线索',
      source_name: '百度网盘公开索引',
      source_url: 'https://pan.baidu.com/s/public-share',
      authorization_status: 'unknown',
      acquisition_method: 'manual_relay',
      routing: {
        route: 'manual_relay',
        rule_id: 'netdisk_public_lead',
        reason_code: 'authorization_unknown',
        explanation: '公开分享线索必须由用户人工确认授权与获取。',
      },
      snippet: '公开网页索引返回的分享页面线索。',
      provider_attribution: 'SearXNG / 百度网页索引',
      target_platform: 'baidu_netdisk',
      result_origin: 'web_index',
      account_evidence: '检索约束：王道教材资料号（未核验）',
      route_reason: '只发现公开分享线索，候选仍需授权审查和人工获取。',
      manual_relay_kind: 'netdisk_share',
    }
    const run = {
      run_id: 'run_baidu_relay',
      task_id: task.task_id,
      status: 'waiting_human' as const,
      current_step: 'manual_relay',
      retry_count: 0,
      started_at: '2026-07-16T00:00:00Z',
      finished_at: '2026-07-16T00:01:00Z',
      updated_at: '2026-07-16T00:01:00Z',
      run_type: 'discovery' as const,
    }
    dashboard.tasks = [task]
    dashboard.candidates = [candidate]
    dashboard.focused_discovery = {
      task,
      run,
      candidates: [candidate],
      adapter_outcomes: [],
      general_web_configured: true,
      search_plan: null,
      local_matches: [
        { resource_id: 'res_local_1', title: '本地王道教材一', source_name: '本地归档', resource_type: 'book', match_fields: ['title'] },
        { resource_id: 'res_local_2', title: '本地王道教材二', source_name: '本地归档', resource_type: 'pdf', match_fields: ['metadata'] },
      ],
    }

    vi.stubGlobal('window', { innerWidth: 1920 })
    const markup = renderToStaticMarkup(createElement(V15CandidateReviewPage, {
      dashboard: dashboard as Dashboard,
      onDashboardChange: async () => undefined,
      workItemContext: { task: task.task_id, run: run.run_id },
      onOpenExecution: () => undefined,
    }))
    vi.unstubAllGlobals()

    expect(markup).toContain('本地已有 2 项')
    expect(markup).toContain('公网候选 1 项')
    expect(markup.indexOf('本地已有 2 项')).toBeLessThan(markup.indexOf('公网候选 1 项'))
    expect(markup).toContain('百度网盘')
    expect(markup).toContain('网页索引')
    expect(markup).toContain('SearXNG / 百度网页索引')
    expect(markup).toContain('检索约束：王道教材资料号（未核验）')
    expect(markup).toContain('公开分享线索')
    expect(markup).toContain('授权未知')
    expect(markup).toContain('人工接力')
    expect(markup).toContain('网盘公开分享')
    expect(markup).not.toContain('直接下载')
  })

  it('turns a zero-candidate waiting task into an actionable manual relay state', () => {
    const dashboard = structuredClone(mockDashboard)
    const task = {
      ...dashboard.tasks[0],
      task_id: 'task_wechat_manual',
      title: '去微信公众号牛南山搜索王道教材',
      task_type: 'keyword' as const,
      status: 'waiting_human' as const,
    }
    const plan = {
      plan_id: 'plan_wechat_manual',
      task_id: task.task_id,
      intent: {
        mode: 'platform_specific' as const,
        platforms: ['wechat' as const],
        account_or_source: '牛南山',
        keywords: ['王道教材'],
        resource_types: ['any' as const],
        language: null,
        time_range: null,
        include_local: true,
        access_expectation: 'manual_relay_allowed' as const,
        parse_confidence: 96,
        needs_user_review: false,
      },
      steps: [{
        step_id: 'step_wechat_manual',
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
        next_action: '进入人工接力',
        action_url: 'https://weixin.sogou.com/weixin?type=2&query=%E7%89%9B%E5%8D%97%E5%B1%B1',
      }],
      created_at: '2026-07-17T00:00:00Z',
      warnings: [],
      requires_user_review: false,
    }
    const run = {
      run_id: 'run_wechat_manual',
      task_id: task.task_id,
      status: 'waiting_human' as const,
      current_step: 'manual_search_relay_required',
      retry_count: 0,
      started_at: '2026-07-17T00:00:00Z',
      finished_at: null,
      updated_at: '2026-07-17T00:00:01Z',
      run_type: 'discovery' as const,
      search_plan: plan,
    }
    dashboard.tasks = [task]
    dashboard.candidates = []
    dashboard.focused_discovery = {
      task,
      run,
      candidates: [],
      adapter_outcomes: [],
      general_web_configured: false,
      search_plan: plan,
      local_matches: [],
    }

    const markup = renderToStaticMarkup(createElement(V15CandidateReviewPage, {
      dashboard: dashboard as Dashboard,
      onDashboardChange: async () => undefined,
      workItemContext: { task: task.task_id, run: run.run_id },
      onOpenExecution: () => undefined,
    }))

    expect(markup).toContain('本次任务等待人工接力')
    expect(markup).toContain('打开公开搜索')
    expect(markup).toContain('进入人工接力')
    expect(markup).toContain('1 个任务等待人工接力')
    expect(markup).toContain('等待人工接力')
  })
})

describe('candidate activity refresh semantics', () => {
  it('states that activity is demand-loaded when no polling exists', () => {
    expect(candidateAutoRefreshUnavailableReason).toBe('当前活动记录按需刷新，未启动自动刷新。')
  })
})
