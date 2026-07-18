import type { AuditEvent } from './schemas'

export type V15AuditFilter = 'all' | 'risk' | 'manual' | 'failed' | 'archived' | 'export' | 'redacted'
export type V15AuditTone = 'success' | 'warning' | 'danger' | 'info'

export type V15AuditEventRow = {
  id: string
  time: string
  actorLabel: string
  action: string
  resource: string
  resultLabel: string
  duration: string
  redactionLabel: string
  tone: V15AuditTone
  detail: string
}

export type V15AuditChainStep = {
  label: string
  detail: string
  time: string
  tone: V15AuditTone
}

const auditActionLabels: Record<string, string> = {
  task_created: '创建任务',
  task_status_transitioned: '任务状态已更新',
  candidate_discovered: '发现候选',
  planned_candidate_discovery_completed: '候选发现计划完成',
  candidate_discovery_completed: '候选发现完成',
  public_candidate_discovery_completed: '公开候选发现完成',
  discovery_started: '开始发现候选',
  discovery_completed: '候选发现完成',
  discovery_partial_failure: '候选发现部分失败',
  discovery_failed: '候选发现失败',
  search_plan_started: '开始执行搜索计划',
  manual_search_relay_required: '需要人工搜索接力',
  search_step_found: '搜索步骤已命中',
  search_step_empty: '搜索步骤无结果',
  search_step_unconfigured: '搜索来源未配置',
  search_step_manual_required: '搜索步骤需要人工接力',
  search_step_platform_blocked: '搜索步骤受平台限制',
  search_step_failed: '搜索步骤失败',
  search_step_skipped: '搜索步骤已跳过',
  search_step_running: '搜索步骤执行中',
  search_step_cancelled: '搜索步骤已取消',
  adapter_discovery_completed: '来源适配器发现完成',
  adapter_discovery_failed: '来源适配器发现失败',
  authorization_required: '需要授权确认',
  manual_relay_confirmed: '人工接力已确认',
  manual_relay_file_imported: '人工接力文件已导入',
  manual_relay_import_ready_for_verification: '人工接力导入待校验',
  search_relay_source_attached: '人工搜索来源已接入',
  clone_started: '开始克隆公开仓库',
  public_resource_acquired: '公开资源获取完成',
  public_resource_acquisition_failed: '公开资源获取失败',
  integrity_verified: '完整性校验通过',
  archive_record_verified: '归档记录校验通过',
  manifest_preview_created: 'Manifest 预览已生成',
  manifest_validated: 'Manifest 校验完成',
  manifest_export_blocked: 'Manifest 导出已阻断',
  manifest_exported: 'Manifest 已导出',
  manifest_export_reconciled: 'Manifest 导出记录已对账',
  manifest_export_failed: 'Manifest 导出失败',
  resource_archived: '资源已归档',
  resource_metadata_updated: '资源元数据已更新',
  resource_metadata_restored: '资源元数据已恢复',
  candidate_decision_updated: '候选决策已更新',
  dedupe_keeper_selected: '去重保留项已选定',
  run_retry_requested: '运行重试已请求',
  run_cancelled: '运行已取消',
  adapter_health_checked: '适配器健康检查完成',
  account_metadata_upserted: '账号提示已保存',
  retention_settings_updated: '日志保留策略已更新',
  retention_logs_pruned: '过期日志已清理',
}

const auditDetailLabels: Record<string, string> = {
  task_status_transitioned: '任务状态已更新。',
  planned_candidate_discovery_completed: '资源搜索计划已完成，分来源结果已脱敏记录。',
  public_candidate_discovery_completed: '公开候选发现已完成，仅保留允许的元数据和公开直连结果。',
  manual_relay_confirmed: '人工接力已确认，凭据未保存。',
  search_relay_source_attached: '公开来源已接入计划中的人工搜索路线。',
  public_resource_acquired: '公开免登录资源已完成归档与校验。',
  public_resource_acquisition_failed: '公开资源获取未完成，未生成归档资源。',
  manual_relay_file_imported: '人工接力文件已导入归档并记录校验值。',
  manual_relay_import_ready_for_verification: '人工接力导入已持久化，等待归档校验。',
  archive_record_verified: '归档记录校验已完成。',
  run_retry_requested: '失败或部分失败的运行已进入重试队列。',
  run_cancelled: '待处理或等待中的运行已由用户取消。',
  resource_metadata_updated: '资源元数据已写入版本化本地历史。',
  resource_metadata_restored: '资源元数据已从版本化本地历史恢复。',
  candidate_decision_updated: '候选处理决定已更新。',
  dedupe_keeper_selected: '已选择去重保留项，未执行文件删除。',
  adapter_health_checked: '已根据本地连接器元数据刷新适配器健康状态。',
  account_metadata_upserted: '账号提示已更新，未保存敏感凭据。',
  retention_settings_updated: '本地日志保留策略已更新。',
  retention_logs_pruned: '已通过明确确认清理到期日志。',
  manifest_export_reconciled: '已完成 Manifest 文件与待处理操作回执的对账。',
  manifest_export_failed: 'Manifest 导出文件写入失败。',
}

const auditDetailTemplates: Record<string, string> = {
  'Public repository archived with license note.': '公开仓库已归档，并记录许可证说明。',
  'Source URL and provenance chain recorded.': '来源 URL 与来源链已记录。',
  'Human confirmation stored without secrets.': '人工授权确认已记录，未保存敏感信息。',
}

