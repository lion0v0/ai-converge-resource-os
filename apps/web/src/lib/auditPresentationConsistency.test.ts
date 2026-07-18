import { describe, expect, it } from 'vitest'
import { mockDashboard } from './mockData'
import { v15AccountAuditRows } from './accountMetadata'
import { buildExecutionLogs } from './executionPresentation'
import { v15HandoffAuditTrail } from './handoff'
import { deriveV15SettingsHealth, v15SettingsAuditRows } from './settingsHealth'
import { v15SourceRunRows } from './sourceMap'
import type { AuditEvent } from './schemas'

const serverEvent: AuditEvent = {
  event_id: 'audit_server_action',
  timestamp: '2026-07-16T08:00:00Z',
  actor: 'system',
  action: 'task_created',
  task_or_resource: 'task_test',
  result: 'ok',
  duration_ms: 120,
  redacted: true,
  detail: 'Task created with type keyword.',
}

describe('audit presentation consistency', () => {
  it('uses the same user-facing action label across operational ledgers', () => {
    expect(v15AccountAuditRows([serverEvent])[0].action).toBe('创建任务')
    expect(v15SettingsAuditRows([serverEvent])[0].event).toBe('创建任务')
    expect(v15SourceRunRows([serverEvent])[0].event).toBe('创建任务')
    expect(v15SourceRunRows([serverEvent])[0].detail).toBe('已创建关键词搜索任务。')
    expect(v15HandoffAuditTrail([serverEvent])[0].event).toBe('创建任务')
    expect(v15HandoffAuditTrail([serverEvent])[0].detail).toBe('已创建关键词搜索任务。')
    expect(buildExecutionLogs({ ...mockDashboard, audit_events: [serverEvent] }, 'task_test', undefined)[0].type).toBe('创建任务')
    expect(buildExecutionLogs({ ...mockDashboard, audit_events: [serverEvent] }, 'task_test', undefined)[0].detail).toBe('已创建关键词搜索任务。')
    expect(deriveV15SettingsHealth({ ...mockDashboard, audit_events: [serverEvent] }, 'api').recentAudit.title).toBe('创建任务')
  })
})
