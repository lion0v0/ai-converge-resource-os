import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import {
  AlertTriangle,
  Archive,
  Copy,
  Database,
  Download,
  FileCheck2,
  FileJson,
  FileText,
  Filter,
  GitBranch,
  Info,
  PanelRightOpen,
  RotateCcw,
  Search,
  ShieldCheck,
  UserRound,
  X,
} from 'lucide-react'
import {
  v15AuditActionLabel,
  v15AuditDetailLabel,
  v15AuditEventRows,
  v15AuditFilterCounts,
  v15AuditSelectedEvent,
  v15AuditSignalChain,
  type V15AuditFilter,
  type V15AuditTone,
} from './lib/audit'
import { loadAuditEventPage } from './lib/api'
import type { AuditEvent, Dashboard } from './lib/schemas'
import { useInspectionDrawer } from './lib/useInspectionDrawer'
import { useWorkspaceStore } from './store/useWorkspaceStore'

type IconType = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>

const filterLabels: Array<{ id: V15AuditFilter; label: string }> = [
  { id: 'all', label: '全部事件' },
  { id: 'risk', label: '风险' },
  { id: 'manual', label: '人工接力' },
  { id: 'failed', label: '失败' },
  { id: 'archived', label: '归档' },
  { id: 'export', label: '导出' },
  { id: 'redacted', label: '已脱敏' },
]

