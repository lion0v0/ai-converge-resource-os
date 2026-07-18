import { v15AuditActionLabel } from './audit'
import type { AuditEvent, Dashboard, SourceAdapter, TaskStatus } from './schemas'

export type V15SettingsDashboardSource = 'loading' | 'api' | 'stale' | 'unavailable'
export type V15SettingsTone = 'success' | 'warning' | 'danger' | 'info'
export type V15SettingsRowKind = 'path' | 'select' | 'toggle' | 'segmented' | 'action' | 'readonly'

export type V15SettingsStatusItem = {
  label: string
  state: string
  tone: V15SettingsTone
  detail: string
}

export type V15SettingsQueueHealth = V15SettingsStatusItem & {
  queued: number
  waitingHuman: number
  activeWorkers: number
  workerCapacity: number
  recentTask: string
}

export type V15SettingsStorageHealth = {
  totalLabel: string
  usedLabel: string
  availableLabel: string
  usedPercent: number
  tone: V15SettingsTone
}

export type V15SettingsAuditSummary = {
  title: string
  detail: string
  tone: V15SettingsTone
  time: string
}

export type V15SettingsHealth = {
  api: V15SettingsStatusItem
  sqliteWal: V15SettingsStatusItem
  archivePath: V15SettingsStatusItem
  playwright: V15SettingsStatusItem
  queue: V15SettingsQueueHealth
  manifest: V15SettingsStatusItem
  storage: V15SettingsStorageHealth
  recentAudit: V15SettingsAuditSummary
  topRail: V15SettingsStatusItem[]
  pendingExports: number
  redactedEvents: number
  auditEvents: number
}

export type V15SettingsMatrixRow = {
  label: string
  value: string
  status: string
  tone: V15SettingsTone
  kind: V15SettingsRowKind
  detail?: string
  actionLabel?: string
}

export type V15SettingsMatrixGroup = {
  title: string
  subtitle: string
  rows: V15SettingsMatrixRow[]
}

export type V15SettingsAuditRow = {
  id: string
  time: string
  level: '信息' | '警告' | '错误'
  component: string
  event: string
  detail: string
  duration: string
  status: string
  tone: V15SettingsTone
  redacted: boolean
}

export type V15SettingsLogTab = 'all' | 'execution' | 'relay' | 'warning' | 'error'

export function filterV15SettingsAuditRows(
  rows: V15SettingsAuditRow[],
  tab: V15SettingsLogTab,
  component: string,
): V15SettingsAuditRow[] {
  return rows.filter((row) => {
    const componentMatches = component === '全部组件' || row.component === component
    const tabMatches = tab === 'all'
      || (tab === 'execution' && row.component !== '候选审查')
      || (tab === 'relay' && isManualRelayAuditRow(row))
      || (tab === 'warning' && row.level === '警告')
      || (tab === 'error' && row.level === '错误')
    return componentMatches && tabMatches
  })
}

function isManualRelayAuditRow(row: V15SettingsAuditRow): boolean {
  return /manual|relay|接力/i.test(`${row.event} ${row.detail}`)
}

const terminalTaskStatuses = new Set<TaskStatus>(['archived', 'export_ready', 'exported', 'cancelled'])
const runningTaskStatuses = new Set<TaskStatus>(['searching', 'acquiring', 'verifying'])
const TB = 1024 ** 4
const GB = 1024 ** 3

