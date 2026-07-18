import { v15AuditActionLabel, v15AuditDetailLabel } from './audit'
import type { AuditEvent, SourceAdapter } from './schemas'

export type V15SourceTone = 'success' | 'warning' | 'danger' | 'info'

export type V15SourceHealthItem = {
  label: string
  value: string
  tone: V15SourceTone
  detail: string
}

export type V15SourceCapabilityItem = {
  key: string
  label: string
  available: boolean
}

export type V15SourceRunRow = {
  id: string
  time: string
  component: string
  event: string
  detail: string
  rate: string
  duration: string
  result: string
  tone: V15SourceTone
}

const capabilityLabels: Record<string, string> = {
  search: '搜索',
  metadata: '元数据',
  acquire: '获取',
  manual_relay: '人工接力',
  dedupe: '去重',
  archive: '归档',
}

const capabilityOrder = ['search', 'metadata', 'acquire', 'manual_relay', 'dedupe', 'archive']

export function v15SourceHealthRail(
  adapters: SourceAdapter[],
  counts: { candidateCount: number; resourceCount: number; pendingExportCount: number },
): V15SourceHealthItem[] {
  const ready = adapters.filter((adapter) => adapter.status === 'ready').length
  const needsHuman = adapters.filter((adapter) => adapter.status === 'needs_human').length
  const blocked = adapters.filter((adapter) => adapter.status === 'blocked' || adapter.status === 'disabled').length
  const connectorTone: V15SourceTone = blocked ? 'danger' : needsHuman ? 'warning' : 'success'
  const connectorDetail = blocked
    ? `${blocked} 个已阻断`
    : needsHuman
      ? `${needsHuman} 需要人工接力`
      : '全部可检索'

  return [
    {
      label: '连接器健康',
      value: `${ready}/${adapters.length} 正常`,
      tone: connectorTone,
      detail: connectorDetail,
    },
    {
      label: '候选队列',
      value: `${counts.candidateCount} 待审`,
      tone: counts.candidateCount ? 'info' : 'success',
      detail: '来自授权或公开来源',
    },
    {
      label: '本地归档',
      value: `${counts.resourceCount} 项`,
      tone: 'success',
      detail: `${counts.pendingExportCount} 项等待 Manifest`,
    },
    {
      label: '安全边界',
      value: '无凭据',
      tone: 'success',
      detail: '凭据不入库',
    },
  ]
}

export function v15SourceSelectedAdapter(adapters: SourceAdapter[], selectedId: string) {
  return adapters.find((adapter) => adapter.adapter_id === selectedId) ?? adapters[0] ?? null
}

export function v15SourceCapabilityMatrix(adapter: SourceAdapter): V15SourceCapabilityItem[] {
  return capabilityOrder.map((key) => ({
    key,
    label: capabilityLabels[key],
    available: Boolean(adapter.capabilities[key]),
  }))
}

export function v15SourceRunRows(events: AuditEvent[]): V15SourceRunRow[] {
  return events.slice(0, 6).map((event) => ({
    id: event.event_id,
    time: new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    component: event.task_or_resource,
    event: v15AuditActionLabel(event.action),
    detail: v15AuditDetailLabel(event),
    rate: inferRate(event),
    duration: formatDuration(event.duration_ms),
    result: resultLabel(event.result),
    tone: resultTone(event.result),
  }))
}

function resultTone(result: AuditEvent['result']): V15SourceTone {
  if (result === 'ok') return 'success'
  if (result === 'warning') return 'warning'
  return 'danger'
}

function resultLabel(result: AuditEvent['result']) {
  if (result === 'ok') return '成功'
  if (result === 'warning') return '注意'
  if (result === 'blocked') return '阻断'
  return '失败'
}

function formatDuration(durationMs: number) {
  if (!durationMs) return '-'
  return `${(durationMs / 1000).toFixed(2)}s`
}

function inferRate(event: AuditEvent) {
  if (/GitHub/i.test(event.task_or_resource)) return '78/s'
  if (/arXiv/i.test(event.task_or_resource)) return '60/s'
  if (/web|网页|public/i.test(event.task_or_resource)) return '124/s'
  if (/NAS|archive|归档/i.test(event.task_or_resource)) return '45/s'
  return '-'
}
