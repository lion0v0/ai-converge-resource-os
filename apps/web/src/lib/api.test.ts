import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  loadDashboard,
  loadDashboardWithStatus,
  loadResourceMetadataRevisions,
  loadRetentionSettings,
  previewRetentionPrune,
  restoreResourceMetadataRevision,
  selectDedupeKeeper,
  updateRetentionSettings,
  updateResourceMetadata,
  confirmRetentionPrune,
  checkSourceAdapterHealth,
  createTask,
  discoverTaskCandidates,
  exportManifest,
  loadAuditEventPage,
  previewManifest,
  publicDownloadCandidate,
  loadWorkbenchSummary,
  previewCandidateDecisions,
  commitCandidateDecisions,
  confirmManualRelay,
  importManualRelayFile,
  cancelRun,
  loadRuns,
  loadRunSteps,
  loadCandidates,
  previewDiscoveryPlan,
  attachSearchRelaySource,
  retryDiscoverySource,
} from './api'
import * as resourceApi from './api'
import type { SearchIntent } from './schemas'

const wechatSearchIntent: SearchIntent = {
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

const wechatPlanPreview = {
  intent: wechatSearchIntent,
  plan: {
    plan_id: 'plan_preview_001',
    task_id: null,
    intent: wechatSearchIntent,
    steps: [{
      step_id: 'plan_preview_001_wechat_manual_relay',
      source_id: 'wechat_manual_relay',
      display_name: 'WeChat manual relay',
      target_platform: 'wechat' as const,
      connector_kind: 'manual_relay' as const,
      execution_mode: 'manual' as const,
      activation: 'on_empty_or_unavailable' as const,
      query_summary: 'Niu Nanshan operating systems',
      reason: 'Continue in the public platform search.',
      fallback: null,
      availability: 'ready' as const,
      route_status: 'planned' as const,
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

const readinessPreview = {
  resource_id: 'res_os_002',
  checked_at: '2026-07-11T00:00:00Z',
  status: 'valid',
  archive: {
    archive_id: 'arch_res_os_002',
    resource_id: 'res_os_002',
    local_path: 'archive/2026/07/os-scheduler.pdf',
    file_size: 2048,
    sha256: 'a'.repeat(64),
    mime_type: 'application/pdf',
    acquisition_method: 'direct',
    integrity_status: 'valid',
    scan_status: 'clean',
    acquired_at: '2026-07-11T00:00:00Z',
  },
  archive_health: {
    archive_id: 'arch_res_os_002',
    resource_id: 'res_os_002',
    status: 'valid',
    checked_at: '2026-07-11T00:00:00Z',
    issues: [],
  },
  archive_scope: 'managed_file',
  manifest_preview: {
    preview_id: 'preview_res_os_002',
    selection_digest: 'a'.repeat(64),
    manifest: {
      manifest_version: '1.0.0',
      generated_at: '2026-07-11T00:00:00Z',
      export_target: '408 Obsidian + AI 学习系统',
      resources: [{
        resource_id: 'res_os_002',
        title: 'Operating systems scheduling notes',
        resource_type: 'pdf',
        local_path: 'archive/2026/07/os-scheduler.pdf',
        sha256: 'a'.repeat(64),
        source_url: 'https://example.edu/os-scheduler.pdf',
        source_name: 'Example University',
        authorization_note: 'Public course material.',
        audit_ref: 'audit_res_os_002',
        provenance: [],
        dedupe: { group_id: null, similarity: 0.02, action: 'keep' },
        metadata: { topic: 'operating systems' },
        acquired_at: '2026-07-11T00:00:00Z',
      }],
      audit_refs: ['audit_res_os_002'],
      no_secrets: true,
      preview_id: 'preview_res_os_002',
      selection_digest: 'a'.repeat(64),
    },
    validation: {
      validation_id: 'validation_res_os_002',
      generated_at: '2026-07-11T00:00:00Z',
      status: 'valid',
      warnings: [],
      errors: [],
      resource_ids: ['res_os_002'],
    },
  },
  issues: [],
}

const detail = {
  group_id: 'dup group/one',
  evidence_summary: 'Title and file metadata overlap.',
  similarity_source: 'mixed',
  review_status: 'pending',
  selected_keeper_id: null,
  review_decision: 'pending',
  created_at: '2026-07-10T00:00:00Z',
  reviewed_at: null,
  members: [{
    group_id: 'dup group/one',
    resource_id: 'res_ds_008',
    similarity: 0.91,
    evidence_summary: 'Title overlap.',
  }, {
    group_id: 'dup group/one',
    resource_id: 'res_ds_009',
    similarity: 0.91,
    evidence_summary: 'File metadata overlap.',
  }],
}

describe('selectDedupeKeeper', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts only the keeper identifier to an encoded group URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(detail), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await selectDedupeKeeper('dup group/one', 'res_ds_008')

    expect(fetchMock).toHaveBeenCalledWith('/api/dedupe-groups/dup%20group%2Fone/keeper', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keeper_resource_id: 'res_ds_008' }),
    })
  })
})

