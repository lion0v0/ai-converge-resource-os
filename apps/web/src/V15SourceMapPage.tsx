import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode, type RefObject } from 'react'
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  ChevronDown,
  Code2,
  Database,
  Download,
  Expand,
  Filter,
  Globe2,
  Layers3,
  Link2,
  Maximize2,
  Network,
  PanelRightOpen,
  Plus,
  Radio,
  Rss,
  ShieldCheck,
  X,
} from 'lucide-react'
import { checkSourceAdapterHealth } from './lib/api'
import { v15AuditActionLabel, v15AuditDetailLabel } from './lib/audit'
import { v15SourceCapabilityMatrix, v15SourceHealthRail, type V15SourceTone } from './lib/sourceMap'
import { useInspectionDrawer } from './lib/useInspectionDrawer'
import type { AdapterHealth, AuditEvent, Dashboard, SearchConnectorDescriptor, SourceAdapter } from './lib/schemas'
import { useWorkspaceStore } from './store/useWorkspaceStore'

type IconType = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>
type AdapterFilter = 'all' | SourceAdapter['status']
type SourceMapView = 'topology' | 'list' | 'connectors'
type LogTab = 'all' | 'sync' | 'alerts'
type LogSeverity = 'all' | AuditEvent['result']

const healthIcons: IconType[] = [Radio, Layers3, Archive, ShieldCheck]