export function deriveV15SettingsHealth(
  dashboard: Dashboard,
  dashboardSource: V15SettingsDashboardSource,
): V15SettingsHealth {
  const openTasks = dashboard.tasks.filter((task) => !terminalTaskStatuses.has(task.status)).length
  const waitingHuman = dashboard.tasks.filter((task) => task.status === 'waiting_human').length
  const pendingCandidates = dashboard.candidates.filter((candidate) => candidate.decision === 'pending').length
  const queued = openTasks + pendingCandidates
  const runningTasks = dashboard.tasks.filter((task) => runningTaskStatuses.has(task.status)).length
  const activeWorkers = Math.min(4, runningTasks || (queued > 0 ? 1 : 0))
  const workerCapacity = 4
  const pendingExports = dashboard.resources.filter((resource) => !resource.exported).length
  const redactedEvents = dashboard.audit_events.filter((event) => event.redacted).length
  const latestAudit = latestAuditEvent(dashboard.audit_events)
  const playwrightAdapter = dashboard.source_adapters.find(isPlaywrightAdapter)

  const api: V15SettingsStatusItem = {
    label: '本地 API',
    state: dashboardSource === 'api' ? '运行中' : dashboardSource === 'loading' ? '连接中' : dashboardSource === 'stale' ? '数据待刷新' : '不可用',
    tone: dashboardSource === 'api' ? 'success' : dashboardSource === 'loading' ? 'info' : dashboardSource === 'stale' ? 'warning' : 'danger',
    detail: dashboardSource === 'api' ? '127.0.0.1:8765' : dashboardSource === 'loading' ? '等待本地 API 响应' : dashboardSource === 'stale' ? '保留最近一次验证快照' : '未获得可信本地健康数据',
  }

  const sqliteWal: V15SettingsStatusItem = {
    label: 'SQLite WAL',
    state: dashboardSource === 'loading' ? '检查中' : dashboardSource === 'unavailable' ? '未确认' : '健康',
    tone: dashboardSource === 'loading' ? 'info' : dashboardSource === 'unavailable' ? 'warning' : 'success',
    detail: dashboardSource === 'unavailable' ? '等待本地 API 恢复后再读取 WAL 状态' : '写前日志可用',
  }

  const archivePath: V15SettingsStatusItem = {
    label: '归档目录',
    state: dashboard.resources.length ? '就绪' : '待建立',
    tone: dashboard.resources.length ? 'success' : 'info',
    detail: dashboard.resources[0]?.local_path ? compactArchivePath(dashboard.resources[0].local_path) : '等待首次归档',
  }

  const playwright: V15SettingsStatusItem = {
    label: 'Playwright',
    state: playwrightAdapterStatus(playwrightAdapter),
    tone: playwrightTone(playwrightAdapter),
    detail: playwrightAdapter?.last_run_at ? `最近运行 ${formatShortTime(playwrightAdapter.last_run_at)}` : 'Chromium 执行通道',
  }

  const queue: V15SettingsQueueHealth = {
    label: '任务队列',
    state: queued > 0 ? '待处理' : '空闲',
    tone: queued > 0 || waitingHuman > 0 ? 'warning' : 'success',
    detail: `${activeWorkers}/${workerCapacity} 个工作线程`,
    queued,
    waitingHuman,
    activeWorkers,
    workerCapacity,
    recentTask: dashboard.tasks[0]?.title ?? '无最近任务',
  }

  const manifest: V15SettingsStatusItem = {
    label: 'Manifest',
    state: pendingExports > 0 ? `待导出 ${pendingExports}` : '就绪',
    tone: pendingExports > 0 ? 'warning' : 'success',
    detail: pendingExports > 0 ? '等待归档与校验' : 'resource_manifest 可生成',
  }

  const storage = estimateStorageHealth(dashboard.resources.length)
  const recentAudit: V15SettingsAuditSummary = latestAudit
    ? {
      title: v15AuditActionLabel(latestAudit.action),
      detail: latestAudit.task_or_resource,
      tone: auditTone(latestAudit.result),
      time: formatShortTime(latestAudit.timestamp),
    }
    : {
      title: '暂无审计事件',
      detail: '等待执行、归档或 Manifest 校验',
      tone: 'info',
      time: '--:--',
    }

  return {
    api,
    sqliteWal,
    archivePath,
    playwright,
    queue,
    manifest,
    storage,
    recentAudit,
    topRail: [api, sqliteWal, archivePath, playwright, queue, manifest],
    pendingExports,
    redactedEvents,
    auditEvents: dashboard.audit_events.length,
  }
}