describe('loadDashboard', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects an unavailable dashboard instead of replacing durable state with demo data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })))

    await expect(loadDashboard()).rejects.toMatchObject({ code: 'API_REQUEST_FAILED', status: 503 })
    await expect(loadDashboardWithStatus()).rejects.toBeInstanceOf(ApiError)
  })
})

describe('typed API errors', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('preserves only the safe error contract fields', async () => {
    const payload = {
      error: {
        code: 'WORKBENCH_TEMPORARILY_UNAVAILABLE',
        message: 'workbench summary is temporarily unavailable',
        retryable: true,
        operation_id: 'op_123',
        details: {
          source_url: 'https://private.example.test/resource?token=secret',
          local_path: 'E:/private/archive.pdf',
        },
      },
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 503 })))

    const error = await loadWorkbenchSummary().catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      code: 'WORKBENCH_TEMPORARILY_UNAVAILABLE',
      message: 'workbench summary is temporarily unavailable',
      retryable: true,
      operation_id: 'op_123',
      status: 503,
    })
    expect(error).not.toHaveProperty('details')
  })

  it('turns unknown response bodies into a safe generic error', async () => {
    const unsafeDetail = 'E:/private/archive.pdf?token=secret'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: unsafeDetail }), { status: 500 })))

    const error = await loadWorkbenchSummary().catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      code: 'API_REQUEST_FAILED',
      message: 'The live API request failed (HTTP 500).',
      retryable: false,
      status: 500,
    })
    expect(JSON.stringify(error)).not.toContain(unsafeDetail)
  })
})

describe('manifest preview API', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts only selected resource ids to the non-writing preview endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(previewManifest(['res preview/one'])).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      status: 503,
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/manifest/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resource_ids: ['res preview/one'] }),
    })
  })
})

describe('resource readiness APIs', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts an encoded selected resource id to the non-writing readiness preview endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(readinessPreview), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const previewReadiness = (resourceApi as Record<string, unknown>).previewResourceReadiness
    expect(previewReadiness).toBeTypeOf('function')
    await expect((previewReadiness as (resourceId: string) => Promise<unknown>)('res os/two')).resolves.toEqual(readinessPreview)
    expect(fetchMock).toHaveBeenCalledWith('/api/resources/res%20os%2Ftwo/readiness/preview', { method: 'POST' })
  })

  it('requests server-side verification for one archive record and validates its durable health evidence', async () => {
    const result = {
      archive_id: readinessPreview.archive.archive_id,
      status: 'valid',
      issues: [],
      health: readinessPreview.archive_health,
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(result), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const verifyArchive = (resourceApi as Record<string, unknown>).verifyArchiveRecord
    expect(verifyArchive).toBeTypeOf('function')
    await expect((verifyArchive as (archiveId: string) => Promise<unknown>)('arch res/two')).resolves.toEqual(result)
    expect(fetchMock).toHaveBeenCalledWith('/api/archive-records/arch%20res%2Ftwo/verify', { method: 'POST' })
  })
})