export function V15SourceMapPage({
  dashboard,
  onDashboardRefresh,
}: {
  dashboard: Dashboard
  onDashboardRefresh?: () => void | Promise<void>
}) {
  const setRecommendedBackgroundMode = useWorkspaceStore((state) => state.setRecommendedBackgroundMode)
  const canvasRef = useRef<HTMLDivElement>(null)
  const [selectedAdapterId, setSelectedAdapterId] = useState(() => dashboard.source_adapters[0]?.adapter_id ?? '')
  const [view, setView] = useState<SourceMapView>('topology')
  const [adapterFilter, setAdapterFilter] = useState<AdapterFilter>('all')
  const [filterOpen, setFilterOpen] = useState(false)
  const [showSignalFlow, setShowSignalFlow] = useState(true)
  const [zoom, setZoom] = useState(100)
  const { inspectorVisible, openerRef, closeButtonRef, closeInspector, openInspector, handleDrawerKeyDown } = useInspectionDrawer()
  const [healthByAdapter, setHealthByAdapter] = useState<Record<string, AdapterHealth>>({})
  const [checkingAdapterId, setCheckingAdapterId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [logTab, setLogTab] = useState<LogTab>('all')
  const [logSeverity, setLogSeverity] = useState<LogSeverity>('all')
  const [logsCleared, setLogsCleared] = useState(false)
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null)

  useEffect(() => {
    setRecommendedBackgroundMode('signal-flow')
  }, [setRecommendedBackgroundMode])

  useEffect(() => {
    if (!dashboard.source_adapters.some((adapter) => adapter.adapter_id === selectedAdapterId)) {
      setSelectedAdapterId(dashboard.source_adapters[0]?.adapter_id ?? '')
    }
  }, [dashboard.source_adapters, selectedAdapterId])

  const adapters = useMemo(
    () => dashboard.source_adapters.filter((adapter) => adapterFilter === 'all' || adapter.status === adapterFilter),
    [adapterFilter, dashboard.source_adapters],
  )
  const selectedAdapter = dashboard.source_adapters.find((adapter) => adapter.adapter_id === selectedAdapterId) ?? null
  const selectedHealth = selectedAdapter ? healthByAdapter[selectedAdapter.adapter_id] : undefined
  const pendingExportCount = dashboard.resources.filter((resource) => !resource.exported).length
  const healthRail = v15SourceHealthRail(dashboard.source_adapters, {
    candidateCount: dashboard.candidates.filter((candidate) => candidate.decision === 'pending').length,
    resourceCount: dashboard.resources.length,
    pendingExportCount,
  })
  const sourceNodes = useMemo(() => buildSourceNodes(adapters), [adapters])
  const logRows = useMemo(
    () => filterLogRows(buildLogRows(dashboard.audit_events), logTab, logSeverity),
    [dashboard.audit_events, logSeverity, logTab],
  )
  const selectedLog = logRows.find((row) => row.id === selectedLogId) ?? null

  const selectAdapter = (adapterId: string) => {
    setSelectedAdapterId(adapterId)
    openInspector()
  }

  const runHealthCheck = async (adapterId: string) => {
    setCheckingAdapterId(adapterId)
    setNotice('')
    try {
      const health = await checkSourceAdapterHealth(adapterId)
      setHealthByAdapter((current) => ({ ...current, [adapterId]: health }))
      setNotice(`已从 API 刷新 ${adapterId} 的健康记录。`)
      window.dispatchEvent(new Event('resource-os:dashboard-refresh'))
      await onDashboardRefresh?.()
    } catch (error) {
      setNotice(error instanceof Error ? `健康检查失败：${error.message}` : '健康检查失败。')
    } finally {
      setCheckingAdapterId(null)
    }
  }

  const requestFullscreen = async () => {
    if (!canvasRef.current?.requestFullscreen) {
      setNotice('当前浏览器不支持全屏拓扑视图。')
      return
    }
    try {
      await canvasRef.current.requestFullscreen()
    } catch {
      setNotice('无法进入全屏拓扑视图。')
    }
  }

  const exportLocalLogs = () => {
    const body = JSON.stringify(logRows, null, 2)
    const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'source-map-audit-view.json'
    link.click()
    URL.revokeObjectURL(url)
    setNotice('已导出当前本地日志视图。')
  }

  return (
    <div className={inspectorVisible ? 'v15-source-map' : 'v15-source-map drawer-collapsed'} data-page="source-map-adapter-library">
      {!inspectorVisible ? (
        <button
          ref={openerRef}
          type="button"
          className="v15-drawer-open-control"
          data-v15-drawer-open="sources"
          aria-label="打开适配器详情检查舱"
          aria-controls="v15-source-inspector"
          aria-expanded={false}
          title="打开适配器详情检查舱"
          onClick={openInspector}
        >
          <PanelRightOpen size={16} />
        </button>
      ) : null}
      <section className="v15-source-health-strip" aria-label="资源地图状态总览">
        {healthRail.map((item, index) => {
          const Icon = healthIcons[index] ?? Radio
          return (
            <div className={`v15-source-health-card ${item.tone}`} key={item.label}>
              <Icon size={18} />
              <span>{item.label}</span>
              <strong>{item.value}</strong>
              <small>{item.detail}</small>
            </div>
          )
        })}
      </section>

      <section className="v15-source-topology-panel" aria-label="资源地图适配器视图">
        <div className="v15-source-toolbar">
          <div>
            <span>资源地图 / Source Map / Adapter Library</span>
            <h1>授权来源路由</h1>
          </div>
          <div className="v15-source-view-tabs" role="tablist" aria-label="资源地图视图">
            <button type="button" className={view === 'topology' ? 'active' : ''} aria-selected={view === 'topology'} onClick={() => setView('topology')}>拓扑视图</button>
            <button type="button" className={view === 'list' ? 'active' : ''} aria-selected={view === 'list'} onClick={() => setView('list')}>列表视图</button>
            <button type="button" className={view === 'connectors' ? 'active' : ''} aria-selected={view === 'connectors'} onClick={() => setView('connectors')}>连接器能力</button>
          </div>
          <div className="v15-source-tool-actions">
            <button type="button" title="切换信号连线" aria-pressed={showSignalFlow} onClick={() => setShowSignalFlow((current) => !current)}><Radio size={15} />信号流</button>
            <button type="button" title="按适配器状态筛选" aria-expanded={filterOpen} onClick={() => setFilterOpen((current) => !current)}><Filter size={15} />筛选</button>
            <button type="button" title="全屏查看" onClick={() => void requestFullscreen()}><Maximize2 size={15} /></button>
          </div>
        </div>

        {filterOpen ? (
          <div className="v15-source-log-actions" role="group" aria-label="适配器状态筛选">
            {(['all', 'ready', 'needs_human', 'blocked', 'disabled'] as AdapterFilter[]).map((filter) => (
              <button type="button" className={adapterFilter === filter ? 'active' : ''} key={filter} onClick={() => { setAdapterFilter(filter); setFilterOpen(false) }}>
                {adapterFilterLabel(filter)}
              </button>
            ))}
          </div>
        ) : null}

        <div className="v15-source-canvas" ref={canvasRef}>
          {view === 'topology' ? (
            <div style={{ position: 'relative', width: '100%', height: '100%', transform: `scale(${zoom / 100})`, transformOrigin: 'center center' }}>
              <div className="v15-source-grid-lines" aria-hidden="true" />
              {showSignalFlow ? <TopologyRoutes /> : null}
              <div className="v15-source-node-stack">
                {sourceNodes.length ? sourceNodes.map((node) => (
                  <button
                    type="button"
                    className={node.id === selectedAdapterId ? `v15-source-node ${node.tone} selected` : `v15-source-node ${node.tone}`}
                    aria-pressed={node.id === selectedAdapterId}
                    key={node.id}
                    onClick={() => selectAdapter(node.id)}
                  >
                    <span className="v15-source-node-icon"><node.icon size={23} /></span>
                    <span><strong>{node.label}</strong><small>{node.detail}</small></span>
                    <em>{node.lastRun}</em>
                    <i />
                  </button>
                )) : <SourceCanvasEmpty />}
              </div>
              <div className="v15-source-hub">
                <Database size={36} />
                <strong>资源聚合器</strong>
                <span>API 数据视图</span>
                <small>候选队列 {dashboard.candidates.length.toLocaleString('zh-CN')} 项</small>
              </div>
              <div className="v15-source-output-stack">
                <OutputNode icon={Layers3} label="候选队列" detail={`${dashboard.candidates.length} 待审`} tone="info" />
                <OutputNode icon={Archive} label="本地归档" detail={`${dashboard.resources.length.toLocaleString('zh-CN')} 已归档`} tone="success" />
                <OutputNode icon={CheckCircle2} label="Manifest" detail={pendingExportCount ? `${pendingExportCount} 待导出` : '就绪'} tone={pendingExportCount ? 'warning' : 'success'} />
              </div>
              <div className="v15-source-legend">
                <span><i className="active" />正常 / 可信</span><span><i className="pending" />待审查</span><span><i className="warning" />人工接力 / 警告</span><span><i className="danger" />失败 / 阻断</span>
              </div>
            </div>
          ) : view === 'list' ? (
            <AdapterList adapters={adapters} selectedAdapterId={selectedAdapterId} onSelect={selectAdapter} />
          ) : (
            <V15SourceConnectorLibrary connectors={dashboard.discovery_scope.connectors} />
          )}
          <div className="v15-source-zoom" aria-label="拓扑缩放">
            <button type="button" aria-label="缩小拓扑" disabled={view !== 'topology' || zoom <= 75} onClick={() => setZoom((value) => Math.max(75, value - 25))}><span>-</span></button>
            <strong>{zoom}%</strong>
            <button type="button" aria-label="放大拓扑" disabled={view !== 'topology' || zoom >= 125} onClick={() => setZoom((value) => Math.min(125, value + 25))}><Plus size={14} /></button>
            <button type="button" aria-label="适配画布" onClick={() => setZoom(100)}><Expand size={14} /></button>
          </div>
        </div>
      </section>

      {inspectorVisible ? <aside id="v15-source-inspector" className="v15-source-inspector" aria-label="适配器详情" onKeyDown={handleDrawerKeyDown}>
        {selectedAdapter ? (
          <SourceInspector
            adapter={selectedAdapter}
            health={selectedHealth}
            checking={checkingAdapterId === selectedAdapter.adapter_id}
            onCheck={() => void runHealthCheck(selectedAdapter.adapter_id)}
            onClose={closeInspector}
            closeButtonRef={closeButtonRef}
            onUnavailableAction={(label) => setNotice(`${label} 没有对应执行 API，未执行。`)}
          />
        ) : (
          <SourceCanvasEmpty />
        )}
      </aside> : null}

      <section className="v15-source-run-log" aria-label="资源地图执行日志">
        <div className="v15-source-log-tabs" role="tablist" aria-label="日志视图">
          <button type="button" className={logTab === 'all' ? 'active' : ''} onClick={() => setLogTab('all')}>执行日志</button>
          <button type="button" className={logTab === 'sync' ? 'active' : ''} onClick={() => setLogTab('sync')}>同步任务</button>
          <button type="button" className={logTab === 'alerts' ? 'active' : ''} onClick={() => setLogTab('alerts')}>告警中心</button>
        </div>
        <div className="v15-source-log-actions">
          <button type="button" onClick={() => setLogSeverity((value) => nextSeverity(value))}><ChevronDown size={14} />{severityLabel(logSeverity)}</button>
          <button type="button" onClick={() => setLogsCleared((current) => !current)}>{logsCleared ? '恢复视图' : '清空视图'}</button>
          <button type="button" onClick={exportLocalLogs}><Download size={14} />导出</button>
        </div>
        <div className="v15-source-log-head" role="row">
          <span>时间</span><span>级别</span><span>组件 / 适配器</span><span>事件</span><span>详情</span><span>关联 Run</span><span>耗时</span><span>结果</span><span>操作</span>
        </div>
        <div className="v15-source-log-body">
          {logsCleared ? <SourceLogEmpty label="当前本地日志视图已清空。" /> : logRows.length ? logRows.map((row) => (
            <div className="v15-source-log-row" role="row" key={row.id}>
              <span>{row.time}</span><V15SourceBadge tone={row.tone}>{row.result}</V15SourceBadge><strong>{row.component}</strong><span>{row.event}</span><span>{row.detail}</span><span>{row.runId}</span><span>{row.duration}</span><V15SourceBadge tone={row.tone}>{row.result}</V15SourceBadge>
              <button type="button" onClick={() => setSelectedLogId(row.id)}>查看</button>
            </div>
          )) : <SourceLogEmpty label="没有符合当前筛选的审计记录。" />}
        </div>
        {selectedLog ? <div className="v15-source-section v15-source-audit-card" role="status"><SourceFact label="审计详情" value={selectedLog.detail} /></div> : null}
      </section>
      {notice ? <div role="status" className="v15-source-notice">{notice}</div> : null}
    </div>
  )
}

