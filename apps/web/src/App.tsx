import { Component, useEffect, useRef, useState, type ComponentType, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import {
  ArrowRight,
  Archive,
  Bell,
  BookOpen,
  Bot,
  Box,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  Clock3,
  Code2,
  Command,
  Copy,
  Database,
  Download,
  FileJson,
  FileText,
  Globe2,
  Home,
  KeyRound,
  Link,
  ListChecks,
  Lock,
  LoaderCircle,
  Map,
  PanelRightOpen,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Rss,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Upload,
  UserRound,
  X,
  XCircle,
} from 'lucide-react'
import { confirmManualRelay, createAccountMetadata, createTask, discoverTaskCandidates, exportManifest, loadCandidates, loadDashboard, loadRunSteps, previewDiscoveryPlan, previewManifest, resetLocalDemoState, retryDiscoverySource, toApiError, updateCandidateDecision } from './lib/api'
import { candidateReviewMetrics, trustScoreTone, type CandidateMetricTone } from './lib/candidateReview'
import { initialWorkbenchQueryState, refreshWorkbenchQuery, type WorkbenchQueryState } from './data/workbench'
import {
  completeDiscoveryUiState,
  createPendingDiscoveryUiState,
  discoveryCompletionRoute,
  discoveryUiStateFromSummary,
  failDiscoveryUiState,
  mergeDiscoveryResultIntoDashboard,
  type DiscoveryUiState,
} from './lib/discoveryUi'
import { nextFocusTrapIndex } from './lib/focusTrap'
import { v15AuditDetailLabel } from './lib/audit'
import { navBadgeForRoute } from './lib/navigation'
import { pathToRoute, routeToPath } from './lib/routes'
import { v15BackgroundModeLabel } from './lib/settingsHealth'
import { useInspectionDrawer } from './lib/useInspectionDrawer'
import { parseWorkItemContext, serializeWorkItemContext, type WorkItemContext } from './lib/workItemContext'
import { selectActiveWorkItem, workItemRoute } from './lib/workbenchPresentation'
import type { AccountMetadata, Candidate, Dashboard, Resource, RiskLevel, RouteKey, RunStep, SearchConnectorKind, SearchIntent, SearchPlan, SearchPlanPreview as SearchPlanPreviewModel, SearchRouteStatus, SourceAdapter, Task, WorkItemView } from './lib/schemas'
import { useWorkspaceStore } from './store/useWorkspaceStore'
import { WorkItemContextBar } from './components/v15/WorkItemContextBar'
import { SearchPlanPreview } from './components/v15/SearchPlanPreview'
import { V15AuditPage } from './V15AuditPage'
import { V15AccountMetadataPage } from './V15AccountMetadataPage'
import { V15CandidateReviewPage } from './V15CandidateReviewPage'
import { V15ExecutionPage } from './V15ExecutionPage'
import { V15HandoffPage } from './V15HandoffPage'
import { V15ResourceLibraryPage } from './V15ResourceLibraryPage'
import { V15SettingsPage } from './V15SettingsPage'
import { V15SourceMapPage } from './V15SourceMapPage'

type IconType = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>
type StatusTone = 'success' | 'warning' | 'danger' | 'info'
type DashboardSource = 'loading' | 'api' | 'stale' | 'unavailable'
type CandidateFilterId = 'all' | 'pending' | 'authorized' | 'manual' | 'risk' | 'confirmed'
type ResourceFilterId = 'all' | 'pdf' | 'web' | 'pendingExport' | 'duplicate' | 'risk'
type LedgerBucket = 'all' | 'waiting' | 'running' | 'done' | 'blocked'
type CommandItem = {
  label: string
  detail: string
  route: RouteKey
  icon: IconType
  taskType?: Task['task_type']
}

type HomeLedgerRow = {
  id: string
  title: string
  source: string
  stage: string
  risk: string
  progress: number
  tone: StatusTone
  updated: string
  bucket: Exclude<LedgerBucket, 'all'>
}

// oxlint-disable react/only-export-components -- exported for direct homepage contract tests.
export type HomeBatchAction = 'authorize' | 'acquire' | 'archive' | 'dedupe' | 'manifest'

export type CommandPalettePlanStatus = 'idle' | 'loading' | 'ready' | 'error'

export type KeywordPlanState = {
  query: string
  plannedQuery: string
  planStatus: CommandPalettePlanStatus
  planPreview: SearchPlanPreviewModel | null
  intentDraft: SearchIntent | null
  includeLocal: boolean
}

export type TaskSubmissionGate = {
  tryEnter: () => boolean
  finish: () => void
}

export function createTaskSubmissionGate(): TaskSubmissionGate {
  let active = false
  return {
    tryEnter: () => {
      if (active) return false
      active = true
      return true
    },
    finish: () => {
      active = false
    },
  }
}

function searchIntentFingerprint(intent: SearchIntent | null): string {
  if (!intent) return ''
  return JSON.stringify({
    mode: intent.mode,
    platforms: intent.platforms,
    account_or_source: intent.account_or_source,
    keywords: intent.keywords,
    resource_types: intent.resource_types,
    language: intent.language,
    time_range: intent.time_range,
    include_local: intent.include_local,
    access_expectation: intent.access_expectation,
    parse_confidence: intent.parse_confidence,
    needs_user_review: intent.needs_user_review,
  })
}

export function isSearchPlanCurrent(state: KeywordPlanState): boolean {
  if (state.planStatus !== 'ready' || !state.planPreview || !state.intentDraft) return false
  if (state.plannedQuery !== state.query || state.includeLocal !== state.intentDraft.include_local) return false

  const previewIntent = searchIntentFingerprint(state.planPreview.intent)
  return previewIntent === searchIntentFingerprint(state.intentDraft)
    && previewIntent === searchIntentFingerprint(state.planPreview.plan.intent)
}

export function invalidateKeywordPlanForIntentEdit(
  state: KeywordPlanState,
  intentDraft: SearchIntent,
  includeLocal: boolean,
): KeywordPlanState {
  return {
    ...state,
    planStatus: 'idle',
    planPreview: null,
    intentDraft: { ...intentDraft, include_local: includeLocal },
    includeLocal,
  }
}

export function nextKeywordPlanAction(state: KeywordPlanState): 'invalid_query' | 'preview_query' | 'preview_intent' | 'start' | 'wait' {
  if (state.planStatus === 'loading') return 'wait'
  if (isSearchPlanCurrent(state)) return 'start'
  if (!state.intentDraft && !state.query.trim()) return 'invalid_query'
  if (state.plannedQuery !== state.query) return 'preview_query'
  return state.intentDraft ? 'preview_intent' : 'preview_query'
}

export function referenceShellLayout(width: number) {
  if (width >= 1536) return { rail: 'expanded', inspector: 'persistent' } as const
  if (width >= 1280) return { rail: 'expanded', inspector: 'overlay' } as const
  return { rail: 'icon', inspector: 'overlay' } as const
}

type ContextHelpCopy = {
  title: string
  currentStep: string
  nextAction: string
  safety: string
}

const sharedHelpSafety = '登录、验证码、2FA、网盘和账号访问只由你手动完成，系统不保存凭据。'

const contextHelpByRoute: Record<RouteKey, Omit<ContextHelpCopy, 'safety'>> = {
  home: {
    title: '工作台帮助',
    currentStep: '发现 → 候选审查 → 获取或人工接力 → 归档 → Manifest',
    nextAction: '按 Ctrl K 输入关键词。任务启动后先确认检索来源、运行结果和失败项。',
  },
  candidates: {
    title: '候选审查帮助',
    currentStep: '核对当前任务候选的来源、授权、风险和重复证据。',
    nextAction: '只确认已核实的候选；需要登录或授权时转入人工接力。',
  },
  sources: {
    title: '来源地图帮助',
    currentStep: '检查已配置适配器的能力、范围和最近健康状态。',
    nextAction: '先处理离线或未配置来源，再重新运行发现任务。',
  },
  execution: {
    title: '获取执行帮助',
    currentStep: '执行已确认候选的安全获取计划，或等待人工接力。',
    nextAction: '查看当前步骤和失败原因；敏感授权在浏览器中手动完成。',
  },
  library: {
    title: '资源库帮助',
    currentStep: '检查本地归档、校验值、来源链和重复组。',
    nextAction: '补齐元数据并完成校验后，再加入 Manifest。',
  },
  handoff: {
    title: '交接导出帮助',
    currentStep: '预览并校验即将交给学习系统的 resource_manifest。',
    nextAction: '先解决阻塞项，再执行一次明确的本地导出。',
  },
  audit: {
    title: '风险审计帮助',
    currentStep: '查看脱敏、追加式的任务与资源操作记录。',
    nextAction: '从失败或阻塞事件进入对应任务，不在日志页伪造回滚。',
  },
  accounts: {
    title: '账号元数据帮助',
    currentStep: '只维护账号标签和外部密码管理器引用。',
    nextAction: '凭据、验证码和会话始终留在外部工具或人工流程中。',
  },
  settings: {
    title: '系统设置帮助',
    currentStep: '检查本地路径、保留策略、连接状态和显示偏好。',
    nextAction: '危险操作必须先预览，再使用明确确认执行。',
  },
}

export function contextHelpForRoute(route: RouteKey): ContextHelpCopy {
  return { ...contextHelpByRoute[route], safety: sharedHelpSafety }
}

export function shouldOpenContextHelp(input: {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  targetTag?: string
  contentEditable?: boolean
}) {
  const editableTag = ['INPUT', 'TEXTAREA', 'SELECT'].includes((input.targetTag ?? '').toUpperCase())
  return input.key === '?'
    && !input.ctrlKey
    && !input.metaKey
    && !input.altKey
    && !editableTag
    && !input.contentEditable
}

export function homeReferenceLayout(hasActiveWorkItem: boolean) {
  return {
    taskStrip: hasActiveWorkItem ? 'inline' : 'hidden',
    pulseAfterTask: true,
  } as const
}

export function discoveryProviderMessage(scope: Dashboard['discovery_scope']): string {
  const providerNames = scope.adapters.map((adapter) => adapter.display_name).join('、')
  const activeProviders = providerNames || '未配置公开来源'
  return scope.general_web_configured
    ? `已启用网页搜索；同时检索 ${activeProviders}。`
    : `未配置网页搜索；当前仅检索 ${activeProviders}。`
}

export function discoveryRunNextAction(
  status: string,
  candidateCount: number,
): 'observe' | 'review' | 'retry' {
  if (status === 'running' || status === 'queued') return 'observe'
  if ((status === 'succeeded' || status === 'partial_failure') && candidateCount > 0) return 'review'
  return 'retry'
}

export function discoveryRouteStatusPresentation(
  status: SearchRouteStatus,
  connectorKind: SearchConnectorKind | null,
): { label: string; tone: StatusTone } {
  if (status === 'planned') return { label: '已计划', tone: 'info' }
  if (status === 'running') return { label: '检索中', tone: 'info' }
  if (status === 'found') return { label: '已找到', tone: 'success' }
  if (status === 'empty') return { label: '无结果', tone: 'info' }
  if (status === 'unconfigured') {
    return {
      label: connectorKind === 'web_index' ? '网页索引未配置' : '来源未配置',
      tone: 'warning',
    }
  }
  if (status === 'manual_required') return { label: '需要人工接力', tone: 'warning' }
  if (status === 'platform_blocked') return { label: '平台受限', tone: 'danger' }
  if (status === 'failed') return { label: '检索失败', tone: 'danger' }
  if (status === 'skipped') return { label: '已跳过', tone: 'info' }
  return { label: '已取消', tone: 'info' }
}

export function discoveryRunPrimaryAction(state: DiscoveryUiState): {
  kind: 'observe' | 'review' | 'manual' | 'retry'
  label: string
  taskId: string
} {
  if (state.status === 'running') {
    return { kind: 'observe', label: '检索进行中', taskId: state.taskId }
  }
  if (state.status === 'waiting_human') {
    const plannedRelay = state.searchPlan?.steps.find((step) => (
      step.route_status === 'manual_required' && step.next_action
    ))
    if (plannedRelay?.next_action) {
      return { kind: 'manual', label: plannedRelay.next_action, taskId: state.taskId }
    }
    return { kind: 'observe', label: '等待服务端接力动作', taskId: state.taskId }
  }
  if ((state.status === 'succeeded' || state.status === 'partial_failure') && state.candidateCount > 0) {
    return { kind: 'review', label: '审查本次候选', taskId: state.taskId }
  }
  return { kind: 'retry', label: '重新检索', taskId: state.taskId }
}

export function referenceRouteContextSlot(route: RouteKey) {
  return route === 'home' ? 'queue' : 'none'
}

export function homeBatchActionRoute(action: HomeBatchAction): RouteKey {
  if (action === 'authorize') return 'candidates'
  if (action === 'acquire') return 'execution'
  if (action === 'archive' || action === 'dedupe') return 'library'
  return 'handoff'
}

export function homeWorkflowActionLabel(action: HomeBatchAction): string {
  if (action === 'authorize') return '审查授权'
  if (action === 'acquire') return '打开获取台'
  if (action === 'archive') return '查看归档'
  if (action === 'dedupe') return '审查重复项'
  return '打开交接台'
}

export function homeManifestStatus(dashboard: Dashboard): { value: string; detail: string } {
  if (dashboard.resources.length === 0) {
    return { value: '未知', detail: '暂无归档资源，无法判断 Manifest 状态' }
  }
  const pendingExport = dashboard.resources.filter((resource) => !resource.exported).length
  if (pendingExport > 0) {
    return { value: `待导出 ${pendingExport}`, detail: '仪表盘显示仍有资源未进入 Manifest' }
  }
  return { value: '待核验', detail: '仪表盘未返回 Manifest 校验结果' }
}

export function homeLatestSyncStatus(dashboard: Dashboard): { value: string; detail: string } {
  const latestSync = latestDashboardTimestamp(dashboard)
  if (!latestSync) return { value: '未知', detail: '仪表盘未返回可用时间戳' }
  return { value: formatClock(latestSync), detail: '来自仪表盘记录的最新时间' }
}

export function homeNextActionStatus(dashboard: Dashboard): { value: string; detail: string } {
  const needsAuthorization = dashboard.candidates.filter((candidate) => candidate.authorization_status === 'needs_note' || candidate.acquisition_method === 'manual_relay').length
  if (needsAuthorization > 0) return { value: '处理授权', detail: `${needsAuthorization} 项等待人工接力` }
  const pendingReview = dashboard.candidates.filter((candidate) => candidate.decision === 'pending').length
  if (pendingReview > 0) return { value: '审查候选', detail: `${pendingReview} 项待人工审查` }
  const pendingArchive = dashboard.resources.filter((resource) => !resource.exported).length
  if (pendingArchive > 0) return { value: '检查归档', detail: `${pendingArchive} 项尚未进入 Manifest` }
  return { value: '暂无待处理', detail: '仪表盘未显示需要人工处理的项目' }
}

type HomeLogFilter = 'all' | 'info' | 'success' | 'warning' | 'danger'

export function filterHomeLogRows<T extends { tone: string }>(rows: T[], filter: HomeLogFilter): T[] {
  return filter === 'all' ? rows : rows.filter((row) => row.tone === filter)
}

export function homeLogRowId(kind: 'audit' | 'candidate', entityId: string): string {
  return `${kind}-${entityId}`
}

export function nextResourceCanvasZoom(zoom: number): number {
  if (zoom >= 125) return 100
  return Math.min(125, zoom + 10)
}
// oxlint-enable react/only-export-components

const navItems: Array<{ route: RouteKey; label: string; icon: IconType }> = [
  { route: 'home', label: '工作台', icon: Home },
  { route: 'candidates', label: '候选审查', icon: ListChecks },
  { route: 'sources', label: '资源地图', icon: Map },
  { route: 'execution', label: '获取执行', icon: Play },
  { route: 'library', label: '资源库', icon: Database },
  { route: 'handoff', label: '交接导出', icon: Upload },
  { route: 'audit', label: '风险审计', icon: ShieldCheck },
  { route: 'accounts', label: '账号元数据', icon: KeyRound },
  { route: 'settings', label: '系统设置', icon: Settings },
]

const commandGroups: Array<{ label: string; items: CommandItem[] }> = [
  {
    label: '新建',
    items: [
      { label: '关键词找资源', detail: '从多个公开来源发现候选资源', route: 'candidates' as RouteKey, icon: Search, taskType: 'keyword' },
      { label: '粘贴已知链接', detail: '从已知路径创建获取任务', route: 'execution' as RouteKey, icon: Link, taskType: 'known_path' },
    ],
  },
  {
    label: '导航',
    items: [
      { label: '打开资源库', detail: '查看归档、去重与 Manifest 状态', route: 'library' as RouteKey, icon: Archive },
      { label: '查看等待接力', detail: '处理需要人工确认的任务', route: 'execution' as RouteKey, icon: Clock3 },
    ],
  },
  {
    label: '工作流',
    items: [
      { label: '打开 Manifest 交接', detail: '预览并确认已选资源后再执行导出', route: 'handoff' as RouteKey, icon: Upload },
    ],
  },
  {
    label: '审计',
    items: [
      { label: '查看失败任务', detail: '定位失败原因、重试与回滚记录', route: 'audit' as RouteKey, icon: ShieldAlert },
    ],
  },
  {
    label: '系统',
    items: [
      { label: '切换背景模式', detail: '调整信号流、沉静石墨与专注网格', route: 'settings' as RouteKey, icon: Radio },
    ],
  },
]

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

const emptyAccountMetadata: AccountMetadata = {
  site: '',
  account_label: '',
  external_password_manager_ref: '',
  sensitive_flow: '',
  last_relay_at: null,
  notes: '',
  extra: {},
}

function App() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [dashboardSource, setDashboardSource] = useState<DashboardSource>('loading')
  const [dashboardError, setDashboardError] = useState('')
  const [workbenchState, setWorkbenchState] = useState<WorkbenchQueryState>(initialWorkbenchQueryState)
  const workbenchStateRef = useRef<WorkbenchQueryState>(initialWorkbenchQueryState)
  const dashboardRef = useRef<Dashboard | null>(null)
  const [workItemContext, setWorkItemContext] = useState<WorkItemContext>(() => parseWorkItemContext(window.location.search))
  const [discoveryUiState, setDiscoveryUiState] = useState<DiscoveryUiState | null>(null)
  const route = useWorkspaceStore((state) => state.route)
  const commandOpen = useWorkspaceStore((state) => state.commandOpen)
  const backgroundMode = useWorkspaceStore((state) => state.backgroundMode)
  const setRoute = useWorkspaceStore((state) => state.setRoute)
  const setCommandOpen = useWorkspaceStore((state) => state.setCommandOpen)

  const reloadWorkbench = async () => {
    const nextState = await refreshWorkbenchQuery(workbenchStateRef.current)
    workbenchStateRef.current = nextState
    setWorkbenchState(nextState)
  }

  const reloadDashboard = async () => {
    try {
      const nextDashboard = await loadDashboard()
      dashboardRef.current = nextDashboard
      setDashboard(nextDashboard)
      setDashboardSource('api')
      setDashboardError('')
    } catch (reason) {
      const error = toApiError(reason)
      setDashboardSource(dashboardRef.current ? 'stale' : 'unavailable')
      setDashboardError(error.message)
      throw error
    } finally {
      void reloadWorkbench()
    }
  }

  useEffect(() => {
    void reloadDashboard().catch(() => undefined)
  }, [])

  useEffect(() => {
    setRoute(pathToRoute(window.location.pathname))
    const handlePopState = () => {
      setRoute(pathToRoute(window.location.pathname))
      setWorkItemContext(parseWorkItemContext(window.location.search))
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [setRoute])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCommandOpen(true)
      }
      if (event.key === 'Escape') {
        setCommandOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [setCommandOpen])

  const navigateRoute = (nextRoute: RouteKey, nextContext: WorkItemContext = workItemContext) => {
    setRoute(nextRoute)
    setWorkItemContext(nextContext)
    const nextPath = `${routeToPath(nextRoute)}${serializeWorkItemContext(nextContext)}`
    if (`${window.location.pathname}${window.location.search}` !== nextPath) {
      window.history.pushState({}, '', nextPath)
    }
  }

  const openWorkItem = (item: WorkItemView) => {
    navigateRoute(workItemRoute(item), { task: item.task.task_id })
  }

  const startKeywordDiscovery = (task: Task, searchPlan: SearchPlan | null = null) => {
    const pendingState = createPendingDiscoveryUiState(
      task,
      dashboardRef.current?.discovery_scope ?? { adapters: [], general_web_configured: false },
      new Date().toISOString(),
      searchPlan,
    )
    setDiscoveryUiState(pendingState)
    navigateRoute('home', { task: task.task_id })

    void (async () => {
      try {
        const result = await discoverTaskCandidates(task.task_id)
        const currentDashboard = dashboardRef.current
        if (currentDashboard) {
          const mergedDashboard = mergeDiscoveryResultIntoDashboard(currentDashboard, result)
          dashboardRef.current = mergedDashboard
          setDashboard(mergedDashboard)
          setDashboardSource('api')
          setDashboardError('')
        }
        setDiscoveryUiState(completeDiscoveryUiState(result))
        await reloadDashboard().catch(() => undefined)
        navigateRoute(discoveryCompletionRoute(result), { task: result.task.task_id, run: result.run.run_id })
      } catch (reason) {
        const error = toApiError(reason)
        setDiscoveryUiState((current) => failDiscoveryUiState(
          current?.taskId === task.task_id ? current : pendingState,
          error.message,
        ))
        await reloadDashboard().catch(() => undefined)
      }
    })()
  }

  return (
    <AppErrorBoundary>
      <div className="app-stage" data-background-mode={backgroundMode}>
        {dashboard ? (
          <AppShell
            dashboard={dashboard}
            route={route}
            setRoute={navigateRoute}
            dashboardSource={dashboardSource}
            dashboardError={dashboardError}
          >
            <PageErrorBoundary key={route}>
              <RoutePage
                dashboard={dashboard}
                route={route}
                setRoute={navigateRoute}
                dashboardSource={dashboardSource}
                onDashboardChange={reloadDashboard}
                workbenchState={workbenchState}
                workItemContext={workItemContext}
                onOpenWorkItem={openWorkItem}
                discoveryUiState={discoveryUiState}
                onStartKeywordDiscovery={startKeywordDiscovery}
              />
            </PageErrorBoundary>
          </AppShell>
        ) : (
          <WorkbenchAvailability source={dashboardSource} error={dashboardError} onRetry={() => void reloadDashboard().catch(() => undefined)} />
        )}
        {commandOpen && dashboard ? (
          <CommandPalette
            dashboard={dashboard}
            setRoute={navigateRoute}
            onDashboardChange={reloadDashboard}
            onStartKeywordDiscovery={startKeywordDiscovery}
          />
        ) : null}
      </div>
    </AppErrorBoundary>
  )
}

class AppErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: unknown) {
    console.error('Resource OS render failed', error)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="error-shell">
          <div>
            <ShieldAlert size={34} />
            <h1>工作台暂时无法渲染</h1>
            <p>本地状态仍保留。刷新页面或检查 API 后可继续。</p>
            <button type="button" className="button primary" onClick={() => window.location.reload()}>重新加载</button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

function WorkbenchAvailability({
  source,
  error,
  onRetry,
}: {
  source: DashboardSource
  error: string
  onRetry: () => void
}) {
  const unavailable = source === 'unavailable'
  return (
    <main className={unavailable ? 'v15-workbench-availability unavailable' : 'v15-workbench-availability'} aria-live="polite">
      <div className="v15-availability-mark"><Radio size={22} /></div>
      <span>{unavailable ? 'LOCAL API UNAVAILABLE' : 'CONNECTING LOCAL API'}</span>
      <h1>{unavailable ? '工作台尚未获得可信运行数据' : '正在建立资源工作台上下文'}</h1>
      <p>{unavailable ? (error || '本地 API 未返回可验证的仪表盘数据。') : '正在读取任务、候选、资源和审计状态。'}</p>
      {unavailable ? <button type="button" className="primary" onClick={onRetry}>重新连接本地 API</button> : <div className="v15-availability-skeleton"><i /><i /><i /></div>}
    </main>
  )
}

class PageErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: unknown) {
    console.error('Resource OS page render failed', error)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="page-error-panel">
          <ShieldAlert size={30} />
          <h2>当前页面暂时无法渲染</h2>
          <p>应用壳和本地状态仍保留。切换页面或刷新后可继续。</p>
          <button type="button" className="button primary" onClick={() => window.location.reload()}>
            重新加载
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

function AppShell({
  dashboard,
  route,
  setRoute,
  children,
  dashboardSource,
  dashboardError,
}: {
  dashboard: Dashboard
  route: RouteKey
  setRoute: (route: RouteKey) => void
  children: ReactNode
  dashboardSource: DashboardSource
  dashboardError: string
}) {
  const setCommandOpen = useWorkspaceStore((state) => state.setCommandOpen)
  const commandOpen = useWorkspaceStore((state) => state.commandOpen)
  const backgroundMode = useWorkspaceStore((state) => state.backgroundMode)
  const isBackgroundModeOverridden = useWorkspaceStore((state) => state.isBackgroundModeOverridden)
  const cycleBackgroundMode = useWorkspaceStore((state) => state.cycleBackgroundMode)
  const {
    inspectorVisible: helpVisible,
    openerRef: helpOpenerRef,
    closeButtonRef: helpCloseButtonRef,
    closeInspector: closeHelp,
    openInspector: openHelp,
    handleDrawerKeyDown: handleHelpKeyDown,
  } = useInspectionDrawer(false)
  const helpCopy = contextHelpForRoute(route)
  const activeTask = dashboard.tasks[0]
  const waitingTasks = dashboard.tasks.filter((task) => task.status === 'waiting_human').length
  const pendingCandidates = dashboard.candidates.filter((candidate) => candidate.decision === 'pending').length
  const pendingExports = dashboard.resources.filter((resource) => !resource.exported).length
  const apiTone = dashboardSource === 'api' ? 'success' : dashboardSource === 'loading' ? 'info' : dashboardSource === 'stale' ? 'warning' : 'danger'
  const apiLabel = dashboardSource === 'api' ? 'API 已连接' : dashboardSource === 'loading' ? '正在连接 API' : dashboardSource === 'stale' ? 'API 数据待刷新' : 'API 不可用'
  const workerTone = dashboardSource === 'api' ? 'success' : dashboardSource === 'loading' ? 'info' : dashboardSource === 'stale' ? 'warning' : 'danger'
  const workerLabel = dashboardSource === 'api' ? '本地执行通道就绪' : dashboardSource === 'loading' ? '正在连接执行通道' : dashboardSource === 'stale' ? '保留最近执行快照' : '本地执行通道不可用'
  const apiFooterLabel = dashboardSource === 'api' ? '本地 API 就绪' : dashboardSource === 'loading' ? '正在连接 API' : dashboardSource === 'stale' ? 'API 快照待刷新' : 'API 不可用'
  const latestSync = latestDashboardTimestamp(dashboard)
  const manifestReady = pendingExports === 0 ? '就绪' : `待导出 ${pendingExports}`
  const connectorLabel = dashboard.source_adapters.every((adapter) => adapter.status === 'ready') ? '连接器正常' : '连接器需接力'

  useEffect(() => {
    const handleContextHelpShortcut = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      if (!shouldOpenContextHelp({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        targetTag: target?.tagName,
        contentEditable: target?.isContentEditable,
      })) return
      event.preventDefault()
      openHelp()
    }

    window.addEventListener('keydown', handleContextHelpShortcut)
    return () => window.removeEventListener('keydown', handleContextHelpShortcut)
  }, [openHelp])

