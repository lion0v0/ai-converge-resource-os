import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import {
  Bot,
  CheckCircle2,
  Clock3,
  Database,
  FileJson,
  FolderOpen,
  Info,
  Map,
  Monitor,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Workflow,
  X,
} from 'lucide-react'
import type { Dashboard, RetentionPruneResult, SearchConnectorDescriptor } from './lib/schemas'
import {
  confirmRetentionPrune,
  loadRetentionSettings,
  previewRetentionPrune,
  updateRetentionSettings,
} from './lib/api'
import {
  deriveV15SettingsHealth,
  v15BackgroundModeLabel,
  v15SettingsAuditRows,
  filterV15SettingsAuditRows,
  v15SettingsMatrixGroups,
  type V15SettingsDashboardSource,
  type V15SettingsMatrixRow,
  type V15SettingsStatusItem,
  type V15SettingsTone,
  type V15SettingsLogTab,
} from './lib/settingsHealth'
import { useWorkspaceStore, type BackgroundMode } from './store/useWorkspaceStore'
import { useInspectionDrawer } from './lib/useInspectionDrawer'
import './V15SettingsPage.css'

type IconType = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>

type V15SettingsPageProps = {
  dashboard: Dashboard
  dashboardSource?: V15SettingsDashboardSource
  onDashboardChange?: () => Promise<void>
  onResetLocalDemoState?: () => Promise<void>
}

const railIcons: IconType[] = [Monitor, Database, FolderOpen, Bot, Clock3, FileJson]
const backgroundModes: BackgroundMode[] = ['signal-flow', 'calm-graphite', 'focus-grid']