describe('candidate decision batch APIs', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps preview write-free and commits through a caller-owned idempotency key', async () => {
    const preview = {
      eligible_ids: ['cand_a'],
      blocked: [{ target_id: 'cand_b', code: 'CANDIDATE_AUTHORIZATION_BLOCKED', message: 'Blocked.' }],
      stale: [],
      route_buckets: { direct_acquire: ['cand_a'] },
    }
    const receipt = {
      operation_id: 'op_candidate_001',
      operation_type: 'candidate_decision_batch',
      status: 'partially_committed',
      target_ids: ['cand_a', 'cand_b'],
      committed_ids: ['cand_a'],
      skipped: preview.blocked,
      failed: [],
      audit_refs: ['audit_001'],
      created_at: '2026-07-11T00:00:00Z',
      finished_at: '2026-07-11T00:00:01Z',
    }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(preview), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(receipt), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const expectedUpdatedAt = {
      cand_a: '2026-07-11T00:00:00Z',
      cand_b: '2026-07-11T00:00:01Z',
    }

    await expect(previewCandidateDecisions(['cand_a', 'cand_b'], 'confirmed', expectedUpdatedAt)).resolves.toEqual(preview)
    await expect(commitCandidateDecisions(['cand_a', 'cand_b'], 'confirmed', expectedUpdatedAt, 'client-op-key')).resolves.toEqual(receipt)

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/candidate-decisions/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        candidate_ids: ['cand_a', 'cand_b'],
        decision: 'confirmed',
        expected_updated_at: expectedUpdatedAt,
      }),
    })
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/candidate-decisions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'client-op-key' },
      body: JSON.stringify({
        candidate_ids: ['cand_a', 'cand_b'],
        decision: 'confirmed',
        expected_updated_at: expectedUpdatedAt,
      }),
    })
  })

  it('binds export to a server preview and an idempotency key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)
    const preview = {
      preview_id: 'manifest_preview_1234567890abcdef12345678',
      selection_digest: 'a'.repeat(64),
      manifest: {},
      validation: { resource_ids: ['res_export_001'] },
    } as never

    await expect(exportManifest(preview, 'manifest-export-key')).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      status: 503,
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/manifest/exports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'manifest-export-key' },
      body: JSON.stringify({
        resource_ids: ['res_export_001'],
        preview_id: 'manifest_preview_1234567890abcdef12345678',
        selection_digest: 'a'.repeat(64),
      }),
    })
  })
})