  return (
    <div className="app-shell v15-reference-shell" data-v15-reference-shell="true" data-v15-route={route}>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Sparkles size={20} />
          </div>
          <div>
            <strong>AI Converge Resource OS</strong>
            <span>AI 资源流工作台</span>
          </div>
        </div>
        <button
          className="command-composer"
          type="button"
          aria-haspopup="dialog"
          aria-expanded={commandOpen}
          onClick={() => setCommandOpen(true)}
        >
          <Search size={18} />
          <span>搜索资源、粘贴链接或输入命令...</span>
          <kbd>Ctrl K</kbd>
        </button>
        <div className="topbar-actions">
          <div className="topbar-status-grid" aria-label="系统状态概览">
            <TopbarStatus tone={apiTone} label={apiLabel} value={connectorLabel} />
            <TopbarStatus tone={pendingExports ? 'warning' : 'success'} label="Manifest" value={manifestReady} />
            <TopbarStatus tone="success" label="本地归档" value={`${dashboard.resources.length} 项`} />
            <TopbarStatus tone={latestSync ? 'info' : 'warning'} label="最新同步" value={latestSync ? formatClock(latestSync) : '等待'} />
          </div>
          <button
            type="button"
            className="background-mode-chip"
            onClick={cycleBackgroundMode}
            aria-label={`切换背景模式，当前为 ${v15BackgroundModeLabel(backgroundMode)}，${isBackgroundModeOverridden ? '手动覆盖' : '页面推荐'}`}
            title="切换背景模式"
          >
            <Radio size={16} />
            <span className="background-mode-name">{v15BackgroundModeLabel(backgroundMode)}</span>
            <small>{isBackgroundModeOverridden ? '手动' : '推荐'}</small>
          </button>
          <button
            ref={helpOpenerRef}
            type="button"
            className="context-help-trigger"
            aria-label="打开当前页面帮助"
            aria-controls="context-help-drawer"
            aria-expanded={helpVisible}
            title="当前页面帮助 (?)"
            onClick={openHelp}
          >
            <CircleHelp size={18} />
          </button>
          <Bell size={19} />
          <div className="avatar">U</div>
        </div>
      </header>

      {helpVisible ? (
        <aside
          id="context-help-drawer"
          className="context-help-drawer"
          aria-label={helpCopy.title}
          onKeyDown={handleHelpKeyDown}
        >
          <header>
            <div>
              <span>页面帮助</span>
              <h2>{helpCopy.title}</h2>
            </div>
            <button ref={helpCloseButtonRef} type="button" aria-label="关闭帮助" title="关闭帮助" onClick={closeHelp}>
              <X size={17} />
            </button>
          </header>
          <dl>
            <div>
              <dt>当前步骤</dt>
              <dd>{helpCopy.currentStep}</dd>
            </div>
            <div>
              <dt>建议下一步</dt>
              <dd>{helpCopy.nextAction}</dd>
            </div>
            <div>
              <dt>安全边界</dt>
              <dd>{helpCopy.safety}</dd>
            </div>
          </dl>
          <p><kbd>?</kbd> 随时打开，<kbd>Esc</kbd> 关闭并返回原位置。</p>
        </aside>
      ) : null}

      <aside className="nav-rail">
        <div className="nav-section">工作台</div>
        {navItems.map((item) => {
          const badge = navBadgeForRoute(item.route, dashboard)
          return (
            <button
              type="button"
              key={item.route}
              aria-label={item.label}
              title={item.label}
              className={item.route === route ? 'nav-item active' : 'nav-item'}
              onClick={() => setRoute(item.route)}
            >
              <item.icon size={18} />
              <span>{item.label}</span>
              {badge ? <em>{badge}</em> : null}
            </button>
          )
        })}
        <div className="nav-card">
          <StatusDot tone={dashboardError ? 'warning' : 'success'} label="系统状态" />
          <strong>{dashboardSource === 'stale' ? '数据待刷新' : dashboardError ? '需要检查 API' : '就绪'}</strong>
          <span>队列 {pendingCandidates + waitingTasks} · {activeTask ? taskStatusLabel(activeTask.status) : '空闲'}</span>
        </div>
      </aside>

      <main
        className={route === 'home' ? 'workbench home-workbench' : 'workbench'}
        data-v15-context-slot={referenceRouteContextSlot(route)}
      >
        <div className="workbench-content">{children}</div>
      </main>

      <footer className="telemetry-strip">
        <StatusDot tone={apiTone} label={apiFooterLabel} />
        <StatusDot tone={workerTone} label={workerLabel} />
        <StatusDot tone={pendingCandidates + waitingTasks > 0 ? 'warning' : 'success'} label={`队列 ${pendingCandidates + waitingTasks}`} />
        <StatusDot tone={pendingExports > 0 ? 'warning' : 'success'} label={pendingExports > 0 ? `Manifest 待导出 ${pendingExports}` : 'Manifest 已同步'} />
      </footer>
    </div>
  )
}

function RoutePage({
  dashboard,
  route,
  setRoute,
  dashboardSource,
  onDashboardChange,
  workbenchState,
  workItemContext,
  onOpenWorkItem,
  discoveryUiState,
  onStartKeywordDiscovery,
}: {
  dashboard: Dashboard
  route: RouteKey
  setRoute: (route: RouteKey, context?: WorkItemContext) => void
  dashboardSource: DashboardSource
  onDashboardChange: () => Promise<void>
  workbenchState: WorkbenchQueryState
  workItemContext: WorkItemContext
  onOpenWorkItem: (item: WorkItemView) => void
  discoveryUiState: DiscoveryUiState | null
  onStartKeywordDiscovery: (task: Task, searchPlan?: SearchPlan | null) => void
}) {
  if (route === 'candidates') {
    return (
      <V15CandidateReviewPage
        dashboard={dashboard}
        onDashboardChange={onDashboardChange}
        workItemContext={workItemContext}
        onOpenExecution={(context) => setRoute('execution', context)}
      />
    )
  }
  if (route === 'sources') return <V15SourceMapPage dashboard={dashboard} onDashboardRefresh={onDashboardChange} />
  if (route === 'execution') {
    return (
      <V15ExecutionPage
        dashboard={dashboard}
        onDashboardChange={onDashboardChange}
        workItemContext={workItemContext}
        onAttachedCandidate={(result) => setRoute('candidates', {
          ...workItemContext,
          task: result.task.task_id,
          candidate: result.candidate.candidate_id,
        })}
      />
    )
  }
  if (route === 'library') return (
    <V15ResourceLibraryPage
      dashboard={dashboard}
      onDashboardChange={onDashboardChange}
      workItemContext={workItemContext}
      onOpenHandoff={(context) => setRoute('handoff', context)}
    />
  )
  if (route === 'handoff') return (
    <V15HandoffPage
      dashboard={dashboard}
      onDashboardChange={onDashboardChange}
      workItemContext={workItemContext}
    />
  )
  if (route === 'audit') return <V15AuditPage dashboard={dashboard} />
  if (route === 'accounts') return <V15AccountMetadataPage dashboard={dashboard} onDashboardChange={onDashboardChange} />
  if (route === 'settings') {
    return (
      <V15SettingsPage
        dashboard={dashboard}
        dashboardSource={dashboardSource}
        onDashboardChange={onDashboardChange}
        onResetLocalDemoState={resetLocalDemoState}
      />
    )
  }
  return (
    <HomePage
      dashboard={dashboard}
      setRoute={setRoute}
      onDashboardChange={onDashboardChange}
      workbenchState={workbenchState}
      workItemContext={workItemContext}
      onOpenWorkItem={onOpenWorkItem}
      discoveryUiState={discoveryUiState}
      onStartKeywordDiscovery={onStartKeywordDiscovery}
    />
  )
}

function TopbarStatus({ tone, label, value }: { tone: StatusTone; label: string; value: string }) {
  return (
    <span className={`topbar-status-item ${tone}`}>
      <i />
      <span>{label}</span>
      <strong>{value}</strong>
    </span>
  )
}

