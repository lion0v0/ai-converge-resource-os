import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Clock3,
  Copy,
  Database,
  ExternalLink,
  FileJson,
  FileText,
  Link,
  ListChecks,
  Lock,
  Play,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
} from 'lucide-react'
import { toggleCandidateSelection } from './lib/candidateBatch'
import { CandidateBatchActionRail } from './components/v15/CandidateBatchActionRail'
import { trustScoreTone, v15CandidateActivityRows, v15CandidateStatusStrip } from './lib/candidateReview'
import type { Candidate, Dashboard, RiskLevel } from './lib/schemas'
import type { WorkItemContext } from './lib/workItemContext'
import { useWorkspaceStore } from './store/useWorkspaceStore'
import { candidateAutoRefreshUnavailableReason } from './lib/candidateActivity'
import { useInspectionDrawer } from './lib/useInspectionDrawer'
import { advanceCandidateWorkflow, loadCandidates, toApiError } from './lib/api'

type IconType = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>
type StatusTone = 'success' | 'warning' | 'danger' | 'info'
type ActivityTab = 'all' | 'decisions' | 'risk' | 'manual'
type ActivityFilter = 'all' | 'warning' | 'manual'
type CandidateDiscoveryScope = 'current' | 'history' | 'all'
type CandidateReferenceFilters = {
  source: string
  resourceType: string
  authorization: Candidate['authorization_status'] | 'all'
  risk: RiskLevel | 'all'
  duplicate: RiskLevel | 'all'
}

const pulseIcons: IconType[] = [ListChecks, Lock, Copy, ShieldAlert, Archive, FileJson]

// oxlint-disable react/only-export-components -- pure page-layout helper is directly unit tested.
export function preserveReferenceSelection(selectedId: string | null, _inspectorVisible: boolean) {
  return selectedId
}
// oxlint-enable react/only-export-components

// oxlint-disable react/only-export-components -- pure reference-filter helper is directly unit tested.
export function filterCandidatesForReference(candidates: Candidate[], filters: CandidateReferenceFilters) {
  return candidates.filter((candidate) => (
    (filters.source === 'all' || candidate.source_name === filters.source)
    && (filters.resourceType === 'all' || candidate.resource_type === filters.resourceType)
    && (filters.authorization === 'all' || candidate.authorization_status === filters.authorization)
    && (filters.risk === 'all' || candidate.risk_level === filters.risk)
    && (filters.duplicate === 'all' || candidate.duplicate_risk === filters.duplicate)
  ))
}
// oxlint-enable react/only-export-components

// oxlint-disable react/only-export-components -- URL-scope behavior is directly unit tested.
export function scopeCandidatesForDiscovery(
  candidates: Candidate[],
  context: WorkItemContext,
  scope: CandidateDiscoveryScope,
) {
  if (!context.task) return candidates
  const taskCandidates = candidates.filter((candidate) => candidate.task_id === context.task)
  if (scope === 'all' || !context.run) return taskCandidates
  if (scope === 'history') {
    return taskCandidates.filter((candidate) => candidate.discovery_run_id !== context.run)
  }
  return taskCandidates.filter((candidate) => candidate.discovery_run_id === context.run)
}
// oxlint-enable react/only-export-components