function SourceInspector({ adapter, health, checking, onCheck, onClose, closeButtonRef, onUnavailableAction }: { adapter: SourceAdapter; health?: AdapterHealth; checking: boolean; onCheck: () => void; onClose: () => void; closeButtonRef: RefObject<HTMLButtonElement | null>; onUnavailableAction: (label: string) => void }) {
  const matrix = v15SourceCapabilityMatrix(adapter)
  return <>
    <div className="v15-source-drawer-head"><div><span>适配器详情：{adapter.label}</span><h2>{adapter.category} connector</h2></div><div><button type="button" title="从 API 刷新健康状态" aria-label="健康检查" disabled={checking} onClick={onCheck}><Radio size={15} /></button><button ref={closeButtonRef} type="button" data-v15-drawer-close="sources" title="关闭适配器详情" aria-label="关闭适配器详情" onClick={onClose}><X size={15} /></button></div></div>
    <div className="v15-source-inspector-status">
      <SourceMetric label="连接状态" value={health ? healthStatusLabel(health.status) : sourceStatusLabel(adapter.status)} tone={health ? healthTone(health.status) : sourceTone(adapter.status)} />
      <SourceMetric label="健康检查" value={health ? formatDate(health.checked_at) : '当前视图未检查'} tone={health ? healthTone(health.status) : 'info'} />
      <SourceMetric label="剩余配额" value={health?.rate_limit_remaining === undefined || health.rate_limit_remaining === null ? 'API 未报告' : `${health.rate_limit_remaining}`} tone="info" />
    </div>
    <div className="v15-source-section"><div className="v15-source-section-title"><span>能力矩阵</span><small>{matrix.filter((item) => item.available).length}/{matrix.length}</small></div><div className="v15-source-capability-grid">{matrix.map((item) => <span className={item.available ? 'enabled' : 'disabled'} key={item.key}>{item.label}{item.available ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}</span>)}</div></div>
    <div className="v15-source-section"><div className="v15-source-section-title"><span>允许操作</span><small>仅公开 / 已授权</small></div><div className="v15-source-action-pills">{matrix.filter((item) => item.available).map((item) => <button type="button" key={item.key} onClick={() => onUnavailableAction(item.label)}>{item.label}</button>)}</div></div>
    <div className="v15-source-section"><div className="v15-source-section-title"><span>适配器边界</span><ShieldCheck size={15} /></div><div className="v15-source-boundary-grid">{adapter.boundary_rules.map((rule) => <span key={rule}><i className="success" />{rule}</span>)}</div></div>
    <div className="v15-source-section v15-source-audit-card"><div className="v15-source-section-title"><span>来源与审计</span><button type="button" onClick={onCheck} disabled={checking}>{checking ? '检查中' : '健康检查'}</button></div><SourceFact label="最近运行" value={adapter.last_run_at ? formatDate(adapter.last_run_at) : 'API 未报告'} /><SourceFact label="最近执行" value={health?.latest_run_id ?? 'API 未报告'} /><SourceFact label="最近错误" value={health?.latest_error ?? 'API 未报告'} /><SourceFact label="检查时间" value={health ? formatDate(health.checked_at) : '尚未在当前视图检查'} /></div>
  </>
}