export function V15AuditPage({ dashboard }: { dashboard: Dashboard }) {
  const setRecommendedBackgroundMode = useWorkspaceStore((state) => state.setRecommendedBackgroundMode)
  const [filter, setFilter] = useState<V15AuditFilter>('all')
  const [selectedEventId, setSelectedEventId] = useState('audit_manifest_warning')
  const [query, setQuery] = useState('')
  const [auditActionStatus, setAuditActionStatus] = useState('')
  const [pagedEvents, setPagedEvents] = useState<AuditEvent[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasLoadedAuditPage, setHasLoadedAuditPage] = useState(false)
  const [isLoadingAuditPage, setIsLoadingAuditPage] = useState(false)
  const { inspectorVisible, openerRef, closeButtonRef, closeInspector, openInspector, handleDrawerKeyDown } = useInspectionDrawer()
  const displayEvents = useMemo(() => mergeAuditEvents(dashboard.audit_events, pagedEvents), [dashboard.audit_events, pagedEvents])
  const counts = v15AuditFilterCounts(displayEvents)
  const rows = v15AuditEventRows(displayEvents, filter).filter((row) => {
    const normalized = query.trim().toLowerCase()
    return !normalized || [row.action, row.resource, row.resultLabel].some((value) => value.toLowerCase().includes(normalized))
  })
  const selected = v15AuditSelectedEvent(displayEvents, selectedEventId)
  const selectedActionLabel = selected ? v15AuditActionLabel(selected.action) : '等待事件'
  const chain = v15AuditSignalChain(selected)
  const warningCount = displayEvents.filter((event) => event.result === 'warning').length
  const failedCount = displayEvents.filter((event) => event.result === 'failed' || event.result === 'blocked').length

  useEffect(() => {
    setRecommendedBackgroundMode('signal-flow')
  }, [setRecommendedBackgroundMode])

  useEffect(() => {
    if (displayEvents.length && !displayEvents.some((event) => event.event_id === selectedEventId)) {
      setSelectedEventId(displayEvents[0].event_id)
    }
  }, [displayEvents, selectedEventId])

  const loadMoreAuditEvents = async () => {
    if (isLoadingAuditPage || (hasLoadedAuditPage && !nextCursor)) return
    setIsLoadingAuditPage(true)
    setAuditActionStatus('正在从本地 API 加载审计事件...')
    try {
      const page = await loadAuditEventPage({ cursor: hasLoadedAuditPage ? nextCursor ?? undefined : undefined, limit: 50 })
      setPagedEvents((current) => mergeAuditEvents(current, page.items))
      setNextCursor(page.next_cursor)
      setHasLoadedAuditPage(true)
      setAuditActionStatus(page.next_cursor ? '已加载更多审计事件。' : '审计历史已全部加载。')
    } catch (error) {
      setAuditActionStatus(error instanceof Error ? `审计历史加载失败：${error.message}` : '审计历史加载失败。')
    } finally {
      setIsLoadingAuditPage(false)
    }
  }

  return (
    <div className={inspectorVisible ? 'v15-audit' : 'v15-audit drawer-collapsed'} data-page="risk-audit">
      {!inspectorVisible ? (
        <button
          ref={openerRef}
          type="button"
          className="v15-drawer-open-control"
          data-v15-drawer-open="audit"
          aria-label="打开风险审计检查舱"
          aria-controls="v15-audit-inspector"
          aria-expanded={false}
          title="打开风险审计检查舱"
          onClick={openInspector}
        >
          <PanelRightOpen size={16} />
        </button>
      ) : null}
      <section className="v15-audit-ledger-panel" aria-label="风险审计事件账本">
        <div className="v15-audit-toolbar">
          <div className="v15-audit-filter-tabs">
            {filterLabels.map((item) => (
              <button
                type="button"
                className={filter === item.id ? 'active' : ''}
                aria-pressed={filter === item.id}
                key={item.id}
                onClick={() => setFilter(item.id)}
              >
                {item.label}<em>{counts[item.id]}</em>
              </button>
            ))}
          </div>
          <label className="v15-audit-search">
            <Search size={15} />
            <input aria-label="搜索审计事件" placeholder="搜索资源 / 动作 / 结果" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <button type="button" className="v15-audit-icon-button" aria-label="筛选审计事件" title="请使用当前页面的类型和关键词筛选" disabled>
            <Filter size={15} />
          </button>
          <button type="button" className="v15-audit-export-button" title="当前版本不导出审计日志" disabled>
            <Download size={15} />导出审计日志
          </button>
        </div>
        {auditActionStatus ? <p className="v15-audit-action-status" role="status" aria-live="polite">{auditActionStatus}</p> : null}

        <div className="v15-audit-table" role="table" aria-label="append-only 脱敏审计日志">
          <div className="v15-audit-head" role="row">
            <span>时间戳</span>
            <span>角色</span>
            <span>动作</span>
            <span>资源</span>
            <span>结果</span>
            <span>耗时</span>
            <span>脱敏状态</span>
          </div>
          <div className="v15-audit-body">
            {rows.map((row) => (
              <button
                type="button"
                className={row.id === selected?.event_id ? `v15-audit-row selected ${row.tone}` : `v15-audit-row ${row.tone}`}
                aria-pressed={row.id === selected?.event_id}
                key={row.id}
                onClick={() => {
                  setSelectedEventId(row.id)
                  openInspector()
                }}
              >
                <span>{row.time}</span>
                <span className="v15-audit-actor">
                  {row.actorLabel === '系统' ? <FileCheck2 size={15} /> : <UserRound size={15} />}
                  {row.actorLabel}
                </span>
                <strong>{row.action}</strong>
                <span>{row.resource}</span>
                <V15AuditBadge tone={row.tone}>{row.resultLabel}</V15AuditBadge>
                <span>{row.duration}</span>
                <span className="v15-audit-redacted"><ShieldCheck size={15} />{row.redactionLabel}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="v15-audit-pagination">
          <span>已加载 {displayEvents.length.toLocaleString('zh-CN')} 条</span>
          <span>{hasLoadedAuditPage ? nextCursor ? '还有更多历史记录' : '已加载全部历史' : '可从本地 API 读取更多历史'}</span>
          <button type="button" disabled={isLoadingAuditPage || (hasLoadedAuditPage && !nextCursor)} onClick={() => void loadMoreAuditEvents()}>
            {isLoadingAuditPage ? '加载中...' : hasLoadedAuditPage && !nextCursor ? '已全部加载' : hasLoadedAuditPage ? '继续加载' : '加载历史记录'}
          </button>
        </div>
      </section>

      {inspectorVisible ? <aside id="v15-audit-inspector" className="v15-audit-inspector" aria-label="风险审计检查舱" onKeyDown={handleDrawerKeyDown}>
        <div className="v15-audit-drawer-head">
          <div>
            <span>{selected?.result === 'warning' ? 'Manifest 校验警告' : '审计事件检查'}</span>
            <h2>{selected ? selectedActionLabel : '等待审计事件'}</h2>
          </div>
          <button ref={closeButtonRef} type="button" data-v15-drawer-close="audit" aria-label="关闭审计检查舱" title="关闭审计检查舱" onClick={closeInspector}><X size={16} /></button>
        </div>

        <div className="v15-audit-risk-summary">
          <SourceChainMini />
          <AuditFact label="权限范围" value="个人研究 / 仅自己可见" />
          <AuditFact label="安全扫描" value={warningCount ? `未发现高危风险（${warningCount} 条中风险）` : '未发现风险'} />
          <AuditFact label="去重依据" value="内容哈希 / 文件指纹 / 名称规范化" />
          <AuditFact label="证据链" value="查看证据包（7 项）" />
          <AuditFact label="审计备注" value={selected ? v15AuditDetailLabel(selected) : '等待选择事件'} />
          <AuditFact label="可回滚点" value="归档完成（21:18:56）" />
          <AuditFact label="人工接力" value={selected?.actor === 'user' ? '用户确认，未托管凭据' : '未涉及'} />
          <AuditFact label="Manifest 校验" value={selected ? `v2025.05.19 · ${selected.result === 'ok' ? '通过' : '需复核'}` : '等待'} />
          <AuditFact label="授权说明" value="仅用于个人学习与研究，不对外分发。" />
          <AuditFact label="归档哈希" value="sha256: 3f3e2c6b7a9d..." />
          <AuditFact label="本地路径" value="/archive/2025/05/19/论文合集/" />
          <AuditFact label="敏感信息已脱敏" value={selected?.redacted ? '已脱敏' : '未脱敏，需处理'} />
        </div>

        <div className="v15-audit-action-box">
          <button type="button" className="primary" title="请在资源库对具体归档执行校验" disabled><RotateCcw size={16} />重新校验</button>
          <button type="button" title="审计事件不可变，当前版本不提供资源回滚" disabled><GitBranch size={16} />回滚到可回滚点</button>
        </div>
      </aside> : null}

      <section className="v15-audit-chain-panel" aria-label="事件链路信号流">
        <div className="v15-audit-chain-head">
          <div>
            <span>事件链路（信号流模式）</span>
            <strong>选中事件：{selectedActionLabel}（{selected ? formatTime(selected.timestamp) : '--:--'}）</strong>
          </div>
          <div>
            <button type="button" title="当前使用固定的脱敏信号流" disabled><Filter size={14} />显示设置</button>
            <button type="button" title="当前版本不提供独立全屏链路视图" disabled><Copy size={14} />全屏</button>
          </div>
        </div>
        <div className="v15-audit-chain-flow">
          {chain.map((step, index) => (
            <div className={`v15-audit-chain-step ${step.tone}`} key={step.label}>
              <StepIcon label={step.label} />
              <span>
                <strong>{step.label}</strong>
                <small>{step.detail}</small>
                <em>{step.time}</em>
              </span>
              {index < chain.length - 1 ? <b /> : null}
            </div>
          ))}
        </div>
      </section>

      <div className="v15-audit-status-rail" aria-label="审计状态摘要">
        <span><ShieldCheck size={15} />脱敏事件 {counts.redacted}</span>
        <span><AlertTriangle size={15} />风险 {counts.risk}</span>
        <span><Info size={15} />失败 {failedCount}</span>
        <span><FileJson size={15} />Manifest 事件 {counts.export}</span>
      </div>
    </div>
  )
}

function V15AuditBadge({ tone, children }: { tone: V15AuditTone; children: ReactNode }) {
  return <span className={`v15-audit-badge ${tone}`}>{children}</span>
}

function AuditFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="v15-audit-fact">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function SourceChainMini() {
  const items = [
    { icon: FileText, label: '来源' },
    { icon: Database, label: '候选' },
    { icon: Download, label: '获取' },
    { icon: Archive, label: '归档' },
    { icon: ShieldCheck, label: 'Manifest' },
  ]
  return (
    <div className="v15-audit-source-chain" aria-label="来源链路">
      {items.map((item, index) => (
        <span key={item.label}>
          <item.icon size={18} />
          <small>{item.label}</small>
          {index < items.length - 1 ? <i /> : null}
        </span>
      ))}
    </div>
  )
}

function StepIcon({ label }: { label: string }) {
  const icons: Record<string, IconType> = {
    来源: FileText,
    候选: Database,
    获取: Download,
    归档: Archive,
    Manifest: ShieldCheck,
  }
  const Icon = icons[label] ?? FileJson
  return <Icon size={24} />
}

function mergeAuditEvents(...groups: AuditEvent[][]): AuditEvent[] {
  const events = new Map<string, AuditEvent>()
  groups.flat().forEach((event) => events.set(event.event_id, event))
  return [...events.values()].sort((left, right) => new Date(left.timestamp).getTime() - new Date(right.timestamp).getTime())
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
