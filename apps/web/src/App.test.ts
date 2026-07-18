import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import * as app from './App'
import { mockDashboard } from './lib/mockData'
import type { DiscoveryUiState } from './lib/discoveryUi'
import type { Dashboard, RouteKey, SearchConnectorKind, SearchIntent, SearchPlanPreview, SearchRouteStatus } from './lib/schemas'

type KeywordPlanState = {
  query: string
  plannedQuery: string
  planStatus: 'idle' | 'loading' | 'ready' | 'error'
  planPreview: SearchPlanPreview | null
  intentDraft: SearchIntent | null
  includeLocal: boolean
}

type KeywordPlanAction = 'invalid_query' | 'preview_query' | 'preview_intent' | 'start' | 'wait'

type TaskSubmissionGate = {
  tryEnter: () => boolean
  finish: () => void
}

type HomeExports = {
  referenceRouteContextSlot?: (route: RouteKey) => 'queue' | 'none'
  referenceShellLayout?: (width: number) => {
    rail: 'expanded' | 'icon'
    inspector: 'persistent' | 'overlay'
  }
  homeReferenceLayout?: (hasActiveWorkItem: boolean) => {
    taskStrip: 'inline' | 'hidden'
    pulseAfterTask: boolean
  }
  homeBatchActionRoute?: (action: 'authorize' | 'acquire' | 'archive' | 'dedupe' | 'manifest') => RouteKey
  homeWorkflowActionLabel?: (action: 'authorize' | 'acquire' | 'archive' | 'dedupe' | 'manifest') => string
  homeManifestStatus?: (dashboard: Dashboard) => { value: string; detail: string }
  homeLatestSyncStatus?: (dashboard: Dashboard) => { value: string; detail: string }
  homeNextActionStatus?: (dashboard: Dashboard) => { value: string; detail: string }
  filterHomeLogRows?: <T extends { tone: string }>(rows: T[], filter: 'all' | 'info' | 'success' | 'warning' | 'danger') => T[]
  homeLogRowId?: (kind: 'audit' | 'candidate', entityId: string) => string
  nextResourceCanvasZoom?: (zoom: number) => number
  contextHelpForRoute?: (route: RouteKey) => {
    title: string
    currentStep: string
    nextAction: string
    safety: string
  }
  shouldOpenContextHelp?: (input: {
    key: string
    ctrlKey?: boolean
    metaKey?: boolean
    altKey?: boolean
    targetTag?: string
    contentEditable?: boolean
  }) => boolean
  discoveryProviderMessage?: (scope: Dashboard['discovery_scope']) => string
  discoveryRunNextAction?: (status: string, candidateCount: number) => 'observe' | 'review' | 'retry'
  discoveryRouteStatusPresentation?: (
    status: SearchRouteStatus,
    connectorKind: SearchConnectorKind | null,
  ) => { label: string; tone: 'success' | 'warning' | 'danger' | 'info' }
  discoveryRunPrimaryAction?: (state: DiscoveryUiState) => {
    kind: 'observe' | 'review' | 'manual' | 'retry'
    label: string
    taskId: string
  }
  DiscoveryRunStrip?: ComponentType<{
    state: DiscoveryUiState
    onReview: () => void
    onRetry: () => void
    onManualRelay: (taskId: string) => void
    onOpenLocalMatches: (resourceId: string) => void
    onRetrySource?: (runId: string, sourceId: string) => void
    retryingSourceId?: string | null
    runSteps?: import('./lib/schemas').RunStep[]
  }>
  isSearchPlanCurrent?: (state: KeywordPlanState) => boolean
  nextKeywordPlanAction?: (state: KeywordPlanState) => KeywordPlanAction
  invalidateKeywordPlanForIntentEdit?: (
    state: KeywordPlanState,
    intentDraft: SearchIntent,
    includeLocal: boolean,
  ) => KeywordPlanState
  createTaskSubmissionGate?: () => TaskSubmissionGate
}

const home = app as HomeExports

const wechatIntent: SearchIntent = {
  mode: 'platform_specific',
  platforms: ['wechat'],
  account_or_source: '牛南山',
  keywords: ['王道教材'],
  resource_types: ['book'],
  language: 'zh',
  time_range: null,
  include_local: true,
  access_expectation: 'manual_relay_allowed',
  parse_confidence: 97,
  needs_user_review: false,
}

