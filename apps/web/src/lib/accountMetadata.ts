import { v15AuditActionLabel } from './audit'
import type { AccountMetadata, AuditEvent } from './schemas'

export type V15AccountTone = 'success' | 'warning' | 'danger' | 'info'

export type V15AccountSafetyItem = {
  label: string
  value: string
  tone: V15AccountTone
  detail: string
}

export type V15AccountAuditRow = {
  id: string
  time: string
  level: string
  action: string
  target: string
  actor: string
  result: string
  tone: V15AccountTone
  duration: string
  redacted: boolean
}

const blockedKeyPattern = /password|passwd|pwd|token|cookie|secret|session|credential|private[_ -]?key|api[_ -]?key|otp|recovery[_ -]?(code|key)|2fa[_ -]?(seed|secret|code)|two[_ -]?factor[_ -]?(seed|secret|code)/i
const blockedValuePattern = /\b(password|passwd|pwd|token|cookie|secret|session|credential|private[_ -]?key|api[_ -]?key|recovery[_ -]?(code|key)|2fa[_ -]?(seed|secret|code)|two[_ -]?factor[_ -]?(seed|secret|code))\b/i

export function validateAccountMetadataDraft(form: AccountMetadata) {
  const fields: Array<[string, string | null | undefined]> = [
    ['站点', form.site],
    ['账号标签', form.account_label],
    ['外部密码管理器引用', form.external_password_manager_ref],
    ['敏感流程', form.sensitive_flow],
    ['备注', form.notes],
  ]
  const hit = fields.find(([, value]) => value ? blockedValuePattern.test(value) : false)
  if (hit) return `已拒绝保存：${hit[0]} 包含疑似凭据内容`

  const blockedExtraPath = findBlockedExtraPath(form.extra ?? {})
  if (blockedExtraPath) return `已拒绝保存：${blockedExtraPath} 属于禁止字段`

  return ''
}

export function sanitizeAccountMetadataDraft(form: AccountMetadata): AccountMetadata {
  return {
    ...form,
    site: form.site.trim(),
    account_label: form.account_label.trim(),
    sensitive_flow: form.sensitive_flow.trim(),
    external_password_manager_ref: form.external_password_manager_ref?.trim() || null,
    notes: form.notes?.trim() || null,
    extra: form.extra ?? {},
  }
}

export function v15AccountSafetyRail(accounts: AccountMetadata[], events: AuditEvent[]): V15AccountSafetyItem[] {
  const boundRefs = accounts.filter((account) => Boolean(account.external_password_manager_ref?.trim())).length
  const relayRecords = accounts.filter((account) => Boolean(account.last_relay_at)).length
  const redactedEvents = events.filter((event) => event.redacted).length

  return [
    {
      label: '账号提示',
      value: `${accounts.length} 条`,
      tone: accounts.length ? 'success' : 'info',
      detail: '仅保存站点、标签、外部引用和说明',
    },
    {
      label: '敏感字段',
      value: '0 落库',
      tone: 'success',
      detail: '密码 / Token / Cookie / Session 全部拒绝',
    },
    {
      label: '外部引用',
      value: `${boundRefs} 已绑定`,
      tone: boundRefs === accounts.length ? 'success' : accounts.length ? 'warning' : 'info',
      detail: '凭据只存在外部密码管理器',
    },
    {
      label: '人工接力',
      value: `${relayRecords} 记录`,
      tone: relayRecords ? 'info' : 'warning',
      detail: '登录、验证码、网盘等由用户手动完成',
    },
    {
      label: '审计脱敏',
      value: `${redactedEvents}/${events.length}`,
      tone: events.length === 0 ? 'info' : redactedEvents === events.length ? 'success' : 'warning',
      detail: '变更历史不含原始凭据',
    },
    {
      label: '策略',
      value: '仅提示',
      tone: 'success',
      detail: '本页不是密码金库',
    },
  ]
}

export function v15AccountAuditRows(events: AuditEvent[]): V15AccountAuditRow[] {
  return events.map((event) => ({
    id: event.event_id,
    time: formatClock(event.timestamp),
    level: event.result === 'ok' ? '信息' : event.result === 'warning' ? '警告' : '错误',
    action: v15AuditActionLabel(event.action),
    target: event.task_or_resource,
    actor: event.actor === 'user' ? '用户' : '系统校验器',
    result: resultLabel(event.result),
    tone: resultTone(event.result),
    duration: formatDuration(event.duration_ms),
    redacted: event.redacted,
  }))
}

function findBlockedExtraPath(value: unknown, path = 'extra'): string {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const childPath = findBlockedExtraPath(value[index], `${path}.${index}`)
      if (childPath) return childPath
    }
    return ''
  }
  if (!value || typeof value !== 'object') return ''
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = `${path}.${key}`
    if (blockedKeyPattern.test(key)) return nextPath
    const childPath = findBlockedExtraPath(child, nextPath)
    if (childPath) return childPath
  }
  return ''
}

function resultLabel(result: AuditEvent['result']) {
  if (result === 'ok') return '成功'
  if (result === 'warning') return '已更新'
  if (result === 'blocked') return '已拦截'
  return '失败'
}

function resultTone(result: AuditEvent['result']): V15AccountTone {
  if (result === 'ok') return 'success'
  if (result === 'warning') return 'warning'
  return 'danger'
}

function formatClock(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '--:--'
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function formatDuration(value: number) {
  if (value <= 0) return '-'
  return `${(value / 1000).toFixed(2)}s`
}