describe('manual relay APIs', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('records a correlated manual relay confirmation with a caller-owned idempotency key', async () => {
    const confirmation = {
      confirmation_id: 'relay_001',
      task_id: 'task relay/one',
      candidate_id: 'cand_001',
      run_id: null,
      confirmed_at: '2026-07-11T00:00:00Z',
      execution_started: false,
      next_action: 'import_local_file',
    }
    const receipt = {
      operation_id: 'op_relay_001',
      operation_type: 'manual_relay_confirmation',
      status: 'committed',
      target_ids: ['task relay/one', 'cand_001'],
      committed_ids: ['relay_001'],
      skipped: [],
      failed: [],
      audit_refs: ['audit_relay_001'],
      created_at: '2026-07-11T00:00:00Z',
      finished_at: '2026-07-11T00:00:01Z',
    }
    const result = {
      task: {
        task_id: 'task relay/one',
        title: 'Manual relay note',
        task_type: 'known_path',
        source_url: 'https://open.example.edu/relay',
        status: 'waiting_human',
        current_stage: 'Manual relay confirmed; import the local file.',
        risk_level: 'warning',
        created_at: '2026-07-11T00:00:00Z',
        updated_at: '2026-07-11T00:00:00Z',
        manual_relay_confirmation: confirmation,
      },
      confirmation,
      operation_receipt: receipt,
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(result), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(confirmManualRelay({
      taskId: 'task relay/one',
      candidateId: 'cand_001',
      idempotencyKey: 'relay-confirm-key',
    })).resolves.toEqual(result)

    expect(fetchMock).toHaveBeenCalledWith('/api/tasks/task%20relay%2Fone/relay/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'relay-confirm-key' },
      body: JSON.stringify({ candidate_id: 'cand_001' }),
    })
  })

  it('imports a manual relay file with its durable correlation and receipt', async () => {
    const receipt = {
      operation_id: 'op_import_001',
      operation_type: 'local_import',
      status: 'committed',
      target_ids: ['res_import_001'],
      committed_ids: ['res_import_001'],
      skipped: [],
      failed: [],
      audit_refs: ['audit_import_001'],
      created_at: '2026-07-11T00:00:00Z',
      finished_at: '2026-07-11T00:00:01Z',
    }
    const result = {
      resource: {
        resource_id: 'res_import_001',
        task_id: 'task_001',
        candidate_id: 'cand_001',
        run_id: null,
        title: 'Manual relay note',
        resource_type: 'note',
        local_path: 'archive/2026/07/11/relay-notes.txt',
        sha256: 'a'.repeat(64),
        source_url: 'https://open.example.edu/relay',
        source_name: 'Open Example',
        authorization_note: 'User completed the authorized relay.',
        audit_ref: 'audit_import_001',
        provenance: [],
        dedupe: { group_id: null, similarity: 0, action: 'keep' },
        metadata: {},
        metadata_version: 1,
        acquired_at: '2026-07-11T00:00:00Z',
        exported: false,
        risk_level: 'info',
      },
      archive_record: {
        archive_id: 'arch_res_import_001',
        resource_id: 'res_import_001',
        local_path: 'archive/2026/07/11/relay-notes.txt',
        file_size: 12,
        sha256: 'a'.repeat(64),
        mime_type: 'text/plain',
        acquisition_method: 'manual_relay',
        integrity_status: 'valid',
        scan_status: 'pending',
        acquired_at: '2026-07-11T00:00:00Z',
      },
      correlation_status: 'complete',
      operation_receipt: receipt,
      next_action: 'verify_archive',
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(result), { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    const file = new File(['relay notes'], 'relay-notes.txt', { type: 'text/plain' })

    await expect(importManualRelayFile({
      file,
      title: 'Manual relay note',
      sourceUrl: 'https://open.example.edu/relay',
      sourceName: 'Open Example',
      authorizationNote: 'User completed the authorized relay.',
      taskId: 'task_001',
      candidateId: 'cand_001',
      relayConfirmationId: 'relay_001',
      idempotencyKey: 'import-relay-key',
    })).resolves.toEqual(result)

    const request = fetchMock.mock.calls[0]?.[1] as RequestInit
    const body = request.body as FormData
    expect(request).toMatchObject({
      method: 'POST',
      headers: { 'Idempotency-Key': 'import-relay-key' },
    })
    expect(body.get('task_id')).toBe('task_001')
    expect(body.get('candidate_id')).toBe('cand_001')
    expect(body.get('relay_confirmation_id')).toBe('relay_001')
    expect(body.get('file')).toBeInstanceOf(File)
  })
})

describe('audit event page API', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses the bounded cursor endpoint and propagates unavailable state', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(loadAuditEventPage({ cursor: 'opaque-next', limit: 25 })).rejects.toMatchObject({
      code: 'API_REQUEST_FAILED',
      status: 503,
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/audit-events/page?cursor=opaque-next&limit=25')
  })
})

describe('source adapter health API', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts an encoded adapter identifier and returns the API health record', async () => {
    const health = {
      adapter_id: 'github/public',
      status: 'healthy',
      latest_run_id: 'run_001',
      latest_error: null,
      checked_at: '2026-07-10T00:00:00Z',
      rate_limit_remaining: 41,
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(health), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(checkSourceAdapterHealth('github/public')).resolves.toEqual(health)
    expect(fetchMock).toHaveBeenCalledWith('/api/source-adapters/github%2Fpublic/health-check', {
      method: 'POST',
    })
  })
})