const wechatPreview: SearchPlanPreview = {
  intent: wechatIntent,
  plan: {
    plan_id: 'plan_preview_wechat',
    task_id: null,
    intent: wechatIntent,
    steps: [],
    created_at: '2026-07-16T00:00:00Z',
    warnings: [],
    requires_user_review: false,
  },
}

const readyPlanState: KeywordPlanState = {
  query: '去微信公众号“牛南山”搜索“王道教材”',
  plannedQuery: '去微信公众号“牛南山”搜索“王道教材”',
  planStatus: 'ready',
  planPreview: wechatPreview,
  intentDraft: wechatIntent,
  includeLocal: true,
}

const waitingWechatDiscoveryState: DiscoveryUiState = {
  task: {
    task_id: 'task_wechat_waiting',
    title: '去微信公众号“牛南山”搜索“王道教材”',
    task_type: 'keyword',
    status: 'waiting_human',
    current_stage: '等待公众号人工接力',
    risk_level: 'warning',
    created_at: '2026-07-16T00:00:00Z',
    updated_at: '2026-07-16T00:01:00Z',
    search_intent: wechatIntent,
  },
  taskId: 'task_wechat_waiting',
  query: '去微信公众号“牛南山”搜索“王道教材”',
  status: 'waiting_human',
  startedAt: '2026-07-16T00:00:00Z',
  finishedAt: '2026-07-16T00:01:00Z',
  runId: 'run_wechat_waiting',
  adapterOutcomes: [{
    adapter_id: 'github_public',
    source_id: 'github_public',
    display_name: 'GitHub',
    status: 'found',
    route_status: 'found',
    candidate_count: 9,
    error_summary: null,
    availability: 'ready',
    execution_mode: 'automatic',
    next_action: '审查 GitHub 候选',
    target_platform: 'github',
    connector_kind: 'public_api',
    action_url: null,
  }],
  candidateCount: 0,
  generalWebConfigured: false,
  errorMessage: null,
  searchPlan: {
    plan_id: 'plan_wechat_waiting',
    task_id: 'task_wechat_waiting',
    intent: wechatIntent,
    steps: [
      {
        step_id: 'step_local',
        source_id: 'local_catalog',
        display_name: '本地资源库',
        target_platform: 'local',
        connector_kind: 'local_index',
        execution_mode: 'automatic',
        activation: 'immediate',
        query_summary: '王道教材',
        reason: '检查本地已归档资源。',
        fallback: null,
        availability: 'ready',
        route_status: 'found',
        candidate_count: 2,
        safe_error_code: null,
        safe_error_summary: null,
        next_action: '查看本地已有资源',
        action_url: null,
      },
      {
        step_id: 'step_wechat_web',
        source_id: 'wechat_web_index',
        display_name: '微信公众号公开索引',
        target_platform: 'wechat',
        connector_kind: 'web_index',
        execution_mode: 'automatic',
        activation: 'immediate',
        query_summary: 'site:mp.weixin.qq.com 牛南山 王道教材',
        reason: '通过公开网页索引发现公众号候选。',
        fallback: '转到微信公众号公开搜索人工接力。',
        availability: 'unconfigured',
        route_status: 'unconfigured',
        candidate_count: 0,
        safe_error_code: 'CONNECTOR_UNCONFIGURED',
        safe_error_summary: '来源未配置。',
        next_action: '进入公众号人工接力',
        action_url: null,
      },
      {
        step_id: 'step_wechat_relay',
        source_id: 'wechat_manual_relay',
        display_name: '微信公众号人工接力',
        target_platform: 'wechat',
        connector_kind: 'manual_relay',
        execution_mode: 'manual',
        activation: 'on_empty_or_unavailable',
        query_summary: '牛南山 王道教材',
        reason: '公开索引不可用后由用户完成平台搜索。',
        fallback: null,
        availability: 'ready',
        route_status: 'manual_required',
        candidate_count: 0,
        safe_error_code: null,
        safe_error_summary: null,
        next_action: '进入公众号人工接力',
        action_url: 'https://weixin.sogou.com/weixin?type=2&query=%E7%8E%8B%E9%81%93%E6%95%99%E6%9D%90',
      },
    ],
    created_at: '2026-07-16T00:00:00Z',
    warnings: [],
    requires_user_review: false,
  },
  localMatches: [
    { resource_id: 'res_local_1', title: '本地王道教材一', source_name: '本地归档', resource_type: 'book', match_fields: ['title'] },
    { resource_id: 'res_local_2', title: '本地王道教材二', source_name: '本地归档', resource_type: 'pdf', match_fields: ['metadata'] },
  ],
}