function V15HomePage({
  dashboard,
  setRoute,
  onDashboardChange,
  workbenchState,
  workItemContext,
  onOpenWorkItem,
  discoveryUiState,
  onStartKeywordDiscovery,
}: {
  dashboard: Dashboard
  setRoute: (route: RouteKey, context?: WorkItemContext) => void
  onDashboardChange: () => Promise<void>
  workbenchState: WorkbenchQueryState
  workItemContext: WorkItemContext
  onOpenWorkItem: (item: WorkItemView) => void
  discoveryUiState: DiscoveryUiState | null
  onStartKeywordDiscovery: (task: Task, searchPlan?: SearchPlan | null) => void
}) {
  const setRecommendedBackgroundMode = useWorkspaceStore((state) => state.setRecommendedBackgroundMode)
  const setSelectedResourceId = useWorkspaceStore((state) => state.setSelectedResourceId)
  const [selectedCandidateId, setSelectedCandidateId] = useState(dashboard.candidates[0]?.candidate_id ?? '')
  const [actionStatus, setActionStatus] = useState('')
  const [isDeferringCandidate, setIsDeferringCandidate] = useState(false)
  const [retryingSourceId, setRetryingSourceId] = useState<string | null>(null)
  const { inspectorVisible, openerRef, closeButtonRef, closeInspector, openInspector, handleDrawerKeyDown } = useInspectionDrawer()
  const selectedCandidate = dashboard.candidates.find((candidate) => candidate.candidate_id === selectedCandidateId) ?? dashboard.candidates[0] ?? null
  const pendingReview = dashboard.candidates.filter((candidate) => candidate.decision === 'pending').length
  const needsAuthorization = dashboard.candidates.filter((candidate) => candidate.authorization_status === 'needs_note' || candidate.acquisition_method === 'manual_relay').length
  const failedEvents = dashboard.audit_events.filter((event) => event.result === 'failed').length
  const pendingArchive = dashboard.resources.filter((resource) => !resource.exported).length
  const highRisk = dashboard.candidates.filter((candidate) => candidate.risk_level === 'warning' || candidate.risk_level === 'blocker').length
  const selectedResource = selectedCandidate
    ? dashboard.resources.find((resource) => resource.candidate_id === selectedCandidate.candidate_id) ?? null
    : null
  const logRows = buildV15ExecutionLogs(dashboard)
  const [logFilter, setLogFilter] = useState<HomeLogFilter>('all')
  const visibleLogRows = filterHomeLogRows(logRows, logFilter)
  const manifestStatus = homeManifestStatus(dashboard)
  const latestSyncStatus = homeLatestSyncStatus(dashboard)
  const nextActionStatus = homeNextActionStatus(dashboard)
  const activeWorkItem = workbenchState.status === 'ready' || workbenchState.status === 'stale'
    ? selectActiveWorkItem(workbenchState.data, workItemContext)
    : null
  const persistedDiscoveryState = dashboard.focused_discovery
    ? discoveryUiStateFromSummary(dashboard.focused_discovery)
    : null
  const visibleDiscoveryState = discoveryUiState ?? persistedDiscoveryState
  const hasHomeContext = Boolean(visibleDiscoveryState || activeWorkItem)
  const [sourceRunSteps, setSourceRunSteps] = useState<RunStep[]>([])

  useEffect(() => {
    let cancelled = false
    if (!visibleDiscoveryState?.runId) {
      setSourceRunSteps([])
      return () => { cancelled = true }
    }
    void loadRunSteps(visibleDiscoveryState.runId)
      .then((steps) => {
        if (!cancelled) setSourceRunSteps(steps)
      })
      .catch(() => {
        if (!cancelled) setSourceRunSteps([])
      })
    return () => { cancelled = true }
  }, [visibleDiscoveryState?.runId])

  const handleBatchAction = (action: HomeBatchAction) => {
    setRoute(homeBatchActionRoute(action))
  }

  const handleRetrySource = async (runId: string, sourceId: string) => {
    setRetryingSourceId(sourceId)
    setActionStatus(`正在重新执行来源 ${sourceId}...`)
    try {
      const result = await retryDiscoverySource(runId, sourceId)
      await onDashboardChange()
      setActionStatus(
        result.partial_failure
          ? `来源 ${sourceId} 已完成，但仍有失败项。`
          : `来源 ${sourceId} 已完成，返回 ${result.candidates.length} 个候选。`,
      )
    } catch (reason) {
      setActionStatus(`来源 ${sourceId} 未能重新执行：${toApiError(reason).message}`)
    } finally {
      setRetryingSourceId(null)
    }
  }

  const handleDeferCandidate = async () => {
    if (!selectedCandidate || isDeferringCandidate) return
    if (selectedCandidate.decision === 'later') {
      setActionStatus('该候选已标记为稍后处理')
      return
    }
    setIsDeferringCandidate(true)
    setActionStatus('正在更新候选状态...')
    try {
      await updateCandidateDecision(selectedCandidate.candidate_id, 'later')
      await onDashboardChange()
      setActionStatus('已标记为稍后处理')
    } catch (error) {
      const detail = error instanceof Error ? error.message : '未知错误'
      setActionStatus(`稍后处理未完成：本地 API 未接受候选状态更新（${detail}）`)
    } finally {
      setIsDeferringCandidate(false)
    }
  }

  useEffect(() => {
    setRecommendedBackgroundMode('signal-flow')
  }, [setRecommendedBackgroundMode])

  return (
    <div
      className={[
        'v15-home',
        inspectorVisible ? '' : 'drawer-collapsed',
        hasHomeContext ? 'has-context' : '',
      ].filter(Boolean).join(' ')}
      data-background-mode="signal-flow"
      data-page="home"
    >
      <div className="v15-particles" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </div>

      {!inspectorVisible ? (
        <button
          ref={openerRef}
          type="button"
          className="v15-drawer-open-control"
          data-v15-drawer-open="home"
          aria-label="打开资源详情检查舱"
          aria-controls="v15-home-inspector"
          aria-expanded={false}
          title="打开资源详情检查舱"
          onClick={openInspector}
        >
          <PanelRightOpen size={16} />
        </button>
      ) : null}

      {visibleDiscoveryState ? (
        <DiscoveryRunStrip
          state={visibleDiscoveryState}
          runSteps={sourceRunSteps}
          onReview={() => setRoute('candidates', {
            task: visibleDiscoveryState.taskId,
            ...(visibleDiscoveryState.runId ? { run: visibleDiscoveryState.runId } : {}),
          })}
          onRetry={() => onStartKeywordDiscovery(visibleDiscoveryState.task, visibleDiscoveryState.searchPlan)}
          retryingSourceId={retryingSourceId}
          onRetrySource={(runId, sourceId) => void handleRetrySource(runId, sourceId)}
          onManualRelay={(taskId) => setRoute('execution', {
            task: taskId,
            ...(visibleDiscoveryState.runId ? { run: visibleDiscoveryState.runId } : {}),
          })}
          onOpenLocalMatches={(resourceId) => {
            setSelectedResourceId(resourceId)
            setRoute('library', { task: visibleDiscoveryState.taskId, resource: resourceId })
          }}
        />
      ) : activeWorkItem ? (
        <WorkItemContextBar className="v15-home-context-strip" state={workbenchState} item={activeWorkItem} onOpen={onOpenWorkItem} />
      ) : null}

      <section className="v15-pulse-strip" aria-label="资源状态脉冲">
        <V15PulseCard icon={ListChecks} label="待审" value={pendingReview} tone="info" detail="待人工审查" />
        <V15PulseCard icon={Lock} label="需授权" value={needsAuthorization} tone="warning" detail="需人工接力完成授权" />
        <V15PulseCard icon={ShieldAlert} label="失败" value={failedEvents} tone="danger" detail="需要处理的失败项" />
        <V15PulseCard icon={Archive} label="待归档" value={pendingArchive} tone="warning" detail="解析完成待归档" />
        <V15PulseCard icon={ShieldCheck} label="高风险" value={highRisk} tone="danger" detail="存在中高风险项" />
        <V15PulseCard icon={FileJson} label="Manifest 校验" value={manifestStatus.value} tone="warning" detail={manifestStatus.detail} />
        <V15PulseCard icon={Radio} label="最近同步" value={latestSyncStatus.value} tone="info" detail={latestSyncStatus.detail} />
        <V15PulseCard icon={Command} label="下一步行动" value={nextActionStatus.value} tone="warning" detail={nextActionStatus.detail} />
      </section>

      <div className="v15-home-grid">
        <section className="v15-queue-panel" aria-label="资源候选队列">
          <div className="v15-panel-head">
            <div>
              <span>Resource Intake Queue</span>
              <h1>资源候选队列</h1>
            </div>
            <div className="v15-batch-actions" aria-label="后续工作流入口">
              <button type="button" onClick={() => handleBatchAction('authorize')}><UserRound size={15} />{homeWorkflowActionLabel('authorize')}</button>
              <button type="button" onClick={() => handleBatchAction('acquire')}><Download size={15} />{homeWorkflowActionLabel('acquire')}</button>
              <button type="button" onClick={() => handleBatchAction('archive')}><Archive size={15} />{homeWorkflowActionLabel('archive')}</button>
              <button type="button" onClick={() => handleBatchAction('dedupe')}><Copy size={15} />{homeWorkflowActionLabel('dedupe')}</button>
              <button type="button" onClick={() => handleBatchAction('manifest')}><FileJson size={15} />{homeWorkflowActionLabel('manifest')}</button>
            </div>
          </div>

          <div className="v15-queue-head" role="row">
            <span />
            <span>资源标题</span>
            <span>来源</span>
            <span>类型</span>
            <span>信任度</span>
            <span>风险</span>
            <span>授权</span>
            <span>重复</span>
            <span>更新时间</span>
            <span>当前动作</span>
          </div>

          <div className="v15-queue-body">
            {dashboard.candidates.slice(0, 10).map((candidate) => {
              const selected = selectedCandidate?.candidate_id === candidate.candidate_id
              return (
                <button
                  type="button"
                  key={candidate.candidate_id}
                  className={selected ? 'v15-queue-row selected' : 'v15-queue-row'}
                  aria-pressed={selected}
                  onClick={() => {
                    setSelectedCandidateId(candidate.candidate_id)
                    openInspector()
                  }}
                >
                  <span className="v15-check-cell">{selected ? <CheckCircle2 size={15} /> : <span />}</span>
                  <strong>{candidate.title}</strong>
                  <span>{compactSourceLabel(candidate.source_name)}</span>
                  <span>{resourceTypeLabel(candidate.resource_type)}</span>
                  <V15Tag tone={candidate.trust_score >= 82 ? 'success' : candidate.trust_score >= 68 ? 'info' : 'warning'}>{candidate.trust_score >= 82 ? '较高' : candidate.trust_score >= 68 ? '可信' : '较低'}</V15Tag>
                  <V15Tag tone={riskTone(candidate.risk_level)}>{riskLabel(candidate.risk_level)}</V15Tag>
                  <V15Tag tone={candidate.authorization_status === 'authorized' ? 'success' : candidate.authorization_status === 'blocked' ? 'danger' : 'warning'}>{authorizationLabel(candidate.authorization_status)}</V15Tag>
                  <V15Tag tone={riskTone(candidate.duplicate_risk)}>{candidate.duplicate_risk === 'safe' ? '无' : candidate.duplicate_risk === 'warning' ? '疑似 1 项' : '待查'}</V15Tag>
                  <span>{formatClock(candidate.updated_at)}</span>
                  <span className={candidate.acquisition_method === 'manual_relay' ? 'v15-action waiting' : 'v15-action'}>{candidate.acquisition_method === 'manual_relay' ? '等待人工接力' : candidate.decision === 'confirmed' ? '已获取' : '解析完成'}</span>
                </button>
              )
            })}
          </div>
        </section>

        {inspectorVisible ? <aside id="v15-home-inspector" className="v15-inspector" aria-label="资源详情" onKeyDown={handleDrawerKeyDown}>
          {selectedCandidate ? (
            <>
              <div className="v15-inspector-head">
                <div className="v15-file-mark">{selectedCandidate.resource_type.toUpperCase()}</div>
                <div>
                  <span>资源详情</span>
                  <h2>{selectedCandidate.title}</h2>
                </div>
                <button ref={closeButtonRef} type="button" className="v15-icon-button" data-v15-drawer-close="home" aria-label="关闭资源详情检查舱" title="关闭资源详情检查舱" onClick={closeInspector}><X size={16} /></button>
              </div>

              <div className="v15-inspector-summary">
                <InfoPair label="来源信任" value={selectedCandidate.trust_score >= 78 ? '可信来源' : '需要复核'} />
                <InfoPair label="风险等级" value={riskLabel(selectedCandidate.risk_level)} />
                <InfoPair label="重复信号" value={selectedCandidate.duplicate_risk === 'warning' ? '疑似重复 1 项' : '无'} />
                <InfoPair label="Manifest 备注" value="授权完成并校验归档后可加入" />
              </div>

              <div className="v15-inspector-list">
                <V15InspectorItem icon={Link} label="来源链路" value={`${selectedCandidate.source_name} -> 文件服务器 -> 直链`} />
                <V15InspectorItem icon={Lock} label="权限范围" value={selectedCandidate.authorization_status === 'authorized' ? '公开可访问' : '登录后可访问，需要账号认证'} />
                <V15InspectorItem icon={ShieldCheck} label="安全扫描" value={selectedCandidate.risk_level === 'safe' ? '未发现恶意内容' : '待人工复核来源说明'} />
                <V15InspectorItem icon={Copy} label="去重依据" value={selectedCandidate.duplicate_risk === 'warning' ? '标题相似，文件哈希部分匹配' : '标题和来源未命中重复组'} />
                <V15InspectorItem icon={FileText} label="证据链" value="请求日志、响应头、页面快照、文件哈希" />
                <V15InspectorItem icon={Radio} label="审计备注" value="敏感信息已脱敏，凭据未入库" />
                <V15InspectorItem icon={Clock3} label="可回滚点" value={selectedResource ? `已归档预览：${selectedResource.audit_ref}` : '等待归档'} />
                <V15InspectorItem icon={Play} label="下一步操作" value={selectedCandidate.acquisition_method === 'manual_relay' ? '人工登录并接管下载' : '加入获取队列'} />
              </div>

              <div className="v15-inspector-actions">
                <button type="button" className="primary" onClick={() => setRoute('execution', {
                  task: selectedCandidate.task_id,
                  candidate: selectedCandidate.candidate_id,
                  run: selectedCandidate.discovery_run_id ?? undefined,
                })}><UserRound size={18} />{selectedCandidate.acquisition_method === 'manual_relay' ? '开始人工接力' : '进入获取执行'}</button>
                <button type="button" onClick={handleDeferCandidate} disabled={isDeferringCandidate}><Clock3 size={18} />{isDeferringCandidate ? '处理中...' : '稍后处理'}</button>
                <button type="button" className="cyan" disabled={!selectedResource} title={selectedResource ? '打开当前资源的 Manifest 交接' : '候选归档并通过校验后才可加入 Manifest'} onClick={() => selectedResource && setRoute('handoff', {
                  task: selectedCandidate.task_id,
                  candidate: selectedCandidate.candidate_id,
                  resource: selectedResource.resource_id,
                })}><FileJson size={18} />{selectedResource ? '加入 Manifest 队列' : '归档后加入 Manifest'}</button>
                <button type="button" onClick={() => setRoute('audit', {
                  task: selectedCandidate.task_id,
                  candidate: selectedCandidate.candidate_id,
                  resource: selectedResource?.resource_id,
                })}><ShieldCheck size={18} />查看审计</button>
              </div>
              {actionStatus ? <p className="v15-inspector-action-status" role="status">{actionStatus}</p> : null}
            </>
          ) : (
            <EmptyState icon={FileText} title="等待候选进入队列" description="创建关键词任务或粘贴已授权路径后，资源详情会在这里展开。" compact />
          )}
        </aside> : null}
      </div>

      <section className="v15-execution-log" aria-label="执行日志">
        <div className="v15-log-head">
          <h2>执行日志</h2>
          <div>
            {([['all', '全部'], ['info', '信息'], ['success', '成功'], ['warning', '警告'], ['danger', '失败']] as const).map(([id, label]) => (
              <button type="button" key={id} className={logFilter === id ? 'active' : ''} aria-pressed={logFilter === id} onClick={() => setLogFilter(id)}>{label}</button>
            ))}
          </div>
          <span>自动滚动 <i /></span>
        </div>
        <div className="v15-log-table">
          {visibleLogRows.map((row) => (
            <div className="v15-log-row" key={row.id}>
              <span>{row.time}</span>
              <V15Tag tone={row.tone}>{row.status}</V15Tag>
              <strong>{row.title}</strong>
              <span>{row.message}</span>
              <V15Tag tone={row.actionTone}>{row.action}</V15Tag>
            </div>
          ))}
          {!visibleLogRows.length ? <div className="v15-log-empty" role="status">当前筛选没有日志</div> : null}
        </div>
      </section>
    </div>
  )
}

function V15PulseCard({
  icon: Icon,
  label,
  value,
  delta,
  tone,
  detail,
}: {
  icon: IconType
  label: string
  value: string | number
  delta?: string
  tone: StatusTone
  detail: string
}) {
  return (
    <div className={`v15-pulse-card ${tone}`}>
      <Icon size={26} />
      <div>
        <span>{label}</span>
        <strong>{value} {delta ? <em>{delta}</em> : null}</strong>
        <small>{detail}</small>
      </div>
    </div>
  )
}

type DiscoverySourceRow = {
  sourceId: string
  displayName: string
  status: SearchRouteStatus | 'pending'
  candidateCount: number
  nextAction: string | null
  connectorKind: SearchConnectorKind | null
  targetPlatform: string | null
  safeErrorSummary: string | null
  durationMs: number | null
  retryable: boolean
}

function discoverySourceRows(state: DiscoveryUiState, runSteps: RunStep[]): DiscoverySourceRow[] {
  const stepsBySource = new globalThis.Map(
    runSteps.flatMap((step) => step.source_id ? [[step.source_id, step] as const] : []),
  )
  if (state.searchPlan) {
    return state.searchPlan.steps.map((step) => {
      const persisted = stepsBySource.get(step.source_id)
      return ({
      sourceId: step.source_id,
      displayName: step.display_name,
      status: persisted?.route_status ?? step.route_status,
      candidateCount: persisted?.candidate_count ?? step.candidate_count,
      nextAction: persisted?.next_action ?? step.next_action,
      connectorKind: persisted?.connector_kind ?? step.connector_kind,
      targetPlatform: persisted?.target_platform ?? step.target_platform,
      safeErrorSummary: persisted?.redacted_message ?? step.safe_error_summary,
      durationMs: persisted?.duration_ms ?? null,
      retryable: persisted?.retryable ?? false,
    })})
  }
  return state.adapterOutcomes.map((adapter) => ({
    sourceId: adapter.source_id,
    displayName: adapter.display_name,
    status: adapter.status,
    candidateCount: adapter.candidate_count,
    nextAction: adapter.next_action,
    connectorKind: adapter.connector_kind,
    targetPlatform: adapter.target_platform,
    safeErrorSummary: adapter.error_summary,
    durationMs: null,
    retryable: adapter.status === 'failed',
  }))
}

