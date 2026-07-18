import { describe, expect, it } from 'vitest'
import {
  v15AuditActionLabel,
  v15AuditDetailLabel,
  v15AuditEventRows,
  v15AuditFilterCounts,
  v15AuditSelectedEvent,
  v15AuditSignalChain,
} from './audit'
import type { AuditEvent } from './schemas'

function event(overrides: Partial<AuditEvent>): AuditEvent {
  return {
    event_id: 'audit_001',
    timestamp: '2026-07-07T13:08:14Z',
    actor: 'system',
    action: '扫描候选',
    task_or_resource: '408 真题解析',
    result: 'ok',
    duration_ms: 800,
    redacted: true,
    detail: 'Candidate scanned with redacted metadata.',
    ...overrides,
  }
}

describe('V15 audit view model', () => {
  it('presents server audit action codes as user-facing Chinese labels', () => {
    expect(v15AuditActionLabel('task_created')).toBe('创建任务')
    expect(v15AuditActionLabel('planned_candidate_discovery_completed')).toBe('候选发现计划完成')
    expect(v15AuditActionLabel('custom_action')).toBe('custom action')
  })

  it.each([
    ['task_status_transitioned', '任务状态已更新'],
    ['public_candidate_discovery_completed', '公开候选发现完成'],
    ['search_step_manual_required', '搜索步骤需要人工接力'],
    ['adapter_discovery_failed', '来源适配器发现失败'],
    ['public_resource_acquired', '公开资源获取完成'],
    ['manual_relay_file_imported', '人工接力文件已导入'],
    ['manifest_export_blocked', 'Manifest 导出已阻断'],
    ['manifest_export_reconciled', 'Manifest 导出记录已对账'],
    ['resource_metadata_restored', '资源元数据已恢复'],
    ['retention_logs_pruned', '过期日志已清理'],
  ])('maps known backend action %s', (action, expected) => {
    expect(v15AuditActionLabel(action)).toBe(expected)
  })

  it('translates known backend detail templates without changing stored evidence', () => {
    expect(v15AuditDetailLabel({ action: 'task_created', detail: 'Task created with type keyword.' })).toBe('已创建关键词搜索任务。')
    expect(v15AuditDetailLabel({ action: 'planned_candidate_discovery_completed', detail: 'Planned resource discovery completed with redacted per-source outcomes.' })).toBe('资源搜索计划已完成，分来源结果已脱敏记录。')
    expect(v15AuditDetailLabel({ action: '归档仓库', detail: 'Public repository archived with license note.' })).toBe('公开仓库已归档，并记录许可证说明。')
    expect(v15AuditDetailLabel({ action: '记录来源', detail: 'Source URL and provenance chain recorded.' })).toBe('来源 URL 与来源链已记录。')
    expect(v15AuditDetailLabel({ action: '确认授权说明', detail: 'Human confirmation stored without secrets.' })).toBe('人工授权确认已记录，未保存敏感信息。')
    expect(v15AuditDetailLabel({ action: 'custom_action', detail: 'Raw upstream detail.' })).toBe('Raw upstream detail.')
    expect(v15AuditDetailLabel({ action: 'task_created', detail: '任务已创建。' })).toBe('任务已创建。')
  })

  it('counts risk, manual relay, failed, archive, export, and redacted events', () => {
    const counts = v15AuditFilterCounts([
      event({ event_id: 'ok', result: 'ok', action: '归档去重' }),
      event({ event_id: 'manual', result: 'warning', action: '人工接力确认', actor: 'user' }),
      event({ event_id: 'manifest', result: 'warning', action: 'Manifest 校验' }),
      event({ event_id: 'failed', result: 'failed', action: '失败重试', redacted: false }),
      event({ event_id: 'export', result: 'ok', action: '导出 Manifest' }),
    ])

    expect(counts).toEqual({
      all: 5,
      risk: 3,
      manual: 1,
      failed: 1,
      archived: 1,
      export: 2,
      redacted: 4,
    })
  })

  it('filters and maps rows with semantic tones and redaction labels', () => {
    const rows = v15AuditEventRows([
      event({ event_id: 'ok', result: 'ok', action: '扫描候选' }),
      event({ event_id: 'warn', result: 'warning', action: 'Manifest 校验', redacted: false }),
      event({ event_id: 'failed', result: 'failed', action: '外部链接失败' }),
    ], 'risk')

    expect(rows.map((row) => [row.id, row.tone, row.resultLabel, row.redactionLabel])).toEqual([
      ['warn', 'warning', '警告', '未脱敏'],
      ['failed', 'danger', '失败', '已脱敏'],
    ])
  })

  it('selects the requested event and builds a manifest audit signal chain', () => {
    const events = [
      event({ event_id: 'source', action: '来源记录', result: 'ok' }),
      event({ event_id: 'manifest', action: 'Manifest 校验', result: 'warning', task_or_resource: '论文合集' }),
    ]

    const selected = v15AuditSelectedEvent(events, 'manifest')
    const chain = v15AuditSignalChain(selected)

    expect(selected?.event_id).toBe('manifest')
    expect(chain.map((step) => [step.label, step.tone])).toEqual([
      ['来源', 'success'],
      ['候选', 'success'],
      ['获取', 'success'],
      ['归档', 'success'],
      ['Manifest', 'warning'],
    ])
  })
})