describe('command palette search planning', () => {
  it('rejects a second task submission until the active flight finishes', () => {
    expect(home.createTaskSubmissionGate).toBeTypeOf('function')
    if (!home.createTaskSubmissionGate) return

    const gate = home.createTaskSubmissionGate()
    expect(gate.tryEnter()).toBe(true)
    expect(gate.tryEnter()).toBe(false)

    gate.finish()
    expect(gate.tryEnter()).toBe(true)
    gate.finish()
  })

  it('previews the query on the first Enter instead of creating a task', () => {
    expect(home.nextKeywordPlanAction).toBeTypeOf('function')
    if (!home.nextKeywordPlanAction) return

    expect(home.nextKeywordPlanAction({
      query: '去微信公众号“牛南山”搜索“王道教材”',
      plannedQuery: '',
      planStatus: 'idle',
      planPreview: null,
      intentDraft: null,
      includeLocal: true,
    })).toBe('preview_query')
  })

  it('rejects a blank query before any preview request can be dispatched', () => {
    expect(home.nextKeywordPlanAction).toBeTypeOf('function')
    if (!home.nextKeywordPlanAction) return

    expect(home.nextKeywordPlanAction({
      query: '   ',
      plannedQuery: '',
      planStatus: 'idle',
      planPreview: null,
      intentDraft: null,
      includeLocal: true,
    })).toBe('invalid_query')
  })

  it('starts only when the server preview still matches query, fields, and local scope', () => {
    expect(home.isSearchPlanCurrent).toBeTypeOf('function')
    expect(home.nextKeywordPlanAction).toBeTypeOf('function')
    if (!home.isSearchPlanCurrent || !home.nextKeywordPlanAction) return

    expect(home.isSearchPlanCurrent(readyPlanState)).toBe(true)
    expect(home.nextKeywordPlanAction(readyPlanState)).toBe('start')
    expect(home.nextKeywordPlanAction({ ...readyPlanState, planStatus: 'loading' })).toBe('wait')
  })

  it('expires a ready preview after any query or structured-intent edit', () => {
    expect(home.isSearchPlanCurrent).toBeTypeOf('function')
    expect(home.nextKeywordPlanAction).toBeTypeOf('function')
    if (!home.isSearchPlanCurrent || !home.nextKeywordPlanAction) return

    const queryEdit = { ...readyPlanState, query: `${readyPlanState.query} 2026` }
    expect(home.isSearchPlanCurrent(queryEdit)).toBe(false)
    expect(home.nextKeywordPlanAction(queryEdit)).toBe('preview_query')

    const intentEdits: SearchIntent[] = [
      { ...wechatIntent, account_or_source: '牛南山读书会' },
      { ...wechatIntent, keywords: ['操作系统教材'] },
      { ...wechatIntent, mode: 'platform_specific', platforms: ['zhihu'] },
    ]
    for (const intentDraft of intentEdits) {
      const editedState = { ...readyPlanState, intentDraft }
      expect(home.isSearchPlanCurrent(editedState)).toBe(false)
      expect(home.nextKeywordPlanAction(editedState)).toBe('preview_intent')
    }

    const localEdit = {
      ...readyPlanState,
      includeLocal: false,
      intentDraft: { ...wechatIntent, include_local: false },
    }
    expect(home.isSearchPlanCurrent(localEdit)).toBe(false)
    expect(home.nextKeywordPlanAction(localEdit)).toBe('preview_intent')
  })

  it('keeps structured edits local and stale until the user requests a new plan', () => {
    expect(home.invalidateKeywordPlanForIntentEdit).toBeTypeOf('function')
    expect(home.nextKeywordPlanAction).toBeTypeOf('function')
    if (!home.invalidateKeywordPlanForIntentEdit || !home.nextKeywordPlanAction) return

    const edits: Array<[SearchIntent, boolean]> = [
      [{ ...wechatIntent, account_or_source: '牛南山读书会' }, true],
      [{ ...wechatIntent, keywords: ['操作系统教材'] }, true],
      [{ ...wechatIntent, mode: 'platform_specific', platforms: ['zhihu'] }, true],
      [wechatIntent, false],
    ]

    for (const [intentDraft, includeLocal] of edits) {
      const staleState = home.invalidateKeywordPlanForIntentEdit(readyPlanState, intentDraft, includeLocal)
      expect(staleState).toMatchObject({
        plannedQuery: readyPlanState.plannedQuery,
        planStatus: 'idle',
        planPreview: null,
        includeLocal,
      })
      expect(staleState.intentDraft?.include_local).toBe(includeLocal)
      expect(home.nextKeywordPlanAction(staleState)).toBe('preview_intent')
    }
  })

  it('rejects a preview whose plan intent differs from the previewed task intent', () => {
    expect(home.isSearchPlanCurrent).toBeTypeOf('function')
    if (!home.isSearchPlanCurrent) return

    expect(home.isSearchPlanCurrent({
      ...readyPlanState,
      planPreview: {
        ...wechatPreview,
        plan: {
          ...wechatPreview.plan,
          intent: { ...wechatIntent, keywords: ['不一致'] },
        },
      },
    })).toBe(false)
  })
})