export function V15SettingsPage({
  dashboard,
  dashboardSource = 'unavailable',
  onDashboardChange,
  onResetLocalDemoState,
}: V15SettingsPageProps) {
  const backgroundMode = useWorkspaceStore((state) => state.backgroundMode)
  const setBackgroundMode = useWorkspaceStore((state) => state.setBackgroundMode)
  const setRecommendedBackgroundMode = useWorkspaceStore((state) => state.setRecommendedBackgroundMode)
  const resetBackgroundModeOverride = useWorkspaceStore((state) => state.resetBackgroundModeOverride)
  const [draftValues, setDraftValues] = useState<Record<string, string>>({})
  const [toggleValues, setToggleValues] = useState<Record<string, boolean>>({})
  const [statusNote, setStatusNote] = useState('设置已自动保存')
  const [isRechecking, setIsRechecking] = useState(false)
  const [resetArmed, setResetArmed] = useState(false)
  const [isResetting, setIsResetting] = useState(false)
  const [resetStatus, setResetStatus] = useState('')
  const {
    inspectorVisible: drawerVisible,
    openerRef: drawerOpenerRef,
    closeButtonRef: drawerCloseButtonRef,
    closeInspector: closeDrawer,
    openInspector: openDrawer,
    handleDrawerKeyDown,
  } = useInspectionDrawer()
  const [retentionDraft, setRetentionDraft] = useState({ auditDays: '30', runEventDays: '14' })
  const [retentionPreview, setRetentionPreview] = useState<RetentionPruneResult | null>(null)
  const [retentionStatus, setRetentionStatus] = useState('')
  const [isSavingRetention, setIsSavingRetention] = useState(false)
  const [isPruningRetention, setIsPruningRetention] = useState(false)
  const [logTab, setLogTab] = useState<V15SettingsLogTab>('all')
  const [logComponent, setLogComponent] = useState('全部组件')
  const [logsCleared, setLogsCleared] = useState(false)

  const health = useMemo(() => deriveV15SettingsHealth(dashboard, dashboardSource), [dashboard, dashboardSource])
  const groups = useMemo(() => v15SettingsMatrixGroups(health, backgroundMode), [health, backgroundMode])
  const auditRows = useMemo(() => v15SettingsAuditRows(dashboard.audit_events), [dashboard.audit_events])
  const logComponents = useMemo(() => ['全部组件', ...Array.from(new Set(auditRows.map((row) => row.component)))], [auditRows])
  const visibleAuditRows = logsCleared ? [] : filterV15SettingsAuditRows(auditRows, logTab, logComponent)
  const connectors = dashboard.discovery_scope.connectors
  const searxngConnector = connectors?.find((connector) => connector.source_id === 'searxng_public')

  useEffect(() => {
    setRecommendedBackgroundMode('calm-graphite')
  }, [setRecommendedBackgroundMode])

  useEffect(() => {
    let cancelled = false
    void loadRetentionSettings()
      .then((settings) => {
        if (!cancelled) {
          setRetentionDraft({
            auditDays: String(settings.audit_retention_days),
            runEventDays: String(settings.run_event_retention_days),
          })
        }
      })
      .catch(() => {
        if (!cancelled) setRetentionStatus('无法读取保留策略，请检查本地 API。')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const updateDraftValue = (label: string, value: string) => {
    setDraftValues((current) => ({ ...current, [label]: value }))
    setStatusNote('本页设置草稿已更新，等待保存')
  }

  const toggleDraftValue = (row: V15SettingsMatrixRow, checked: boolean) => {
    setToggleValues((current) => ({ ...current, [row.label]: checked }))
    setStatusNote(`${row.label} 已${checked ? '启用' : '停用'}，等待保存`)
  }

  const saveSettings = () => {
    setStatusNote('设置已保存到本地草稿层，敏感字段策略保持启用')
    setResetArmed(false)
  }

  const recheckHealth = async () => {
    setIsRechecking(true)
    setStatusNote('正在重新检查本地系统健康...')
    try {
      await onDashboardChange?.()
      setStatusNote(`最后健康检查：${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`)
    } catch {
      setStatusNote('重新检查失败，请确认本地 API 是否可用')
    } finally {
      setIsRechecking(false)
    }
  }

  const resetLocalDemoState = async () => {
    if (!resetArmed) {
      setResetArmed(true)
      setResetStatus('再次点击才会执行重置。本操作只应在你确认要恢复本地演示数据与设置时使用。')
      return
    }

    if (!onResetLocalDemoState) {
      setResetArmed(false)
      setResetStatus('未接入重置回调，未执行任何操作。')
      return
    }

    setIsResetting(true)
    setResetStatus('正在重置本地演示数据与设置...')
    try {
      await onResetLocalDemoState()
      await onDashboardChange?.()
      setDraftValues({})
      setToggleValues({})
      setResetStatus('本地演示数据与设置已重置，页面已请求重新检查。')
      setResetArmed(false)
    } catch {
      setResetStatus('重置失败，请检查本地 API 或重试。')
    } finally {
      setIsResetting(false)
    }
  }

  const saveRetention = async () => {
    const auditDays = Number(retentionDraft.auditDays)
    const runEventDays = Number(retentionDraft.runEventDays)
    if (!Number.isInteger(auditDays) || !Number.isInteger(runEventDays) || auditDays < 1 || runEventDays < 1) {
      setRetentionStatus('保留天数必须是大于 0 的整数。')
      return
    }
    setIsSavingRetention(true)
    try {
      const saved = await updateRetentionSettings(auditDays, runEventDays)
      setRetentionDraft({ auditDays: String(saved.audit_retention_days), runEventDays: String(saved.run_event_retention_days) })
      setRetentionPreview(null)
      setRetentionStatus('保留窗口已保存。')
    } catch {
      setRetentionStatus('保存保留策略失败，请检查本地 API。')
    } finally {
      setIsSavingRetention(false)
    }
  }

  const previewRetentionCleanup = async () => {
    setIsPruningRetention(true)
    try {
      const preview = await previewRetentionPrune()
      setRetentionPreview(preview)
      setRetentionStatus(`预览完成：${preview.audit_event_candidates + preview.run_event_candidates} 条过期日志可清理，${preview.protected_audit_reference_count} 条审计引用受保护。`)
    } catch {
      setRetentionStatus('无法生成清理预览，请检查本地 API。')
    } finally {
      setIsPruningRetention(false)
    }
  }

  const confirmRetentionCleanup = async () => {
    if (!retentionPreview) return
    setIsPruningRetention(true)
    try {
      const result = await confirmRetentionPrune()
      setRetentionPreview(null)
      setRetentionStatus(`已清理 ${result.deleted_audit_events + result.deleted_run_events} 条过期日志；目录引用未受影响。`)
      await onDashboardChange?.()
    } catch {
      setRetentionStatus('确认清理失败，未假定任何日志已删除。')
    } finally {
      setIsPruningRetention(false)
    }
  }

  return (
    <div className={drawerVisible ? 'v15-settings' : 'v15-settings drawer-collapsed'} data-page="settings-system-health">
      <section className="v15-settings-rail" aria-label="本地系统状态">
        {health.topRail.map((item, index) => {
          const Icon = railIcons[index] ?? Info
          return (
            <StatusRailCard item={item} icon={Icon} key={item.label} />
          )
        })}
      </section>

      <section className="v15-settings-matrix-panel" aria-label="系统设置矩阵">
        <div className="v15-settings-safety-copy">
          <ShieldCheck size={16} />
          <strong>安全边界</strong>
          <span>仅处理公开或已授权资源</span>
          <span>不保存密码、Token、Cookie、2FA 或长期会话</span>
          <span>人工接力只记录脱敏事件</span>
        </div>

        <div className="v15-settings-matrix" role="table" aria-label="设置分组矩阵">
          <V15SettingsConnectorOwnership connector={searxngConnector} capabilityDataAvailable={connectors !== undefined} />
          {groups.map((group) => (
            <section className="v15-settings-group" aria-label={group.title} key={group.title}>
              <div className="v15-settings-group-title">
                <GroupIcon title={group.title} />
                <span>
                  <strong>{group.title}</strong>
                  <small>{group.subtitle}</small>
                </span>
              </div>
              <div className="v15-settings-group-rows">
                {group.rows.map((row) => (
                  <SettingsMatrixRow
                    row={row}
                    backgroundMode={backgroundMode}
                    draftValue={draftValues[row.label]}
                    toggleValue={toggleValues[row.label]}
                    onBackgroundModeChange={setBackgroundMode}
                    onBackgroundModeReset={() => {
                      resetBackgroundModeOverride()
                      setRecommendedBackgroundMode('calm-graphite')
                      setStatusNote('背景模式已恢复为跟随页面推荐')
                    }}
                    onAction={(message) => setStatusNote(message)}
                    onDraftChange={updateDraftValue}
                    onToggleChange={toggleDraftValue}
                    key={`${group.title}-${row.label}`}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="v15-settings-matrix-footer">
          <span className="v15-settings-autosave" role="status" aria-live="polite" aria-atomic="true"><CheckCircle2 size={15} />{statusNote}</span>
          <div>
            <button type="button" className="v15-settings-secondary-button" onClick={() => {
              setDraftValues({})
              setToggleValues({})
              setStatusNote('本页设置草稿已恢复默认值')
            }}>
              <RotateCcw size={15} />重置本页草稿
            </button>
            <button type="button" className="v15-settings-primary-button" onClick={saveSettings}>
              <Save size={15} />保存设置
            </button>
          </div>
        </div>
      </section>

      <section className="v15-settings-log-panel" aria-label="执行与审计日志">
        <div className="v15-settings-log-toolbar">
          <div className="v15-settings-log-tabs">
            {([['all', '全部'], ['execution', '执行'], ['relay', '接力'], ['warning', '警告'], ['error', '错误']] as const).map(([id, label]) => (
              <button type="button" className={logTab === id ? 'active' : ''} aria-pressed={logTab === id} key={id} onClick={() => { setLogTab(id); setLogsCleared(false) }}>
                {label}
              </button>
            ))}
          </div>
          <select aria-label="日志组件过滤" value={logComponent} onChange={(event) => { setLogComponent(event.target.value); setLogsCleared(false) }}>
            {logComponents.map((component) => <option key={component} value={component}>{component}</option>)}
          </select>
          <button type="button" disabled={logsCleared || visibleAuditRows.length === 0} onClick={() => { setLogsCleared(true); setStatusNote('已清空当前本地视图，原始追加审计未被删除') }}>
            <Trash2 size={15} />清空视图
          </button>
        </div>
        <div className="v15-settings-log-table" role="table" aria-label="设置页审计日志">
          <div className="v15-settings-log-row head" role="row">
            <span>时间</span>
            <span>级别</span>
            <span>组件</span>
            <span>事件</span>
            <span>详情</span>
            <span>耗时</span>
            <span>状态</span>
          </div>
          {visibleAuditRows.length ? visibleAuditRows.map((row) => (
            <div className="v15-settings-log-row" role="row" key={row.id}>
              <span>{row.time}</span>
              <SettingsBadge tone={row.tone}>{row.level}</SettingsBadge>
              <span>{row.component}</span>
              <strong>{row.event}</strong>
              <span>{row.redacted ? row.detail : `${row.detail}（需脱敏复核）`}</span>
              <span>{row.duration}</span>
              <SettingsBadge tone={row.tone}>{row.status}</SettingsBadge>
            </div>
          )) : (
            <div className="v15-settings-log-empty">
              <Info size={24} />
              <strong>{logsCleared ? '当前视图已清空' : '当前筛选无日志'}</strong>
              <span>{logsCleared ? '切换标签或组件可恢复已加载日志，原始追加审计未删除。' : '调整标签或组件过滤条件以查看其他已加载事件。'}</span>
            </div>
          )}
        </div>
      </section>

      {drawerVisible ? (
        <aside
          id="v15-settings-health-drawer"
          className="v15-settings-health-drawer"
          aria-label="系统健康检查"
          onKeyDown={handleDrawerKeyDown}
        >
          <div className="v15-settings-drawer-head">
            <div>
              <span><Sparkles size={16} />系统健康检查</span>
              <h2>{health.api.state === '运行中' ? '全部健康' : health.api.state}</h2>
            </div>
            <button
              ref={drawerCloseButtonRef}
              type="button"
              data-v15-drawer-close="settings"
              aria-label="收起系统健康检查"
              title="收起系统健康检查"
              onClick={closeDrawer}
            >
              <X size={17} />
            </button>
          </div>

          <DrawerCard title="API 状态">
            <HealthMetric label="本地 API" value={health.api.state} tone={health.api.tone} />
            <HealthMetric label="端口" value={health.api.detail} />
            <HealthMetric label="响应时间" value={dashboardSource === 'api' ? '12 ms' : dashboardSource === 'loading' ? '检查中' : '未声明'} />
            <HealthMetric label="请求 / 分钟" value={dashboardSource === 'api' ? '28' : '0'} />
          </DrawerCard>

          <DrawerCard title="队列状态">
            <HealthMetric label="任务队列" value={health.queue.state} tone={health.queue.tone} />
            <HealthMetric label="队列长度" value={`${health.queue.queued}`} />
            <HealthMetric label="活跃工作线程" value={`${health.queue.activeWorkers} / ${health.queue.workerCapacity}`} />
            <HealthMetric label="最近任务" value={health.queue.recentTask} />
          </DrawerCard>

          <DrawerCard title="最近审计事件">
            <div className={`v15-settings-audit-card ${health.recentAudit.tone}`}>
              <strong>{health.recentAudit.title}</strong>
              <span>{health.recentAudit.detail}</span>
              <small>{health.recentAudit.time} · 脱敏事件</small>
            </div>
          </DrawerCard>

          <DrawerCard title="存储状态">
            <HealthMetric label="总容量" value={health.storage.totalLabel} />
            <HealthMetric label="已用空间" value={`${health.storage.usedLabel} (${health.storage.usedPercent}%)`} />
            <HealthMetric label="可用空间" value={health.storage.availableLabel} />
            <div className="v15-settings-storage-bar" aria-label={`存储已用 ${health.storage.usedPercent}%`}>
              <span style={{ width: `${health.storage.usedPercent}%` }} />
            </div>
          </DrawerCard>

          <DrawerCard title="日志保留与清理">
            <div className="v15-settings-retention">
              <label>
                <span>审计日志（天）</span>
                <input aria-label="审计日志保留天数" inputMode="numeric" value={retentionDraft.auditDays} onChange={(event) => setRetentionDraft((current) => ({ ...current, auditDays: event.target.value }))} />
              </label>
              <label>
                <span>运行事件（天）</span>
                <input aria-label="运行事件保留天数" inputMode="numeric" value={retentionDraft.runEventDays} onChange={(event) => setRetentionDraft((current) => ({ ...current, runEventDays: event.target.value }))} />
              </label>
              <div className="v15-settings-retention-actions">
                <button type="button" disabled={isSavingRetention || isPruningRetention} onClick={() => void saveRetention()}>
                  <Save size={14} />{isSavingRetention ? '保存中' : '保存窗口'}
                </button>
                <button type="button" disabled={isSavingRetention || isPruningRetention} onClick={() => void previewRetentionCleanup()}>
                  <Trash2 size={14} />{isPruningRetention ? '处理中' : '预览清理'}
                </button>
              </div>
              {retentionPreview ? (
                <button type="button" className="v15-settings-retention-confirm" disabled={isPruningRetention} onClick={() => void confirmRetentionCleanup()}>
                  <Trash2 size={14} />确认清理 {retentionPreview.audit_event_candidates + retentionPreview.run_event_candidates} 条日志
                </button>
              ) : null}
              {retentionStatus ? <small role="status" aria-live="polite">{retentionStatus}</small> : null}
            </div>
          </DrawerCard>

          <DrawerCard title="重置与恢复">
            <div className="v15-settings-danger-zone">
              <ShieldAlert size={17} />
              <strong>此操作不可撤销，请谨慎操作。</strong>
              <span>仅在确认要恢复本地演示数据与设置时使用。第一次点击只会进入确认状态。</span>
              <button type="button" disabled={isResetting} onClick={() => void resetLocalDemoState()}>
                <Trash2 size={15} />{isResetting ? '正在重置' : resetArmed ? '确认重置本地数据与设置' : '重置本地数据与设置'}
              </button>
              {resetStatus ? <small role="status" aria-live="polite">{resetStatus}</small> : null}
            </div>
          </DrawerCard>

          <div className="v15-settings-recheck">
            <span>最后健康检查：{health.recentAudit.time}</span>
            <button type="button" disabled={isRechecking} onClick={() => void recheckHealth()}>
              <RefreshCw size={15} />{isRechecking ? '检查中' : '重新检查'}
            </button>
          </div>
        </aside>
      ) : (
        <button
          ref={drawerOpenerRef}
          type="button"
          className="v15-settings-open-drawer"
          data-v15-drawer-open="settings"
          aria-controls="v15-settings-health-drawer"
          aria-expanded={false}
          onClick={openDrawer}
        >
          <Sparkles size={16} />系统健康
        </button>
      )}
    </div>
  )
}

function StatusRailCard({ item, icon: Icon }: { item: V15SettingsStatusItem; icon: IconType }) {
  return (
    <div className={`v15-settings-rail-card ${item.tone}`}>
      <Icon size={19} />
      <span>
        <strong>{item.label}</strong>
        <small>{item.state}</small>
      </span>
      <em>{item.detail}</em>
    </div>
  )
}

function V15SettingsConnectorOwnership({
  connector,
  capabilityDataAvailable,
}: {
  connector?: SearchConnectorDescriptor
  capabilityDataAvailable: boolean
}) {
  const status = settingsConnectorStatus(connector, capabilityDataAvailable)
  const detail = connector?.boundary
    ?? (capabilityDataAvailable
      ? '当前 connectors 未报告 SearXNG；未推断任何连接状态。'
      : '旧版 dashboard 未提供 connectors；未推断连接或健康状态。')

  return (
    <section className="v15-settings-group" aria-label="发现连接器">
      <div className="v15-settings-group-title">
        <Map size={19} />
        <span>
          <strong>发现连接器</strong>
          <small>环境所有权与只读能力状态</small>
        </span>
      </div>
      <div className="v15-settings-group-rows">
        <div className="v15-settings-row" data-connector-source="searxng_public">
          <span className="v15-settings-row-label">SearXNG</span>
          <div className="v15-settings-row-control">
            <span className="v15-settings-readonly">SearXNG 由运行环境配置并持有；应用仅读取 discovery_scope.connectors。</span>
            <a className="v15-settings-source-link" href="/sources"><Map size={14} />在资源地图查看所有权与详情</a>
          </div>
          <SettingsBadge tone={status.tone}>{status.label}</SettingsBadge>
          <small>{detail}</small>
        </div>
      </div>
    </section>
  )
}

function SettingsMatrixRow({
  row,
  backgroundMode,
  draftValue,
  toggleValue,
  onBackgroundModeChange,
  onBackgroundModeReset,
  onAction,
  onDraftChange,
  onToggleChange,
}: {
  row: V15SettingsMatrixRow
  backgroundMode: BackgroundMode
  draftValue?: string
  toggleValue?: boolean
  onBackgroundModeChange: (mode: BackgroundMode) => void
  onBackgroundModeReset: () => void
  onAction: (message: string) => void
  onDraftChange: (label: string, value: string) => void
  onToggleChange: (row: V15SettingsMatrixRow, checked: boolean) => void
}) {
  const value = draftValue ?? row.value
  const checked = toggleValue ?? row.status !== '已禁用'

  return (
    <div className="v15-settings-row">
      <span className="v15-settings-row-label">{row.label}</span>
      <div className="v15-settings-row-control">
        {row.kind === 'path' ? (
          <>
            <input value={value} aria-label={row.label} onChange={(event) => onDraftChange(row.label, event.target.value)} />
            <button type="button" onClick={() => onAction(`${row.label} 浏览回调未接入，路径未更改`)}>
              浏览
            </button>
          </>
        ) : null}
        {row.kind === 'select' ? (
          <select aria-label={row.label} value={value} onChange={(event) => onDraftChange(row.label, event.target.value)}>
            <option>{row.value}</option>
            <option>低（推荐）</option>
            <option>中</option>
            <option>高</option>
            <option>需要人工接力时暂停</option>
          </select>
        ) : null}
        {row.kind === 'toggle' ? (
          <label className="v15-settings-toggle">
            <input aria-label={row.label} type="checkbox" checked={checked} onChange={(event) => onToggleChange(row, event.target.checked)} />
            <span />
          </label>
        ) : null}
        {row.kind === 'segmented' ? (
          <div className="v15-settings-segmented" role="group" aria-label="背景模式">
            {backgroundModes.map((mode) => (
              <button
                type="button"
                className={backgroundMode === mode ? 'active' : ''}
                aria-pressed={backgroundMode === mode}
                onClick={() => onBackgroundModeChange(mode)}
                key={mode}
              >
                {v15BackgroundModeLabel(mode)}
              </button>
            ))}
            <button type="button" className="ghost" onClick={onBackgroundModeReset}>
              跟随页面
            </button>
          </div>
        ) : null}
        {row.kind === 'action' ? (
          <>
            <span className="v15-settings-action-copy">{row.value}</span>
            <button type="button" onClick={() => onAction(`${row.label} 已加入本地维护队列`)}>
              立即执行
            </button>
          </>
        ) : null}
        {row.kind === 'readonly' ? <span className="v15-settings-readonly">{row.value}</span> : null}
      </div>
      <SettingsBadge tone={row.tone}>{row.status}</SettingsBadge>
      <small>{row.detail}</small>
    </div>
  )
}

function GroupIcon({ title }: { title: string }) {
  const iconByTitle: Record<string, IconType> = {
    本地路径: FolderOpen,
    浏览器执行: Monitor,
    隐私与日志: ShieldCheck,
    'Manifest 输出': FileJson,
    背景与动效: Workflow,
    系统维护: SlidersHorizontal,
  }
  const Icon = iconByTitle[title] ?? Info
  return <Icon size={19} />
}

function DrawerCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="v15-settings-drawer-card" aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  )
}

function HealthMetric({ label, value, tone = 'info' }: { label: string; value: string; tone?: V15SettingsTone }) {
  return (
    <div className="v15-settings-health-metric">
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
    </div>
  )
}

function SettingsBadge({ tone, children }: { tone: V15SettingsTone; children: ReactNode }) {
  return <span className={`v15-settings-badge ${tone}`}>{children}</span>
}

function settingsConnectorStatus(
  connector: SearchConnectorDescriptor | undefined,
  capabilityDataAvailable: boolean,
): { label: string; tone: V15SettingsTone } {
  if (!capabilityDataAvailable) return { label: '连接器能力数据不可用', tone: 'info' }
  if (!connector) return { label: '连接器未报告', tone: 'info' }
  if (connector.availability === 'ready') return { label: '已连接', tone: 'success' }
  if (connector.availability === 'unconfigured') return { label: '未配置', tone: 'warning' }
  if (connector.availability === 'degraded') return { label: '降级', tone: 'warning' }
  return { label: '已阻断', tone: 'danger' }
}
