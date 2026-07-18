import { describe, expect, it } from 'vitest'
import {
  dashboardSchema,
  dedupeGroupDetailSchema,
  isEligibleForPublicDownload,
  manifestExportSchema,
  resourceSchema,
  searchIntentSchema,
  searchPlanPreviewSchema,
  searchRelaySourceResultSchema,
  taskDiscoveryResultSchema,
  taskSchema,
} from './schemas'
import { mockDashboard } from './mockData'

const searchIntent = {
  mode: 'platform_specific',
  platforms: ['wechat'],
  account_or_source: 'Niu Nanshan',
  keywords: ['operating systems'],
  resource_types: ['book'],
  language: 'zh',
  time_range: null,
  include_local: true,
  access_expectation: 'manual_relay_allowed',
  parse_confidence: 97,
  needs_user_review: false,
}

const searchPlanPreview = {
  intent: searchIntent,
  plan: {
    plan_id: 'plan_preview_001',
    task_id: null,
    intent: searchIntent,
    steps: [{
      step_id: 'plan_preview_001_wechat_manual_relay',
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
      route_status: 'planned',
      candidate_count: 0,
      safe_error_code: null,
      safe_error_summary: null,
      next_action: 'Open public WeChat search',
      action_url: 'https://weixin.sogou.com/weixin?type=2&query=operating+systems',
    }],
    created_at: '2026-07-16T00:00:00Z',
    warnings: [],
    requires_user_review: false,
  },
}

describe('search contract schemas', () => {
  it('parses a structured plan preview with routing and manual next-action fields', () => {
    const preview = searchPlanPreviewSchema.parse(searchPlanPreview)

    expect(preview.intent.time_range).toBeNull()
    expect(preview.plan.steps[0]).toMatchObject({
      source_id: 'wechat_manual_relay',
      route_status: 'planned',
      next_action: 'Open public WeChat search',
    })
  })

  it('rejects invalid intent confidence and unknown search platforms', () => {
    expect(() => searchIntentSchema.parse({ ...searchIntent, parse_confidence: 101 })).toThrow()
    expect(() => searchIntentSchema.parse({ ...searchIntent, platforms: ['private_account'] })).toThrow()
  })

  it('parses search relay evidence on the original task and candidate', () => {
    const task = {
      ...mockDashboard.tasks[0],
      task_id: 'task_search_001',
      search_intent: searchIntent,
    }
    const candidate = {
      ...mockDashboard.candidates[0],
      task_id: task.task_id,
      target_platform: 'wechat',
      result_origin: 'manual_relay',
      account_evidence: 'Niu Nanshan',
      route_reason: 'User attached a public result from the planned source.',
      manual_relay_kind: 'restricted_content',
    }

    const result = searchRelaySourceResultSchema.parse({ task, candidate })

    expect(result.task.search_intent?.platforms).toEqual(['wechat'])
    expect(result.candidate).toMatchObject({
      target_platform: 'wechat',
      result_origin: 'manual_relay',
      manual_relay_kind: 'restricted_content',
    })
  })

  it('preserves routed source outcomes and local matches in a discovery result', () => {
    const task = {
      ...mockDashboard.tasks[0],
      task_id: 'task_search_001',
      search_intent: searchIntent,
    }
    const outcome = {
      adapter_id: 'wechat_manual_relay',
      display_name: 'WeChat manual relay',
      status: 'empty',
      candidate_count: 0,
      started_at: '2026-07-16T00:00:00Z',
      finished_at: '2026-07-16T00:00:01Z',
      query: 'operating systems',
      error_summary: null,
      route_status: 'manual_required',
      availability: 'ready',
      execution_mode: 'manual',
      next_action: 'Open public WeChat search',
    }
    const payload = taskDiscoveryResultSchema.parse({
      task: { ...task, status: 'waiting_human' },
      run: {
        run_id: 'run_search_001',
        task_id: task.task_id,
        status: 'waiting_human',
        current_step: 'waiting_manual_search_relay',
        retry_count: 0,
        started_at: '2026-07-16T00:00:00Z',
        finished_at: '2026-07-16T00:00:01Z',
        updated_at: '2026-07-16T00:00:01Z',
        run_type: 'discovery',
        adapter_outcomes: [outcome],
        result_count: 0,
        error_summary: null,
        general_web_configured: false,
        search_plan: searchPlanPreview.plan,
        local_result_count: 1,
      },
      candidates: [],
      adapter_outcomes: [outcome],
      general_web_configured: false,
      partial_failure: false,
      failures: [],
      search_plan: searchPlanPreview.plan,
      local_matches: [{
        resource_id: 'res_local_001',
        title: 'Local operating systems notes',
        source_name: 'Local archive',
        resource_type: 'note',
        match_fields: ['title', 'metadata'],
      }],
    })

    expect(payload.adapter_outcomes[0]?.route_status).toBe('manual_required')
    expect(payload.search_plan?.steps[0]?.next_action).toBe('Open public WeChat search')
    expect(payload.local_matches?.[0]?.match_fields).toEqual(['title', 'metadata'])
  })
})