describe('V15 reference route context', () => {
  it('keeps page-specific reference layouts free of the global work-item row', () => {
    expect(home.referenceRouteContextSlot).toBeTypeOf('function')
    if (!home.referenceRouteContextSlot) return

    expect(home.referenceRouteContextSlot('home')).toBe('queue')
    expect(home.referenceRouteContextSlot('candidates')).toBe('none')
    expect(home.referenceRouteContextSlot('library')).toBe('none')
  })
})

describe('V15 reference shell layout', () => {
  it('preserves the reference desktop composition before compacting inspection', () => {
    expect(home.referenceShellLayout).toBeTypeOf('function')
    if (!home.referenceShellLayout) return

    expect(home.referenceShellLayout(1920)).toEqual({ rail: 'expanded', inspector: 'persistent' })
    expect(home.referenceShellLayout(1536)).toEqual({ rail: 'expanded', inspector: 'persistent' })
    expect(home.referenceShellLayout(1535)).toEqual({ rail: 'expanded', inspector: 'overlay' })
    expect(home.referenceShellLayout(1440)).toEqual({ rail: 'expanded', inspector: 'overlay' })
    expect(home.referenceShellLayout(1366)).toEqual({ rail: 'expanded', inspector: 'overlay' })
    expect(home.referenceShellLayout(1100)).toEqual({ rail: 'icon', inspector: 'overlay' })
  })
})

describe('contextual help contract', () => {
  it('keeps help concise, route-aware, and explicit about the manual safety boundary', () => {
    expect(home.contextHelpForRoute).toBeTypeOf('function')
    if (!home.contextHelpForRoute) return

    const homeHelp = home.contextHelpForRoute('home')
    const candidateHelp = home.contextHelpForRoute('candidates')

    expect(homeHelp.title).toBe('工作台帮助')
    expect(homeHelp.currentStep).toContain('发现')
    expect(candidateHelp.nextAction).toContain('候选')
    expect(candidateHelp.safety).toContain('2FA')
  })

  it('opens on question mark outside editable controls only', () => {
    expect(home.shouldOpenContextHelp).toBeTypeOf('function')
    if (!home.shouldOpenContextHelp) return

    expect(home.shouldOpenContextHelp({ key: '?' })).toBe(true)
    expect(home.shouldOpenContextHelp({ key: '/', targetTag: 'BODY' })).toBe(false)
    expect(home.shouldOpenContextHelp({ key: '?', targetTag: 'INPUT' })).toBe(false)
    expect(home.shouldOpenContextHelp({ key: '?', contentEditable: true })).toBe(false)
    expect(home.shouldOpenContextHelp({ key: '?', ctrlKey: true })).toBe(false)
  })
})