export function V15SourceConnectorLibrary({ connectors }: { connectors?: SearchConnectorDescriptor[] }) {
  return (
    <section className="v15-source-connector-library" aria-label="发现连接器能力">
      <div className="v15-source-section-title">
        <span>发现连接器能力</span>
        <small>{connectors === undefined ? '数据不可用' : `${connectors.length} 项`}</small>
      </div>
      {connectors === undefined ? (
        <div className="v15-source-empty-inspector">
          <Network size={24} />
          <strong>连接器能力数据不可用</strong>
          <span>旧版 dashboard 未提供 connectors；已保留现有适配器运行记录，未推断连接状态。</span>
        </div>
      ) : connectors.length ? (
        <div className="v15-source-connector-rows">
          {connectors.map((connector) => (
            <article className="v15-source-connector-row" data-connector-source={connector.source_id} key={connector.source_id}>
              <div className="v15-source-section-title">
                <span>{connector.display_name}</span>
                <small>{connector.source_id}</small>
              </div>
              <div className="v15-source-inspector-status">
                <SourceMetric label="连接器类型" value={connectorKindLabel(connector.connector_kind)} tone="info" />
                <SourceMetric label="实际可用性" value={connectorAvailabilityLabel(connector.availability)} tone={connectorAvailabilityTone(connector.availability)} />
                <SourceMetric label="目标平台" value={connectorPlatformLabel(connector.target_platform)} tone="info" />
              </div>
              <div className="v15-source-boundary-grid">
                <span><i className="success" />{connector.boundary}</span>
                {connector.connector_kind === 'manual_relay' ? <span><i className="warning" />{manualRelayOwnership(connector)}</span> : null}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="v15-source-empty-inspector">
          <Network size={24} />
          <strong>当前未报告连接器</strong>
          <span>connectors 列表为空，未推断任何连接或健康状态。</span>
        </div>
      )}
    </section>
  )
}

function SourceCanvasEmpty() { return <div className="v15-source-empty-inspector"><Network size={30} /><strong>没有符合筛选的适配器</strong><span>调整筛选条件后继续查看来源路由。</span></div> }
function SourceLogEmpty({ label }: { label: string }) { return <div className="v15-source-empty-inspector"><Network size={24} /><strong>{label}</strong></div> }

function AdapterList({ adapters, selectedAdapterId, onSelect }: { adapters: SourceAdapter[]; selectedAdapterId: string; onSelect: (id: string) => void }) {
  return <div className="v15-source-node-stack" style={{ position: 'relative', top: 'auto', left: 'auto', width: 'auto', maxHeight: 'none', padding: 20 }}>{adapters.length ? adapters.map((adapter) => { const Icon = sourceIcon(adapter); return <button type="button" className={adapter.adapter_id === selectedAdapterId ? `v15-source-node ${sourceTone(adapter.status)} selected` : `v15-source-node ${sourceTone(adapter.status)}`} key={adapter.adapter_id} onClick={() => onSelect(adapter.adapter_id)}><span className="v15-source-node-icon"><Icon size={23} /></span><span><strong>{adapter.label}</strong><small>{adapter.category} / {sourceStatusLabel(adapter.status)}</small></span><em>{adapter.last_run_at ? formatDate(adapter.last_run_at) : '未运行'}</em><i /></button> }) : <SourceCanvasEmpty />}</div>
}

function TopologyRoutes() { return <svg className="v15-source-routes" viewBox="0 0 900 500" preserveAspectRatio="none" aria-hidden="true"><path className="warning" d="M210 80 C310 80 305 170 420 190" /><path className="active" d="M210 150 C316 150 326 222 420 232" /><path className="active" d="M210 218 C318 218 336 246 420 252" /><path className="active" d="M210 286 C318 286 336 270 420 270" /><path className="pending" d="M210 354 C318 354 334 296 420 292" /><path className="success" d="M548 276 C624 286 666 286 742 286" /></svg> }
function OutputNode({ icon: Icon, label, detail, tone }: { icon: IconType; label: string; detail: string; tone: V15SourceTone }) { return <div className={`v15-source-output-node ${tone}`}><Icon size={22} /><span><strong>{label}</strong><small>{detail}</small></span><i /></div> }
function SourceMetric({ label, value, tone }: { label: string; value: string; tone: V15SourceTone }) { return <span className={`v15-source-metric ${tone}`}><small>{label}</small><strong>{value}</strong></span> }
function SourceFact({ label, value }: { label: string; value: string }) { return <div className="v15-source-fact"><span>{label}</span><strong>{value}</strong></div> }
function V15SourceBadge({ tone, children }: { tone: V15SourceTone; children: ReactNode }) { return <span className={`v15-source-badge ${tone}`}>{children}</span> }

function buildSourceNodes(adapters: SourceAdapter[]) { return adapters.slice(0, 8).map((adapter) => ({ id: adapter.adapter_id, icon: sourceIcon(adapter), label: adapter.label, detail: sourceStatusLabel(adapter.status), lastRun: adapter.last_run_at ? formatDate(adapter.last_run_at) : '未运行', tone: sourceTone(adapter.status) })) }
function buildLogRows(events: AuditEvent[]) { return events.map((event) => ({ id: event.event_id, time: formatDate(event.timestamp), component: event.task_or_resource, event: v15AuditActionLabel(event.action), detail: v15AuditDetailLabel(event), runId: '未关联', duration: event.duration_ms ? `${(event.duration_ms / 1000).toFixed(2)}s` : '-', result: auditResultLabel(event.result), tone: auditTone(event.result), rawResult: event.result })) }
function filterLogRows(rows: ReturnType<typeof buildLogRows>, tab: LogTab, severity: LogSeverity) {
  return rows.filter((row) => {
    const belongsToTab = tab === 'all'
      || (tab === 'sync' && /adapter|health|sync|connector/i.test(`${row.component} ${row.event}`))
      || (tab === 'alerts' && row.rawResult !== 'ok')
    return belongsToTab && (severity === 'all' || row.rawResult === severity)
  })
}
function nextSeverity(value: LogSeverity): LogSeverity { return value === 'all' ? 'warning' : value === 'warning' ? 'blocked' : value === 'blocked' ? 'failed' : value === 'failed' ? 'ok' : 'all' }
function severityLabel(value: LogSeverity) { return value === 'all' ? '全部级别' : auditResultLabel(value) }
function adapterFilterLabel(filter: AdapterFilter) { return filter === 'all' ? '全部' : sourceStatusLabel(filter) }
function sourceIcon(adapter: SourceAdapter): IconType { if (adapter.adapter_id === 'manual-link') return Link2; if (adapter.adapter_id === 'github' || adapter.category.toLowerCase().includes('code')) return Code2; if (adapter.adapter_id === 'rss') return Rss; if (adapter.category.toLowerCase().includes('archive')) return Database; return adapter.status === 'needs_human' ? Link2 : Globe2 }
function sourceTone(status: SourceAdapter['status']): V15SourceTone { return status === 'ready' ? 'success' : status === 'needs_human' ? 'warning' : 'danger' }
function sourceStatusLabel(status: SourceAdapter['status']) { return status === 'ready' ? '正常' : status === 'needs_human' ? '需人工接力' : status === 'disabled' ? '已停用' : '已阻断' }
function connectorKindLabel(kind: SearchConnectorDescriptor['connector_kind']) { return kind === 'public_api' ? '公开 API' : kind === 'web_index' ? '网页索引' : kind === 'local_index' ? '本地索引' : '人工接力' }
function connectorAvailabilityLabel(availability: SearchConnectorDescriptor['availability']) { return availability === 'ready' ? '可用' : availability === 'unconfigured' ? '未配置' : availability === 'degraded' ? '降级' : '已阻断' }
function connectorAvailabilityTone(availability: SearchConnectorDescriptor['availability']): V15SourceTone { return availability === 'ready' ? 'success' : availability === 'blocked' ? 'danger' : 'warning' }
function connectorPlatformLabel(platform: SearchConnectorDescriptor['target_platform']) {
  const labels: Record<SearchConnectorDescriptor['target_platform'], string> = {
    web: '通用网页',
    github: 'GitHub',
    gitee: 'Gitee',
    arxiv: 'arXiv',
    bilibili: '哔哩哔哩',
    wechat: '微信公众号',
    zhihu: '知乎',
    csdn: 'CSDN',
    baidu_netdisk: '百度网盘',
    quark_netdisk: '夸克网盘',
    local: '本地资源库',
  }
  return labels[platform]
}
function manualRelayOwnership(connector: SearchConnectorDescriptor) {
  const accountBoundary = '登录、验证码、2FA 与账号访问由用户控制'
  if (connector.target_platform === 'wechat') return `${accountBoundary}；公众号/平台内搜索由用户完成。`
  if (connector.target_platform === 'baidu_netdisk' || connector.target_platform === 'quark_netdisk') return `${accountBoundary}；网盘保存与获取由用户完成。`
  return `${accountBoundary}；平台内搜索与后续获取由用户完成。`
}
function healthTone(status: AdapterHealth['status']): V15SourceTone { return status === 'healthy' ? 'success' : status === 'degraded' ? 'warning' : 'danger' }
function healthStatusLabel(status: AdapterHealth['status']) { return status === 'healthy' ? '健康' : status === 'degraded' ? '降级' : '离线' }
function auditTone(result: AuditEvent['result']): V15SourceTone { return result === 'ok' ? 'success' : result === 'warning' ? 'warning' : 'danger' }
function auditResultLabel(result: AuditEvent['result']) { return result === 'ok' ? '成功' : result === 'warning' ? '注意' : result === 'blocked' ? '阻断' : '失败' }
function formatDate(value: string) { const date = new Date(value); return Number.isNaN(date.getTime()) ? 'API 未报告' : date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) }