// oxlint-disable-next-line react/only-export-components -- exported for direct discovery-strip contract tests.
export function DiscoveryRunStrip({
  state,
  onReview,
  onRetry,
  onManualRelay,
  onOpenLocalMatches,
  onRetrySource,
  retryingSourceId,
  runSteps = [],
}: {
  state: DiscoveryUiState
  onReview: () => void
  onRetry: () => void
  onManualRelay: (taskId: string) => void
  onOpenLocalMatches: (resourceId: string) => void
  onRetrySource?: (runId: string, sourceId: string) => void
  retryingSourceId?: string | null
  runSteps?: RunStep[]
}) {
  const [clock, setClock] = useState(() => Date.now())
  const primaryAction = discoveryRunPrimaryAction(state)
  const sourceRows = discoverySourceRows(state, runSteps)
  const localSource = sourceRows.find((source) => source.targetPlatform === 'local' || source.connectorKind === 'local_index') ?? null
  const externalSources = sourceRows.filter((source) => source !== localSource)

  useEffect(() => {
    if (state.status !== 'running') return undefined
    setClock(Date.now())
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [state.startedAt, state.status])

  const startedAt = Date.parse(state.startedAt)
  const finishedAt = state.finishedAt ? Date.parse(state.finishedAt) : clock
  const elapsedSeconds = Number.isFinite(startedAt) && Number.isFinite(finishedAt)
    ? Math.max(0, Math.round((finishedAt - startedAt) / 1000))
    : 0
  const statusLabel = state.status === 'running'
    ? '正在检索'
    : state.status === 'waiting_human'
      ? '等待人工接力'
    : state.status === 'partial_failure'
      ? '部分来源失败'
      : state.status === 'failed'
        ? '检索失败'
        : state.candidateCount > 0
          ? '候选已就绪'
          : '检索完成，无结果'
  const providerMessage = discoveryProviderMessage({
    adapters: externalSources.map((source) => ({
      adapter_id: source.sourceId,
      display_name: source.displayName,
    })),
    general_web_configured: state.generalWebConfigured,
  })

  return (
    <section
      className={`v15-discovery-run-strip ${state.status}`}
      aria-label="关键词发现运行"
      aria-live="polite"
      aria-busy={state.status === 'running'}
    >
      <div className="v15-discovery-query">
        {state.status === 'running' ? <LoaderCircle className="v15-discovery-state-icon" size={20} /> : <Search size={20} />}
        <div>
          <span>DISCOVERY RUN</span>
          <strong>{state.query}</strong>
          <small>{state.runId ? `Run ${state.runId.slice(-12)}` : `Task ${state.taskId.slice(-12)}`}</small>
        </div>
      </div>

      <div className="v15-discovery-adapters" aria-label="检索来源">
        {externalSources.map((source) => {
          const routeStatus = source.status === 'pending' ? 'planned' : source.status
          const presentation = discoveryRouteStatusPresentation(routeStatus, source.connectorKind)
          return (
            <div className={`v15-discovery-source ${presentation.tone} ${routeStatus}`} key={source.sourceId}>
              <i />
              <span>
                <strong>{source.displayName}</strong>
                <small>{presentation.label}</small>
              </span>
              <em>{source.candidateCount} 项</em>
              {source.durationMs !== null ? <small className="v15-discovery-source-duration">{source.durationMs}ms</small> : null}
              {source.nextAction ? <small className="v15-discovery-next-action">{source.nextAction}</small> : null}
              {source.safeErrorSummary ? <small className="v15-discovery-source-error">{source.safeErrorSummary}</small> : null}
              {state.runId && onRetrySource && (source.retryable || routeStatus === 'unconfigured') ? (
                <button
                  type="button"
                  className="v15-discovery-source-retry"
                  disabled={retryingSourceId === source.sourceId}
                  title={`仅重新执行 ${source.displayName}`}
                  onClick={() => onRetrySource(state.runId as string, source.sourceId)}
                >
                  <RefreshCw size={13} />
                  {retryingSourceId === source.sourceId ? '处理中' : '单源重试'}
                </button>
              ) : null}
            </div>
          )
        })}
        {!externalSources.length ? <span className="v15-discovery-no-source"><i />未计划公网来源</span> : null}
      </div>

      <div className="v15-discovery-local" aria-label="本地资源匹配">
        {state.localMatches.length > 0 ? (
          <button type="button" onClick={() => onOpenLocalMatches(state.localMatches[0].resource_id)}>
            <Database size={16} />
            <strong>本地已有 {state.localMatches.length} 项</strong>
            <span>{localSource?.nextAction ?? '查看本地已有资源'}</span>
            <ArrowRight size={15} />
          </button>
        ) : (
          <span>
            <Database size={16} />
            <strong>本地已有 0 项</strong>
            <small>{localSource ? discoveryRouteStatusPresentation(localSource.status === 'pending' ? 'planned' : localSource.status, localSource.connectorKind).label : '本次计划未包含本地检索'}</small>
          </span>
        )}
      </div>

      <div className="v15-discovery-facts">
        <span>状态<strong>{statusLabel}</strong></span>
        <span>候选<strong>{state.candidateCount}</strong></span>
        <span>耗时<strong>{elapsedSeconds}s</strong></span>
      </div>

      <p className={state.errorMessage ? 'warning' : ''}>
        {state.errorMessage ?? providerMessage}
      </p>

      <button
        type="button"
        className={primaryAction.kind === 'review' || primaryAction.kind === 'manual' ? 'primary' : ''}
        disabled={primaryAction.kind === 'observe'}
        onClick={primaryAction.kind === 'review'
          ? onReview
          : primaryAction.kind === 'manual'
            ? () => onManualRelay(primaryAction.taskId)
            : onRetry}
      >
        {primaryAction.kind === 'observe'
          ? <LoaderCircle size={16} />
          : primaryAction.kind === 'manual'
            ? <UserRound size={16} />
            : primaryAction.kind === 'review'
              ? <ArrowRight size={16} />
              : <RefreshCw size={16} />}
        {primaryAction.label}
      </button>
    </section>
  )
}

function V15Tag({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return <span className={`v15-tag ${tone}`}>{children}</span>
}

function V15InspectorItem({ icon: Icon, label, value }: { icon: IconType; label: string; value: string }) {
  return (
    <div className="v15-inspector-item">
      <Icon size={16} />
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function HomePage({
  dashboard,
  setRoute,
  onDashboardChange,
  workbenchState,
  workItemContext,
  onOpenWorkItem,
  discoveryUiState,
  onStartKeywordDiscovery,
}: {
  dashboard: Dashboard
  setRoute: (route: RouteKey, context?: WorkItemContext) => void
  onDashboardChange: () => Promise<void>
  workbenchState: WorkbenchQueryState
  workItemContext: WorkItemContext
  onOpenWorkItem: (item: WorkItemView) => void
  discoveryUiState: DiscoveryUiState | null
  onStartKeywordDiscovery: (task: Task, searchPlan?: SearchPlan | null) => void
}) {
  if (dashboard.candidates.length > 0 || dashboard.tasks.length > 0 || dashboard.resources.length > 0) {
    return (
      <V15HomePage
        dashboard={dashboard}
        setRoute={setRoute}
        onDashboardChange={onDashboardChange}
        workbenchState={workbenchState}
        workItemContext={workItemContext}
        onOpenWorkItem={onOpenWorkItem}
        discoveryUiState={discoveryUiState}
        onStartKeywordDiscovery={onStartKeywordDiscovery}
      />
    )
  }

  const task = dashboard.tasks[0] ?? null
  return (
    <div className="page-grid home-grid">
      <section className="hero-canvas">
        <PageHeader
          eyebrow="资源流工作台"
          title="AI 资源流工作台"
          description="从公开与已授权来源出发，把候选审查、安全获取、归档去重和 manifest 交接连成一条清爽的个人工作流。"
        />
        <ResourceFlowCanvas dashboard={dashboard} />
        <HomeTaskLedger dashboard={dashboard} />
      </section>
      <InspectionPanel title={task?.title ?? '等待资源任务'} tone="warning">
        <InfoPair label="状态" value={task?.status === 'waiting_human' ? '等待人工接力' : task ? '进行中' : '空闲'} />
        <InfoPair label="风险" value={task?.risk_level === 'safe' ? '低' : task ? '中' : '无'} />
        <InfoPair label="来源" value={task?.task_type === 'known_path' ? '已知路径' : 'Web'} />
        <InfoPair label="当前阶段" value={task?.current_stage ?? '等待创建任务'} />
        <InfoPair label="候选数量" value={`${dashboard.candidates.length} 条`} />
        <InfoPair label="已归档" value={`${dashboard.resources.length} 项`} />
        <Stepper compact steps={['发现候选', '授权确认', '安全获取', 'Manifest 打包', '人工复核']} active={task ? 3 : 0} />
        <PrimaryAction icon={task ? Play : Search} label={task ? '继续接管' : '创建资源任务'} onClick={() => setRoute(task ? 'execution' : 'candidates')} />
        <AuditTimeline events={dashboard.audit_events} />
      </InspectionPanel>
    </div>
  )
}

function HomeTaskLedger({ dashboard }: { dashboard: Dashboard }) {
  const [activeTab, setActiveTab] = useState<LedgerBucket>('all')
  const [selectedRowId, setSelectedRowId] = useState('')
  const rows = buildHomeLedgerRows(dashboard)
  const tabs = [
    { id: 'all' as const, label: '全部', count: rows.length },
    { id: 'waiting' as const, label: '等待接力', count: rows.filter((row) => row.bucket === 'waiting').length },
    { id: 'running' as const, label: '进行中', count: rows.filter((row) => row.bucket === 'running').length },
    { id: 'done' as const, label: '已完成', count: rows.filter((row) => row.bucket === 'done').length },
    { id: 'blocked' as const, label: '已阻塞', count: rows.filter((row) => row.bucket === 'blocked').length },
  ]
  const visibleRows = rows.filter((row) => activeTab === 'all' || row.bucket === activeTab)
  const activeRowId = visibleRows.some((row) => row.id === selectedRowId) ? selectedRowId : visibleRows[0]?.id

  return (
    <div className="home-task-ledger" aria-label="近期任务">
      <div className="home-task-tabs">
        <strong>近期任务</strong>
        {tabs.map((tab) => (
          <button type="button" aria-pressed={activeTab === tab.id} className={activeTab === tab.id ? 'active' : ''} key={tab.id} onClick={() => setActiveTab(tab.id)}>
            {tab.label} {tab.count}
          </button>
        ))}
      </div>
      <div className="home-task-head">
        <span>任务标题</span>
        <span>来源</span>
        <span>阶段</span>
        <span>风险</span>
        <span>进度</span>
        <span>更新时间</span>
      </div>
      {visibleRows.length ? (
        visibleRows.map((row) => (
          <button
            type="button"
            aria-pressed={row.id === activeRowId}
            className={row.id === activeRowId ? 'home-task-row selected' : 'home-task-row'}
            key={row.id}
            onClick={() => setSelectedRowId(row.id)}
          >
            <span><CheckCircle2 size={15} />{row.title}</span>
            <span>{row.source}</span>
            <span>{row.stage}</span>
            <StatusBadge tone={row.tone} label={row.risk} />
            <span className="progress-cell">
              <i style={{ '--progress': `${row.progress}%` } as CSSProperties} />
              {row.progress}%
            </span>
            <span>{row.updated}</span>
          </button>
        ))
      ) : (
        <div className="home-task-empty">当前筛选没有任务，新的资源流会在这里出现。</div>
      )}
    </div>
  )
}

export function CandidateReviewPage({
  dashboard,
  onDashboardChange,
}: {
  dashboard: Dashboard
  onDashboardChange: () => Promise<void>
}) {
  const selectedId = useWorkspaceStore((state) => state.selectedCandidateId)
  const setSelectedCandidateId = useWorkspaceStore((state) => state.setSelectedCandidateId)
  const [actionStatus, setActionStatus] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [candidateFilter, setCandidateFilter] = useState<CandidateFilterId>('all')
  const filteredCandidates = filterCandidates(dashboard.candidates, candidateFilter)
  const selected = filteredCandidates.find((item) => item.candidate_id === selectedId) ?? filteredCandidates[0] ?? null
  const reviewMetrics = candidateReviewMetrics(filteredCandidates)
  const activeFilterLabel = candidateFiltersLabel(candidateFilter)
  const candidateFilters: Array<{ id: CandidateFilterId; label: string; count: number }> = [
    { id: 'all', label: '全部', count: dashboard.candidates.length },
    { id: 'pending', label: '待确认', count: filterCandidates(dashboard.candidates, 'pending').length },
    { id: 'authorized', label: '已授权', count: filterCandidates(dashboard.candidates, 'authorized').length },
    { id: 'manual', label: '人工接力', count: filterCandidates(dashboard.candidates, 'manual').length },
    { id: 'risk', label: '需复核', count: filterCandidates(dashboard.candidates, 'risk').length },
    { id: 'confirmed', label: '已确认', count: filterCandidates(dashboard.candidates, 'confirmed').length },
  ]

  const applyDecision = async (decision: Candidate['decision']) => {
    if (!selected) {
      setActionStatus('暂无候选可操作，请先创建关键词或已知路径任务')
      return
    }
    setIsSaving(true)
    setActionStatus('正在写入候选决策...')
    try {
      await updateCandidateDecision(selected.candidate_id, decision)
      await onDashboardChange()
      setActionStatus(`已更新为 ${candidateDecisionLabel(decision)}`)
    } catch {
      setActionStatus('操作失败，请检查本地 API 状态')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="page-grid review-grid">
      <section className="main-panel">
        <PageHeader title="候选资源审查" description="操作系统进程调度 PDF" />
        <ReviewWorkbenchBar
          selected={selected}
          filteredCount={filteredCandidates.length}
          totalCount={dashboard.candidates.length}
          activeFilterLabel={activeFilterLabel}
        />
        <MetricStrip metrics={reviewMetrics} />
        <div className="filter-row">
          {candidateFilters.map((item) => (
            <button
              type="button"
              aria-pressed={candidateFilter === item.id}
              className={candidateFilter === item.id ? 'filter-chip active' : 'filter-chip'}
              key={item.id}
              onClick={() => {
                setCandidateFilter(item.id)
                const nextCandidate = filterCandidates(dashboard.candidates, item.id)[0]
                if (nextCandidate) setSelectedCandidateId(nextCandidate.candidate_id)
              }}
            >
              {item.label} <em>{item.count}</em>
            </button>
          ))}
        </div>
        {selected ? (
          <CandidateTable candidates={filteredCandidates} selectedId={selected.candidate_id} onSelect={setSelectedCandidateId} />
        ) : (
          <EmptyState icon={Search} title="当前筛选没有候选资源" description="换一个筛选，或从命令面板创建关键词搜索和已授权路径任务。" />
        )}
        <div className="action-bar">
          <button type="button" className="button primary" disabled={isSaving || !selected} onClick={() => void applyDecision('confirmed')}><CheckCircle2 size={18} />确认候选</button>
          <button type="button" className="button danger" disabled={isSaving || !selected} onClick={() => void applyDecision('rejected')}><XCircle size={18} />拒绝</button>
          <button type="button" className="button" disabled={isSaving || !selected} onClick={() => void applyDecision('later')}><Clock3 size={18} />加入稍后</button>
        </div>
        {actionStatus ? <div className="action-note" role="status" aria-live="polite">{actionStatus}</div> : null}
      </section>
      {selected ? (
        <CandidateDetail candidate={selected} isSaving={isSaving} onConfirm={() => void applyDecision('confirmed')} />
      ) : (
        <InspectionPanel title="候选详情" tone="warning">
          <EmptyState icon={FileText} title="等待候选" description="候选生成后会在这里显示来源、授权、风险和获取计划。" compact />
          <RiskList />
        </InspectionPanel>
      )}
    </div>
  )
}

export function SourceMapPage({ dashboard }: { dashboard: Dashboard }) {
  const activeTask = dashboard.tasks[0]
  const primaryRouteLabel = activeTask?.task_type === 'known_path' ? '手动链接' : 'Web'
  return (
    <div className="page-grid source-grid">
      <section className="main-panel">
        <PageHeader title="资源地图" description="连接各类信息源，构建可靠的资源获取拓扑。" />
        <div className="source-map-workbench">
          <AdapterLibraryPanel adapters={dashboard.source_adapters} />
          <div className="topology topology-stage">
            <div className="flow-stage-label topology-stage-label">
              <span>Adapter topology</span>
              <strong>授权来源路由</strong>
            </div>
            <svg className="topology-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <path className="line muted" d="M26 25 C38 25 42 43 48 47" />
              <path className="line active" d="M26 44 C38 44 43 49 48 50" />
              <path className="line ghost" d="M26 62 C38 61 43 54 48 52" />
              <path className="line muted" d="M26 79 C39 76 43 58 48 54" />
              <path className="line active outbound" d="M57 50 C67 48 76 47 91 47" />
              <path className="line ghost" d="M57 56 C68 67 78 75 91 78" />
            </svg>
            <div className="adapter-stack">
              {dashboard.source_adapters.map((adapter) => (
                <FlowCard key={adapter.adapter_id} icon={adapter.adapter_id === 'github' ? Code2 : Globe2} label={adapter.label} detail={adapter.category} active={adapter.adapter_id === 'web'} />
              ))}
              <FlowCard icon={Rss} label="RSS 公共站点" detail="公共订阅" />
              <FlowCard icon={Bot} label="Playwright 浏览器" detail="人工接力" />
            </div>
            <div className="hub-node topology-hub">
              <Database size={30} />
              <strong>资源处理中心</strong>
              <span>解析 · 标准化 · 去重</span>
              <div className="hub-metrics">
                <span><strong>{dashboard.candidates.length}</strong>候选</span>
                <span><strong>{dashboard.resources.length}</strong>归档</span>
                <span><strong>0</strong>密钥</span>
              </div>
            </div>
            <div className="topology-output-stack">
              <FlowCard icon={BookOpen} label="知识库" detail="可导出" active />
              <div className="topology-note">
                <span><ShieldCheck size={15} /> 只接收公开或已授权路径</span>
                <span><Lock size={15} /> 人工接力不托管凭据</span>
                <span><FileJson size={15} /> 输出 resource_manifest</span>
              </div>
            </div>
          </div>
        </div>
        <AdapterRunLedger auditEvents={dashboard.audit_events} adapters={dashboard.source_adapters} />
        <div className="source-run-strip">
          <span><Globe2 size={16} /><strong>{primaryRouteLabel}</strong> 当前主路由</span>
          <span><Clock3 size={16} /><strong>{dashboard.audit_events.length}</strong> 审计事件</span>
          <span><ShieldCheck size={16} /><strong>no_secrets</strong> 已约束</span>
          <span><Upload size={16} /><strong>{dashboard.resources.filter((resource) => !resource.exported).length}</strong> 待导出</span>
        </div>
      </section>
      <InspectionPanel title="通用网页" tone="success">
        <CapabilityMatrix />
        <BoundaryRules />
      </InspectionPanel>
    </div>
  )
}

export function ExecutionPage({ dashboard, onDashboardChange }: { dashboard: Dashboard; onDashboardChange: () => Promise<void> }) {
  const activeCandidate = dashboard.candidates.find((candidate) => candidate.acquisition_method === 'manual_relay') ?? dashboard.candidates[0] ?? null
  const task = activeCandidate
    ? dashboard.tasks.find((candidateTask) => candidateTask.task_id === activeCandidate.task_id) ?? null
    : dashboard.tasks[0] ?? null
  const [relayStatus, setRelayStatus] = useState<'waiting' | 'saving' | 'resumed' | 'error'>('waiting')
  const [relayNote, setRelayNote] = useState('')
  const relayResumed = relayStatus === 'resumed' || task?.status === 'acquiring'
  const relaySaving = relayStatus === 'saving'
  const activeStep = relayResumed ? 2 : acquisitionStepIndex(task?.status ?? 'draft', task?.current_stage ?? '')

  const resumeRelay = async () => {
    if (!task || !activeCandidate || activeCandidate.task_id !== task.task_id) {
      setRelayStatus('error')
      setRelayNote('暂无可确认的接力任务')
      return
    }
    setRelayStatus('saving')
    setRelayNote('正在写入接力确认...')
    try {
      await confirmManualRelay({
        taskId: task.task_id,
        candidateId: activeCandidate.candidate_id,
        idempotencyKey: crypto.randomUUID(),
      })
      await onDashboardChange()
      setRelayStatus('resumed')
      setRelayNote('已写入接力确认。下一步只监听授权后的下载、校验和归档。')
    } catch {
      setRelayStatus('error')
      setRelayNote('接力确认写入失败，请检查本地 API 状态')
    }
  }

  return (
    <div className="page-grid execution-grid">
      <section className="main-panel">
        <PageHeader title="资源获取流程" description="当前任务暂停在人工登录或验证码接力。" />
        <Stepper steps={['打开页面', '等待人工登录', '监听下载', '完整性校验', '归档']} active={activeStep} />
        <div className="browser-frame execution-browser-frame">
          <div className="browser-bar"><Lock size={15} /> 安全浏览器中继 · {activeCandidate ? compactSourceLabel(activeCandidate.source_name) : 'publisher.example.com'}</div>
          <div className="relay-stage execution-relay-stage">
            <ExecutionResourceQueue candidates={dashboard.candidates} activeId={activeCandidate?.candidate_id ?? ''} />
            <div className="safe-webview">
              <div className="safe-webview-toolbar">
                <span><Lock size={14} /> 已授权预览</span>
                <StatusDot tone={relayResumed ? 'success' : 'warning'} label={relayResumed ? '监听下载' : '等待接力'} />
              </div>
              <div className="safe-webview-page">
                <div className="publisher-mark"><BookOpen size={28} /></div>
                <span className="safe-webview-kicker">Public learning resource</span>
                <h2>{activeCandidate?.title ?? task?.title ?? '等待资源页面'}</h2>
                <p>系统只记录来源、授权说明、文件校验和归档位置。登录、验证码与 2FA 保持在浏览器侧手动完成。</p>
                <div className="webview-meta-grid">
                  <span><strong>{activeCandidate ? resourceTypeLabel(activeCandidate.resource_type) : 'PDF'}</strong>资源类型</span>
                  <span><strong>{activeCandidate?.trust_score ?? 0}</strong>可信度</span>
                  <span><strong>{activeCandidate ? riskLabel(activeCandidate.risk_level) : '待判断'}</strong>风险</span>
                </div>
                <button type="button" className="button safe-webview-download" disabled>
                  <Download size={16} /> 等待授权下载
                </button>
              </div>
            </div>
            <div className={relayResumed ? 'relay-card relay-assist-card resumed' : 'relay-card relay-assist-card'}>
              <ShieldCheck size={46} />
              <h2>{relayResumed ? '接力已确认，系统继续监听' : '请手动完成登录或验证码'}</h2>
              <p>{relayResumed ? '保持授权页面打开，系统只接管下载和校验步骤。' : '系统不会保存密码、Cookie、Token 或 2FA'}</p>
              <ul>
                <li>在浏览器中完成登录</li>
                <li>确认你有权限访问该资源</li>
                <li>不要在系统中输入密码</li>
              </ul>
              <button type="button" className="button primary" disabled={relaySaving || !task || relayResumed} onClick={() => void resumeRelay()}>
                {relaySaving ? '正在确认接力' : relayResumed ? '已确认，等待下载监听' : '我已完成，继续接管'} <ChevronRight size={17} />
              </button>
              {relayNote ? <div className="action-note" role="status" aria-live="polite">{relayNote}</div> : null}
            </div>
          </div>
          <ExecutionDownloadLedger resources={dashboard.resources} relayResumed={relayResumed} />
        </div>
      </section>
      <InspectionPanel title={task?.title ?? '等待获取任务'} tone="warning">
        {task ? (
          <>
            <RiskList />
            <Stepper compact steps={['打开目标页', '等待人工登录', '监听下载', '归档资源']} active={Math.min(activeStep, 3)} />
            <AuditTimeline events={dashboard.audit_events} />
          </>
        ) : (
          <EmptyState icon={Play} title="暂无执行中的任务" description="创建关键词搜索或已知路径任务后，人工接力步骤会在这里出现。" compact />
        )}
      </InspectionPanel>
    </div>
  )
}

export function ResourceLibraryPage({ dashboard }: { dashboard: Dashboard }) {
  const selectedId = useWorkspaceStore((state) => state.selectedResourceId)
  const setSelectedResourceId = useWorkspaceStore((state) => state.setSelectedResourceId)
  const [resourceFilter, setResourceFilter] = useState<ResourceFilterId>('all')
  const filteredResources = filterResources(dashboard.resources, resourceFilter)
  const selected = filteredResources.find((item) => item.resource_id === selectedId) ?? filteredResources[0] ?? null
  const pendingExports = dashboard.resources.filter((resource) => !resource.exported).length
  const exportedCount = dashboard.resources.length - pendingExports
  const resourceFilters: Array<{ id: ResourceFilterId; label: string; count: number }> = [
    { id: 'all', label: '全部', count: dashboard.resources.length },
    { id: 'pdf', label: 'PDF', count: filterResources(dashboard.resources, 'pdf').length },
    { id: 'web', label: '网页', count: filterResources(dashboard.resources, 'web').length },
    { id: 'pendingExport', label: '未导出', count: filterResources(dashboard.resources, 'pendingExport').length },
    { id: 'duplicate', label: '重复', count: filterResources(dashboard.resources, 'duplicate').length },
    { id: 'risk', label: '有风险', count: filterResources(dashboard.resources, 'risk').length },
  ]

  return (
    <div className="page-grid library-grid">
      <section className="main-panel">
        <PageHeader title="资源库" description="归档资源、去重组、来源链与 manifest 准备状态。" />
        <div className="library-flow-stage">
          {[
            { label: '来源接入', value: `${dashboard.source_adapters.length} 个来源`, icon: Globe2 },
            { label: '采集解析', value: `${dashboard.candidates.length} 条候选`, icon: FileText },
            { label: '去重清洗', value: `${dashboard.resources.length} 项归档`, icon: Database },
            { label: '风险评估', value: selected ? (selected.risk_level === 'safe' ? '低风险' : '需复核') : '等待归档', icon: ShieldCheck, active: true },
            { label: '本地归档', value: `${dashboard.resources.length} 项入库`, icon: Archive },
            { label: '导出就绪', value: pendingExports ? `${pendingExports} 待导出` : '已同步', icon: Upload },
          ].map((node) => (
            <div className={node.active ? 'library-flow-node active' : 'library-flow-node'} key={node.label}>
              <node.icon size={20} />
              <strong>{node.label}</strong>
              <span>{node.value}</span>
            </div>
          ))}
        </div>
        <div className="filter-row">
          {resourceFilters.map((item) => (
            <button
              type="button"
              aria-pressed={resourceFilter === item.id}
              className={resourceFilter === item.id ? 'filter-chip active' : 'filter-chip'}
              key={item.id}
              onClick={() => {
                setResourceFilter(item.id)
                const nextResource = filterResources(dashboard.resources, item.id)[0]
                if (nextResource) setSelectedResourceId(nextResource.resource_id)
              }}
            >
              {item.label} <em>{item.count}</em>
            </button>
          ))}
        </div>
        {selected ? (
          <>
            <ResourceTable resources={filteredResources} selectedId={selected.resource_id} onSelect={setSelectedResourceId} />
            <div className="library-detail-grid">
              <div className="library-insight-card">
                <div className="section-kicker">
                  <span>去重组</span>
                  <strong>相似度 {Math.round(selected.dedupe.similarity * 100)}%</strong>
                </div>
                <div className="duplicate-stack">
                  <span><FileText size={15} />{selected.title}<em>{selected.dedupe.action === 'keep' ? '保留' : selected.dedupe.action}</em></span>
                  <span><FileText size={15} />{selected.source_name} mirror<em>复核</em></span>
                  <span><FileText size={15} />manual archive copy<em>重复</em></span>
                </div>
              </div>
              <div className="library-insight-card metadata-card">
                <div className="section-kicker">
                  <span>元数据</span>
                  <strong>{resourceTypeLabel(selected.resource_type)}</strong>
                </div>
                <InfoPair label="来源" value={selected.source_name} />
                <InfoPair label="Hash" value={`${selected.sha256.slice(0, 16)}...`} />
                <InfoPair label="审计引用" value={selected.audit_ref} />
              </div>
              <ManifestPreview resource={selected} />
            </div>
          </>
        ) : (
          <EmptyState icon={Archive} title="当前筛选没有归档项" description="换一个筛选，或确认候选并完成授权获取后再查看资源库。" />
        )}
      </section>
      <InspectionPanel title={selected?.title ?? '资源详情'} tone={selected?.risk_level === 'safe' ? 'success' : 'warning'}>
        {selected ? (
          <>
            <div className="preview-card library-preview-card">
              <FileText size={38} />
              <div>
                <strong>{resourceTypeLabel(selected.resource_type)} · {selected.source_name}</strong>
                <span>{selected.exported ? '已进入 manifest 交接' : '等待 manifest 打包'}</span>
              </div>
            </div>
            <InfoPair label="资源进度" value={`${dashboard.resources.length} 入库 / ${exportedCount} 已导出`} />
            <InfoPair label="风险评估" value={selected.risk_level === 'safe' ? '低风险' : '需要复核'} />
            <InfoPair label="去重相似度" value={`${Math.round(selected.dedupe.similarity * 100)}%`} />
            <ProvenanceTrail resource={selected} />
            <PrimaryAction icon={Upload} label="导出到 408 学习系统" />
            <AuditTimeline events={dashboard.audit_events.slice(0, 3)} />
          </>
        ) : (
          <div>
            <EmptyState icon={Database} title="等待资源入库" description="资源归档后，这里会显示风险、去重、来源链和下一步导出动作。" compact />
            <InfoPair label="资源进度" value={`${dashboard.resources.length} 入库 / ${exportedCount} 已导出`} />
            <InfoPair label="待导出" value={`${pendingExports} 项`} />
          </div>
        )}
      </InspectionPanel>
    </div>
  )
}

export function HandoffPage({ dashboard }: { dashboard: Dashboard }) {
  const selectedResourceId = useWorkspaceStore((state) => state.selectedResourceId)
  const setSelectedResourceId = useWorkspaceStore((state) => state.setSelectedResourceId)
  const selectedResource = dashboard.resources.find((resource) => resource.resource_id === selectedResourceId) ?? dashboard.resources[0] ?? null
  const [exportStatus, setExportStatus] = useState('')
  const [isExporting, setIsExporting] = useState(false)
  const pendingExports = dashboard.resources.filter((resource) => !resource.exported).length
  const readyResources = dashboard.resources.filter((resource) => resource.risk_level === 'safe' && resource.dedupe.action !== 'duplicate').length
  const warningResources = dashboard.resources.length - readyResources

  const handleExport = async (mode: 'selected' | 'all') => {
    if (mode === 'selected' && !selectedResource) {
      setExportStatus('暂无可导出的当前资源')
      return
    }
    setIsExporting(true)
    setExportStatus('正在生成 manifest...')
    try {
      const preview = await previewManifest(mode === 'selected' && selectedResource ? [selectedResource.resource_id] : undefined)
      if (preview.validation.status === 'blocked') {
        setExportStatus('当前预览存在阻断项，无法导出')
        return
      }
      const manifest = await exportManifest(preview, `legacy-manifest-${Date.now()}`)
      setExportStatus(`已生成 ${manifest.resources.length} 项 manifest，敏感字段校验通过`)
    } catch {
      setExportStatus('导出失败，请检查 API 或资源选择')
    } finally {
      setIsExporting(false)
    }
  }

  return (
    <div className="page-grid handoff-grid">
      <section className="main-panel">
        <PageHeader title="交接导出 / Manifest Export" description="最终质量门，检查、归档、去重并生成可交给外部学习系统的 manifest。" />
        <div className="handoff-flow">
          {['搜索', '审查', '授权', '归档', '去重', '导出'].map((item, index) => (
            <div className={index === 5 ? 'handoff-step active' : 'handoff-step'} key={item}>
              <CheckCircle2 size={24} />
              <strong>{item}</strong>
              <span>{index === 5 ? '准备就绪' : '已完成'}</span>
            </div>
          ))}
        </div>
        <div className="handoff-summary">
          <div>
            <span>Selected resource</span>
            <strong>{selectedResource?.title ?? '暂无归档资源'}</strong>
            <p>Manifest 会带上本地路径、哈希、授权说明、来源链和审计引用；密钥类字段在导出前再次校验，不把任何凭据交给外部学习系统。</p>
          </div>
          <div className="handoff-summary-grid">
            <span><FileJson size={17} /><strong>{dashboard.resources.length}</strong>归档资源</span>
            <span><ShieldCheck size={17} /><strong>{readyResources}</strong>可交接</span>
            <span><Clock3 size={17} /><strong>{warningResources}</strong>需复核</span>
          </div>
        </div>
        <div className="handoff-workbench">
          <div className="handoff-resource-panel">
            <div className="section-kicker">
              <span>交接队列</span>
              <strong>{pendingExports ? `${pendingExports} 项等待 manifest` : '当前资源均已进入交接记录'}</strong>
            </div>
            <HandoffResourceLedger resources={dashboard.resources} selectedId={selectedResource?.resource_id ?? ''} onSelect={setSelectedResourceId} />
          </div>
          <div className="handoff-manifest-panel">
            <div className="section-kicker">
              <span>Manifest snapshot</span>
              <strong>字段校验与预览保持同步</strong>
            </div>
            <ValidationChecklist />
            {selectedResource ? (
              <ManifestPreview resource={selectedResource} />
            ) : (
              <EmptyState icon={FileJson} title="等待 manifest 输入" description="资源库归档完成后，manifest 预览会在这里生成。" compact />
            )}
          </div>
        </div>
        <div className="handoff-audit-band">
          <div className="section-kicker">
            <span>最近审计</span>
            <strong>导出前保留来源、授权和脱敏事件</strong>
          </div>
          <AuditTimeline events={dashboard.audit_events.slice(0, 5)} horizontal />
        </div>
      </section>
      <InspectionPanel title="Final quality gate" tone="success">
        <InfoPair label="当前选择" value={selectedResource?.title ?? '暂无归档资源'} />
        <InfoPair label="交接状态" value={pendingExports ? `${pendingExports} 项待导出` : '交接记录完整'} />
        <InfoPair label="敏感字段" value="0 项落库" />
        <ValidationChecklist />
        <PrimaryAction icon={Upload} label={isExporting ? '正在导出' : '导出当前选择'} onClick={() => void handleExport('selected')} disabled={isExporting || !selectedResource} />
        <button type="button" className="button full-width" disabled={isExporting} onClick={() => void handleExport('all')}>
          <FileJson size={18} />导出全部
        </button>
        {exportStatus ? <div className="action-note" role={exportStatus.includes('失败') ? 'alert' : 'status'} aria-live="polite">{exportStatus}</div> : null}
        {selectedResource ? (
          <ManifestPreview resource={selectedResource} />
        ) : (
          <EmptyState icon={FileJson} title="等待 manifest 输入" description="资源库归档完成后，manifest 预览会在这里生成。" compact />
        )}
      </InspectionPanel>
    </div>
  )
}

export function AuditPage({ dashboard }: { dashboard: Dashboard }) {
  const task = dashboard.tasks[0]
  const redactedEvents = dashboard.audit_events.filter((event) => event.redacted).length
  const pendingEvents = dashboard.audit_events.filter((event) => event.result !== 'ok').length
  const [selectedEventId, setSelectedEventId] = useState(dashboard.audit_events[0]?.event_id ?? '')
  const selectedEvent = dashboard.audit_events.find((event) => event.event_id === selectedEventId) ?? dashboard.audit_events[0] ?? null
  const activeStep = auditPipelineStepIndex(task?.status ?? '', task?.current_stage ?? '')
  const pipelineSteps = ['授权搜索', '候选评审', '安全获取', '归档去重', '来源记录', '导出']

  useEffect(() => {
    if (dashboard.audit_events.length && !dashboard.audit_events.some((event) => event.event_id === selectedEventId)) {
      setSelectedEventId(dashboard.audit_events[0].event_id)
    }
  }, [dashboard.audit_events, selectedEventId])

  return (
    <div className="page-grid audit-grid">
      <section className="main-panel">
        <PageHeader title="风险与审计时间线" description="回放授权、获取、归档、导出和脱敏事件。" />
        <div className="audit-stage">
          <div className="flow-stage-label audit-stage-label">
            <span>Append-only audit</span>
            <strong>脱敏事件流</strong>
          </div>
          <svg className="audit-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path className="line active" d="M8 50 C22 32 34 32 46 50 S70 70 92 44" />
            <path className="line muted" d="M8 64 C28 80 43 74 57 58 S77 38 92 60" />
          </svg>
          <div className="audit-pipeline">
            {pipelineSteps.map((item, index) => (
              <div className={index === activeStep ? 'pipeline-node active' : 'pipeline-node'} key={item}>
                <ShieldCheck size={22} />
                <strong>{item}</strong>
                <span>{auditPipelineStepLabel(index, activeStep, task?.status ?? '')}</span>
              </div>
            ))}
          </div>
          <div className="audit-summary-rail">
            <span><ShieldCheck size={16} /><strong>{redactedEvents}</strong> 已脱敏事件</span>
            <span><Clock3 size={16} /><strong>{pendingEvents}</strong> 待人工确认</span>
            <span><Lock size={16} /><strong>0</strong> 敏感字段落库</span>
            <span><FileJson size={16} /><strong>{dashboard.resources.length}</strong> 可追溯资源</span>
          </div>
        </div>
        <div className="audit-workbench">
          <div className="audit-ledger-shell">
            <div className="section-kicker">
              <span>审计日志</span>
              <strong>来源、动作、结果和脱敏状态保持可追溯</strong>
            </div>
            <AuditLedger events={dashboard.audit_events} selectedId={selectedEvent?.event_id} onSelect={setSelectedEventId} />
          </div>
          <div className="audit-event-panel">
            <div className="section-kicker">
              <span>事件检查</span>
              <strong>{selectedEvent ? selectedEvent.result === 'ok' ? '可追溯' : '需要复核' : '等待事件'}</strong>
            </div>
            {selectedEvent ? (
              <>
                <InfoPair label="事件" value={selectedEvent.action} />
                <InfoPair label="对象" value={selectedEvent.task_or_resource} />
                <InfoPair label="耗时" value={`${selectedEvent.duration_ms}ms`} />
                <InfoPair label="脱敏" value={selectedEvent.redacted ? '已脱敏' : '未脱敏'} />
                <p>{selectedEvent.detail}</p>
              </>
            ) : (
              <EmptyState icon={ShieldCheck} title="暂无审计事件" description="资源任务运行后，append-only 事件会写入这里。" compact />
            )}
          </div>
        </div>
      </section>
      <InspectionPanel title="审计摘要" tone={pendingEvents ? 'warning' : 'success'}>
        <InfoPair label="待处理事件" value={`${pendingEvents} 条`} />
        <InfoPair label="已脱敏事件" value={`${redactedEvents} 条`} />
        <InfoPair label="敏感字段落库" value="0 条" />
        <InfoPair label="当前阶段" value={task?.current_stage ?? '空闲'} />
        {selectedEvent ? (
          <>
            <InfoPair label="所选事件" value={selectedEvent.action} />
            <InfoPair label="执行结果" value={auditResultLabel(selectedEvent.result)} />
          </>
        ) : null}
        <RiskList />
        <BoundaryRules />
      </InspectionPanel>
    </div>
  )
}

export function AccountPage({ dashboard, onDashboardChange }: { dashboard: Dashboard; onDashboardChange: () => Promise<void> }) {
  const [selectedAccountIndex, setSelectedAccountIndex] = useState(0)
  const account = dashboard.account_metadata[selectedAccountIndex] ?? dashboard.account_metadata[0] ?? emptyAccountMetadata
  const [form, setForm] = useState<AccountMetadata>(account)
  const [saveStatus, setSaveStatus] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const relayEvents = dashboard.audit_events
    .filter((event) => event.actor === 'user' || event.action.includes('接力') || event.detail.includes('接力'))
    .slice(0, 4)
  const accountRecords = dashboard.account_metadata
  const lastRelayLabel = account.last_relay_at
    ? new Date(account.last_relay_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '暂无接力'

  useEffect(() => {
    if (selectedAccountIndex >= dashboard.account_metadata.length && dashboard.account_metadata.length > 0) {
      setSelectedAccountIndex(0)
    }
  }, [dashboard.account_metadata.length, selectedAccountIndex])

  useEffect(() => {
    setForm(account)
  }, [account])

  const updateField = (field: keyof AccountMetadata, value: string) => {
    setForm((current) => ({
      ...current,
      [field]: value || (field === 'external_password_manager_ref' || field === 'notes' ? null : value),
    }))
    setSaveStatus('')
  }

  const saveAccount = async () => {
    const validation = validateAccountMetadataDraft(form)
    if (validation) {
      setSaveStatus(validation)
      return
    }

    setIsSaving(true)
    setSaveStatus('正在保存账号元数据...')
    try {
      await createAccountMetadata({
        ...form,
        site: form.site.trim(),
        account_label: form.account_label.trim(),
        sensitive_flow: form.sensitive_flow.trim(),
        external_password_manager_ref: form.external_password_manager_ref?.trim() || null,
        notes: form.notes?.trim() || null,
        extra: form.extra ?? {},
      })
      await onDashboardChange()
      setSaveStatus('已保存，敏感字段校验通过')
    } catch {
      setSaveStatus('保存失败：请确认没有 password、token、cookie、2FA 或 session 字段')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="page-grid account-grid">
      <section className="main-panel">
        <PageHeader title="账号元数据" description="只记录账号提示与元数据，连接外部管理器，不保存任何密钥类信息。" />
        <div className="warning-banner"><ShieldAlert size={20} />只保存账号提示，不保存密码、Token、Cookie 或 2FA</div>
        <div className="account-stage">
          <div className="flow-stage-label">
            <span>Credential-free relay</span>
            <strong>账号提示与人工接力</strong>
          </div>
          <div className="account-flow">
            <FlowCard icon={Plus} label="手动创建" detail={`${accountRecords.length || 1} 条元数据`} />
            <FlowCard icon={Globe2} label="授权浏览器" detail="人工完成敏感步骤" />
            <div className="hub-node"><UserRound size={28} /><strong>账号元数据</strong><span>只存提示</span></div>
            <FlowCard icon={Archive} label="审计存档" detail={`${relayEvents.length} 条接力事件`} active />
          </div>
          <div className="account-safety-strip">
            <span><Lock size={15} /><strong>0</strong> 密钥字段</span>
            <span><ShieldCheck size={15} /><strong>外部</strong> 密码管理器</span>
            <span><Clock3 size={15} /><strong>{lastRelayLabel}</strong> 最近接力</span>
          </div>
        </div>
        <div className="account-workbench">
          <div className="account-ledger-shell">
            <div className="section-kicker">
              <span>账号索引</span>
              <strong>只保留站点、标签、外部引用与接力说明</strong>
            </div>
            <AccountLedger accounts={accountRecords} selectedIndex={selectedAccountIndex} onSelect={setSelectedAccountIndex} />
          </div>
          <div className="account-editor-panel">
            <div className="section-kicker">
              <span>编辑元数据</span>
              <strong>保存前会拒绝密钥类字段</strong>
            </div>
            <div className="action-bar account-actions">
              <button type="button" className="button primary" disabled={isSaving || !form.site.trim() || !form.account_label.trim()} onClick={() => void saveAccount()}><CheckCircle2 size={18} />保存元数据</button>
              <button type="button" className="button" disabled={isSaving} onClick={() => setForm(account)}><Clock3 size={18} />恢复当前记录</button>
            </div>
            <div className="form-grid">
              <label>站点<input value={form.site} onChange={(event) => updateField('site', event.target.value)} /></label>
              <label>账号标签<input value={form.account_label} onChange={(event) => updateField('account_label', event.target.value)} /></label>
              <label>外部密码管理器引用<input value={form.external_password_manager_ref ?? ''} onChange={(event) => updateField('external_password_manager_ref', event.target.value)} /></label>
              <label>敏感流程<input value={form.sensitive_flow} onChange={(event) => updateField('sensitive_flow', event.target.value)} /></label>
              <label className="form-grid-wide">备注<input value={form.notes ?? ''} onChange={(event) => updateField('notes', event.target.value)} /></label>
            </div>
            {saveStatus ? <div className="action-note" role={saveStatus.includes('拒绝') || saveStatus.includes('失败') ? 'alert' : 'status'} aria-live="polite">{saveStatus}</div> : null}
          </div>
        </div>
        <div className="account-bottom-grid">
          <div className="account-policy-panel">
            <ForbiddenFields />
            <div className="account-policy-matrix">
              {['密码', 'Token', 'Cookie', '2FA 种子', '原始 Session'].map((item) => (
                <span key={item}><XCircle size={14} />{item}<em>拒绝落库</em></span>
              ))}
            </div>
          </div>
          <div className="account-relay-ledger">
            <div className="section-kicker">
              <span>接力记录</span>
              <strong>敏感步骤由用户手动完成</strong>
            </div>
            {relayEvents.length ? relayEvents.map((event) => (
              <div className="account-relay-row" key={event.event_id}>
                <Clock3 size={15} />
                <strong>{event.action}</strong>
                <span>{new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
            )) : (
              <EmptyState icon={Clock3} title="暂无接力记录" description="遇到登录、验证码或网盘确认时，这里会记录脱敏接力事件。" compact />
            )}
          </div>
        </div>
      </section>
      <InspectionPanel title="所选账号元数据" tone="success">
        <InfoPair label="站点" value={account.site} />
        <InfoPair label="账号标签" value={account.account_label || '未填写'} />
        <InfoPair label="外部引用" value={account.external_password_manager_ref || '未绑定'} />
        <InfoPair label="敏感流程" value={account.sensitive_flow || '人工接力'} />
        <InfoPair label="最近接力" value={lastRelayLabel} />
        <ForbiddenFields />
        <BoundaryRules />
      </InspectionPanel>
    </div>
  )
}

export function SettingsPage({
  dashboard,
  dashboardSource,
  onDashboardChange,
}: {
  dashboard: Dashboard
  dashboardSource: DashboardSource
  onDashboardChange: () => Promise<void>
}) {
  const [resetStatus, setResetStatus] = useState('')
  const [isResetting, setIsResetting] = useState(false)
  const [resetArmed, setResetArmed] = useState(false)
  const openTasks = dashboard.tasks.filter((task) => !['archived', 'export_ready', 'exported', 'cancelled'].includes(task.status)).length
  const waitingTasks = dashboard.tasks.filter((task) => task.status === 'waiting_human').length
  const pendingCandidates = dashboard.candidates.filter((candidate) => candidate.decision === 'pending').length
  const queueCount = openTasks + pendingCandidates
  const pendingExports = dashboard.resources.filter((resource) => !resource.exported).length
  const apiHealth = dashboardSource === 'api' ? '健康' : dashboardSource === 'loading' ? '连接中' : '演示模式'
  const apiToneLabel = dashboardSource === 'api' ? '健康' : dashboardSource === 'loading' ? '关注' : '降级'
  const browserRelayState = waitingTasks ? '等待' : '就绪'
  const systemRows = [
    ['本地 API', apiHealth, apiToneLabel],
    ['任务队列', queueCount ? `${queueCount} 待处理` : '空闲', queueCount ? '关注' : '健康'],
    ['人工接力', waitingTasks ? `${waitingTasks} 等待` : '无等待', waitingTasks ? '等待' : '健康'],
    ['候选审查', pendingCandidates ? `${pendingCandidates} 待确认` : '已清理', pendingCandidates ? '关注' : '健康'],
    ['Manifest', pendingExports ? `${pendingExports} 待导出` : '已同步', pendingExports ? '关注' : '健康'],
  ] as Array<[string, string, string]>

  const resetDemoState = async () => {
    if (!resetArmed) {
      setResetArmed(true)
      setResetStatus('再次点击确认重置本地演示状态')
      return
    }

    setIsResetting(true)
    setResetStatus('正在重置本地演示状态...')
    try {
      await resetLocalDemoState()
      await onDashboardChange()
      setResetStatus('已重置本地任务、候选决策和账号元数据')
      setResetArmed(false)
    } catch {
      setResetStatus('重置失败，请检查本地 API')
    } finally {
      setIsResetting(false)
    }
  }

  return (
    <div className="page-grid settings-grid">
      <section className="main-panel">
        <PageHeader title="系统设置 / 系统健康" description="管理本地环境与执行配置，确保资源流转健康稳定。" />
        <div className="settings-stage">
          <div className="flow-stage-label">
            <span>Local system plane</span>
            <strong>资源工作台健康流</strong>
          </div>
          <div className="settings-health-strip">
            <span><Database size={18} /><strong>本地 API</strong><em>{apiHealth}</em></span>
            <span><Play size={18} /><strong>浏览器接力</strong><em>{browserRelayState}</em></span>
            <span><ShieldCheck size={18} /><strong>敏感字段</strong><em>自动遮蔽</em></span>
            <span><FileJson size={18} /><strong>Manifest</strong><em>{pendingExports ? '待导出' : '同步'}</em></span>
          </div>
          <div className="settings-flow-rail">
            {['路径', '浏览器', '日志', '审计', '导出'].map((item, index) => (
              <div className={index === 4 && pendingExports ? 'settings-flow-node active' : 'settings-flow-node'} key={item}>
                <span>{index + 1}</span>
                <strong>{item}</strong>
              </div>
            ))}
          </div>
        </div>
        <div className="settings-workbench">
          <div className="settings-config-grid">
            <SettingsGroup title="本地路径" rows={[['资源库路径', 'E:/AIConverge/Resources', '有效'], ['存档路径', 'E:/AIConverge/Archive', '有效'], ['临时工作区', 'E:/AIConverge/Workspace/tmp', '有效']]} />
            <SettingsGroup title="浏览器执行" rows={[['Playwright 运行方式', '本地浏览器', '就绪'], ['任务隔离', '隔离上下文', '有效'], ['执行超时', '120 秒', '有效']]} />
            <SettingsGroup title="隐私与日志" rows={[['本地优先', '所有处理尽量在本地完成', '启用'], ['日志保留天数', '30 天', '有效'], ['敏感字段遮蔽', '自动遮蔽', '启用']]} />
          </div>
          <div className="settings-system-panel">
            <div className="section-kicker">
              <span>运行账本</span>
              <strong>队列、接力、候选与导出状态</strong>
            </div>
            <SystemHealthLedger rows={systemRows} />
            <div className="settings-group dev-reset-group">
              <h2>本地演示状态</h2>
              <div className="settings-row">
                <span>可变数据</span>
                <strong>任务、候选决策、账号元数据</strong>
                <StatusBadge tone="warning" label="本地" />
              </div>
              <button type="button" className="button full-width" disabled={isResetting} onClick={() => void resetDemoState()}>
                <Database size={18} />{isResetting ? '正在重置' : resetArmed ? '确认重置本地演示状态' : '重置本地演示状态'}
              </button>
              {resetStatus ? <div className="action-note" role="status" aria-live="polite">{resetStatus}</div> : null}
            </div>
          </div>
        </div>
      </section>
      <InspectionPanel title="系统健康" tone="success">
        <InfoPair label="本地 API" value={apiHealth} />
        <InfoPair label="Playwright" value={browserRelayState} />
        <InfoPair label="任务队列" value={queueCount ? `${queueCount} 待处理` : '空闲'} />
        <InfoPair label="人工接力" value={waitingTasks ? `${waitingTasks} 等待` : '无等待'} />
        <InfoPair label="Manifest" value={pendingExports ? `${pendingExports} 待导出` : '已同步'} />
        <SystemHealthLedger rows={systemRows.slice(0, 3)} compact />
        <AuditTimeline events={dashboard.audit_events} />
      </InspectionPanel>
    </div>
  )
}

function CommandPalette({
  dashboard,
  setRoute,
  onDashboardChange,
  onStartKeywordDiscovery,
}: {
  dashboard: Dashboard
  setRoute: (route: RouteKey, context?: WorkItemContext) => void
  onDashboardChange: () => Promise<void>
  onStartKeywordDiscovery: (task: Task, searchPlan: SearchPlan) => void
}) {
  const setCommandOpen = useWorkspaceStore((state) => state.setCommandOpen)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [status, setStatus] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [planStatus, setPlanStatus] = useState<CommandPalettePlanStatus>('idle')
  const [planPreview, setPlanPreview] = useState<SearchPlanPreviewModel | null>(null)
  const [plannedQuery, setPlannedQuery] = useState('')
  const [intentDraft, setIntentDraft] = useState<SearchIntent | null>(null)
  const [includeLocal, setIncludeLocal] = useState(true)
  const inputRef = useRef<HTMLInputElement>(null)
  const paletteRef = useRef<HTMLDivElement>(null)
  const planRequestRevisionRef = useRef(0)
  const taskSubmissionGateRef = useRef(createTaskSubmissionGate())
  const normalizedQuery = query.trim().toLowerCase()
  const visibleGroups = commandGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (!normalizedQuery) return true
        if (item.taskType) return true
        return `${item.label} ${item.detail}`.toLowerCase().includes(normalizedQuery)
      }),
    }))
    .filter((group) => group.items.length > 0)
  const visibleItems = visibleGroups.flatMap((group) => group.items)
  const activeItem = visibleItems[Math.min(activeIndex, Math.max(visibleItems.length - 1, 0))]
  const previewItem = activeItem ?? commandGroups[0].items[0]
  const commandPreview = commandPreviewForItem(previewItem, dashboard)
  const activeOptionId = activeItem ? `command-option-${visibleItems.indexOf(activeItem)}` : undefined
  const keywordPlanState: KeywordPlanState = {
    query,
    plannedQuery,
    planStatus,
    planPreview,
    intentDraft,
    includeLocal,
  }
  const keywordPlanCurrent = isSearchPlanCurrent(keywordPlanState)
  const keywordPrimaryLabel = isSubmitting
    ? '正在创建任务'
    : planStatus === 'loading'
      ? '正在规划'
      : keywordPlanCurrent
        ? '开始搜索'
        : planStatus === 'error'
          ? '重试计划'
          : intentDraft
            ? '更新计划'
            : '生成搜索计划'
  const keywordPrimaryDisabled = isSubmitting || planStatus === 'loading'
  const keywordStatusMessage = status || (
    keywordPlanCurrent
      ? `${planPreview?.plan.steps.length ?? 0} 个服务器来源已就绪`
      : '等待服务器搜索计划'
  )

  useEffect(() => {
    inputRef.current?.focus()
    return () => {
      planRequestRevisionRef.current += 1
      const trigger = document.querySelector<HTMLButtonElement>('.command-composer')
      trigger?.focus()
    }
  }, [])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  const acceptPlanPreview = (
    preview: SearchPlanPreviewModel,
    querySnapshot: string,
    includeLocalSnapshot: boolean,
    requestRevision: number,
  ) => {
    if (requestRevision !== planRequestRevisionRef.current) return
    const nextState: KeywordPlanState = {
      query: querySnapshot,
      plannedQuery: querySnapshot,
      planStatus: 'ready',
      planPreview: preview,
      intentDraft: preview.intent,
      includeLocal: includeLocalSnapshot,
    }
    if (!isSearchPlanCurrent(nextState)) {
      setPlanPreview(null)
      setIntentDraft(preview.intent)
      setPlanStatus('error')
      setStatus('服务器返回的搜索计划与意图不一致，请重新规划')
      return
    }
    setPlanPreview(preview)
    setIntentDraft(preview.intent)
    setPlannedQuery(querySnapshot)
    setPlanStatus('ready')
    setStatus(`${preview.plan.steps.length} 个服务器来源已更新，请确认后开始搜索`)
  }

  const requestQueryPlan = async () => {
    const querySnapshot = query
    const queryValue = querySnapshot.trim()
    if (!queryValue) {
      planRequestRevisionRef.current += 1
      setPlanPreview(null)
      setIntentDraft(null)
      setPlannedQuery(querySnapshot)
      setPlanStatus('error')
      setStatus('请输入要搜索的资源关键词')
      return
    }
    const requestRevision = planRequestRevisionRef.current + 1
    planRequestRevisionRef.current = requestRevision
    const includeLocalSnapshot = includeLocal
    setPlanPreview(null)
    setIntentDraft(null)
    setPlannedQuery(querySnapshot)
    setPlanStatus('loading')
    setStatus('正在生成服务器搜索计划...')
    try {
      const preview = await previewDiscoveryPlan({ query: queryValue }, includeLocalSnapshot)
      acceptPlanPreview(preview, querySnapshot, includeLocalSnapshot, requestRevision)
    } catch (reason) {
      if (requestRevision !== planRequestRevisionRef.current) return
      setPlanStatus('error')
      setStatus(`计划生成失败：${toApiError(reason).message}`)
    }
  }

  const requestIntentPlan = async (nextIntent: SearchIntent, nextIncludeLocal: boolean) => {
    const requestRevision = planRequestRevisionRef.current + 1
    planRequestRevisionRef.current = requestRevision
    const querySnapshot = query
    const requestedIntent = { ...nextIntent, include_local: nextIncludeLocal }
    setIntentDraft(requestedIntent)
    setIncludeLocal(nextIncludeLocal)
    setPlanPreview(null)
    setPlannedQuery(querySnapshot)
    if (!requestedIntent.keywords.length) {
      setPlanStatus('error')
      setStatus('至少保留一个搜索关键词后才能更新计划')
      return
    }
    setPlanStatus('loading')
    setStatus('正在更新服务器搜索计划...')
    try {
      const preview = await previewDiscoveryPlan({ intent: requestedIntent }, nextIncludeLocal)
      acceptPlanPreview(preview, querySnapshot, nextIncludeLocal, requestRevision)
    } catch (reason) {
      if (requestRevision !== planRequestRevisionRef.current) return
      setPlanStatus('error')
      setStatus(`计划更新失败：${toApiError(reason).message}`)
    }
  }

  const handleQueryChange = (nextQuery: string) => {
    planRequestRevisionRef.current += 1
    setQuery(nextQuery)
    setPlanStatus('idle')
    setPlanPreview(null)
    setPlannedQuery('')
    setIntentDraft(null)
    setStatus('')
  }

  const handleIntentDraftChange = (nextIntent: SearchIntent, nextIncludeLocal: boolean) => {
    planRequestRevisionRef.current += 1
    const staleState = invalidateKeywordPlanForIntentEdit(keywordPlanState, nextIntent, nextIncludeLocal)
    setPlanStatus(staleState.planStatus)
    setPlanPreview(staleState.planPreview)
    setPlannedQuery(staleState.plannedQuery)
    setIntentDraft(staleState.intentDraft)
    setIncludeLocal(staleState.includeLocal)
    setStatus('搜索条件已修改，请更新搜索计划')
  }

  const chooseCommand = async (item: CommandItem) => {
    if (item.taskType === 'keyword') {
      const action = nextKeywordPlanAction(keywordPlanState)
      if (action === 'wait') return
      if (action === 'invalid_query') {
        planRequestRevisionRef.current += 1
        setPlanPreview(null)
        setIntentDraft(null)
        setPlannedQuery(query)
        setPlanStatus('error')
        setStatus('请输入要搜索的资源关键词')
        return
      }
      if (action === 'preview_query') {
        await requestQueryPlan()
        return
      }
      if (action === 'preview_intent') {
        if (intentDraft) await requestIntentPlan(intentDraft, includeLocal)
        else await requestQueryPlan()
        return
      }
      if (!planPreview || !isSearchPlanCurrent(keywordPlanState)) {
        setPlanStatus('error')
        setStatus('搜索计划已过期，请重新规划')
        return
      }
      if (!taskSubmissionGateRef.current.tryEnter()) return

      setIsSubmitting(true)
      setStatus('正在创建任务...')
      try {
        const task = await createTask({
          title: query.trim(),
          task_type: 'keyword',
          search_intent: planPreview.intent,
        })
        setCommandOpen(false)
        onStartKeywordDiscovery(task, planPreview.plan)
      } catch (reason) {
        setPlanStatus('error')
        setStatus(`任务创建失败：${toApiError(reason).message}`)
      } finally {
        taskSubmissionGateRef.current.finish()
        setIsSubmitting(false)
      }
      return
    }

    if (item.taskType === 'known_path') {
      const title = query.trim()
      if (!isHttpUrl(title)) {
        setStatus('请先粘贴一个 http(s) 资源链接')
        return
      }
      if (!taskSubmissionGateRef.current.tryEnter()) return
      setIsSubmitting(true)
      setStatus('正在创建任务...')
      try {
        const task = await createTask({ title, task_type: item.taskType, source_url: title })
        const [candidate] = await loadCandidates({ taskId: task.task_id, scope: 'all' })
        await onDashboardChange()
        setRoute(item.route, {
          task: task.task_id,
          candidate: candidate?.candidate_id,
        })
        setCommandOpen(false)
      } catch {
        setStatus('创建失败，请检查链接或本地 API')
      } finally {
        taskSubmissionGateRef.current.finish()
        setIsSubmitting(false)
      }
      return
    }
    setRoute(item.route)
    setCommandOpen(false)
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(index + 1, Math.max(visibleItems.length - 1, 0)))
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
    }
    if (event.key === 'Enter' && activeItem) {
      event.preventDefault()
      void chooseCommand(activeItem)
    }
    if (event.key === 'Escape') {
      setCommandOpen(false)
    }
  }

  const handlePaletteKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      setCommandOpen(false)
      return
    }
    if (event.key !== 'Tab') {
      return
    }

    const palette = paletteRef.current
    if (!palette) {
      return
    }

    const focusableElements = Array.from(palette.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (element) => !element.hasAttribute('disabled') && element.getAttribute('aria-hidden') !== 'true',
    )
    const nextIndex = nextFocusTrapIndex(
      focusableElements.indexOf(document.activeElement as HTMLElement),
      event.shiftKey ? -1 : 1,
      focusableElements.length,
    )

    if (nextIndex < 0) {
      event.preventDefault()
      return
    }

    event.preventDefault()
    focusableElements[nextIndex].focus()
  }

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="命令面板" onClick={() => setCommandOpen(false)}>
      <div ref={paletteRef} className="palette" onClick={(event) => event.stopPropagation()} onKeyDown={handlePaletteKeyDown}>
        <div className="palette-input">
          <Command size={18} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => handleQueryChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="搜索命令或输入任务..."
            aria-label="搜索命令或输入任务"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
          />
          <kbd>Ctrl K</kbd>
        </div>
        <div className="palette-content">
          <div className="palette-list" id="command-palette-list" role="listbox" aria-label="可用命令">
            {visibleGroups.map((group) => (
              <div key={group.label}>
                <h3>{group.label}</h3>
                {group.items.map((item) => {
                  const itemIndex = visibleItems.indexOf(item)
                  return (
                    <button
                      type="button"
                      id={`command-option-${itemIndex}`}
                      role="option"
                      aria-selected={item === activeItem}
                      className={item === activeItem ? 'command-row active' : 'command-row'}
                      key={item.label}
                      onMouseEnter={() => setActiveIndex(itemIndex)}
                      disabled={isSubmitting}
                      onClick={() => void chooseCommand(item)}
                    >
                      <item.icon size={18} />
                      <span><strong>{item.label}</strong><small>{item.detail}</small></span>
                      <em className="command-shortcut">Ctrl {itemIndex + 1}</em>
                    </button>
                  )
                })}
              </div>
            ))}
            {!visibleItems.length ? <div className="palette-empty">没有匹配命令</div> : null}
            {status && previewItem.taskType !== 'keyword' ? <div className="palette-status" role={status.includes('失败') ? 'alert' : 'status'} aria-live="polite">{status}</div> : null}
          </div>
          <div className="palette-preview">
            {previewItem.taskType === 'keyword' ? (
              <SearchPlanPreview
                preview={planPreview}
                intentDraft={intentDraft}
                includeLocal={includeLocal}
                planStatus={planStatus}
                statusMessage={keywordStatusMessage}
                primaryLabel={keywordPrimaryLabel}
                primaryDisabled={keywordPrimaryDisabled}
                onIntentChange={(nextIntent) => handleIntentDraftChange(nextIntent, includeLocal)}
                onIncludeLocalChange={(nextIncludeLocal) => {
                  if (intentDraft) handleIntentDraftChange(intentDraft, nextIncludeLocal)
                }}
                onPrimaryAction={() => void chooseCommand(previewItem)}
              />
            ) : (
              <>
                <div className="palette-preview-heading">
                  <span><previewItem.icon size={27} /></span>
                  <div>
                    <h2>{previewItem.label}</h2>
                    <p>{previewItem.detail}</p>
                  </div>
                </div>
                <div className="palette-preview-grid">
                  <section className="palette-flow-card" aria-label="标准流程">
                    <header>
                      <span>标准流程</span>
                      <strong>{commandPreview.steps.length} 步</strong>
                    </header>
                    <ol className="palette-flow-list">
                      {commandPreview.steps.map((step, index) => (
                        <li key={step} className={index === commandPreview.activeStep ? 'active' : ''}>
                          <span>{index + 1}</span>
                          <div>
                            <strong>{step}</strong>
                            <small>{commandPreview.stepDetails[index]}</small>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </section>
                  <section className="palette-state-card" aria-label="状态说明">
                    <header>
                      <span>状态说明</span>
                      <strong>实时概览</strong>
                    </header>
                    <div className="palette-preview-stats">
                      {commandPreview.stats.map(([label, value]) => (
                        <span key={label}><strong>{value}</strong>{label}</span>
                      ))}
                    </div>
                    <ul className="palette-status-list">
                      {commandPreview.statusItems.map((statusItem) => (
                        <li key={statusItem.label} data-tone={statusItem.tone}>
                          <span />
                          <div>
                            <strong>{statusItem.label}</strong>
                            <small>{statusItem.detail}</small>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                </div>
              </>
            )}
          </div>
        </div>
        <div className="palette-footer" aria-label="命令面板键盘提示">
          <span>↑↓ 选择</span>
          <span>Enter 执行</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  )
}

function commandPreviewForItem(item: CommandItem, dashboard: Dashboard) {
  const pendingCandidates = dashboard.candidates.filter((candidate) => candidate.decision === 'pending').length
  const waitingTasks = dashboard.tasks.filter((task) => task.status === 'waiting_human').length
  const pendingExports = dashboard.resources.filter((resource) => !resource.exported).length
  const pendingAuditEvents = dashboard.audit_events.filter((event) => event.result !== 'ok').length
  const totalResources = dashboard.resources.length
  const totalTasks = dashboard.tasks.length

  if (item.taskType) {
    const isKnownPath = item.taskType === 'known_path'
    return {
      stats: [
        ['候选', pendingCandidates || '待生成'],
        ['接力', waitingTasks],
      ] as Array<[string, string | number]>,
      steps: isKnownPath
        ? ['记录链接', '授权确认', '安全获取', '归档去重', '导出 Manifest']
        : ['搜索来源', '生成候选', '审查风险', '获取归档', '导出 Manifest'],
      stepDetails: isKnownPath
        ? ['保存用户提供的资源路径', '敏感步骤转人工接力', '接管授权后的下载', '校验哈希与重复依据', '生成可交接清单']
        : ['匹配公开来源与适配器', '去重合并生成候选清单', '安全扫描与风险评级', '授权后获取并归档', '生成可交接清单'],
      activeStep: 0,
      statusItems: [
        { label: '可信流入', detail: '公开来源，自动接入', tone: 'success' as StatusTone },
        { label: '待审查', detail: pendingCandidates ? `${pendingCandidates} 条候选待确认` : '等待新候选生成', tone: 'info' as StatusTone },
        { label: '待授权', detail: waitingTasks ? `${waitingTasks} 项需要人工接力` : '无敏感接力阻塞', tone: waitingTasks ? 'warning' as StatusTone : 'success' as StatusTone },
        { label: '已归档', detail: `${totalResources} 项资源可复用`, tone: 'success' as StatusTone },
      ],
    }
  }

  if (item.route === 'library') {
    return {
      stats: [
        ['入库', dashboard.resources.length],
        ['待导出', pendingExports],
      ] as Array<[string, string | number]>,
      steps: ['来源链', '去重组', '元数据', 'manifest 预览'],
      stepDetails: ['检查来源与授权记录', '按哈希和标题合并重复', '补齐课程/类型/标签', '确认交接字段完整'],
      activeStep: dashboard.resources.length ? 2 : 0,
      statusItems: [
        { label: '已归档', detail: `${totalResources} 项进入本地资源库`, tone: 'success' as StatusTone },
        { label: '待导出', detail: pendingExports ? `${pendingExports} 项未加入 manifest` : 'Manifest 队列已同步', tone: pendingExports ? 'warning' as StatusTone : 'success' as StatusTone },
        { label: '去重依据', detail: '标题、内容哈希、来源链', tone: 'info' as StatusTone },
        { label: '权限范围', detail: '仅保存元数据和授权痕迹', tone: 'success' as StatusTone },
      ],
    }
  }

  if (item.route === 'execution') {
    return {
      stats: [
        ['接力', waitingTasks],
        ['任务', dashboard.tasks.length],
      ] as Array<[string, string | number]>,
      steps: ['打开目标页', '人工确认', '监听下载', '归档资源'],
      stepDetails: ['进入授权后的资源页面', '登录/2FA/验证码由用户完成', '只接管允许下载的文件', '校验完整性并写入审计'],
      activeStep: waitingTasks ? 1 : 0,
      statusItems: [
        { label: '人工接力', detail: waitingTasks ? `${waitingTasks} 项等待你确认` : '当前没有接力任务', tone: waitingTasks ? 'warning' as StatusTone : 'success' as StatusTone },
        { label: '任务队列', detail: `${totalTasks} 个获取任务可追踪`, tone: 'info' as StatusTone },
        { label: '安全边界', detail: '不保存密码、token、cookie', tone: 'success' as StatusTone },
        { label: '失败入口', detail: '失败任务可回到执行日志重试', tone: pendingAuditEvents ? 'warning' as StatusTone : 'info' as StatusTone },
      ],
    }
  }

  if (item.route === 'handoff') {
    return {
      stats: [
        ['资源', dashboard.resources.length],
        ['待导出', pendingExports],
      ] as Array<[string, string | number]>,
      steps: ['校验字段', '检查密钥', '生成 manifest', '交接外部系统'],
      stepDetails: ['检查必填元数据', '阻断敏感字段泄露', '生成 resource_manifest', '交给独立学习系统'],
      activeStep: pendingExports ? 2 : 3,
      statusItems: [
        { label: 'Manifest', detail: pendingExports ? `${pendingExports} 项等待加入` : '当前导出队列完整', tone: pendingExports ? 'warning' as StatusTone : 'success' as StatusTone },
        { label: '字段校验', detail: '来源、哈希、权限范围必填', tone: 'info' as StatusTone },
        { label: '敏感字段', detail: '导出前拦截凭据痕迹', tone: 'success' as StatusTone },
        { label: '交接边界', detail: '只输出清单，不混入学习库', tone: 'success' as StatusTone },
      ],
    }
  }

  if (item.route === 'settings') {
    return {
      stats: [
        ['审计', dashboard.audit_events.length],
        ['待处理', pendingAuditEvents],
      ] as Array<[string, string | number]>,
      steps: ['本地路径', '浏览器接力', '隐私日志', '系统健康'],
      stepDetails: ['配置归档与导出路径', '确认人工接力方式', '脱敏审计和本地 reset', '检查 API/fallback 状态'],
      activeStep: 3,
      statusItems: [
        { label: '系统健康', detail: '本地 API 与 fallback 可视化', tone: 'info' as StatusTone },
        { label: '审计事件', detail: `${dashboard.audit_events.length} 条最近记录`, tone: 'success' as StatusTone },
        { label: '待处理', detail: pendingAuditEvents ? `${pendingAuditEvents} 条需复核` : '暂无阻塞事件', tone: pendingAuditEvents ? 'warning' as StatusTone : 'success' as StatusTone },
        { label: '重置保护', detail: '本地演示 reset 需要二次确认', tone: 'success' as StatusTone },
      ],
    }
  }

  return {
    stats: [
      ['候选', pendingCandidates],
      ['待导出', pendingExports],
    ] as Array<[string, string | number]>,
    steps: ['检查来源', '识别候选', '安全接力', '归档去重', '导出 manifest'],
    stepDetails: ['确认公开/授权范围', '进入候选审查队列', '敏感步骤交给人工', '写入资源库与审计', '交给 Obsidian 系统'],
    activeStep: 1,
    statusItems: [
      { label: '可信流入', detail: '来源链和抓取时间可追溯', tone: 'success' as StatusTone },
      { label: '待审查', detail: pendingCandidates ? `${pendingCandidates} 条候选待确认` : '候选队列已清空', tone: pendingCandidates ? 'info' as StatusTone : 'success' as StatusTone },
      { label: '待授权', detail: waitingTasks ? `${waitingTasks} 项需要人工接力` : '暂无授权阻塞', tone: waitingTasks ? 'warning' as StatusTone : 'success' as StatusTone },
      { label: 'Manifest', detail: pendingExports ? `${pendingExports} 项待导出` : '已准备交接', tone: pendingExports ? 'warning' as StatusTone : 'success' as StatusTone },
    ],
  }
}

function ResourceFlowCanvas({ dashboard }: { dashboard: Dashboard }) {
  const [compactView, setCompactView] = useState(false)
  const [canvasZoom, setCanvasZoom] = useState(100)
  const activeTask = dashboard.tasks[0]
  const currentStage = activeTask?.current_stage ?? ''
  const pendingCandidates = dashboard.candidates.filter((candidate) => candidate.decision === 'pending').length
  const pendingExports = dashboard.resources.filter((resource) => !resource.exported).length
  const hasManualRelay = dashboard.tasks.some((task) => task.status === 'waiting_human')
  const adapterNodes = dashboard.source_adapters.map((adapter) => ({
    id: adapter.adapter_id,
    icon: sourceAdapterIcon(adapter),
    label: adapter.adapter_id === 'web' ? 'Web' : adapter.label,
    detail: adapter.status === 'ready' ? '可检索' : adapter.status === 'needs_human' ? '需接力' : '已停用',
    active: adapter.adapter_id === 'web' && activeTask?.task_type !== 'known_path',
  }))
  const sourceNames = Array.from(new Set(dashboard.candidates.map((candidate) => candidate.source_name)))
    .filter((sourceName) => !adapterNodes.some((node) => node.label === sourceName))
    .slice(0, 1)
    .map((sourceName) => ({
      id: `candidate-${sourceName}`,
      icon: sourceName.toLowerCase().includes('github') ? Code2 : Globe2,
      label: compactSourceLabel(sourceName),
      detail: '候选来源',
      active: false,
    }))
  const sources = [
    ...adapterNodes,
    ...sourceNames,
    { id: 'manual-link', icon: Link, label: '手动链接', detail: hasManualRelay ? '等待接力' : '可接管', active: activeTask?.task_type === 'known_path' },
    { id: 'rss', icon: Rss, label: 'RSS', detail: '公共订阅', active: false },
  ].slice(0, 5)
  const processes = [
    { icon: FileText, label: '候选审查', detail: `${pendingCandidates} 条待确认`, active: currentStage.includes('候选') || currentStage.includes('搜索') },
    { icon: ShieldCheck, label: '授权确认', detail: hasManualRelay ? '需人工确认' : '记录完整', active: currentStage.includes('授权') || currentStage.includes('人工') },
    { icon: Download, label: '安全获取', detail: '人工接力优先', active: currentStage.includes('获取') || currentStage.includes('下载') || currentStage.includes('接力') },
    { icon: Database, label: '归档去重', detail: `${dashboard.resources.length} 项归档`, active: currentStage.includes('归档') || currentStage.includes('去重') },
    { icon: Box, label: 'Manifest 打包', detail: pendingExports ? `${pendingExports} 项待导出` : '已同步', active: currentStage.includes('Manifest') || currentStage.includes('导出') },
  ]
  return (
    <div className={compactView ? 'resource-flow compact' : 'resource-flow'} aria-label="资源获取流程" style={{ '--canvas-zoom': canvasZoom / 100 } as React.CSSProperties}>
      <div className="flow-stage-label">
        <span>Authorized route</span>
        <strong>Live resource flow</strong>
      </div>
      <svg className="flow-lines" viewBox="0 0 900 480" aria-hidden="true">
        <path className="line muted" d="M174 94 C286 76 332 118 410 174" />
        <path className="line active" d="M174 204 C298 202 334 278 410 300" />
        <path className="line ghost" d="M174 314 C298 286 336 224 410 232" />
        <path className="line active outbound" d="M492 206 C570 126 618 92 726 92" />
        <path className="line muted" d="M492 244 C606 240 632 202 726 202" />
        <path className="line ghost" d="M492 286 C594 330 632 386 726 386" />
      </svg>
      <div className="flow-focus" aria-hidden="true">
        <span className="flow-focus-ring flow-focus-ring-a" />
        <span className="flow-focus-ring flow-focus-ring-b" />
        <div className="flow-focus-core">
          <Sparkles size={26} />
          <strong>Resource OS</strong>
          <span>审查 / 获取 / 归档</span>
        </div>
        <div className="flow-focus-metrics">
          <span><strong>{dashboard.candidates.length}</strong>候选</span>
          <span><strong>{dashboard.resources.length}</strong>归档</span>
          <span><strong>0</strong>密钥</span>
        </div>
      </div>
      <div className="flow-column left">
        {sources.map((source) => <FlowCard key={source.id} icon={source.icon} label={source.label} detail={source.detail} active={source.active} />)}
      </div>
      <div className="flow-column right">
        {processes.map((process) => <FlowCard key={process.label} icon={process.icon} label={process.label} detail={process.detail} active={process.active} />)}
      </div>
      <div className="flow-status-pills">
        <span><i className="success" />公开或已授权</span>
        <span><i className="warning" />人工接力可用</span>
        <span><i className="info" />Manifest 待导出</span>
      </div>
      <div className="canvas-tools">
        <button type="button" aria-label="切换画布密度" title="切换画布密度" aria-pressed={compactView} onClick={() => setCompactView((value) => !value)}><SlidersHorizontal size={16} /></button>
        <span aria-live="polite">{canvasZoom}%</span>
        <button type="button" aria-label={canvasZoom >= 125 ? '重置画布缩放' : '放大画布'} title={canvasZoom >= 125 ? '重置画布缩放' : '放大画布'} onClick={() => setCanvasZoom(nextResourceCanvasZoom)}><Plus size={16} /></button>
      </div>
    </div>
  )
}

function ReviewWorkbenchBar({
  selected,
  filteredCount,
  totalCount,
  activeFilterLabel,
}: {
  selected: Candidate | null
  filteredCount: number
  totalCount: number
  activeFilterLabel: string
}) {
  return (
    <div className="review-workbar" aria-label="候选审查工具栏">
      <div className="review-workbar-title">
        <Radio size={17} />
        <span>
          <strong>Review deck</strong>
          <small>{activeFilterLabel} · {filteredCount}/{totalCount} 条候选</small>
        </span>
      </div>
      <div className="review-workbar-pills">
        <span><ShieldCheck size={15} /> 授权优先</span>
        <span><Copy size={15} /> 去重校验</span>
        <span><Clock3 size={15} /> 人工接力可暂停</span>
      </div>
      {selected ? (
        <div className="review-workbar-current">
          <strong>{selected.trust_score}</strong>
          <span>{compactSourceLabel(selected.source_name)}</span>
          <StatusBadge tone={selected.risk_level === 'safe' ? 'success' : selected.risk_level === 'blocker' ? 'danger' : 'warning'} label={riskLabel(selected.risk_level)} />
        </div>
      ) : (
        <div className="review-workbar-current muted">等待候选</div>
      )}
    </div>
  )
}

function AdapterLibraryPanel({ adapters }: { adapters: SourceAdapter[] }) {
  const rows = [
    ...adapters.map((adapter) => ({
      id: adapter.adapter_id,
      label: adapter.label,
      detail: adapter.category,
      status: adapter.status,
      icon: sourceAdapterIcon(adapter),
      rules: adapter.boundary_rules.length,
    })),
    { id: 'rss-public', label: 'RSS 公共站点', detail: 'Public feed', status: 'ready' as const, icon: Rss, rules: 3 },
    { id: 'playwright-relay', label: 'Playwright 浏览器', detail: 'Manual relay', status: 'needs_human' as const, icon: Bot, rules: 4 },
  ]

  return (
    <div className="adapter-library-panel" aria-label="来源适配器库">
      <div className="panel-kicker">Source library</div>
      <h2>来源适配器</h2>
      <div className="adapter-library-list">
        {rows.map((row) => (
          <div className={row.id === 'web' ? 'adapter-library-row active' : 'adapter-library-row'} key={row.id}>
            <row.icon size={17} />
            <span>
              <strong>{row.label}</strong>
              <small>{row.detail} · {row.rules} 条边界</small>
            </span>
            <StatusBadge tone={sourceAdapterStatusTone(row.status)} label={sourceAdapterStatusLabel(row.status)} />
          </div>
        ))}
      </div>
      <div className="adapter-library-foot">
        <span><Lock size={14} /> 不保存凭据</span>
        <span><ShieldCheck size={14} /> 只接授权资源</span>
      </div>
    </div>
  )
}

function AdapterRunLedger({ auditEvents, adapters }: { auditEvents: Dashboard['audit_events']; adapters: SourceAdapter[] }) {
  const rows = auditEvents.slice(0, 4)
  return (
    <div className="adapter-run-ledger">
      <div className="adapter-run-head">
        <span>最近运行</span>
        <small>{adapters.length} 个本地 Adapter · 审计脱敏</small>
      </div>
      <div className="adapter-run-grid">
        {rows.length ? rows.map((event) => (
          <div className="adapter-run-row" key={event.event_id}>
            <span>{new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
            <strong>{event.action}</strong>
            <small>{event.detail}</small>
            <StatusBadge tone={event.result === 'ok' ? 'success' : event.result === 'failed' ? 'danger' : 'warning'} label={event.result === 'ok' ? '完成' : event.result === 'blocked' ? '阻断' : '注意'} />
          </div>
        )) : (
          <div className="adapter-run-empty">暂无运行记录，创建任务后会在这里写入脱敏审计。</div>
        )}
      </div>
    </div>
  )
}

function ExecutionResourceQueue({ candidates, activeId }: { candidates: Candidate[]; activeId: string }) {
  const queue = candidates.slice(0, 4)
  return (
    <div className="execution-resource-queue" aria-label="待接管资源队列">
      <div className="execution-queue-head">
        <span>资源候选</span>
        <strong>{queue.length}</strong>
      </div>
      {queue.map((candidate) => (
        <div className={candidate.candidate_id === activeId ? 'execution-queue-row active' : 'execution-queue-row'} key={candidate.candidate_id}>
          <FileText size={17} />
          <span>
            <strong>{candidate.title}</strong>
            <small>{candidate.source_name} · {resourceTypeLabel(candidate.resource_type)}</small>
          </span>
          <StatusBadge tone={candidate.acquisition_method === 'manual_relay' ? 'warning' : 'success'} label={acquisitionMethodLabel(candidate.acquisition_method)} />
        </div>
      ))}
      {!queue.length ? <div className="execution-queue-empty">暂无候选，等待任务生成。</div> : null}
    </div>
  )
}

function ExecutionDownloadLedger({ resources, relayResumed }: { resources: Resource[]; relayResumed: boolean }) {
  const rows = resources.slice(0, 5)
  return (
    <div className="execution-download-ledger ledger" aria-label="下载与归档账本">
      <div className="ledger-head execution-download-cols"><span>资源名</span><span>来源</span><span>状态</span><span>去重</span><span>归档位置</span></div>
      {rows.map((resource) => (
        <div className="ledger-row execution-download-cols static" key={resource.resource_id}>
          <span className="resource-title-cell">
            <FileText size={16} />
            <span className="resource-title-stack">
              <strong>{resource.title}</strong>
              <small>{resourceTypeLabel(resource.resource_type)} · {new Date(resource.acquired_at).toLocaleDateString('zh-CN')}</small>
            </span>
          </span>
          <span>{compactSourceLabel(resource.source_name)}</span>
          <StatusBadge tone={relayResumed || resource.exported ? 'success' : 'warning'} label={relayResumed || resource.exported ? '已监听' : '待确认'} />
          <StatusBadge tone={resource.dedupe.action === 'duplicate' ? 'warning' : 'success'} label={resource.dedupe.action === 'duplicate' ? '疑似重复' : '唯一'} />
          <code>{resource.local_path.split('/').slice(-2).join('/')}</code>
        </div>
      ))}
      {!rows.length ? <div className="execution-download-empty">授权下载完成后，文件校验和归档记录会出现在这里。</div> : null}
    </div>
  )
}

function CandidateTable({
  candidates,
  selectedId,
  onSelect,
}: {
  candidates: Candidate[]
  selectedId: string
  onSelect: (id: string) => void
}) {
  return (
    <div className="ledger">
      <div className="ledger-head candidate-cols"><span>资源</span><span>类型</span><span>授权</span><span>重复</span><span>获取</span><span>可信度</span><span>状态</span></div>
      {candidates.map((candidate) => (
        <button
          type="button"
          key={candidate.candidate_id}
          className={candidate.candidate_id === selectedId ? 'ledger-row candidate-cols selected' : 'ledger-row candidate-cols'}
          aria-pressed={candidate.candidate_id === selectedId}
          onClick={() => onSelect(candidate.candidate_id)}
        >
          <span className="resource-title-cell">
            <FileText size={16} />
            <span className="resource-title-stack">
              <strong>{candidate.title}</strong>
              <small>{candidate.source_name}</small>
            </span>
          </span>
          <span>{resourceTypeLabel(candidate.resource_type)}</span>
          <StatusBadge tone={candidate.authorization_status === 'authorized' ? 'success' : 'warning'} label={candidate.authorization_status === 'authorized' ? '已授权' : '需确认'} />
          <StatusBadge tone={candidate.duplicate_risk === 'safe' ? 'success' : candidate.duplicate_risk === 'blocker' ? 'danger' : 'warning'} label={riskLabel(candidate.duplicate_risk)} />
          <StatusBadge tone={candidate.acquisition_method === 'manual_relay' ? 'warning' : candidate.acquisition_method === 'metadata_only' ? 'info' : 'success'} label={acquisitionMethodLabel(candidate.acquisition_method)} />
          <StatusBadge tone={trustScoreTone(candidate.trust_score)} label={`${candidate.trust_score}`} />
          <span>{candidateDecisionLabel(candidate.decision)}</span>
        </button>
      ))}
    </div>
  )
}

function ResourceTable({
  resources,
  selectedId,
  onSelect,
}: {
  resources: Resource[]
  selectedId: string
  onSelect: (id: string) => void
}) {
  return (
    <div className="ledger">
      <div className="ledger-head resource-cols"><span>标题</span><span>类型</span><span>来源</span><span>Hash</span><span>导出</span><span>风险</span></div>
      {resources.map((resource) => (
        <button
          type="button"
          key={resource.resource_id}
          className={resource.resource_id === selectedId ? 'ledger-row resource-cols selected' : 'ledger-row resource-cols'}
          aria-pressed={resource.resource_id === selectedId}
          onClick={() => onSelect(resource.resource_id)}
        >
          <span className="resource-title-cell">
            <FileText size={16} />
            <span className="resource-title-stack">
              <strong>{resource.title}</strong>
            </span>
          </span>
          <span>{resourceTypeLabel(resource.resource_type)}</span>
          <span>{resource.source_name}</span>
          <code>{resource.sha256.slice(0, 10)}...</code>
          <StatusBadge tone={resource.exported ? 'success' : 'warning'} label={resource.exported ? '已导出' : '未导出'} />
          <StatusBadge tone={resource.risk_level === 'safe' ? 'success' : 'warning'} label={riskLabel(resource.risk_level)} />
        </button>
      ))}
    </div>
  )
}

function HandoffResourceLedger({
  resources,
  selectedId,
  onSelect,
}: {
  resources: Resource[]
  selectedId: string
  onSelect: (id: string) => void
}) {
  if (!resources.length) {
    return <EmptyState icon={Archive} title="暂无可交接资源" description="候选确认并归档后，manifest 交接队列会在这里生成。" compact />
  }

  return (
    <div className="ledger handoff-resource-ledger">
      <div className="ledger-head handoff-resource-cols"><span>资源</span><span>来源</span><span>校验</span><span>去重</span><span>导出</span></div>
      {resources.map((resource) => (
        <button
          type="button"
          key={resource.resource_id}
          className={resource.resource_id === selectedId ? 'ledger-row handoff-resource-cols selected' : 'ledger-row handoff-resource-cols'}
          aria-pressed={resource.resource_id === selectedId}
          onClick={() => onSelect(resource.resource_id)}
        >
          <span className="resource-title-cell">
            <FileJson size={16} />
            <span className="resource-title-stack">
              <strong>{resource.title}</strong>
              <small>{resource.authorization_note}</small>
            </span>
          </span>
          <span>{compactSourceLabel(resource.source_name)}</span>
          <code>{resource.sha256.slice(0, 10)}...</code>
          <StatusBadge tone={resource.dedupe.action === 'duplicate' ? 'warning' : 'success'} label={resource.dedupe.action === 'duplicate' ? '复核' : '通过'} />
          <StatusBadge tone={resource.exported ? 'success' : 'warning'} label={resource.exported ? '已导出' : '待导出'} />
        </button>
      ))}
    </div>
  )
}

function AccountLedger({
  accounts,
  selectedIndex,
  onSelect,
}: {
  accounts: AccountMetadata[]
  selectedIndex: number
  onSelect: (index: number) => void
}) {
  if (!accounts.length) {
    return <EmptyState icon={KeyRound} title="暂无账号元数据" description="添加站点和账号标签后，这里会形成只含提示信息的索引。" compact />
  }

  return (
    <div className="ledger account-ledger">
      <div className="ledger-head account-cols"><span>站点</span><span>账号提示</span><span>外部引用</span><span>最近接力</span><span>状态</span></div>
      {accounts.map((account, index) => {
        const lastRelay = account.last_relay_at
          ? new Date(account.last_relay_at).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
          : '无'
        return (
          <button
            type="button"
            key={`${account.site}-${account.account_label}-${index}`}
            className={index === selectedIndex ? 'ledger-row account-cols selected' : 'ledger-row account-cols'}
            aria-pressed={index === selectedIndex}
            onClick={() => onSelect(index)}
          >
            <span className="resource-title-cell">
              <KeyRound size={16} />
              <span className="resource-title-stack">
                <strong>{account.site}</strong>
                <small>{account.sensitive_flow}</small>
              </span>
            </span>
            <span>{account.account_label || '未命名'}</span>
            <span>{account.external_password_manager_ref || '未绑定'}</span>
            <span>{lastRelay}</span>
            <StatusBadge tone="success" label="无密钥" />
          </button>
        )
      })}
    </div>
  )
}

function SystemHealthLedger({ rows, compact = false }: { rows: Array<[string, string, string]>; compact?: boolean }) {
  return (
    <div className={compact ? 'system-health-ledger compact' : 'system-health-ledger'}>
      {rows.map(([label, value, state]) => (
        <div className="system-health-row" key={label}>
          <span>{label}</span>
          <strong>{value}</strong>
          <StatusBadge tone={systemStateTone(state)} label={state} />
        </div>
      ))}
    </div>
  )
}

function CandidateDetail({
  candidate,
  isSaving,
  onConfirm,
}: {
  candidate: Candidate
  isSaving: boolean
  onConfirm: () => void
}) {
  return (
    <InspectionPanel title="来源记录" tone={candidate.risk_level === 'safe' ? 'success' : 'warning'}>
      <div className="preview-card">
        <FileText size={42} />
        <div>
          <strong>{candidate.title}</strong>
          <span>{candidate.source_name} · {resourceTypeLabel(candidate.resource_type)}</span>
        </div>
      </div>
      <div className="candidate-side-section">
        <h3>来源记录</h3>
        <InfoPair label="来源" value={candidate.source_name} />
        <InfoPair label="授权状态" value={authorizationLabel(candidate.authorization_status)} />
        <InfoPair label="可信度" value={`${candidate.trust_score}/100`} />
      </div>
      <div className="candidate-side-section">
        <h3>风险判断</h3>
        <InfoPair label="重复风险" value={riskLabel(candidate.duplicate_risk)} />
        <InfoPair label="总体风险" value={riskLabel(candidate.risk_level)} />
        <InfoPair label="获取方式" value={acquisitionMethodLabel(candidate.acquisition_method)} />
      </div>
      <div className="candidate-side-section">
        <h3>获取计划</h3>
        <Stepper compact steps={['审查确认', '获取与验证', '归档入库', '导出清单']} active={0} />
      </div>
      <PrimaryAction icon={Download} label={isSaving ? '正在写入确认' : '确认授权并获取'} disabled={isSaving} onClick={onConfirm} />
    </InspectionPanel>
  )
}

function InspectionPanel({ title, tone, children }: { title: string; tone: Exclude<StatusTone, 'info'>; children: ReactNode }) {
  return (
    <aside className="inspection-drawer">
      <div className="drawer-title">
        <h2>{title}</h2>
        <StatusBadge tone={tone} label={tone === 'success' ? '低风险' : tone === 'warning' ? '中风险' : '阻断'} />
      </div>
      {children}
    </aside>
  )
}

function PageHeader({ eyebrow, title, description }: { eyebrow?: string; title: string; description: string }) {
  return (
    <div className="page-header">
      {eyebrow ? <span>{eyebrow}</span> : null}
      <h1>{title}</h1>
      <p>{description}</p>
    </div>
  )
}

function EmptyState({
  icon: Icon,
  title,
  description,
  compact = false,
}: {
  icon: IconType
  title: string
  description: string
  compact?: boolean
}) {
  return (
    <div className={compact ? 'empty-state compact' : 'empty-state'}>
      <Icon size={compact ? 28 : 34} />
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  )
}

function MetricStrip({ metrics }: { metrics: Array<[string, string, CandidateMetricTone]> }) {
  return (
    <div className="metric-strip">
      {metrics.map(([label, value, tone]) => (
        <div className="metric" key={label}>
          <span>{label}</span>
          <StatusBadge tone={tone} label={value} />
        </div>
      ))}
    </div>
  )
}

function AuditTimeline({ events, horizontal = false }: { events: Dashboard['audit_events']; horizontal?: boolean }) {
  return (
    <div className={horizontal ? 'timeline horizontal' : 'timeline'}>
      {events.map((event) => (
        <div className="timeline-event" key={event.event_id}>
          <span className={`timeline-dot ${event.result}`} />
          <div>
            <strong>{event.action}</strong>
            <small>{new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} · {event.detail}</small>
          </div>
        </div>
      ))}
    </div>
  )
}

function AuditLedger({
  events,
  selectedId,
  onSelect,
}: {
  events: Dashboard['audit_events']
  selectedId?: string
  onSelect?: (id: string) => void
}) {
  return (
    <div className="ledger audit-ledger">
      <div className="ledger-head audit-cols"><span>时间</span><span>执行者</span><span>动作</span><span>结果</span><span>脱敏</span></div>
      {events.map((event) => {
        const content = (
          <>
            <span>{new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
            <span>{event.actor === 'system' ? '系统' : '人工'}</span>
            <span>{event.action}</span>
            <StatusBadge tone={event.result === 'ok' ? 'success' : event.result === 'failed' ? 'danger' : 'warning'} label={auditResultLabel(event.result)} />
            <span>{event.redacted ? '已脱敏' : '未脱敏'}</span>
          </>
        )
        const rowClass = event.event_id === selectedId ? 'ledger-row audit-cols selected' : 'ledger-row audit-cols'
        return onSelect ? (
          <button type="button" className={rowClass} aria-pressed={event.event_id === selectedId} key={event.event_id} onClick={() => onSelect(event.event_id)}>
            {content}
          </button>
        ) : (
          <div className={rowClass} key={event.event_id}>
            {content}
          </div>
        )
      })}
    </div>
  )
}

function FlowCard({ icon: Icon, label, detail, active = false }: { icon: IconType; label: string; detail: string; active?: boolean }) {
  return (
    <div className={active ? 'flow-card active' : 'flow-card'}>
      <Icon size={24} />
      <div><strong>{label}</strong><span>{detail}</span></div>
      <CheckCircle2 className="flow-check" size={15} />
    </div>
  )
}

function Stepper({ steps, active, compact = false }: { steps: string[]; active: number; compact?: boolean }) {
  return (
    <div className={compact ? 'stepper compact' : 'stepper'}>
      {steps.map((step, index) => (
        <div className={index === active ? 'step active' : index < active ? 'step done' : 'step'} key={step}>
          <span>{index + 1}</span>
          <strong>{step}</strong>
        </div>
      ))}
    </div>
  )
}

function StatusBadge({ tone, label }: { tone: StatusTone; label: string }) {
  return <span className={`status-badge ${tone}`}>{label}</span>
}

function StatusDot({ tone, label }: { tone: StatusTone; label: string }) {
  return <span className={`status-dot ${tone}`}><i />{label}</span>
}

function InfoPair({ label, value }: { label: string; value: string }) {
  return <div className="info-pair"><span>{label}</span><strong>{value}</strong></div>
}

function PrimaryAction({
  icon: Icon,
  label,
  onClick,
  disabled = false,
}: {
  icon: IconType
  label: string
  onClick?: () => void
  disabled?: boolean
}) {
  return <button type="button" className="button primary" disabled={disabled} onClick={onClick}><Icon size={18} />{label}<ChevronRight size={16} /></button>
}

function RiskList() {
  return (
    <div className="risk-list">
      <h3>风险判断</h3>
      <InfoPair label="来源风险" value="中" />
      <InfoPair label="内容风险" value="低" />
      <InfoPair label="重复风险" value="较低" />
    </div>
  )
}

function BoundaryRules() {
  return (
    <div className="rule-list">
      {['不保存密码', '不绕过验证码', '不抓取私密群', '只处理授权资源'].map((item) => (
        <span key={item}><CheckCircle2 size={15} />{item}</span>
      ))}
    </div>
  )
}

function CapabilityMatrix() {
  const rows = ['搜索', '元数据', '获取', '人工接力']
  return (
    <div className="capability-matrix">
      {rows.map((row) => <InfoPair key={row} label={row} value={row === '人工接力' ? '需要接力' : '就绪'} />)}
    </div>
  )
}

function ProvenanceTrail({ resource }: { resource: Resource }) {
  return (
    <div className="provenance">
      {resource.provenance.map((node) => (
        <div className="provenance-node" key={node.label}>
          <Radio size={18} />
          <strong>{node.label}</strong>
          <span>{node.detail}</span>
        </div>
      ))}
    </div>
  )
}

function ManifestPreview({ resource }: { resource: Resource }) {
  const preview = {
    resource_id: resource.resource_id,
    title: resource.title,
    source_url: resource.source_url,
    sha256: `${resource.sha256.slice(0, 12)}...`,
    audit_ref: resource.audit_ref,
  }
  return (
    <div className="manifest-preview">
      <div><strong>Manifest 预览</strong><Copy size={15} /></div>
      <pre>{JSON.stringify(preview, null, 2)}</pre>
    </div>
  )
}

function ValidationChecklist() {
  return (
    <div className="validation-list">
      {['local_path', 'sha256', 'source_url', 'authorization_note', 'audit_ref', 'no_secrets'].map((item) => (
        <span key={item}><CheckCircle2 size={15} />{item}<em>通过</em></span>
      ))}
    </div>
  )
}

function ForbiddenFields() {
  return (
    <div className="forbidden-fields">
      <h3>禁止保存的字段</h3>
      {['password', 'token', 'cookie', 'two_factor_seed', 'raw_session'].map((field) => (
        <span key={field}><XCircle size={15} />{field}</span>
      ))}
    </div>
  )
}

function SettingsGroup({ title, rows }: { title: string; rows: Array<[string, string, string]> }) {
  return (
    <div className="settings-group">
      <h2>{title}</h2>
      {rows.map(([label, value, state]) => (
        <div className="settings-row" key={label}>
          <span>{label}</span>
          <strong>{value}</strong>
          <StatusBadge tone={state === '有效' || state === '就绪' || state === '启用' ? 'success' : 'warning'} label={state} />
        </div>
      ))}
    </div>
  )
}

function acquisitionStepIndex(status: string, stage: string) {
  if (status === 'waiting_human') return 1
  if (status === 'verifying') return 3
  if (status === 'archived' || status === 'export_ready' || status === 'exported') return 4
  if (stage.includes('下载')) return 2
  if (stage.includes('校验')) return 3
  if (stage.includes('归档') || stage.includes('Manifest')) return 4
  return 0
}

function auditPipelineStepIndex(status: string, stage: string) {
  if (stage.includes('Manifest') || stage.includes('导出')) return 5
  if (stage.includes('来源')) return 4
  if (stage.includes('归档') || stage.includes('去重')) return 3
  if (stage.includes('获取') || stage.includes('下载') || stage.includes('校验')) return 2
  if (stage.includes('授权') || stage.includes('人工') || stage.includes('候选')) return 1
  if (status === 'exported' || status === 'export_ready') return 5
  if (status === 'archived') return 3
  if (status === 'verifying') return 2
  return 0
}

function auditPipelineStepLabel(index: number, activeIndex: number, status: string) {
  if (index < activeIndex) return '已脱敏'
  if (index === activeIndex) return status === 'waiting_human' ? '待接力' : '进行中'
  return '待处理'
}

function auditResultLabel(result: Dashboard['audit_events'][number]['result']) {
  if (result === 'ok') return '通过'
  if (result === 'blocked') return '阻断'
  if (result === 'failed') return '失败'
  return '待处理'
}

function riskLabel(level: RiskLevel) {
  if (level === 'safe') return '低风险'
  if (level === 'warning') return '中风险'
  if (level === 'blocker') return '阻断'
  return '信息'
}

function taskStatusLabel(status: Task['status']) {
  if (status === 'draft') return '草稿'
  if (status === 'searching') return '搜索中'
  if (status === 'reviewing') return '审查中'
  if (status === 'confirmed') return '已确认'
  if (status === 'acquiring') return '监听下载'
  if (status === 'waiting_human') return '等待接力'
  if (status === 'verifying') return '校验中'
  if (status === 'archived') return '已归档'
  if (status === 'export_ready') return '待导出'
  if (status === 'exported') return '已导出'
  if (status === 'partial_failure') return '部分失败'
  if (status === 'failed') return '失败'
  if (status === 'cancelled') return '已取消'
  return status
}

function candidateDecisionLabel(decision: Candidate['decision']) {
  if (decision === 'confirmed') return '已确认'
  if (decision === 'rejected') return '已拒绝'
  if (decision === 'later') return '稍后处理'
  return '待确认'
}

function candidateFiltersLabel(filter: CandidateFilterId) {
  if (filter === 'pending') return '待确认'
  if (filter === 'authorized') return '已授权'
  if (filter === 'manual') return '人工接力'
  if (filter === 'risk') return '需复核'
  if (filter === 'confirmed') return '已确认'
  return '全部'
}

function authorizationLabel(status: Candidate['authorization_status']) {
  if (status === 'authorized') return '已授权为主'
  if (status === 'needs_note') return '需要补充说明'
  if (status === 'blocked') return '不可获取'
  return '待确认'
}

function acquisitionMethodLabel(method: Candidate['acquisition_method']) {
  if (method === 'direct') return '直接获取'
  if (method === 'manual_relay') return '人工接力'
  return '仅元数据'
}

function resourceTypeLabel(type: Candidate['resource_type'] | string) {
  if (type === 'pdf') return 'PDF'
  if (type === 'web') return '网页'
  if (type === 'video') return '视频'
  if (type === 'repo') return '代码仓库'
  if (type === 'note') return '笔记'
  if (type === 'book') return '书籍'
  return type.toUpperCase()
}

function sourceAdapterStatusLabel(status: SourceAdapter['status']) {
  if (status === 'ready') return '已就绪'
  if (status === 'needs_human') return '需接力'
  if (status === 'blocked') return '阻断'
  return '已停用'
}

function sourceAdapterStatusTone(status: SourceAdapter['status']): StatusTone {
  if (status === 'ready') return 'success'
  if (status === 'needs_human') return 'warning'
  if (status === 'blocked') return 'danger'
  return 'info'
}

function systemStateTone(state: string): StatusTone {
  if (state === '健康' || state === '有效' || state === '同步' || state === '启用') return 'success'
  if (state === '降级' || state === '等待' || state === '关注' || state === '连接中') return 'warning'
  return 'info'
}

function validateAccountMetadataDraft(form: AccountMetadata) {
  const forbidden = /\b(password|passwd|pwd|token|cookie|2fa|two[_ -]?factor|otp|secret|session|credential|private[_ -]?key)\b/i
  const fields: Array<[string, string | null | undefined]> = [
    ['站点', form.site],
    ['账号标签', form.account_label],
    ['外部引用', form.external_password_manager_ref],
    ['敏感流程', form.sensitive_flow],
    ['备注', form.notes],
  ]
  const hit = fields.find(([, value]) => value ? forbidden.test(value) : false)
  if (hit) return `已拒绝保存：${hit[0]} 包含疑似密钥字段`

  const extra = form.extra ?? {}
  const blockedExtraKey = Object.keys(extra).find((key) => forbidden.test(key))
  if (blockedExtraKey) return `已拒绝保存：extra.${blockedExtraKey} 属于禁止字段`

  return ''
}

function sourceAdapterIcon(adapter: SourceAdapter): IconType {
  if (adapter.adapter_id === 'github' || adapter.category.toLowerCase().includes('code')) return Code2
  if (adapter.adapter_id === 'rss') return Rss
  if (adapter.status === 'needs_human') return Bot
  return Globe2
}

function compactSourceLabel(sourceName: string) {
  return sourceName
    .replace('清华大学出版社', '清华出版')
    .replace('Public course notes', 'Course notes')
    .replace('University Open Video', 'Open Video')
    .replace('Open Library Metadata', 'Open Library')
    .slice(0, 14)
}

function isHttpUrl(value: string) {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function filterCandidates(candidates: Candidate[], filter: CandidateFilterId) {
  if (filter === 'all') return candidates
  return candidates.filter((candidate) => {
    if (filter === 'pending') return candidate.decision === 'pending'
    if (filter === 'authorized') return candidate.authorization_status === 'authorized'
    if (filter === 'manual') return candidate.acquisition_method === 'manual_relay'
    if (filter === 'risk') return candidate.risk_level !== 'safe' || candidate.duplicate_risk !== 'safe' || candidate.authorization_status !== 'authorized'
    if (filter === 'confirmed') return candidate.decision === 'confirmed'
    return true
  })
}

function filterResources(resources: Resource[], filter: ResourceFilterId) {
  if (filter === 'all') return resources
  return resources.filter((resource) => {
    const resourceType = resource.resource_type.toLowerCase()
    if (filter === 'pdf') return resourceType === 'pdf'
    if (filter === 'web') return resourceType === 'web' || resourceType === 'html'
    if (filter === 'pendingExport') return !resource.exported
    if (filter === 'duplicate') return resource.dedupe.action !== 'keep' || resource.dedupe.similarity >= 0.82
    if (filter === 'risk') return resource.risk_level !== 'safe'
    return true
  })
}

function buildHomeLedgerRows(dashboard: Dashboard): HomeLedgerRow[] {
  const taskRows = dashboard.tasks.map((task) => ({
    id: task.task_id,
    title: task.title,
    source: task.task_type === 'known_path' ? '已知路径' : task.task_type === 'manual_link' ? '手动链接' : 'Web',
    stage: task.current_stage,
    risk: riskLabel(task.risk_level),
    progress: taskProgress(task.status),
    tone: riskTone(task.risk_level),
    updated: formatClock(task.updated_at),
    bucket: taskLedgerBucket(task.status),
  }))
  const resourceRows = dashboard.resources.map((resource, index) => ({
    id: resource.resource_id,
    title: resource.title,
    source: resource.source_name,
    stage: resource.exported ? '已导出' : '归档入库',
    risk: riskLabel(resource.risk_level),
    progress: resource.exported ? 100 : Math.max(64, 86 - index * 8),
    tone: riskTone(resource.risk_level),
    updated: formatClock(resource.acquired_at),
    bucket: resource.exported ? ('done' as const) : ('running' as const),
  }))
  return [...taskRows, ...resourceRows].slice(0, 6)
}

function buildV15ExecutionLogs(dashboard: Dashboard) {
  const fromAudit = dashboard.audit_events.slice(0, 8).map((event) => ({
    id: homeLogRowId('audit', event.event_id),
    time: new Date(event.timestamp).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    status: auditResultLabel(event.result),
    tone: event.result === 'ok' ? 'success' as const : event.result === 'failed' ? 'danger' as const : 'warning' as const,
    title: event.task_or_resource,
    message: v15AuditDetailLabel(event),
    action: event.result === 'failed' ? '可重试' : event.result === 'warning' ? '需处理' : '已归档',
    actionTone: event.result === 'failed' ? 'danger' as const : event.result === 'warning' ? 'warning' as const : 'success' as const,
  }))

  if (fromAudit.length >= 6) return fromAudit

  const generated = dashboard.candidates.slice(0, 6 - fromAudit.length).map((candidate, index) => ({
    id: homeLogRowId('candidate', candidate.candidate_id),
    time: formatClock(candidate.updated_at),
    status: candidate.acquisition_method === 'manual_relay' ? '等待' : '信息',
    tone: candidate.acquisition_method === 'manual_relay' ? 'warning' as const : 'info' as const,
    title: candidate.title,
    message: candidate.acquisition_method === 'manual_relay' ? '等待人工接力，需要登录或授权确认' : '解析完成，等待候选审查',
    action: candidate.acquisition_method === 'manual_relay' ? '手动处理' : index % 2 === 0 ? '去重中' : '已获取',
    actionTone: candidate.acquisition_method === 'manual_relay' ? 'warning' as const : 'info' as const,
  }))

  return [...fromAudit, ...generated]
}

function taskLedgerBucket(status: Task['status']): Exclude<LedgerBucket, 'all'> {
  if (status === 'waiting_human') return 'waiting'
  if (['archived', 'export_ready', 'exported'].includes(status)) return 'done'
  if (['partial_failure', 'failed', 'cancelled'].includes(status)) return 'blocked'
  return 'running'
}

function taskProgress(status: Task['status']) {
  if (status === 'draft') return 12
  if (status === 'searching') return 24
  if (status === 'reviewing') return 38
  if (status === 'confirmed') return 50
  if (status === 'waiting_human') return 58
  if (status === 'acquiring') return 68
  if (status === 'verifying') return 76
  if (status === 'archived') return 88
  if (status === 'export_ready') return 94
  if (status === 'exported') return 100
  return 32
}

function riskTone(level: RiskLevel): StatusTone {
  if (level === 'safe') return 'success'
  if (level === 'info') return 'info'
  if (level === 'blocker') return 'danger'
  return 'warning'
}

function formatClock(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '刚刚'
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function latestDashboardTimestamp(dashboard: Dashboard) {
  const timestamps = [
    ...dashboard.tasks.map((task) => task.updated_at),
    ...dashboard.candidates.map((candidate) => candidate.updated_at),
    ...dashboard.resources.map((resource) => resource.acquired_at),
    ...dashboard.audit_events.map((event) => event.timestamp),
    ...dashboard.source_adapters.map((adapter) => adapter.last_run_at).filter((value): value is string => Boolean(value)),
  ]
  return timestamps
    .map((value) => new Date(value))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((first, second) => second.getTime() - first.getTime())[0]
    ?.toISOString()
}

export default App