describe('discovery product messaging', () => {
  it('states provider boundaries honestly and exposes one next action', () => {
    expect(home.discoveryProviderMessage).toBeTypeOf('function')
    expect(home.discoveryRunNextAction).toBeTypeOf('function')
    if (!home.discoveryProviderMessage || !home.discoveryRunNextAction) return

    expect(home.discoveryProviderMessage({
      adapters: [
        { adapter_id: 'github_public', display_name: 'GitHub' },
        { adapter_id: 'arxiv_public', display_name: 'arXiv' },
      ],
      general_web_configured: false,
    })).toContain('未配置网页搜索')
    expect(home.discoveryProviderMessage({
      adapters: [{ adapter_id: 'searxng_public', display_name: '网页搜索' }],
      general_web_configured: true,
    })).toContain('已启用网页搜索')
    expect(home.discoveryRunNextAction('running', 0)).toBe('observe')
    expect(home.discoveryRunNextAction('succeeded', 3)).toBe('review')
    expect(home.discoveryRunNextAction('failed', 0)).toBe('retry')
  })

  it('maps every server route status to distinct Chinese copy and semantic tone', () => {
    expect(home.discoveryRouteStatusPresentation).toBeTypeOf('function')
    if (!home.discoveryRouteStatusPresentation) return

    const cases: Array<[
      SearchRouteStatus,
      string,
      'success' | 'warning' | 'danger' | 'info',
    ]> = [
      ['planned', '已计划', 'info'],
      ['running', '检索中', 'info'],
      ['found', '已找到', 'success'],
      ['empty', '无结果', 'info'],
      ['unconfigured', '网页索引未配置', 'warning'],
      ['manual_required', '需要人工接力', 'warning'],
      ['platform_blocked', '平台受限', 'danger'],
      ['failed', '检索失败', 'danger'],
      ['skipped', '已跳过', 'info'],
      ['cancelled', '已取消', 'info'],
    ]

    for (const [status, label, tone] of cases) {
      expect(home.discoveryRouteStatusPresentation(status, 'web_index')).toEqual({ label, tone })
    }
  })

  it('renders only server-planned WeChat sources and separates local matches while waiting', () => {
    expect(home.DiscoveryRunStrip).toBeTypeOf('function')
    expect(home.discoveryRunPrimaryAction).toBeTypeOf('function')
    if (!home.DiscoveryRunStrip || !home.discoveryRunPrimaryAction) return

    const onManualRelay = vi.fn()
    const onRetrySource = vi.fn()
    const markup = renderToStaticMarkup(createElement(home.DiscoveryRunStrip, {
      state: waitingWechatDiscoveryState,
      onReview: vi.fn(),
      onRetry: vi.fn(),
      onManualRelay,
      onOpenLocalMatches: vi.fn(),
      onRetrySource,
    }))

    expect(markup).toContain('网页索引未配置')
    expect(markup).toContain('进入公众号人工接力')
    expect(markup).toContain('本地已有 2 项')
    expect(markup).toContain('查看本地已有资源')
    expect(markup).not.toContain('GitHub')
    expect(markup).toContain('单源重试')
    expect(markup).not.toContain('检索完成，无结果')
    expect(home.discoveryRunPrimaryAction(waitingWechatDiscoveryState)).toEqual({
      kind: 'manual',
      label: '进入公众号人工接力',
      taskId: 'task_wechat_waiting',
    })
  })
})

describe('V15 Home reference layout', () => {
  it('keeps active work context inline without displacing the status strip', () => {
    expect(home.homeReferenceLayout).toBeTypeOf('function')
    if (!home.homeReferenceLayout) return

    expect(home.homeReferenceLayout(true)).toEqual({ taskStrip: 'inline', pulseAfterTask: true })
    expect(home.homeReferenceLayout(false)).toEqual({ taskStrip: 'hidden', pulseAfterTask: true })
  })
})

describe('V15 home action contracts', () => {
  it('routes every batch action to the page that owns its real workflow', () => {
    expect(home.homeBatchActionRoute).toBeTypeOf('function')
    if (!home.homeBatchActionRoute) return

    expect(home.homeBatchActionRoute('authorize')).toBe('candidates')
    expect(home.homeBatchActionRoute('acquire')).toBe('execution')
    expect(home.homeBatchActionRoute('archive')).toBe('library')
    expect(home.homeBatchActionRoute('dedupe')).toBe('library')
    expect(home.homeBatchActionRoute('manifest')).toBe('handoff')
  })

  it('labels navigation as workflow entry instead of claiming a batch mutation', () => {
    expect(home.homeWorkflowActionLabel).toBeTypeOf('function')
    if (!home.homeWorkflowActionLabel) return

    expect(home.homeWorkflowActionLabel('authorize')).toBe('审查授权')
    expect(home.homeWorkflowActionLabel('acquire')).toBe('打开获取台')
    expect(home.homeWorkflowActionLabel('archive')).toBe('查看归档')
    expect(home.homeWorkflowActionLabel('dedupe')).toBe('审查重复项')
    expect(home.homeWorkflowActionLabel('manifest')).toBe('打开交接台')
  })
})