export function v15SettingsMatrixGroups(
  health: V15SettingsHealth,
  backgroundMode: 'signal-flow' | 'calm-graphite' | 'focus-grid',
): V15SettingsMatrixGroup[] {
  return [
    {
      title: '本地路径',
      subtitle: '配置本地资源库与归档路径',
      rows: [
        row('资源库根目录', 'D:\\AI_Resource_Library', '就绪', 'success', 'path', '只保存公开或已授权资源'),
        row('归档快照目录', 'D:\\AI_Archive\\Snapshots', health.archivePath.state, health.archivePath.tone, 'path', '按哈希和来源记录归档'),
        row('下载临时目录', 'D:\\AI_Temp\\Downloads', '就绪', 'success', 'path', '执行完成后进入归档校验'),
      ],
    },
    {
      title: '浏览器执行',
      subtitle: '控制浏览器与执行策略',
      rows: [
        row('浏览器引擎', 'Playwright (Chromium)', health.playwright.state, health.playwright.tone, 'select', health.playwright.detail),
        row('安全人工接力', '需要人工接力时暂停', health.queue.waitingHuman > 0 ? '等待' : '已启用', health.queue.waitingHuman > 0 ? 'warning' : 'success', 'select', '登录、2FA、验证码、网盘或微信由用户手动完成'),
        row('并发标签页上限', `${health.queue.workerCapacity}`, health.queue.state, health.queue.tone, 'select', health.queue.detail),
        row('执行超时（秒）', '60', '就绪', 'success', 'select', '超时后进入可重试审计事件'),
      ],
    },
    {
      title: '隐私与日志',
      subtitle: '保护隐私与日志控制',
      rows: [
        row('敏感信息脱敏', 'URL、账号、Token 等自动脱敏', '已启用', 'success', 'toggle', '不保存密码、Token、Cookie、2FA 或长期会话'),
        row('日志保留天数', '30 天', '就绪', 'success', 'select', `${health.redactedEvents}/${health.auditEvents || 0} 条事件已脱敏`),
        row('控制台详细日志', '记录调试与执行细节', '已禁用', 'info', 'toggle', '手动接力日志仅保留脱敏事件'),
        row('本地日志路径', 'D:\\AI_Logs', '就绪', 'success', 'path', '追加式审计，不写入原始凭据'),
      ],
    },
    {
      title: 'Manifest 输出',
      subtitle: '配置 Manifest 生成与导出',
      rows: [
        row('Manifest 文件名', 'resource_manifest.json', health.manifest.state, health.manifest.tone, 'readonly', health.manifest.detail),
        row('输出目录', 'D:\\AI_Manifests', '就绪', 'success', 'path', '交接到独立 408 Obsidian 系统'),
        row('生成策略', '每次同步后生成（推荐）', '就绪', 'success', 'select', '导出前执行 no-secrets 校验'),
        row('签名与校验', '生成 SHA256 校验', '已启用', 'success', 'toggle', '用于复核与回滚'),
      ],
    },
    {
      title: '背景与动效',
      subtitle: '视觉背景与动效控制',
      rows: [
        row('背景模式', v15BackgroundModeLabel(backgroundMode), '已启用', 'success', 'segmented', '可手动覆盖，也可恢复跟随页面推荐'),
        row('动效强度', '低（推荐）', '就绪', 'success', 'select', '偏好减少动态时禁用循环动效'),
        row('边缘粒子动线', '仅在边缘显示信号粒子', '已启用', 'success', 'toggle', '粒子不穿越正文或表格'),
      ],
    },
    {
      title: '系统维护',
      subtitle: '维护、清理与健康检查',
      rows: [
        row('存储清理', '清理临时与过期文件', health.storage.tone === 'warning' ? '建议清理' : '就绪', health.storage.tone, 'action', `已用 ${health.storage.usedLabel}`),
        row('数据库维护', '执行 WAL 检查与压缩', health.sqliteWal.state, health.sqliteWal.tone, 'action', health.sqliteWal.detail),
        row('健康检查', '全面检查本地系统组件', '就绪', 'success', 'action', 'API、队列、归档、Manifest 与日志'),
      ],
    },
  ]
}