describe('search planning and relay APIs', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('previews a structured search plan without creating a task', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(wechatPlanPreview), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(previewDiscoveryPlan({ query: 'Find operating systems material on WeChat' }, true))
      .resolves.toEqual(wechatPlanPreview)
    expect(fetchMock).toHaveBeenCalledWith('/api/discovery/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Find operating systems material on WeChat', include_local: true }),
    })
  })

  it('replans an edited intent with the current local-search choice', async () => {
    const previewWithoutLocal = {
      ...wechatPlanPreview,
      intent: { ...wechatSearchIntent, include_local: false },
      plan: {
        ...wechatPlanPreview.plan,
        intent: { ...wechatSearchIntent, include_local: false },
      },
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(previewWithoutLocal), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(previewDiscoveryPlan({ intent: wechatSearchIntent }, false)).resolves.toEqual(previewWithoutLocal)
    expect(fetchMock).toHaveBeenCalledWith('/api/discovery/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: wechatSearchIntent, include_local: false }),
    })
  })

  it('creates a keyword task with the exact previewed search intent', async () => {
    const task = {
      task_id: 'task_search_001',
      title: 'Find operating systems material on WeChat',
      task_type: 'keyword',
      source_url: null,
      status: 'searching',
      current_stage: 'Searching public sources',
      risk_level: 'info',
      created_at: '2026-07-16T00:00:00Z',
      updated_at: '2026-07-16T00:00:00Z',
      manual_relay_confirmation: null,
      search_intent: wechatSearchIntent,
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(task), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createTask({
      title: task.title,
      task_type: 'keyword',
      search_intent: wechatSearchIntent,
    })).resolves.toEqual(task)
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: task.title,
        task_type: 'keyword',
        search_intent: wechatSearchIntent,
      }),
    })
  })

  it('attaches a public relay source to an encoded task path', async () => {
    const task = {
      task_id: 'task search/one',
      title: 'Find operating systems material on WeChat',
      task_type: 'keyword',
      source_url: null,
      status: 'reviewing',
      current_stage: 'Reviewing attached public source',
      risk_level: 'info',
      created_at: '2026-07-16T00:00:00Z',
      updated_at: '2026-07-16T00:01:00Z',
      manual_relay_confirmation: null,
      search_intent: wechatSearchIntent,
    }
    const result = {
      task,
      candidate: {
        candidate_id: 'cand_search_001',
        task_id: task.task_id,
        discovery_run_id: 'run_search_001',
        title: 'Public WeChat article',
        source_name: 'WeChat public article',
        source_url: 'https://mp.weixin.qq.com/s/public-article',
        resource_type: 'web',
        trust_score: 55,
        authorization_status: 'unknown',
        duplicate_risk: 'info',
        risk_level: 'warning',
        acquisition_method: 'manual_relay',
        decision: 'pending',
        routing: {
          route: 'manual_relay',
          rule_id: 'route_search_relay',
          reason_code: 'user_attached_public_source',
          explanation: 'User attached a public source from the planned platform.',
        },
        snippet: null,
        provider_attribution: 'User relay',
        target_platform: 'wechat',
        result_origin: 'manual_relay',
        account_evidence: 'Niu Nanshan',
        route_reason: 'User attached a public result from the planned source.',
        manual_relay_kind: 'restricted_content',
        updated_at: '2026-07-16T00:01:00Z',
      },
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(result), { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(attachSearchRelaySource(task.task_id, result.candidate.source_url)).resolves.toEqual(result)
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks/task%20search%2Fone/relay/source', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source_url: result.candidate.source_url }),
    })
  })
})

