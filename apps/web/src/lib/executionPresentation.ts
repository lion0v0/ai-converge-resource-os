import { v15AuditActionLabel, v15AuditDetailLabel } from './audit'
import type { AuditEvent, Dashboard } from './schemas'

export type ExecutionLogTone = 'success' | 'warning' | 'danger'

export type ExecutionLogRow = {
  time: string
  task: string
  type: string
  detail: string
  status: string
  tone: ExecutionLogTone
  duration: string
}

export function buildExecutionLogs(
  dashboard: Dashboard,
  taskId: string | undefined,
  candidateId: string | undefined,
): ExecutionLogRow[] {
  const resourceIds = dashboard.resources
    .filter((resource) => resource.task_id === taskId || resource.candidate_id === candidateId)
    .map((resource) => resource.resource_id)
  const identifiers = new Set([taskId, candidateId, ...resourceIds].filter((value): value is string => Boolean(value)))
  return dashboard.audit_events
    .filter((event) => !identifiers.size || identifiers.has(event.task_or_resource))
    .sort((left, right) => right.timestamp.localeCompare(left.timestamp))
    .slice(0, 6)
    .map((event) => ({
      time: formatClock(event.timestamp),
      task: compactTaskName(event.task_or_resource),
      type: auditTypeLabel(event),
      detail: v15AuditDetailLabel(event),
      status: auditResultLabel(event.result),
      tone: auditTone(event.result),
      duration: `${Math.max(1, Math.round(event.duration_ms / 1000))}s`,
    }))
}

function auditTypeLabel(event: AuditEvent) {
  return compactTitle(v15AuditActionLabel(event.action))
}

function auditResultLabel(result: AuditEvent['result']) {
  if (result === 'ok') return '已完成'
  if (result === 'failed') return '失败'
  if (result === 'blocked') return '已阻断'
  return '需复核'
}

function auditTone(result: AuditEvent['result']): ExecutionLogTone {
  if (result === 'ok') return 'success'
  if (result === 'failed' || result === 'blocked') return 'danger'
  return 'warning'
}

function compactTaskName(value: string) {
  return value.replace(/^task_/, '').replace(/^res_/, '').replace(/^cand_/, '').slice(0, 18)
}

function compactTitle(value: string) {
  return value.length > 18 ? `${value.slice(0, 18)}...` : value
}

function formatClock(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '刚刚'
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}