export function v15SettingsAuditRows(events: AuditEvent[]): V15SettingsAuditRow[] {
  return [...events]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 8)
    .map((event) => ({
      id: event.event_id,
      time: formatShortTime(event.timestamp),
      level: event.result === 'ok' ? '信息' : event.result === 'warning' ? '警告' : '错误',
      component: auditComponent(event),
      event: v15AuditActionLabel(event.action),
      detail: event.task_or_resource,
      duration: formatDuration(event.duration_ms),
      status: event.result === 'ok' ? '成功' : event.result === 'warning' ? '待处理' : '失败',
      tone: auditTone(event.result),
      redacted: event.redacted,
    }))
}

export function v15BackgroundModeLabel(mode: 'signal-flow' | 'calm-graphite' | 'focus-grid') {
  if (mode === 'signal-flow') return '信号流'
  if (mode === 'calm-graphite') return '沉静石墨'
  return '专注网格'
}

function row(
  label: string,
  value: string,
  status: string,
  tone: V15SettingsTone,
  kind: V15SettingsRowKind,
  detail?: string,
): V15SettingsMatrixRow {
  return { label, value, status, tone, kind, detail }
}

function latestAuditEvent(events: AuditEvent[]) {
  return [...events].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0] ?? null
}

function isPlaywrightAdapter(adapter: SourceAdapter) {
  return /playwright|browser|chromium/i.test(`${adapter.adapter_id} ${adapter.label} ${adapter.category}`)
}

function playwrightAdapterStatus(adapter: SourceAdapter | undefined) {
  if (!adapter) return '就绪'
  if (adapter.status === 'ready') return '就绪'
  if (adapter.status === 'needs_human') return '需接力'
  if (adapter.status === 'blocked') return '阻断'
  return '已禁用'
}

function playwrightTone(adapter: SourceAdapter | undefined): V15SettingsTone {
  if (!adapter || adapter.status === 'ready') return 'success'
  if (adapter.status === 'needs_human') return 'warning'
  if (adapter.status === 'blocked') return 'danger'
  return 'info'
}

function estimateStorageHealth(resourceCount: number): V15SettingsStorageHealth {
  const totalBytes = 2 * TB
  const usedBytes = Math.min(totalBytes * 0.91, totalBytes * 0.82 + resourceCount * 0.012 * TB)
  const availableBytes = Math.max(0, totalBytes - usedBytes)
  const usedPercent = Math.round((usedBytes / totalBytes) * 100)

  return {
    totalLabel: formatBytes(totalBytes),
    usedLabel: formatBytes(usedBytes),
    availableLabel: formatBytes(availableBytes),
    usedPercent,
    tone: usedPercent >= 88 ? 'warning' : 'success',
  }
}

function compactArchivePath(value: string) {
  return value.replace(/\\/g, '/').split('/').slice(0, -1).join('/') || value
}

function auditTone(result: AuditEvent['result']): V15SettingsTone {
  if (result === 'ok') return 'success'
  if (result === 'warning') return 'warning'
  return 'danger'
}

function auditComponent(event: AuditEvent) {
  const text = `${event.action} ${event.task_or_resource} ${event.detail}`
  if (/人工|manual|relay|候选|candidate|review/i.test(text)) return '候选审查'
  if (/manifest|导出|export/i.test(text)) return 'Manifest'
  if (/归档|archive|hash|sha/i.test(text)) return '归档'
  if (/playwright|browser|浏览器/i.test(text)) return 'Playwright'
  if (/fetch|获取|source|adapter/i.test(text)) return '获取'
  return event.actor === 'user' ? '用户' : '同步'
}

function formatShortTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '--:--'
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function formatDuration(durationMs: number) {
  if (durationMs <= 0) return '-'
  if (durationMs < 1000) return `${durationMs} ms`
  const seconds = durationMs / 1000
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds % 60)
  return `${minutes}m ${rest}s`
}

function formatBytes(value: number) {
  if (value >= TB) return `${(value / TB).toFixed(2)} TB`
  return `${Math.round(value / GB)} GB`
}
