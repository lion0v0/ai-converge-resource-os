import { v15AuditActionLabel, v15AuditDetailLabel } from './audit'
import type { AuditEvent, ManifestPreview, Resource } from './schemas'

export type V15HandoffTone = 'success' | 'warning' | 'danger' | 'info'

export type V15HandoffQualityItem = {
  label: string
  value: string
  tone: V15HandoffTone
  detail: string
}

export type V15HandoffValidationIssue = {
  code: string
  resourceId: string | null
  title: string
  message: string
  tone: V15HandoffTone
}

export type ManifestPreviewRequestState = {
  selectionFingerprint: string
  generation: number
}

export type V15HandoffScopeMode = 'all' | 'selected'

export type V15HandoffHistoryRow = {
  id: string
  time: string
  level: string
  event: string
  detail: string
  tone: V15HandoffTone
}

export function v15HandoffValidationHistory(events: AuditEvent[]): V15HandoffHistoryRow[] {
  return events
    .filter((event) => event.action.includes('manifest') || event.action.includes('validation'))
    .map((event) => ({
      id: event.event_id,
      time: formatClock(event.timestamp),
      level: event.result === 'ok' ? '通过' : event.result === 'blocked' ? '阻断' : '注意',
      event: v15AuditActionLabel(event.action),
      detail: v15AuditDetailLabel(event),
      tone: event.result === 'ok' ? 'success' : event.result === 'blocked' ? 'danger' : 'warning',
    }))
}

export function v15HandoffAuditTrail(events: AuditEvent[]): V15HandoffHistoryRow[] {
  return events.map((event) => ({
    id: event.event_id,
    time: formatClock(event.timestamp),
    level: event.result === 'ok' ? '通过' : event.result === 'failed' ? '失败' : '注意',
    event: v15AuditActionLabel(event.action),
    detail: v15AuditDetailLabel(event),
    tone: event.result === 'ok' ? 'success' : event.result === 'failed' ? 'danger' : 'warning',
  }))
}

export function v15HandoffScopedResources(
  resources: Resource[],
  selectedResourceId: string | null,
  mode: V15HandoffScopeMode,
): Resource[] {
  if (mode === 'all') return resources
  return resources.filter((resource) => resource.resource_id === selectedResourceId)
}

export function v15HandoffQualityRail(
  resources: Resource[],
  preview: ManifestPreview | null = null,
): V15HandoffQualityItem[] {
  if (preview) return serverPreviewQualityRail(preview)

  const total = resources.length
  const pathReady = resources.filter((resource) => Boolean(resource.local_path)).length
  const hashReady = resources.filter((resource) => isValidSha256(resource.sha256)).length
  const sourceReady = resources.filter((resource) => isHttpSource(resource.source_url)).length
  const authReady = resources.filter((resource) => Boolean(resource.authorization_note.trim())).length
  const auditReady = resources.filter((resource) => Boolean(resource.audit_ref.trim())).length
  const cleanReady = resources.filter((resource) => !hasSecretLikeKey(resource.metadata)).length

  return [
    { label: '路径', value: `${pathReady} 通过`, tone: toneForCount(pathReady, total), detail: '本地归档路径可交接' },
    { label: '哈希', value: `${hashReady} 匹配`, tone: toneForCount(hashReady, total), detail: 'SHA-256 格式完整' },
    { label: '来源', value: `${sourceReady} 已验证`, tone: toneForCount(sourceReady, total), detail: '来源 URL 可追溯' },
    { label: '授权说明', value: `${authReady} 完整`, tone: toneForCount(authReady, total), detail: '授权范围已记录' },
    { label: '审计引用', value: `${auditReady} 已记录`, tone: toneForCount(auditReady, total), detail: '审计链路可回放' },
    { label: '无敏感信息', value: `${cleanReady} 通过`, tone: toneForCount(cleanReady, total), detail: '未发现凭据字段' },
    { label: 'Manifest 格式', value: 'v1.2.0 通过', tone: 'success', detail: '结构可被学习系统读取' },
  ]
}

export function v15HandoffPreviewIssues(
  preview: ManifestPreview,
  resources: Resource[],
): V15HandoffValidationIssue[] {
  const resourceTitles = new Map(resources.map((resource) => [resource.resource_id, resource.title]))
  return [...preview.validation.errors, ...preview.validation.warnings].map((issue) => ({
    code: issue.code,
    resourceId: issue.resource_id ?? null,
    title: issue.resource_id ? resourceTitles.get(issue.resource_id) ?? issue.resource_id : 'Manifest',
    message: issue.message,
    tone: issue.severity === 'blocked' ? 'danger' : 'warning',
  }))
}