describe('manifest export schema', () => {
  it('accepts a selected resource manifest payload', () => {
    const payload = {
      manifest_version: '1.0.0',
      generated_at: '2026-07-07T01:31:00Z',
      export_target: '408 Obsidian + AI 学习系统',
      no_secrets: true,
      audit_refs: ['audit_003'],
      resources: [
        {
          resource_id: 'res_os_002',
          title: 'linux-scheduler-lab',
          resource_type: 'repo',
          local_path: 'E:/AIConverge/Archive/2026/linux-scheduler-lab',
          sha256: '2f8a6c4e9d1b40a4b3c5d7e8f9012345',
          source_url: 'https://github.com/example/linux-scheduler-lab',
          source_name: 'GitHub',
          authorization_note: 'Public repository; license note recorded.',
          audit_ref: 'audit_003',
          acquired_at: '2026-07-07T01:29:00Z',
          dedupe: { group_id: null, similarity: 0.12, action: 'keep' },
          metadata: { language: 'en' },
          provenance: [
            {
              label: '来源发现',
              detail: 'Web 公开搜索',
              timestamp: '2026-07-07T01:18:00Z',
            },
          ],
        },
      ],
    }

    expect(manifestExportSchema.parse(payload).resources).toHaveLength(1)
  })
})

describe('task schema', () => {
  it('preserves source_url for known path tasks', () => {
    const task = taskSchema.parse({
      task_id: 'task_known_path_001',
      title: 'https://open.example.edu/os-scheduling.pdf',
      task_type: 'known_path',
      source_url: 'https://open.example.edu/os-scheduling.pdf',
      status: 'waiting_human',
      current_stage: '等待人工接力',
      risk_level: 'warning',
      created_at: '2026-07-07T01:31:00Z',
      updated_at: '2026-07-07T01:31:00Z',
    })

    expect(task.source_url).toBe('https://open.example.edu/os-scheduling.pdf')
  })
})

describe('dashboard schema', () => {
  it('parses focused discovery ownership and the honest provider scope', () => {
    const dashboard = dashboardSchema.parse({
      ...mockDashboard,
      discovery_scope: {
        adapters: [
          { adapter_id: 'github_public', display_name: 'GitHub' },
          { adapter_id: 'arxiv_public', display_name: 'arXiv' },
        ],
        general_web_configured: false,
        connectors: [{
          source_id: 'wechat_web_index',
          display_name: 'WeChat public index',
          target_platform: 'wechat',
          connector_kind: 'web_index',
          availability: 'unconfigured',
          boundary: 'Public metadata only; restricted content requires manual relay.',
        }],
      },
      focused_discovery: null,
    })

    expect(dashboard.discovery_scope.general_web_configured).toBe(false)
    expect(dashboard.discovery_scope.adapters.map((adapter) => adapter.display_name)).toEqual(['GitHub', 'arXiv'])
    expect(dashboard.discovery_scope.connectors?.[0]?.availability).toBe('unconfigured')
  })

  it('preserves a deterministic routing explanation on candidates', () => {
    const dashboard = dashboardSchema.parse({
      ...mockDashboard,
      candidates: [{
        ...mockDashboard.candidates[0],
        routing: {
          route: 'manual_relay',
          rule_id: 'route_authorization_attention',
          reason_code: 'authorization_attention',
          explanation: 'Authorization scope still needs a user confirmation.',
        },
      }],
    })

    expect(dashboard.candidates[0]?.routing).toEqual({
      route: 'manual_relay',
      rule_id: 'route_authorization_attention',
      reason_code: 'authorization_attention',
      explanation: 'Authorization scope still needs a user confirmation.',
    })
  })

  it('defaults legacy resources to metadata version one', () => {
    expect(resourceSchema.parse(mockDashboard.resources[0]).metadata_version).toBe(1)
  })

  it('parses durable dedupe groups', () => {
    const dashboard = dashboardSchema.parse({
      ...mockDashboard,
      dedupe_groups: [{
        group_id: 'dup_ds_001',
        evidence_summary: 'Title and file metadata overlap.',
        similarity_source: 'mixed',
        review_status: 'pending',
        selected_keeper_id: null,
        review_decision: 'pending',
        created_at: '2026-07-10T00:00:00Z',
        reviewed_at: null,
        members: [{
          group_id: 'dup_ds_001',
          resource_id: 'res_ds_008',
          similarity: 0.91,
          evidence_summary: 'Title overlap.',
        }, {
          group_id: 'dup_ds_001',
          resource_id: 'res_ds_009',
          similarity: 0.91,
          evidence_summary: 'File metadata overlap.',
        }],
      }],
    })

    expect(dashboard.dedupe_groups[0]?.review_status).toBe('pending')
  })

  it('rejects contradictory resolved group state and invalid member evidence', () => {
    expect(() => dedupeGroupDetailSchema.parse({
      group_id: 'dup_ds_001',
      evidence_summary: 'Title and file metadata overlap.',
      similarity_source: 'mixed',
      review_status: 'resolved',
      selected_keeper_id: null,
      review_decision: 'pending',
      created_at: '2026-07-10T00:00:00Z',
      reviewed_at: null,
      members: [{
        group_id: 'different_group',
        resource_id: 'res_ds_008',
        similarity: 1.2,
        evidence_summary: 'Title overlap.',
      }],
    })).toThrow()
  })
})