describe('public discovery and acquisition APIs', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('starts keyword discovery without sending a client query or source URL', async () => {
    const result = {
      task: {
        task_id: 'task keyword/one',
        title: '公开系统资料',
        task_type: 'keyword',
        source_url: null,
        status: 'reviewing',
        current_stage: '公开发现完成',
        risk_level: 'info',
        created_at: '2026-07-11T00:00:00Z',
        updated_at: '2026-07-11T00:01:00Z',
      },
      run: {
        run_id: 'run_discovery_001',
        task_id: 'task keyword/one',
        status: 'succeeded',
        current_step: 'discovery_complete',
        retry_count: 0,
        started_at: '2026-07-11T00:00:00Z',
        finished_at: '2026-07-11T00:01:00Z',
        updated_at: '2026-07-11T00:01:00Z',
        run_type: 'discovery',
        adapter_outcomes: [],
        result_count: 0,
        error_summary: null,
        general_web_configured: false,
      },
      candidates: [],
      adapter_outcomes: [],
      general_web_configured: false,
      partial_failure: false,
      failures: [],
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(result), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(discoverTaskCandidates('task keyword/one')).resolves.toEqual(result)
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks/task%20keyword%2Fone/discover', { method: 'POST' })
  })

  it('retries only the encoded source within the selected discovery run', async () => {
    const result = {
      task: {
        task_id: 'task retry/one',
        title: 'GitHub systems resources',
        task_type: 'keyword',
        source_url: null,
        status: 'reviewing',
        current_stage: 'reviewing_candidates',
        risk_level: 'info',
        created_at: '2026-07-17T00:00:00Z',
        updated_at: '2026-07-17T00:01:00Z',
      },
      run: {
        run_id: 'run_retry_002',
        task_id: 'task retry/one',
        status: 'succeeded',
        current_step: 'discovery_complete',
        retry_count: 1,
        started_at: '2026-07-17T00:00:00Z',
        finished_at: '2026-07-17T00:01:00Z',
        updated_at: '2026-07-17T00:01:00Z',
        run_type: 'discovery',
        adapter_outcomes: [],
        result_count: 0,
        error_summary: null,
        general_web_configured: false,
        retry_of_run_id: 'run retry/one',
        retry_source_id: 'github/public',
      },
      candidates: [],
      adapter_outcomes: [],
      general_web_configured: false,
      partial_failure: false,
      failures: [],
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(result), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(retryDiscoverySource('run retry/one', 'github/public')).resolves.toEqual(result)
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/runs/run%20retry%2Fone/steps/github%2Fpublic/retry',
      { method: 'POST' },
    )
  })

  it('loads task and run scoped candidates with an explicit scope', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(loadCandidates({
      taskId: 'task keyword/one',
      runId: 'run discovery/one',
      scope: 'history',
    })).resolves.toEqual([])
    expect(fetchMock).toHaveBeenCalledWith('/api/candidates?task=task+keyword%2Fone&run=run+discovery%2Fone&scope=history')
  })

  it('starts public acquisition with only the candidate identifier in the request URL', async () => {
    const result = {
      run: {
        run_id: 'run_001',
        task_id: 'task_001',
        status: 'succeeded',
        current_step: 'archived',
        retry_count: 0,
        started_at: '2026-07-11T00:00:00Z',
        finished_at: '2026-07-11T00:01:00Z',
        updated_at: '2026-07-11T00:01:00Z',
      },
      resource: {
        resource_id: 'res_001',
        title: '公开资料',
        resource_type: 'pdf',
        local_path: '/archive/public.pdf',
        sha256: 'a'.repeat(64),
        source_url: 'https://public.example.edu/resource.pdf',
        source_name: '公开来源',
        authorization_note: 'Public.',
        audit_ref: 'audit_001',
        provenance: [],
        dedupe: { similarity: 0, action: 'keep' },
        metadata: {},
        metadata_version: 1,
        acquired_at: '2026-07-11T00:01:00Z',
        exported: false,
        risk_level: 'safe',
      },
      archive_record: {
        archive_id: 'archive_001',
        resource_id: 'res_001',
        local_path: '/archive/public.pdf',
        file_size: 1024,
        sha256: 'a'.repeat(64),
        mime_type: 'application/pdf',
        acquisition_method: 'direct',
        integrity_status: 'pending',
        scan_status: 'pending',
        acquired_at: '2026-07-11T00:01:00Z',
      },
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(result), { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(publicDownloadCandidate('cand public/one')).resolves.toEqual(result)
    expect(fetchMock).toHaveBeenCalledWith('/api/candidates/cand%20public%2Fone/public-download', { method: 'POST' })
  })
})

describe('run cancellation API', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('posts to the encoded local run cancellation endpoint', async () => {
    const run = { run_id: 'run/queued', task_id: 'task_001', status: 'cancelled', current_step: 'cancelled', retry_count: 0, started_at: '2026-07-11T00:00:00Z', finished_at: '2026-07-11T00:01:00Z', updated_at: '2026-07-11T00:01:00Z' }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(run), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(cancelRun('run/queued')).resolves.toEqual(run)
    expect(fetchMock).toHaveBeenCalledWith('/api/runs/run%2Fqueued/cancel', { method: 'POST' })
  })

  it('loads persisted per-source steps for the selected run', async () => {
    const steps = [{
      step_id: 'step_001',
      run_id: 'run/source one',
      order_index: 10,
      name: 'search_github_public',
      status: 'retryable_failed',
      started_at: '2026-07-17T00:00:00Z',
      finished_at: '2026-07-17T00:00:01Z',
      duration_ms: 1000,
      error_code: 'CONNECTOR_FAILED',
      redacted_message: 'Source temporarily unavailable.',
      retryable: true,
      source_id: 'github_public',
      route_status: 'failed',
    }]
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(steps), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(loadRunSteps('run/source one')).resolves.toEqual(steps)
    expect(fetchMock).toHaveBeenCalledWith('/api/runs/run%2Fsource%20one/steps')
  })

  it('loads typed runs from the dedicated read endpoint', async () => {
    const runs = [{ run_id: 'run_001', task_id: 'task_001', status: 'queued', current_step: 'queued', retry_count: 0, started_at: '2026-07-11T00:00:00Z', finished_at: null, updated_at: '2026-07-11T00:00:00Z' }]
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(runs), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(loadRuns()).resolves.toEqual(runs)
    expect(fetchMock).toHaveBeenCalledWith('/api/runs')
  })

  it('preserves the server safety reason for a 409 conflict', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'run is not cancellable' }), { status: 409, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(cancelRun('run_001')).rejects.toMatchObject({ status: 409, message: 'run is not cancellable' })
  })
})