export function v15HandoffValidationIssues(resources: Resource[]): V15HandoffValidationIssue[] {
  return resources.flatMap((resource) => {
    const issues: V15HandoffValidationIssue[] = []
    if (!resource.authorization_note.trim()) {
      issues.push({
        code: 'missing_authorization',
        resourceId: resource.resource_id,
        title: resource.title,
        message: '缺少授权说明，需要补充来源可用范围。',
        tone: 'warning',
      })
    }
    if (resource.dedupe.action !== 'keep' || resource.dedupe.similarity >= 0.82) {
      issues.push({
        code: 'duplicate_review',
        resourceId: resource.resource_id,
        title: resource.title,
        message: `疑似重复，相似度 ${(resource.dedupe.similarity * 100).toFixed(1)}%。`,
        tone: 'warning',
      })
    }
    if (!isValidSha256(resource.sha256)) {
      issues.push({
        code: 'invalid_hash',
        resourceId: resource.resource_id,
        title: resource.title,
        message: '归档哈希格式异常，导出前需要重新校验。',
        tone: 'danger',
      })
    }
    if (resource.risk_level === 'blocker') {
      issues.push({
        code: 'risk_blocker',
        resourceId: resource.resource_id,
        title: resource.title,
        message: '风险状态为阻断，不能进入交接导出。',
        tone: 'danger',
      })
    }
    return issues
  })
}

export function v15PreviewAllowsExport(preview: Pick<ManifestPreview, 'validation'> | null): boolean {
  return preview !== null && preview.validation.status !== 'blocked'
}

export function previewResponseMatchesCurrentRequest(
  request: ManifestPreviewRequestState,
  current: ManifestPreviewRequestState,
): boolean {
  return request.selectionFingerprint === current.selectionFingerprint
    && request.generation === current.generation
}

function toneForCount(value: number, total: number): V15HandoffTone {
  if (total === 0) return 'info'
  if (value === total) return 'success'
  if (value === 0) return 'danger'
  return 'warning'
}

function serverPreviewQualityRail(preview: ManifestPreview): V15HandoffQualityItem[] {
  const validation = preview.validation
  const statusTone: V15HandoffTone = validation.status === 'blocked'
    ? 'danger'
    : validation.status === 'warning'
      ? 'warning'
      : 'success'
  const statusLabel = validation.status === 'blocked'
    ? '已阻断'
    : validation.status === 'warning'
      ? '需复核'
      : '已通过'
  const errorCount = validation.errors.length
  const warningCount = validation.warnings.length

  return [
    { label: '服务器预览', value: statusLabel, tone: statusTone, detail: '导出门禁以本次服务器校验为准' },
    { label: '选择范围', value: `${validation.resource_ids.length} 项`, tone: 'info', detail: '已绑定到当前 Manifest 快照' },
    { label: '阻断项', value: `${errorCount} 项`, tone: errorCount ? 'danger' : 'success', detail: errorCount ? '阻断问题必须先处理' : '未发现阻断问题' },
    { label: '警告项', value: `${warningCount} 项`, tone: warningCount ? 'warning' : 'success', detail: warningCount ? '导出前建议人工复核' : '未发现警告' },
    { label: 'Manifest 格式', value: preview.manifest.manifest_version, tone: 'success', detail: '服务器已生成可交接结构' },
    { label: '无敏感信息', value: preview.manifest.no_secrets ? '通过' : '异常', tone: preview.manifest.no_secrets ? 'success' : 'danger', detail: '以服务器 Manifest 校验结果为准' },
    { label: '快照绑定', value: '已绑定', tone: 'success', detail: '导出将校验预览摘要与资源状态' },
  ]
}

function isValidSha256(value: string) {
  return /^[a-f0-9]{64}$/i.test(value)
}

function isHttpSource(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function hasSecretLikeKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some((item) => hasSecretLikeKey(item))
  if (!value || typeof value !== 'object') return false
  return Object.entries(value as Record<string, unknown>).some(([key, child]) => (
    /password|token|cookie|secret|session|api[_-]?key|2fa|two[_-]?factor/i.test(key)
    || hasSecretLikeKey(child)
  ))
}

function formatClock(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '刚刚'
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}
