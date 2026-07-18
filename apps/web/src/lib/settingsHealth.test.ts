import { describe, expect, it } from 'vitest'
import {
  deriveV15SettingsHealth,
  v15SettingsAuditRows,
  v15SettingsMatrixGroups,
} from './settingsHealth'
import { filterV15SettingsAuditRows } from './settingsHealth'
import type { AuditEvent, Dashboard, Task } from './schemas'

function task(overrides: Partial<Task> = {}): Task {
  return {
    task_id: 'task_001',
    title: '408 真题解析',
    task_type: 'keyword',
    source_url: null,
    status: 'waiting_human',
    current_stage: 'Playwright manual relay',
    risk_level: 'warning',
    created_at: '2026-07-08T08:00:00+08:00',
    updated_at: '2026-07-08T10:38:00+08:00',
    ...overrides,
  }
}

function auditEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    event_id: 'audit_001',
    timestamp: '2026-07-08T10:42:11+08:00',
    actor: 'system',
    action: '人工接力需要处理',
    task_or_resource: 'example.com/article/123',
    result: 'warning',
    duration_ms: 214,
    redacted: true,
    detail: 'Manual relay event was stored with redacted metadata only.',
    ...overrides,
  }
}

function dashboard(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    tasks: [task()],
    candidates: [
      {
        candidate_id: 'cand_001',
        task_id: 'task_001',
        title: '计算机网络知识图谱',
        source_name: 'GitHub',
        source_url: 'https://github.com/example/network-map',
        resource_type: 'repo',
        trust_score: 86,
        authorization_status: 'authorized',
        duplicate_risk: 'safe',
        risk_level: 'safe',
        acquisition_method: 'direct',
        decision: 'pending',
        updated_at: '2026-07-08T10:39:00+08:00',
      },
    ],
    resources: [
      {
        resource_id: 'res_001',
        title: '操作系统讲义',
        resource_type: 'pdf',
        local_path: 'D:/AI_Resource_Library/os.pdf',
        sha256: 'a'.repeat(64),
        source_url: 'https://example.com/os.pdf',
        source_name: 'Public course notes',
        authorization_note: 'public resource',
        audit_ref: 'audit_001',
        provenance: [],
        dedupe: { similarity: 0.12, action: 'keep' },
        metadata: {},
        metadata_version: 1,
        acquired_at: '2026-07-08T09:00:00+08:00',
        exported: false,
        risk_level: 'safe',
      },
    ],
    dedupe_groups: [],
    audit_events: [auditEvent()],
    source_adapters: [
      {
        adapter_id: 'playwright',
        label: 'Playwright',
        category: 'browser',
        status: 'ready',
        capabilities: { browser: true },
        boundary_rules: ['public or authorized resources only'],
        last_run_at: '2026-07-08T10:41:00+08:00',
      },
      {
        adapter_id: 'zotero',
        label: 'Zotero',
        category: 'papers',
        status: 'needs_human',
        capabilities: { export: true },
        boundary_rules: ['manual relay for private account access'],
        last_run_at: null,
      },
    ],
    account_metadata: [],
    focused_discovery: null,
    discovery_scope: {
      adapters: [
        { adapter_id: 'github_public', display_name: 'GitHub' },
        { adapter_id: 'arxiv_public', display_name: 'arXiv' },
      ],
      general_web_configured: false,
    },
    ...overrides,
  }
}

describe('V15 settings health view model', () => {
  it('derives local API, queue, storage, and manifest health from dashboard state', () => {
    const health = deriveV15SettingsHealth(dashboard(), 'api')

    expect(health.api).toMatchObject({ label: '本地 API', state: '运行中', tone: 'success' })
    expect(health.queue).toMatchObject({
      label: '任务队列',
      state: '待处理',
      tone: 'warning',
      queued: 2,
      activeWorkers: 1,
      workerCapacity: 4,
    })
    expect(health.manifest).toMatchObject({ state: '待导出 1', tone: 'warning' })
    expect(health.storage.usedPercent).toBeGreaterThan(80)
    expect(health.storage.availableLabel).toMatch(/GB$/)
    expect(health.topRail.map((item) => [item.label, item.state, item.tone])).toEqual([
      ['本地 API', '运行中', 'success'],
      ['SQLite WAL', '健康', 'success'],
      ['归档目录', '就绪', 'success'],
      ['Playwright', '就绪', 'success'],
      ['任务队列', '待处理', 'warning'],
      ['Manifest', '待导出 1', 'warning'],
    ])
  })

  it('marks an unavailable API without claiming live local health', () => {
    const health = deriveV15SettingsHealth(dashboard({ tasks: [], candidates: [], resources: [] }), 'unavailable')

    expect(health.api).toMatchObject({ state: '不可用', tone: 'danger' })
    expect(health.queue).toMatchObject({ state: '空闲', tone: 'success', queued: 0 })
    expect(health.manifest).toMatchObject({ state: '就绪', tone: 'success' })
    expect(health.recentAudit.title).toBe('人工接力需要处理')
  })

  it('builds grouped settings rows and compact redacted audit rows', () => {
    const health = deriveV15SettingsHealth(dashboard(), 'api')
    const groups = v15SettingsMatrixGroups(health, 'calm-graphite')
    const auditRows = v15SettingsAuditRows(dashboard().audit_events)

    expect(groups.map((group) => group.title)).toEqual([
      '本地路径',
      '浏览器执行',
      '隐私与日志',
      'Manifest 输出',
      '背景与动效',
      '系统维护',
    ])
    expect(groups.find((group) => group.title === '背景与动效')?.rows[0]).toMatchObject({
      label: '背景模式',
      value: '沉静石墨',
      status: '已启用',
      tone: 'success',
    })
    expect(auditRows[0]).toMatchObject({
      level: '警告',
      component: '候选审查',
      event: '人工接力需要处理',
      redacted: true,
      tone: 'warning',
    })
  })
})

describe('V15 settings audit filtering', () => {
  const rows = [
    { id: '1', time: '09:00', level: '信息' as const, component: '归档', event: 'archive_completed', detail: 'res_1', duration: '1s', status: '成功', tone: 'success' as const, redacted: true },
    { id: '2', time: '09:01', level: '警告' as const, component: '候选审查', event: 'manual_relay_waiting', detail: 'task_1', duration: '-', status: '待处理', tone: 'warning' as const, redacted: true },
    { id: '3', time: '09:02', level: '错误' as const, component: '获取', event: 'fetch_failed', detail: 'task_2', duration: '2s', status: '失败', tone: 'danger' as const, redacted: true },
    { id: '4', time: '09:03', level: '信息' as const, component: '候选审查', event: 'candidate_reviewed', detail: 'cand_1', duration: '-', status: '成功', tone: 'info' as const, redacted: true },
  ]

  it('keeps tab and component filters consistent with rendered rows', () => {
    expect(filterV15SettingsAuditRows(rows, 'warning', '全部组件')).toEqual([rows[1]])
    expect(filterV15SettingsAuditRows(rows, 'relay', '全部组件')).toEqual([rows[1]])
    expect(filterV15SettingsAuditRows(rows, 'execution', '归档')).toEqual([rows[0]])
    expect(filterV15SettingsAuditRows(rows, 'error', '归档')).toEqual([])
  })
})
