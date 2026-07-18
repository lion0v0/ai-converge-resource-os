import { describe, expect, it } from 'vitest'
import {
  v15SourceCapabilityMatrix,
  v15SourceHealthRail,
  v15SourceRunRows,
  v15SourceSelectedAdapter,
} from './sourceMap'
import type { AuditEvent, SourceAdapter } from './schemas'

function adapter(overrides: Partial<SourceAdapter>): SourceAdapter {
  return {
    adapter_id: 'web',
    label: 'Web',
    category: 'Web',
    status: 'ready',
    capabilities: {
      search: true,
      metadata: true,
      acquire: true,
      manual_relay: true,
      dedupe: false,
      archive: false,
    },
    boundary_rules: ['no credentials', 'authorized or public resources only'],
    last_run_at: '2026-07-07T01:18:00Z',
    ...overrides,
  }
}

function event(overrides: Partial<AuditEvent>): AuditEvent {
  return {
    event_id: 'audit_001',
    timestamp: '2026-07-07T01:18:00Z',
    actor: 'system',
    action: 'Connector health check',
    task_or_resource: 'web',
    result: 'ok',
    duration_ms: 2310,
    redacted: true,
    detail: 'Completed source adapter check.',
    ...overrides,
  }
}

describe('V15 source map view model', () => {
  it('derives connector health rail from adapters and resource state', () => {
    const rail = v15SourceHealthRail(
      [
        adapter({ adapter_id: 'web', status: 'ready' }),
        adapter({ adapter_id: 'github', label: 'GitHub', category: 'Code', status: 'ready' }),
        adapter({ adapter_id: 'cloud', label: 'Cloud Drive', status: 'needs_human' }),
      ],
      { candidateCount: 8, resourceCount: 12, pendingExportCount: 4 },
    )

    expect(rail.map((item) => [item.label, item.value, item.tone, item.detail])).toEqual([
      ['连接器健康', '2/3 正常', 'warning', '1 需要人工接力'],
      ['候选队列', '8 待审', 'info', '来自授权或公开来源'],
      ['本地归档', '12 项', 'success', '4 项等待 Manifest'],
      ['安全边界', '无凭据', 'success', '凭据不入库'],
    ])
  })

  it('normalizes capability matrix and selected adapter fallback', () => {
    const adapters = [
      adapter({ adapter_id: 'web', label: 'Web' }),
      adapter({
        adapter_id: 'github',
        label: 'GitHub',
        capabilities: { search: true, metadata: true, acquire: true, manual_relay: false },
      }),
    ]

    expect(v15SourceSelectedAdapter(adapters, 'missing')?.adapter_id).toBe('web')
    expect(v15SourceSelectedAdapter(adapters, 'github')?.label).toBe('GitHub')
    expect(v15SourceCapabilityMatrix(adapters[1]).map((item) => [item.key, item.available])).toEqual([
      ['search', true],
      ['metadata', true],
      ['acquire', true],
      ['manual_relay', false],
      ['dedupe', false],
      ['archive', false],
    ])
  })

  it('maps audit events into a compact run ledger with semantic tones', () => {
    const rows = v15SourceRunRows([
      event({ event_id: 'ok', result: 'ok', duration_ms: 2310 }),
      event({ event_id: 'warn', result: 'warning', duration_ms: 0 }),
      event({ event_id: 'blocked', result: 'blocked', duration_ms: 150 }),
      event({ event_id: 'failed', result: 'failed', duration_ms: 5620 }),
    ])

    expect(rows.map((row) => [row.id, row.tone, row.result, row.duration])).toEqual([
      ['ok', 'success', '成功', '2.31s'],
      ['warn', 'warning', '注意', '-'],
      ['blocked', 'danger', '阻断', '0.15s'],
      ['failed', 'danger', '失败', '5.62s'],
    ])
  })
})