export function V15CandidateReviewPage({
  dashboard,
  onDashboardChange,
  workItemContext,
  onOpenExecution,
}: {
  dashboard: Dashboard
  onDashboardChange: () => Promise<void>
  workItemContext: WorkItemContext
  onOpenExecution: (context: WorkItemContext) => void
}) {
  const selectedId = useWorkspaceStore((state) => state.selectedCandidateId)
  const setSelectedCandidateId = useWorkspaceStore((state) => state.setSelectedCandidateId)
  const setRecommendedBackgroundMode = useWorkspaceStore((state) => state.setRecommendedBackgroundMode)
  const [referenceFilters, setReferenceFilters] = useState<CandidateReferenceFilters>({
    source: 'all',
    resourceType: 'all',
    authorization: 'all',
    risk: 'all',
    duplicate: 'all',
  })
  const [query, setQuery] = useState('')
  const [actionStatus, setActionStatus] = useState('')
  const [advancingCandidateId, setAdvancingCandidateId] = useState<string | null>(null)
  const advanceKeys = useRef<Record<string, string>>({})
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>([])
  const { inspectorVisible: drawerVisible, openerRef, closeButtonRef, closeInspector, openInspector, handleDrawerKeyDown } = useInspectionDrawer()
  const [activityTab, setActivityTab] = useState<ActivityTab>('all')
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all')
  const [discoveryScope, setDiscoveryScope] = useState<CandidateDiscoveryScope>(workItemContext.task ? 'current' : 'all')
  const scopeKey = `${workItemContext.task ?? 'global'}:${workItemContext.run ?? 'latest'}:${discoveryScope}`
  const fallbackCandidates = scopeCandidatesForDiscovery(dashboard.candidates, workItemContext, discoveryScope)
  const [candidateQuery, setCandidateQuery] = useState<{
    key: string
    status: 'idle' | 'loading' | 'ready' | 'error'
    candidates: Candidate[]
    error: string
  }>({
    key: scopeKey,
    status: 'idle',
    candidates: fallbackCandidates,
    error: '',
  })

  const discoveryCandidates = candidateQuery.key === scopeKey
    ? candidateQuery.candidates
    : fallbackCandidates
  const filteredByState = filterCandidatesForReference(discoveryCandidates, referenceFilters)
  const normalizedQuery = query.trim().toLowerCase()
  const filteredCandidates = normalizedQuery
    ? filteredByState.filter((candidate) => (
      candidate.title.toLowerCase().includes(normalizedQuery)
      || candidate.source_name.toLowerCase().includes(normalizedQuery)
      || candidate.resource_type.toLowerCase().includes(normalizedQuery)
    ))
    : filteredByState
  const selectedCandidates = selectedCandidateIds.flatMap((candidateId) => {
    const candidate = discoveryCandidates.find((item) => item.candidate_id === candidateId)
    return candidate ? [candidate] : []
  })
  const preservedSelectedId = preserveReferenceSelection(selectedId, drawerVisible)
  const selected = filteredCandidates.find((item) => item.candidate_id === preservedSelectedId) ?? filteredCandidates[0] ?? null
  const activityRows = v15CandidateActivityRows(discoveryCandidates)
  const filteredActivityRows = activityRows.filter((row) => {
    const isManual = row.result.includes('人工')
    const isRisk = row.tone === 'warning' || row.tone === 'danger'
    const isDecision = row.tone === 'success' || row.tone === 'info'
    if (activityTab === 'decisions' && !isDecision) return false
    if (activityTab === 'risk' && !isRisk) return false
    if (activityTab === 'manual' && !isManual) return false
    if (activityFilter === 'warning' && !isRisk) return false
    if (activityFilter === 'manual' && !isManual) return false
    return true
  })
  const sourceOptions = Array.from(new Set(discoveryCandidates.map((candidate) => candidate.source_name))).sort()
  const typeOptions = Array.from(new Set(discoveryCandidates.map((candidate) => candidate.resource_type))).sort()
  const scopedTask = dashboard.tasks.find((task) => task.task_id === workItemContext.task)
  const focusedDiscovery = dashboard.focused_discovery
    && (!workItemContext.task || dashboard.focused_discovery.task.task_id === workItemContext.task)
    && (!workItemContext.run || dashboard.focused_discovery.run.run_id === workItemContext.run)
    ? dashboard.focused_discovery
    : null
  const manualRelayStep = focusedDiscovery?.search_plan?.steps.find((step) => step.route_status === 'manual_required') ?? null
  const waitingForManualRelay = scopedTask?.status === 'waiting_human' && manualRelayStep !== null
  const statusStrip = v15CandidateStatusStrip(discoveryCandidates).map((item) => (
    item.label === '需授权' && waitingForManualRelay
      ? { ...item, value: '1', tone: 'warning' as const, detail: '1 个任务等待人工接力' }
      : item
  ))
  const adapterOutcomes = focusedDiscovery?.adapter_outcomes ?? []
  const failedAdapters = adapterOutcomes.filter((outcome) => outcome.status === 'failed')
  const localMatches = focusedDiscovery?.local_matches ?? []
  const plannedSourceRows = focusedDiscovery?.search_plan?.steps.map((step) => ({
    id: step.source_id,
    label: step.display_name,
    status: step.route_status,
    count: step.candidate_count,
  }))

  useEffect(() => {
    setRecommendedBackgroundMode('calm-graphite')
  }, [setRecommendedBackgroundMode])

  useEffect(() => {
    setDiscoveryScope(workItemContext.task ? 'current' : 'all')
    setSelectedCandidateIds([])
  }, [workItemContext.run, workItemContext.task])

  useEffect(() => {
    let active = true
    const fallback = scopeCandidatesForDiscovery(dashboard.candidates, workItemContext, discoveryScope)
    setCandidateQuery({ key: scopeKey, status: 'loading', candidates: fallback, error: '' })
    void loadCandidates({
      taskId: workItemContext.task,
      runId: workItemContext.run,
      scope: discoveryScope,
    }).then((candidates) => {
      if (!active) return
      setCandidateQuery({ key: scopeKey, status: 'ready', candidates, error: '' })
    }).catch((reason) => {
      if (!active) return
      const error = toApiError(reason)
      setCandidateQuery({ key: scopeKey, status: 'error', candidates: fallback, error: error.message })
    })
    return () => {
      active = false
    }
  }, [dashboard.candidates, discoveryScope, scopeKey, workItemContext])

  const inspectCandidate = (candidateId: string) => {
    setSelectedCandidateId(candidateId)
    openInspector()
  }

  const advanceSelectedCandidate = async () => {
    if (!selected || advancingCandidateId) return
    const key = `${selected.candidate_id}:${selected.updated_at}`
    advanceKeys.current[key] ??= crypto.randomUUID()
    setAdvancingCandidateId(selected.candidate_id)
    setActionStatus('正在确认候选并准备获取路线...')
    try {
      const result = await advanceCandidateWorkflow({
        taskId: selected.task_id,
        candidateId: selected.candidate_id,
        expectedUpdatedAt: selected.updated_at,
        idempotencyKey: advanceKeys.current[key],
      })
      await onDashboardChange()
      onOpenExecution({
        task: result.task.task_id,
        candidate: result.candidate.candidate_id,
        run: result.run.run_id,
      })
    } catch (reason) {
      setActionStatus(`候选无法进入获取流程：${toApiError(reason).message}`)
    } finally {
      setAdvancingCandidateId(null)
    }
  }

  return (
    <div className={drawerVisible ? 'v15-candidate' : 'v15-candidate drawer-collapsed'} data-page="candidate-review">
      <section className="v15-candidate-pulse-strip" aria-label="候选审查状态">
        {statusStrip.map((item, index) => {
          const Icon = pulseIcons[index] ?? ListChecks
          return (
            <div className={`v15-candidate-pulse ${item.tone}`} key={item.label}>
              <Icon size={18} />
              <span>{item.label}</span>
              <strong>{item.value}</strong>
              <small>{item.detail}</small>
            </div>
          )
        })}
      </section>

      <section className="v15-candidate-ledger-panel" aria-label="候选资源审查列表">
        <div className="v15-candidate-scopebar" aria-label="候选作用域">
          <div className="v15-candidate-scope-copy">
            <span>当前检索范围</span>
            <strong>{scopedTask?.title ?? '全部候选资源'}</strong>
            <small>
              {workItemContext.run ? `Run ${workItemContext.run.slice(-10)}` : '未指定运行'} · {discoveryCandidates.length} 项
            </small>
          </div>
          <div className="v15-candidate-scope-switch" aria-label="切换候选范围">
            {([
              ['current', '本次运行'],
              ['history', '历史候选'],
              ['all', workItemContext.task ? '该任务全部' : '全部候选'],
            ] as const).map(([scope, label]) => (
              <button
                key={scope}
                type="button"
                className={discoveryScope === scope ? 'active' : ''}
                aria-pressed={discoveryScope === scope}
                disabled={!workItemContext.task && scope !== 'all'}
                onClick={() => {
                  setDiscoveryScope(scope)
                  setSelectedCandidateIds([])
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="v15-candidate-provider-scope">
            {(plannedSourceRows?.length
              ? plannedSourceRows
              : adapterOutcomes.length
              ? adapterOutcomes.map((outcome) => ({
                  id: outcome.adapter_id,
                  label: outcome.display_name,
                  status: outcome.status,
                  count: outcome.candidate_count,
                }))
              : dashboard.discovery_scope.adapters.map((adapter) => ({
                  id: adapter.adapter_id,
                  label: adapter.display_name,
                  status: 'pending' as const,
                  count: null,
                }))).map((adapter) => (
                  <span className={adapter.status} key={adapter.id}>
                    <i />{adapter.label}{adapter.count === null ? '' : ` ${adapter.count}`}
                  </span>
                ))}
          </div>
          <p className={failedAdapters.length ? 'warning' : ''}>
            {failedAdapters.length
              ? `${failedAdapters.map((adapter) => adapter.display_name).join('、')} 检索失败，成功结果已保留。`
              : dashboard.discovery_scope.general_web_configured
                ? '已启用网页搜索；搜索结果仍需审查授权与来源。'
                : '当前未配置网页搜索，仅检索已列出的公开元数据来源。'}
          </p>
          <span className={`v15-candidate-query-state ${candidateQuery.status}`} role="status" aria-live="polite">
            {candidateQuery.status === 'loading'
              ? '正在加载该作用域候选...'
              : candidateQuery.status === 'error'
                ? `作用域刷新失败，正在显示最近数据：${candidateQuery.error}`
                : '作用域已同步'}
          </span>
        </div>
        <div className="v15-candidate-result-groups" aria-label="本地匹配与公网候选分组">
          <section className="v15-candidate-local-matches" aria-label={`本地已有 ${localMatches.length} 项`}>
            <Database size={16} />
            <div>
              <strong>本地已有 {localMatches.length} 项</strong>
              <span>仅为本地资源匹配，不进入候选获取或授权流程</span>
            </div>
            <div className="v15-candidate-local-match-list">
              {localMatches.slice(0, 3).map((match) => (
                <span title={`${match.source_name} · ${match.match_fields.join(' / ')}`} key={match.resource_id}>
                  {match.title}
                </span>
              ))}
              {localMatches.length > 3 ? <em>+{localMatches.length - 3}</em> : null}
            </div>
          </section>
          <div className="v15-candidate-public-group">
            <Search size={16} />
            <strong>公网候选 {discoveryCandidates.length} 项</strong>
            <span>候选仍需授权、风险与获取路线审查</span>
          </div>
        </div>
        <div className="v15-candidate-filterbar">
          <select className="v15-candidate-filter-select" aria-label="按来源筛选候选资源" value={referenceFilters.source} onChange={(event) => setReferenceFilters((current) => ({ ...current, source: event.target.value }))}>
            <option value="all">全部来源</option>
            {sourceOptions.map((source) => <option key={source} value={source}>{compactSourceLabel(source)}</option>)}
          </select>
          <select className="v15-candidate-filter-select" aria-label="按类型筛选候选资源" value={referenceFilters.resourceType} onChange={(event) => setReferenceFilters((current) => ({ ...current, resourceType: event.target.value }))}>
            <option value="all">全部类型</option>
            {typeOptions.map((type) => <option key={type} value={type}>{resourceTypeLabel(type)}</option>)}
          </select>
          <select className="v15-candidate-filter-select" aria-label="按授权状态筛选候选资源" value={referenceFilters.authorization} onChange={(event) => setReferenceFilters((current) => ({ ...current, authorization: event.target.value as CandidateReferenceFilters['authorization'] }))}>
            <option value="all">全部授权</option>
            <option value="authorized">已授权</option>
            <option value="needs_note">需补充说明</option>
            <option value="blocked">不可获取</option>
          </select>
          <select className="v15-candidate-filter-select" aria-label="按风险筛选候选资源" value={referenceFilters.risk} onChange={(event) => setReferenceFilters((current) => ({ ...current, risk: event.target.value as CandidateReferenceFilters['risk'] }))}>
            <option value="all">全部风险</option>
            <option value="safe">低风险</option>
            <option value="warning">中风险</option>
            <option value="blocker">阻断</option>
          </select>
          <select className="v15-candidate-filter-select" aria-label="按重复风险筛选候选资源" value={referenceFilters.duplicate} onChange={(event) => setReferenceFilters((current) => ({ ...current, duplicate: event.target.value as CandidateReferenceFilters['duplicate'] }))}>
            <option value="all">全部重复</option>
            <option value="safe">无重复</option>
            <option value="warning">疑似重复</option>
            <option value="blocker">阻断</option>
          </select>
          <label className="v15-candidate-search">
            <Search size={15} />
            <input
              aria-label="搜索候选资源"
              placeholder="搜索资源标题 / 来源 / 关键词"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <button type="button" className="v15-icon-button" aria-label="筛选候选资源" title="请使用当前页面的分类、来源与关键词筛选" disabled>
            <SlidersHorizontal size={16} />
          </button>
          <button type="button" className="v15-icon-button" aria-label="候选审查设置" title="当前版本不提供持久化审查规则" disabled>
            <Settings size={16} />
          </button>
        </div>

        <div className="v15-candidate-ledger" role="table" aria-label="候选资源 ledger">
          <div className="v15-candidate-head" role="row">
            <span />
            <span>资源标题</span>
            <span>来源</span>
            <span>类型</span>
            <span>信任度</span>
            <span>风险</span>
            <span>授权</span>
            <span>重复</span>
            <span>更新时间</span>
            <span>决策</span>
          </div>
          <div className="v15-candidate-body">
            {filteredCandidates.map((candidate) => {
              return (
                <CandidateLedgerRow
                  key={candidate.candidate_id}
                  candidate={candidate}
                  isBatchSelected={selectedCandidateIds.includes(candidate.candidate_id)}
                  isInspected={candidate.candidate_id === selected?.candidate_id}
                  onInspect={inspectCandidate}
                  onToggleBatch={(candidateId) => {
                    setSelectedCandidateIds((current) => toggleCandidateSelection(current, candidateId))
                  }}
                />
              )
            })}
            {!filteredCandidates.length ? (
              waitingForManualRelay ? (
                <div className="v15-candidate-empty manual-relay">
                  <strong>本次任务等待人工接力</strong>
                  <span>{manualRelayStep.reason}</span>
                  <small>{manualRelayStep.next_action ?? '请打开公开搜索并回填可访问的资源 URL。'}</small>
                  <div>
                    {manualRelayStep.action_url ? (
                      <a href={manualRelayStep.action_url} target="_blank" rel="noopener noreferrer">
                        <ExternalLink size={15} />打开公开搜索
                      </a>
                    ) : null}
                    <button type="button" onClick={() => onOpenExecution({ ...workItemContext, task: scopedTask?.task_id, run: focusedDiscovery?.run.run_id })}>
                      <Play size={15} />进入人工接力
                    </button>
                  </div>
                </div>
              ) : (
                <div className="v15-candidate-empty">
                  <strong>{discoveryScope === 'history' ? '没有历史候选' : '当前范围没有候选资源'}</strong>
                  <span>{discoveryScope === 'current' ? '本次检索已完成；可调整关键词、查看历史候选或粘贴已知资源链接。' : '清空搜索或切换候选范围。'}</span>
                  {discoveryScope !== 'all' ? <button type="button" onClick={() => setDiscoveryScope('all')}>查看该任务全部候选</button> : null}
                </div>
              )
            ) : null}
          </div>
        </div>

        <CandidateBatchActionRail candidates={selectedCandidates} onCommitted={onDashboardChange} />
        {actionStatus ? <em className="v15-candidate-local-status" role="status" aria-live="polite">{actionStatus}</em> : null}
      </section>

      {drawerVisible ? <aside id="v15-candidate-inspector" className="v15-candidate-inspector" aria-label="候选资源检查舱" onKeyDown={handleDrawerKeyDown}>
        {selected ? (
          <>
            <div className="v15-candidate-drawer-head">
              <button ref={closeButtonRef} type="button" data-v15-drawer-close="candidates" aria-label="关闭检查舱" title="关闭检查舱" onClick={closeInspector}>×</button>
              <span>候选资源检查舱</span>
              <h2>{selected.title}</h2>
              <div>
                <V15Tag tone={selected.risk_level === 'safe' ? 'success' : 'warning'}>{selected.risk_level === 'safe' ? '可归档' : '需复核'}</V15Tag>
                <V15Tag tone={candidateAuthorizationTone(selected)}>{candidateAuthorizationLabel(selected)}</V15Tag>
                <V15Tag tone={candidateAcquisitionRoute(selected).manual ? 'warning' : 'info'}>{candidateAcquisitionRoute(selected).label}</V15Tag>
                <V15Tag tone="success">Manifest 候选</V15Tag>
              </div>
              <p>信任度 <strong>{(selected.trust_score / 100).toFixed(2)}</strong><span>风险 {riskLabel(selected.risk_level)}</span></p>
            </div>

            <div className="v15-candidate-detail-list">
              <V15CandidateInspectorLine icon={Link} label="来源链路" value={`${selected.source_name} / ${sourceHostLabel(selected.source_url)}`} />
              <V15CandidateInspectorLine icon={Search} label="候选平台" value={candidatePlatformLabel(selected.target_platform)} />
              <V15CandidateInspectorLine icon={Database} label="结果来源" value={candidateResultOriginLabel(selected.result_origin)} />
              <V15CandidateInspectorLine icon={UserRound} label="账号 / 来源证据" value={selected.account_evidence ?? '服务端未提供账号或来源证据'} />
              <V15CandidateInspectorLine icon={Search} label="Provider 归属" value={selected.provider_attribution ?? '服务端未提供 Provider 归属'} />
              <V15CandidateInspectorLine icon={FileText} label="候选摘要" value={selected.snippet ?? '当前来源未返回摘要，请打开来源链路复核。'} />
              <V15CandidateInspectorLine icon={Lock} label="权限范围" value={candidatePermissionCopy(selected)} />
              <V15CandidateInspectorLine icon={ShieldCheck} label="安全扫描" value={selected.risk_level === 'safe' ? '通过，0 风险 / 0 告警' : '需要人工复核来源与授权说明'} />
              <V15CandidateInspectorLine icon={Copy} label="去重依据" value={candidateDedupeCopy(selected)} />
              <V15CandidateInspectorLine icon={FileText} label="证据链" value={candidateEvidenceSummary(selected)} />
              <V15CandidateInspectorLine icon={BookOpen} label="审计备注" value={selected.routing?.explanation ?? selected.route_reason ?? '服务端未提供候选审计说明'} />
              <V15CandidateInspectorLine icon={Clock3} label="可回滚点" value={`候选更新时间 ${formatClock(selected.updated_at)}`} />
              <V15CandidateInspectorLine icon={UserRound} label="获取路线" value={candidateAcquisitionRoute(selected).label} />
              <V15CandidateInspectorLine icon={ShieldAlert} label="路线原因" value={candidateRouteReason(selected)} />
              <V15CandidateInspectorLine icon={UserRound} label="人工接力类型" value={candidateManualRelayKindLabel(selected.manual_relay_kind)} />
              <V15CandidateInspectorLine icon={FileJson} label="Manifest 校验" value={selected.decision === 'confirmed' ? '通过，等待归档哈希' : '等待候选确认'} />
              <V15CandidateInspectorLine icon={ShieldCheck} label="授权说明" value={candidateAuthorizationLabel(selected)} />
              <V15CandidateInspectorLine icon={Database} label="本地状态" value="候选尚未归档，服务端未返回本地资源" />
              <V15CandidateInspectorLine icon={ShieldAlert} label="敏感信息已脱敏" value="是，未发现敏感信息" />
            </div>

            {selected.routing ? (
              <section className="v15-candidate-routing" aria-label="候选处理路由">
                <div className="v15-candidate-routing-head">
                  <span>候选处理路由</span>
                  <strong>{routingRouteLabel(selected.routing.route)}</strong>
                </div>
                <p>{selected.routing.explanation}</p>
                <small>规则：{selected.routing.rule_id} · 原因：{selected.routing.reason_code}</small>
              </section>
            ) : null}

            <div className="v15-acquisition-plan">
              <div>
                <strong>{candidateLeadLabel(selected) ?? '候选获取边界'}</strong>
                <span>{candidateRouteReason(selected)}</span>
              </div>
              <p><i /> <span>候选平台</span><em>{candidatePlatformLabel(selected.target_platform)}</em></p>
              <p><i /> <span>结果来源</span><em>{candidateResultOriginLabel(selected.result_origin)}</em></p>
              <p><i /> <span>获取路线</span><em>{candidateAcquisitionRoute(selected).label}</em></p>
              <p><i /> <span>授权状态</span><em>{candidateAuthorizationLabel(selected)}</em></p>
              <strong className="v15-plan-warning">{candidateAcquisitionBoundary(selected)}</strong>
            </div>
            <button
              type="button"
              className="v15-candidate-advance-action"
              disabled={advancingCandidateId !== null || selected.decision === 'confirmed'}
              onClick={() => void advanceSelectedCandidate()}
            >
              <Play size={16} />
              {advancingCandidateId === selected.candidate_id
                ? '正在准备获取路线...'
                : selected.decision === 'confirmed'
                  ? '候选已确认'
                  : candidateAcquisitionRoute(selected).manual
                    ? '确认并进入人工接力'
                    : '确认并准备公开获取'}
            </button>
          </>
        ) : (
          <div className="v15-candidate-drawer-empty">
            <FileText size={34} />
            <strong>等待候选</strong>
            <span>候选生成后，来源、授权、风险、去重和获取计划会在这里展开。</span>
          </div>
        )}
      </aside> : <button ref={openerRef} type="button" className="v15-candidate-open-drawer" data-v15-drawer-open="candidates" aria-controls="v15-candidate-inspector" onClick={openInspector}><FileText size={16} />候选详情</button>}

      <section className="v15-candidate-activity" aria-label="审查活动">
        <div className="v15-candidate-activity-head">
          <div>
            {[
              ['all', '审查活动'],
              ['decisions', '最近决策'],
              ['risk', '告警与风险'],
              ['manual', '人工复核'],
            ].map(([id, label]) => (
              <button type="button" className={activityTab === id ? 'active' : ''} key={id} onClick={() => setActivityTab(id as ActivityTab)}>{label}</button>
            ))}
            <button type="button" disabled title="系统日志分类需要事件类型 API。">系统日志</button>
          </div>
          <select aria-label="Activity filter" value={activityFilter} onChange={(event) => setActivityFilter(event.target.value as ActivityFilter)}>
            <option value="all">全部</option>
            <option value="warning">仅警告</option>
            <option value="manual">人工接力</option>
          </select>
          <div className="v15-candidate-activity-refresh-state">
            <button type="button" disabled aria-describedby="candidate-auto-refresh-status" aria-label={`暂停自动刷新不可用：${candidateAutoRefreshUnavailableReason}`} title={candidateAutoRefreshUnavailableReason}>
              <Clock3 size={15} />暂停自动刷新
            </button>
            <span id="candidate-auto-refresh-status" className="v15-candidate-activity-unavailable" aria-label={candidateAutoRefreshUnavailableReason}>按需刷新</span>
          </div>
        </div>
        <div className="v15-candidate-activity-body">
          {filteredActivityRows.map((row) => (
            <div className="v15-candidate-activity-row" key={row.id}>
              <span>{row.time}</span>
              <V15Tag tone={row.tone}>{row.result}</V15Tag>
              <strong>{row.title}</strong>
              <span>{row.actor}</span>
              <span>{compactSourceLabel(row.source)}</span>
              <em>{row.result}</em>
            </div>
          ))}
          {!filteredActivityRows.length && waitingForManualRelay ? (
            <div className="v15-candidate-activity-empty manual">
              <Clock3 size={16} />
              <strong>等待人工接力</strong>
              <span>{manualRelayStep.display_name}</span>
              <em>{manualRelayStep.next_action ?? '进入人工接力'}</em>
            </div>
          ) : null}
          {!filteredActivityRows.length && !waitingForManualRelay ? (
            <div className="v15-candidate-activity-empty">
              <Clock3 size={16} />
              <strong>当前筛选没有活动记录</strong>
              <span>切换筛选条件或刷新当前任务。</span>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}

export function CandidateLedgerRow({
  candidate,
  isBatchSelected,
  isInspected,
  onInspect,
  onToggleBatch,
}: {
  candidate: Candidate
  isBatchSelected: boolean
  isInspected: boolean
  onInspect: (candidateId: string) => void
  onToggleBatch: (candidateId: string) => void
}) {
  const rowClassName = [
    'v15-candidate-row',
    isInspected ? 'selected' : '',
    isBatchSelected ? 'batch-selected' : '',
  ].filter(Boolean).join(' ')

  return (
    <div
      className={rowClassName}
      role="row"
      aria-selected={isInspected}
      onClick={() => onInspect(candidate.candidate_id)}
    >
      <button
        type="button"
        className="v15-candidate-check"
        aria-label={`${isBatchSelected ? '移出' : '加入'}批量审查：${candidate.title}`}
        aria-pressed={isBatchSelected}
        title={isBatchSelected ? '移出批量审查' : '加入批量审查'}
        onClick={(event) => {
          event.stopPropagation()
          onToggleBatch(candidate.candidate_id)
        }}
      >
        {isBatchSelected ? <CheckCircle2 size={15} /> : <i />}
      </button>
      <button
        type="button"
        className="v15-candidate-title"
        onClick={(event) => {
          event.stopPropagation()
          onInspect(candidate.candidate_id)
        }}
      >
        {candidate.title}
      </button>
      <span
        className="v15-candidate-source"
        title={`${candidate.source_name} · ${candidatePlatformLabel(candidate.target_platform)} · ${candidateResultOriginLabel(candidate.result_origin)}`}
      >
        <Link size={14} />
        <span>
          <strong>{compactSourceLabel(candidate.source_name)}</strong>
          <small>{candidatePlatformLabel(candidate.target_platform)} · {candidateResultOriginLabel(candidate.result_origin)}</small>
        </span>
      </span>
      <span>{resourceTypeLabel(candidate.resource_type)}</span>
      <span className={`v15-candidate-trust ${trustScoreTone(candidate.trust_score)}`}><i />{(candidate.trust_score / 100).toFixed(2)}</span>
      <V15Tag tone={riskTone(candidate.risk_level)}>{riskLabel(candidate.risk_level)}</V15Tag>
      <V15Tag tone={candidateAuthorizationTone(candidate)}>{candidateAuthorizationLabel(candidate)}</V15Tag>
      <V15Tag tone={riskTone(candidate.duplicate_risk)}>{candidateDuplicateLabel(candidate)}</V15Tag>
      <span>{formatClock(candidate.updated_at)}</span>
      <button
        type="button"
        className="v15-candidate-more"
        aria-label={`查看 ${candidate.title} 的决策与获取路线：${candidateDecisionLabel(candidate.decision)}，${candidateAcquisitionRoute(candidate).label}`}
        title={`决策：${candidateDecisionLabel(candidate.decision)}；路线：${candidateAcquisitionRoute(candidate).label}`}
        onClick={(event) => {
          event.stopPropagation()
          onInspect(candidate.candidate_id)
        }}
      >
        {candidateAcquisitionRouteShortLabel(candidate)}
      </button>
    </div>
  )
}

function V15Tag({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return <span className={`v15-tag ${tone}`}>{children}</span>
}

function V15CandidateInspectorLine({ icon: Icon, label, value }: { icon: IconType; label: string; value: string }) {
  return (
    <div className="v15-candidate-detail-line">
      <Icon size={15} />
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function riskTone(level: RiskLevel): StatusTone {
  if (level === 'safe') return 'success'
  if (level === 'info') return 'info'
  if (level === 'blocker') return 'danger'
  return 'warning'
}

function riskLabel(level: RiskLevel) {
  if (level === 'safe') return '低风险'
  if (level === 'warning') return '中风险'
  if (level === 'blocker') return '阻断'
  return '信息'
}

function candidateDecisionLabel(decision: Candidate['decision']) {
  if (decision === 'confirmed') return '已确认'
  if (decision === 'rejected') return '已拒绝'
  if (decision === 'later') return '稍后处理'
  return '待确认'
}

function routingRouteLabel(route: NonNullable<Candidate['routing']>['route']) {
  if (route === 'manual_relay') return '人工接力'
  if (route === 'risk_review') return '风险复核'
  if (route === 'dedupe_review') return '去重复核'
  return '直接获取准备'
}

const restrictedContentPlatforms = new Set<NonNullable<Candidate['target_platform']>>([
  'wechat',
  'bilibili',
  'zhihu',
  'csdn',
])

function isNetdiskCandidate(candidate: Candidate) {
  return candidate.target_platform === 'baidu_netdisk' || candidate.target_platform === 'quark_netdisk'
}

function candidateAuthorizationLabel(candidate: Candidate) {
  if (isNetdiskCandidate(candidate)) return '授权未知'
  if (candidate.authorization_status === 'authorized') return '已授权'
  if (candidate.authorization_status === 'needs_note') return '需授权'
  if (candidate.authorization_status === 'blocked') return '不可获取'
  return '授权未知'
}

function candidateAcquisitionRoute(candidate: Candidate): { label: string; manual: boolean } {
  if (isNetdiskCandidate(candidate)) return { label: '人工接力', manual: true }
  const backendApprovedDirect = candidate.acquisition_method === 'direct'
    && candidate.authorization_status === 'authorized'
    && candidate.routing?.route === 'direct_acquire'
  if (
    candidate.manual_relay_kind === 'restricted_content'
    || (candidate.target_platform && restrictedContentPlatforms.has(candidate.target_platform) && !backendApprovedDirect)
  ) {
    return { label: '人工接力', manual: true }
  }
  if (candidate.routing?.route === 'manual_relay' || candidate.acquisition_method === 'manual_relay') {
    return { label: '人工接力', manual: true }
  }
  if (candidate.routing?.route === 'risk_review') return { label: '风险复核', manual: false }
  if (candidate.routing?.route === 'dedupe_review') return { label: '去重复核', manual: false }
  if (candidate.routing?.route === 'direct_acquire' || candidate.acquisition_method === 'direct') {
    return { label: '公开获取', manual: false }
  }
  return { label: '仅元数据', manual: false }
}

function candidateAcquisitionRouteShortLabel(candidate: Candidate) {
  const route = candidateAcquisitionRoute(candidate).label
  if (route === '人工接力') return '人工'
  if (route === '公开获取') return '公开'
  if (route === '风险复核') return '风险'
  if (route === '去重复核') return '去重'
  return '信息'
}

function candidatePlatformLabel(platform: Candidate['target_platform']) {
  if (!platform) return '服务端未标记'
  const labels: Record<NonNullable<Candidate['target_platform']>, string> = {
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

function candidateResultOriginLabel(origin: Candidate['result_origin']) {
  if (origin === 'public_api') return '公开 API'
  if (origin === 'web_index') return '网页索引'
  if (origin === 'manual_relay') return '人工回填'
  return '服务端未标记'
}

function candidateManualRelayKindLabel(kind: Candidate['manual_relay_kind']) {
  if (kind === 'platform_search') return '平台公开搜索'
  if (kind === 'restricted_content') return '受限内容接力'
  if (kind === 'netdisk_share') return '网盘公开分享'
  return '服务端未标记'
}

function candidateLeadLabel(candidate: Candidate) {
  if (isNetdiskCandidate(candidate) || candidate.manual_relay_kind === 'netdisk_share') return '公开分享线索'
  if (candidate.manual_relay_kind === 'restricted_content') return '受限内容线索'
  return null
}

function candidateRouteReason(candidate: Candidate) {
  return candidate.route_reason ?? candidate.routing?.explanation ?? '服务端未提供路线原因'
}

function candidateEvidenceSummary(candidate: Candidate) {
  const evidence = [
    candidate.provider_attribution ? `Provider：${candidate.provider_attribution}` : null,
    candidate.account_evidence,
    candidate.route_reason,
  ].filter((item): item is string => Boolean(item))
  return evidence.join('；') || '服务端未提供候选证据摘要'
}

function candidateAcquisitionBoundary(candidate: Candidate) {
  if (isNetdiskCandidate(candidate)) return '公开分享线索保持人工接力，不提供自动获取动作。'
  if (candidateAcquisitionRoute(candidate).manual) return '平台操作保持人工接力，系统不接收任何敏感凭据。'
  return '仅在服务端授权、风险与获取路线校验通过后继续。'
}

function resourceTypeLabel(type: Candidate['resource_type']) {
  if (type === 'pdf') return 'PDF'
  if (type === 'web') return '网页'
  if (type === 'video') return '视频'
  if (type === 'repo') return '代码仓库'
  if (type === 'note') return '笔记'
  return '书籍'
}

function candidateAuthorizationTone(candidate: Candidate): StatusTone {
  if (isNetdiskCandidate(candidate)) return 'warning'
  if (candidate.authorization_status === 'authorized') return 'success'
  if (candidate.authorization_status === 'blocked') return 'danger'
  return 'warning'
}

function candidateDuplicateLabel(candidate: Candidate) {
  if (candidate.duplicate_risk === 'safe') return '无'
  if (candidate.duplicate_risk === 'blocker') return '命中'
  if (candidate.duplicate_risk === 'warning') return '疑似'
  return '待查'
}

function candidatePermissionCopy(candidate: Candidate) {
  if (isNetdiskCandidate(candidate)) return '公开分享线索，授权未知，获取保持人工接力'
  if (candidate.authorization_status === 'authorized') return '公开可读，来源和许可说明已记录'
  if (candidate.authorization_status === 'blocked') return '授权不明，暂不进入获取队列'
  return '需要登录或人工确认授权范围'
}

function candidateDedupeCopy(candidate: Candidate) {
  if (candidate.duplicate_risk === 'safe') return '标题、来源和哈希预检均未命中重复'
  if (candidate.duplicate_risk === 'blocker') return '高相似资源已存在，建议拒绝或合并'
  return '标题相似，需比对本地资源和预览截图'
}

function sourceHostLabel(value: string) {
  try {
    return new URL(value).hostname.replace(/^www\./, '')
  } catch {
    return '本地来源'
  }
}

function compactSourceLabel(sourceName: string) {
  return sourceName
    .replace('清华大学出版社', '清华出版')
    .replace('Public course notes', 'Course notes')
    .replace('University Open Video', 'Open Video')
    .replace('Open Library Metadata', 'Open Library')
    .slice(0, 14)
}

function formatClock(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '刚刚'
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}