describe('V15 home dashboard status', () => {
  it('does not report manifest validation as passed when dashboard only exposes export state', () => {
    expect(home.homeManifestStatus).toBeTypeOf('function')
    if (!home.homeManifestStatus) return

    const dashboard = structuredClone(mockDashboard)
    expect(home.homeManifestStatus(dashboard).value).toBe(`待导出 ${dashboard.resources.filter((resource) => !resource.exported).length}`)

    dashboard.resources.forEach((resource) => { resource.exported = true })
    expect(home.homeManifestStatus(dashboard)).toEqual({
      value: '待核验',
      detail: '仪表盘未返回 Manifest 校验结果',
    })

    dashboard.resources = []
    expect(home.homeManifestStatus(dashboard)).toEqual({
      value: '未知',
      detail: '暂无归档资源，无法判断 Manifest 状态',
    })
  })

  it('uses dashboard timestamps for the latest sync card and reports unknown when absent', () => {
    expect(home.homeLatestSyncStatus).toBeTypeOf('function')
    if (!home.homeLatestSyncStatus) return

    const dashboard = structuredClone(mockDashboard)
    expect(home.homeLatestSyncStatus(dashboard).value).not.toBe('2 分钟前')
    expect(home.homeLatestSyncStatus(dashboard).detail).toBe('来自仪表盘记录的最新时间')

    dashboard.tasks = []
    dashboard.candidates = []
    dashboard.resources = []
    dashboard.audit_events = []
    dashboard.source_adapters = []
    expect(home.homeLatestSyncStatus(dashboard)).toEqual({
      value: '未知',
      detail: '仪表盘未返回可用时间戳',
    })
  })

  it('does not invent a pending next action when dashboard is empty', () => {
    expect(home.homeNextActionStatus).toBeTypeOf('function')
    if (!home.homeNextActionStatus) return

    const dashboard = structuredClone(mockDashboard)
    dashboard.tasks = []
    dashboard.candidates = []
    dashboard.resources = []
    expect(home.homeNextActionStatus(dashboard)).toEqual({
      value: '暂无待处理',
      detail: '仪表盘未显示需要人工处理的项目',
    })
  })
})

describe('V15 home log filtering', () => {
  it('uses source identity instead of visible content for log row keys', () => {
    expect(home.homeLogRowId).toBeTypeOf('function')
    if (!home.homeLogRowId) return

    expect(home.homeLogRowId('audit', 'duplicate_1')).toBe('audit-duplicate_1')
    expect(home.homeLogRowId('audit', 'duplicate_2')).toBe('audit-duplicate_2')
    expect(home.homeLogRowId('candidate', 'duplicate_1')).toBe('candidate-duplicate_1')
  })

  it('filters the rendered log rows by their actual tone', () => {
    expect(home.filterHomeLogRows).toBeTypeOf('function')
    if (!home.filterHomeLogRows) return
    const rows = [
      { id: 'a', tone: 'info' },
      { id: 'b', tone: 'success' },
      { id: 'c', tone: 'warning' },
      { id: 'd', tone: 'danger' },
    ]
    expect(home.filterHomeLogRows(rows, 'all')).toEqual(rows)
    expect(home.filterHomeLogRows(rows, 'warning')).toEqual([rows[2]])
    expect(home.filterHomeLogRows(rows, 'danger')).toEqual([rows[3]])
  })
})

describe('V15 resource flow canvas controls', () => {
  it('cycles zoom through bounded local view states', () => {
    expect(home.nextResourceCanvasZoom).toBeTypeOf('function')
    if (!home.nextResourceCanvasZoom) return
    expect(home.nextResourceCanvasZoom(100)).toBe(110)
    expect(home.nextResourceCanvasZoom(120)).toBe(125)
    expect(home.nextResourceCanvasZoom(125)).toBe(100)
  })
})