describe('discovery result schema', () => {
  it('preserves run ownership, adapter outcomes, and public-web configuration', () => {
    const task = mockDashboard.tasks[0]
    const payload = taskDiscoveryResultSchema.parse({
      task,
      run: {
        run_id: 'run_discovery_001',
        task_id: task.task_id,
        status: 'partial_failure',
        current_step: 'discovery_partial_failure',
        retry_count: 0,
        started_at: '2026-07-15T00:00:00Z',
        finished_at: '2026-07-15T00:00:02Z',
        updated_at: '2026-07-15T00:00:02Z',
        run_type: 'discovery',
        result_count: 1,
        error_summary: '1 adapter(s) failed.',
        general_web_configured: false,
        adapter_outcomes: [{
          adapter_id: 'github_public',
          display_name: 'GitHub',
          status: 'succeeded',
          candidate_count: 1,
          started_at: '2026-07-15T00:00:00Z',
          finished_at: '2026-07-15T00:00:02Z',
          query: '王道教材',
          error_summary: null,
        }],
      },
      candidates: [{
        ...mockDashboard.candidates[0],
        discovery_run_id: 'run_discovery_001',
        snippet: '公开课程资料摘要',
        provider_attribution: 'GitHub Search',
      }],
      adapter_outcomes: [{
        adapter_id: 'github_public',
        display_name: 'GitHub',
        status: 'succeeded',
        candidate_count: 1,
        started_at: '2026-07-15T00:00:00Z',
        finished_at: '2026-07-15T00:00:02Z',
        query: '王道教材',
        error_summary: null,
      }],
      general_web_configured: false,
      partial_failure: true,
      failures: ['Web search: Adapter unavailable.'],
    })

    expect(payload.run.run_id).toBe('run_discovery_001')
    expect(payload.candidates[0]?.discovery_run_id).toBe(payload.run.run_id)
    expect(payload.general_web_configured).toBe(false)
  })
})

describe('public acquisition eligibility', () => {
  it('accepts only confirmed, authorized direct candidates routed to direct acquisition', () => {
    const candidate = {
      ...mockDashboard.candidates[1],
      decision: 'confirmed' as const,
      routing: {
        route: 'direct_acquire' as const,
        rule_id: 'route_public_direct',
        reason_code: 'public_direct',
        explanation: 'Public direct resource.',
      },
    }

    expect(isEligibleForPublicDownload(candidate)).toBe(true)
    expect(isEligibleForPublicDownload({ ...candidate, decision: 'pending' })).toBe(false)
    expect(isEligibleForPublicDownload({ ...candidate, authorization_status: 'needs_note' })).toBe(false)
    expect(isEligibleForPublicDownload({ ...candidate, acquisition_method: 'manual_relay' })).toBe(false)
    expect(isEligibleForPublicDownload({ ...candidate, routing: { ...candidate.routing, route: 'manual_relay' } })).toBe(false)
  })
})