const metadataRevision = {
  revision_id: 'metadata_revision_res_os_001_v1',
  resource_id: 'res_os_001',
  version: 1,
  operation: 'seed',
  metadata: { language: 'zh', topic: 'operating systems' },
  previous_revision_id: null,
  actor: 'system',
  created_at: '2026-07-10T00:00:00Z',
}

describe('resource metadata history API', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loads versioned metadata history from the selected resource endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify([metadataRevision]), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(loadResourceMetadataRevisions('res os/one')).resolves.toEqual([metadataRevision])
    expect(fetchMock).toHaveBeenCalledWith('/api/resources/res%20os%2Fone/metadata-revisions')
  })

  it('sends explicit versions for metadata update and restore', async () => {
    const updatedResource = {
      resource_id: 'res_os_001',
      title: 'Operating systems notes',
      resource_type: 'pdf',
      local_path: '/archive/os.pdf',
      sha256: 'a'.repeat(64),
      source_url: 'https://example.edu/os.pdf',
      source_name: 'Example',
      authorization_note: 'Public source.',
      audit_ref: 'audit_001',
      provenance: [],
      dedupe: { group_id: null, similarity: 0.1, action: 'keep' },
      metadata: { language: 'zh', topic: 'operating systems' },
      metadata_version: 2,
      acquired_at: '2026-07-10T00:00:00Z',
      exported: false,
      risk_level: 'safe',
    }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(updatedResource), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(updatedResource), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await updateResourceMetadata('res_os_001', updatedResource.metadata, 1)
    await restoreResourceMetadataRevision('res_os_001', metadataRevision.revision_id, 2)

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/resources/res_os_001/metadata', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ metadata: updatedResource.metadata, expected_version: 1 }),
    })
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/resources/res_os_001/metadata-revisions/metadata_revision_res_os_001_v1/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expected_version: 2 }),
    })
  })
})

describe('retention settings API', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses preview before sending the exact local-prune confirmation', async () => {
    const settings = { audit_retention_days: 30, run_event_retention_days: 14 }
    const preview = {
      preview: true,
      audit_event_candidates: 2,
      run_event_candidates: 3,
      deleted_audit_events: 0,
      deleted_run_events: 0,
      protected_audit_reference_count: 12,
    }
    const confirmed = { ...preview, preview: false, deleted_audit_events: 2, deleted_run_events: 3 }
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(settings), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(settings), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(preview), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(confirmed), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(loadRetentionSettings()).resolves.toEqual(settings)
    await expect(updateRetentionSettings(30, 14)).resolves.toEqual(settings)
    await expect(previewRetentionPrune()).resolves.toEqual(preview)
    await expect(confirmRetentionPrune()).resolves.toEqual(confirmed)

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/settings/retention')
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/settings/retention', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    })
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/settings/retention/prune', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(fetchMock).toHaveBeenNthCalledWith(4, '/api/settings/retention/prune', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'PRUNE_LOCAL_LOGS' }),
    })
  })
})