export function v15AuditActionLabel(action: string): string {
  return auditActionLabels[action] ?? action.replaceAll('_', ' ')
}

export function v15AuditDetailLabel(event: Pick<AuditEvent, 'action' | 'detail'>): string {
  const detail = event.detail.trim()
  if (/[一-鿿]/.test(detail)) return detail
  if (auditDetailTemplates[detail]) return auditDetailTemplates[detail]

  if (event.action === 'task_created') {
    const taskType = detail.match(/^Task created with type ([^.]+)\.$/i)?.[1]
    const taskTypeLabel = taskType === 'keyword'
      ? '关键词搜索'
      : taskType === 'known_path'
        ? '已知路径获取'
        : taskType === 'manual_link'
          ? '手动链接获取'
          : ''
    return taskTypeLabel ? `已创建${taskTypeLabel}任务。` : '任务已创建。'
  }

  if (event.action === 'manifest_export_blocked') {
    const validationId = detail.match(/validation ([^.]+)\./i)?.[1]
    return validationId ? `Manifest 导出被校验 ${validationId} 阻断。` : 'Manifest 导出已被校验阻断。'
  }
  if (event.action === 'manifest_exported') {
    const validationId = detail.match(/validation ([^.]+)\./i)?.[1]
    return validationId ? `Manifest 已在校验 ${validationId} 通过后导出。` : 'Manifest 已通过校验并导出。'
  }
  if (event.action === 'manifest_validated') {
    const status = detail.match(/status ([^.]+)\./i)?.[1]
    return status ? `Manifest 校验完成，状态：${status}。` : 'Manifest 校验已完成。'
  }

  return auditDetailLabels[event.action] ?? detail
}

export function v15AuditFilterCounts(events: AuditEvent[]) {
  return {
    all: events.length,
    risk: events.filter(isRiskEvent).length,
    manual: events.filter(isManualEvent).length,
    failed: events.filter((event) => event.result === 'failed' || event.result === 'blocked').length,
    archived: events.filter((event) => /归档|archive/i.test(event.action)).length,
    export: events.filter((event) => /导出|export|manifest/i.test(`${event.action} ${event.task_or_resource}`)).length,
    redacted: events.filter((event) => event.redacted).length,
  }
}

export function v15AuditEventRows(events: AuditEvent[], filter: V15AuditFilter): V15AuditEventRow[] {
  return events
    .filter((event) => matchesFilter(event, filter))
    .map((event) => ({
      id: event.event_id,
      time: new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      actorLabel: event.actor === 'system' ? '系统' : '用户',
      action: v15AuditActionLabel(event.action),
      resource: event.task_or_resource,
      resultLabel: resultLabel(event.result),
      duration: formatDuration(event.duration_ms),
      redactionLabel: event.redacted ? '已脱敏' : '未脱敏',
      tone: resultTone(event.result),
      detail: v15AuditDetailLabel(event),
    }))
}

export function v15AuditSelectedEvent(events: AuditEvent[], selectedId: string) {
  return events.find((event) => event.event_id === selectedId) ?? events[0] ?? null
}

export function v15AuditSignalChain(event: AuditEvent | null): V15AuditChainStep[] {
  const warning = event?.result === 'warning' || event?.result === 'blocked' || event?.result === 'failed'
  const manifestTone: V15AuditTone = event?.result === 'failed' || event?.result === 'blocked'
    ? 'danger'
    : warning
      ? 'warning'
      : 'success'
  return [
    { label: '来源', detail: '学习网站 / 公开链接', time: '21:02:11', tone: 'success' },
    { label: '候选', detail: event?.task_or_resource ?? '等待事件', time: '21:05:34', tone: 'success' },
    { label: '获取', detail: '系统获取完成', time: '21:07:21', tone: 'success' },
    { label: '归档', detail: '本地归档完成', time: '21:18:56', tone: 'success' },
    {
      label: 'Manifest',
      detail: event ? resultLabel(event.result) : '等待校验',
      time: event ? new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '等待',
      tone: manifestTone,
    },
  ]
}

function matchesFilter(event: AuditEvent, filter: V15AuditFilter) {
  if (filter === 'all') return true
  if (filter === 'risk') return isRiskEvent(event)
  if (filter === 'manual') return isManualEvent(event)
  if (filter === 'failed') return event.result === 'failed' || event.result === 'blocked'
  if (filter === 'archived') return /归档|archive/i.test(event.action)
  if (filter === 'export') return /导出|export|manifest/i.test(`${event.action} ${event.task_or_resource}`)
  return event.redacted
}

function isRiskEvent(event: AuditEvent) {
  return event.result === 'warning' || event.result === 'blocked' || event.result === 'failed'
}

function isManualEvent(event: AuditEvent) {
  return event.actor === 'user' || /人工|manual|relay/i.test(event.action)
}

function resultTone(result: AuditEvent['result']): V15AuditTone {
  if (result === 'ok') return 'success'
  if (result === 'warning') return 'warning'
  return 'danger'
}

function resultLabel(result: AuditEvent['result']) {
  if (result === 'ok') return '通过'
  if (result === 'warning') return '警告'
  if (result === 'blocked') return '阻断'
  return '失败'
}

function formatDuration(durationMs: number) {
  if (durationMs < 1000) return `${(durationMs / 1000).toFixed(1)}s`
  const seconds = durationMs / 1000
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds % 60)
  return `${minutes}m${rest}s`
}
