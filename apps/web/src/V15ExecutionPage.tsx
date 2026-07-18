import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import {
  Archive,
  CheckCircle2,
  Clock3,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  Filter,
  Globe2,
  Link2,
  LoaderCircle,
  PanelRightOpen,
  Pause,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  X,
  XCircle,
} from 'lucide-react'
import {
  attachSearchRelaySource,
  confirmManualRelay,
  cancelRun,
  discoverTaskCandidates,
  importManualRelayFile,
  loadRuns,
  publicDownloadCandidate,
  retryDiscoverySource,
  toApiError,
} from './lib/api'
import {
  isEligibleForPublicDownload,
  type Candidate,
  type Dashboard,
  type LocalResourceImportResult,
  type ManualRelayConfirmation,
  type Resource,
  type Run,
  type SearchPlan,
  type SearchPlanStep,
  type SearchRelaySourceResult,
  type Task,
} from './lib/schemas'
import { buildExecutionLogs } from './lib/executionPresentation'
import { cancellableRunAction } from './lib/interactionClosure'
import { useInspectionDrawer } from './lib/useInspectionDrawer'
import { useWorkspaceStore } from './store/useWorkspaceStore'
import type { WorkItemContext } from './lib/workItemContext'

type IconType = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>
type StatusTone = 'success' | 'warning' | 'danger' | 'info'
type RelayStatus = 'waiting' | 'saving' | 'confirmed' | 'error'
type DiscoveryStatus = 'idle' | 'loading' | 'success' | 'partial_failure' | 'error'
type PublicDownloadStatus = 'idle' | 'loading' | 'success' | 'blocked' | 'error'
type SearchRelayAttachmentStatus = 'idle' | 'loading' | 'success' | 'error'

const sourceIcons: IconType[] = [Globe2, FileText, UserRound, Archive]

// oxlint-disable react/only-export-components -- exported orchestration and validation contracts are unit tested directly.
export function validatePublicRelayUrl(value: string): { value: string | null; error: string } {
  const normalized = value.trim()
  if (!normalized) return { value: null, error: '请输入公开资源 URL。' }
  try {
    const parsed = new URL(normalized)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { value: null, error: '请使用公开的 http(s) URL。' }
    }
    const sensitiveKey = /^(pwd|password|passcode|code|token|cookie|secret|otp|captcha|verification)$/i
    const hasSensitiveParameter = parsed.username
      || parsed.password
      || Array.from(parsed.searchParams.keys()).some((key) => sensitiveKey.test(key))
      || sensitiveKey.test(parsed.hash.replace(/^#/, '').split('=')[0] ?? '')
    if (hasSensitiveParameter) {
      return { value: null, error: '请仅回填不含敏感参数的公开 URL。' }
    }
    return { value: parsed.href, error: '' }
  } catch {
    return { value: null, error: '请输入有效的公开 http(s) URL。' }
  }
}

export async function completeSearchRelayAttachment({
  taskId,
  sourceUrl,
  onDashboardChange,
  onAttachedCandidate,
}: {
  taskId: string
  sourceUrl: string
  onDashboardChange: () => Promise<void>
  onAttachedCandidate: (result: SearchRelaySourceResult) => void
}): Promise<SearchRelaySourceResult> {
  const result = await attachSearchRelaySource(taskId, sourceUrl)
  await onDashboardChange()
  onAttachedCandidate(result)
  return result
}

export function canOfferLocalFileContinuation(
  candidate: Candidate | null,
  confirmation: Pick<ManualRelayConfirmation, 'candidate_id'> | null,
) {
  return candidate !== null && confirmation?.candidate_id === candidate.candidate_id
}
// oxlint-enable react/only-export-components

function activeWaitingKeywordTask(dashboard: Dashboard, context: WorkItemContext) {
  const contextual = context.task
    ? dashboard.tasks.find((task) => task.task_id === context.task)
    : null
  if (contextual?.task_type === 'keyword' && contextual.status === 'waiting_human') return contextual

  const focusedTask = dashboard.focused_discovery?.task
  if (focusedTask?.task_type === 'keyword' && focusedTask.status === 'waiting_human') {
    return dashboard.tasks.find((task) => task.task_id === focusedTask.task_id) ?? focusedTask
  }
  return dashboard.tasks.find((task) => task.task_type === 'keyword' && task.status === 'waiting_human') ?? null
}

function activeSearchPlan(
  dashboard: Dashboard,
  runs: Run[] | null,
  task: Task | null,
  context: WorkItemContext,
): SearchPlan | null {
  if (!task) return null
  const focused = dashboard.focused_discovery
  if (
    focused?.task.task_id === task.task_id
    && (!context.run || focused.run.run_id === context.run)
  ) {
    return focused.search_plan ?? focused.run.search_plan ?? null
  }
  const taskRuns = (runs ?? [])
    .filter((run) => run.task_id === task.task_id && run.search_plan)
    .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
  const contextualRun = context.run ? taskRuns.find((run) => run.run_id === context.run) : null
  return contextualRun?.search_plan ?? taskRuns[0]?.search_plan ?? null
}

function activeManualRelayStep(searchPlan: SearchPlan | null): SearchPlanStep | null {
  if (!searchPlan) return null
  return searchPlan.steps.find((step) => step.route_status === 'manual_required' && step.execution_mode === 'manual')
    ?? searchPlan.steps.find((step) => step.route_status === 'planned' && step.execution_mode === 'manual')
    ?? null
}

function plannedRelayActionLabel(step: SearchPlanStep) {
  if (step.target_platform === 'wechat') return '打开公众号搜索'
  if (step.target_platform === 'baidu_netdisk' || step.target_platform === 'quark_netdisk') return '打开公开搜索'
  return step.next_action ?? `打开${step.display_name}`
}

function safePlannedActionUrl(value: string | null) {
  if (!value) return null
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null
  } catch {
    return null
  }
}

function isNetdiskCandidate(candidate: Candidate) {
  return candidate.target_platform === 'baidu_netdisk'
    || candidate.target_platform === 'quark_netdisk'
    || candidate.manual_relay_kind === 'netdisk_share'
}

export function V15ExecutionPage({
  dashboard,
  onDashboardChange,
  workItemContext,
  onAttachedCandidate,
}: {
  dashboard: Dashboard
  onDashboardChange: () => Promise<void>
  workItemContext: WorkItemContext
  onAttachedCandidate: (result: SearchRelaySourceResult) => void
}) {
  const selectedId = useWorkspaceStore((state) => state.selectedCandidateId)
  const setSelectedCandidateId = useWorkspaceStore((state) => state.setSelectedCandidateId)
  const setRecommendedBackgroundMode = useWorkspaceStore((state) => state.setRecommendedBackgroundMode)
  const [relayStatus, setRelayStatus] = useState<RelayStatus>('waiting')
  const [relayConfirmation, setRelayConfirmation] = useState<ManualRelayConfirmation | null>(null)
  const [importResult, setImportResult] = useState<LocalResourceImportResult | null>(null)
  const [relayNote, setRelayNote] = useState('')
  const [executionActionStatus, setExecutionActionStatus] = useState('')
  const [isCancellingRun, setIsCancellingRun] = useState(false)
  const [isRetryingSource, setIsRetryingSource] = useState(false)
  const [runs, setRuns] = useState<Run[] | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [isImporting, setIsImporting] = useState(false)
  const [discoveryStatus, setDiscoveryStatus] = useState<DiscoveryStatus>('idle')
  const [discoveryNote, setDiscoveryNote] = useState('')
  const [publicDownloadStatus, setPublicDownloadStatus] = useState<PublicDownloadStatus>('idle')
  const [publicDownloadNote, setPublicDownloadNote] = useState('')
  const [relaySourceUrl, setRelaySourceUrl] = useState('')
  const [relaySourceStatus, setRelaySourceStatus] = useState<SearchRelayAttachmentStatus>('idle')
  const [relaySourceNote, setRelaySourceNote] = useState('')
  const { inspectorVisible, openerRef, closeButtonRef, closeInspector, openInspector, handleDrawerKeyDown } = useInspectionDrawer()
  const relayIdempotencyKey = useRef<string | null>(null)
  const importIdempotencyKey = useRef<string | null>(null)

  const contextualTask = workItemContext.task
    ? dashboard.tasks.find((item) => item.task_id === workItemContext.task) ?? null
    : null
  const waitingKeywordTask = activeWaitingKeywordTask(dashboard, workItemContext)
  const taskFocus = contextualTask ?? waitingKeywordTask
  const discoveryTask = contextualTask
    ? contextualTask.task_type === 'keyword' && (contextualTask.status === 'searching' || contextualTask.status === 'partial_failure')
      ? contextualTask
      : null
    : findDiscoverableKeywordTask(dashboard.tasks)
  const queue = buildExecutionQueue(taskFocus
    ? dashboard.candidates.filter((candidate) => candidate.task_id === taskFocus.task_id)
    : dashboard.candidates)
  const selected = queue.find((candidate) => candidate.candidate_id === workItemContext.candidate)
    ?? queue.find((candidate) => candidate.candidate_id === selectedId)
    ?? queue.find((candidate) => candidate.acquisition_method === 'manual_relay')
    ?? queue[0]
    ?? null
  const selectedTask = selected
    ? dashboard.tasks.find((item) => item.task_id === selected.task_id) ?? null
    : null
  const task = taskFocus ?? selectedTask ?? activeExecutionTask(dashboard.tasks)
  const taskRuns = (runs ?? [])
    .filter((run) => run.task_id === task?.task_id)
    .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
  const currentRun = (workItemContext.run
    ? taskRuns.find((run) => run.run_id === workItemContext.run)
    : null) ?? taskRuns[0] ?? null
  const searchRelayTask = task?.task_type === 'keyword' && task.status === 'waiting_human'
    ? task
    : contextualTask
      ? null
      : waitingKeywordTask
  const searchPlan = activeSearchPlan(dashboard, runs, searchRelayTask, workItemContext)
  const manualRelayStep = activeManualRelayStep(searchPlan)
  const plannedActionUrl = safePlannedActionUrl(manualRelayStep?.action_url ?? null)
  const cancelAction = currentRun ? cancellableRunAction(currentRun) : null
  const retryableSource = currentRun?.search_plan?.steps.find(
    (step) => step.execution_mode === 'automatic'
      && (step.route_status === 'failed' || step.route_status === 'unconfigured'),
  ) ?? null
  const persistedRelayConfirmation = task?.manual_relay_confirmation?.candidate_id === selected?.candidate_id
    ? task.manual_relay_confirmation
    : null
  const localRelayConfirmation = relayConfirmation?.candidate_id === selected?.candidate_id
    ? relayConfirmation
    : null
  const activeRelayConfirmation = persistedRelayConfirmation ?? localRelayConfirmation
  const relayConfirmed = activeRelayConfirmation !== null
  const relaySaving = relayStatus === 'saving'
  const canContinueWithLocalFile = canOfferLocalFileContinuation(selected, activeRelayConfirmation)
  const canPublicDownload = selected ? isEligibleForPublicDownload(selected) && !isNetdiskCandidate(selected) : false
  const publicDownloadBlockedReason = selected && !canPublicDownload ? publicDownloadBlockReason(selected) : ''
  const importedResource = importResult && selected && importResult.resource.candidate_id === selected.candidate_id
    ? importResult.resource
    : selected
      ? dashboard.resources.find((resource) => resource.candidate_id === selected.candidate_id) ?? null
      : null
  const steps = buildExecutionSteps(selected, relayConfirmed, importedResource !== null)
  const filePreview = buildExecutionFilePreview(selectedFile, importedResource)
  const relayChecklist = buildRelayChecklist(selected, relayConfirmed, selectedFile, importedResource !== null)
  const logRows = buildExecutionLogs(dashboard, task?.task_id, selected?.candidate_id)

  useEffect(() => {
    setRecommendedBackgroundMode('focus-grid')
  }, [setRecommendedBackgroundMode])

  const refreshRuns = async () => {
    try {
      setRuns(await loadRuns())
    } catch {
      setRuns(null)
      setExecutionActionStatus('无法读取本地 run 状态；取消命令保持不可用。')
    }
  }

  useEffect(() => {
    void refreshRuns()
  }, [])

  useEffect(() => {
    setPublicDownloadStatus('idle')
    setPublicDownloadNote('')
  }, [selected?.candidate_id])

  useEffect(() => {
    setRelayStatus('waiting')
    setRelayConfirmation(null)
    setImportResult(null)
    setSelectedFile(null)
    relayIdempotencyKey.current = null
    importIdempotencyKey.current = null
  }, [selected?.candidate_id])

  useEffect(() => {
    setRelaySourceUrl('')
    setRelaySourceStatus('idle')
    setRelaySourceNote('')
  }, [searchRelayTask?.task_id])

  const attachRelaySource = async () => {
    if (!searchRelayTask) {
      setRelaySourceStatus('error')
      setRelaySourceNote('当前没有等待公开 URL 回填的关键词任务。')
      return
    }
    const validation = validatePublicRelayUrl(relaySourceUrl)
    if (!validation.value) {
      setRelaySourceStatus('error')
      setRelaySourceNote(validation.error)
      return
    }
    setRelaySourceStatus('loading')
    setRelaySourceNote('正在将公开 URL 附加到原任务...')
    try {
      const result = await completeSearchRelayAttachment({
        taskId: searchRelayTask.task_id,
        sourceUrl: validation.value,
        onDashboardChange,
        onAttachedCandidate: (attachment) => {
          setSelectedCandidateId(attachment.candidate.candidate_id)
          openInspector()
          onAttachedCandidate(attachment)
        },
      })
      setRelaySourceUrl('')
      setRelaySourceStatus('success')
      setRelaySourceNote(`已附加公开来源并打开候选：${result.candidate.title}`)
    } catch (reason) {
      const error = toApiError(reason)
      setRelaySourceStatus('error')
      setRelaySourceNote(`公开 URL 回填失败：${error.message}`)
    }
  }

  const startPublicDiscovery = async () => {
    if (!discoveryTask) return
    setDiscoveryStatus('loading')
    setDiscoveryNote('正在从公开、免登录来源发现候选资源...')
    try {
      const result = await discoverTaskCandidates(discoveryTask.task_id)
      await onDashboardChange()
      if (result.partial_failure) {
        setDiscoveryStatus('partial_failure')
        setDiscoveryNote(`公开发现已完成 ${result.candidates.length} 条候选；${result.failures.join('；') || '部分来源不可用'}`)
      } else {
        setDiscoveryStatus('success')
        setDiscoveryNote(`公开发现完成，已返回 ${result.candidates.length} 条候选，等待人工确认。`)
      }
    } catch {
      setDiscoveryStatus('error')
      setDiscoveryNote('公开发现失败，请检查本地 API 状态或稍后重试；人工接力路径仍可使用。')
    }
  }

  const cancelCurrentRun = async () => {
    if (!currentRun || !cancelAction) return
    setIsCancellingRun(true)
    setExecutionActionStatus(`正在${cancelAction.label}，仅取消本地流程状态...`)
    try {
      await cancelRun(currentRun.run_id)
      await onDashboardChange()
      await refreshRuns()
      setExecutionActionStatus('本地流程已取消；未尝试中断任何外部下载。')
    } catch (reason) {
      const error = toApiError(reason)
      setExecutionActionStatus(error.status === 409 ? error.message : '取消失败，请刷新后确认本地 run 状态。')
    } finally {
      setIsCancellingRun(false)
    }
  }

  const retryCurrentSource = async () => {
    if (!currentRun || !retryableSource) return
    setIsRetryingSource(true)
    setExecutionActionStatus(`正在重新执行 ${retryableSource.display_name}...`)
    try {
      await retryDiscoverySource(currentRun.run_id, retryableSource.source_id)
      await onDashboardChange()
      await refreshRuns()
      setExecutionActionStatus(`${retryableSource.display_name} 已完成单来源重试。`)
    } catch (reason) {
      setExecutionActionStatus(toApiError(reason).message)
    } finally {
      setIsRetryingSource(false)
    }
  }

  const startPublicDownload = async () => {
    if (!selected) {
      setPublicDownloadStatus('blocked')
      setPublicDownloadNote('请先选择候选资源。')
      return
    }
    if (!isEligibleForPublicDownload(selected)) {
      setPublicDownloadStatus('blocked')
      setPublicDownloadNote(publicDownloadBlockReason(selected))
      return
    }
    setPublicDownloadStatus('loading')
    setPublicDownloadNote('正在从公开、免登录来源获取并归档资源...')
    try {
      const result = await publicDownloadCandidate(selected.candidate_id)
      await onDashboardChange()
      setPublicDownloadStatus('success')
      setPublicDownloadNote(`公开获取完成：${result.resource.title} 已归档，校验和已记录。`)
    } catch {
      setPublicDownloadStatus('error')
      setPublicDownloadNote('公开获取失败；未假定资源已归档。可转为人工接力后选择本地文件归档。')
    }
  }

  const resumeRelay = async () => {
    if (!task || !selected || selected.task_id !== task.task_id) {
      setRelayStatus('error')
      setRelayNote('暂无可确认的接力任务')
      return
    }
    setRelayStatus('saving')
    setRelayNote('正在写入人工接力确认...')
    try {
      relayIdempotencyKey.current ??= crypto.randomUUID()
      const result = await confirmManualRelay({
        taskId: task.task_id,
        candidateId: selected.candidate_id,
        idempotencyKey: relayIdempotencyKey.current,
      })
      setRelayConfirmation(result.confirmation)
      await onDashboardChange()
      setRelayStatus('confirmed')
      setRelayNote('接力确认已写入。本次确认只记录人工状态，下一步是选择已下载的本地文件归档。')
    } catch {
      setRelayStatus('error')
      setRelayNote('接力确认写入失败，请检查本地 API 状态。')
    }
  }

  const importSelectedFile = async () => {
    if (!selected || !selectedFile) {
      setRelayNote('请先选择人工完成下载后的本地文件。')
      return
    }
    if (!activeRelayConfirmation || !task) {
      setRelayNote('请先确认人工接力，再归档已下载文件。')
      return
    }
    setIsImporting(true)
    setRelayNote('正在归档本地文件并计算 SHA-256...')
    try {
      importIdempotencyKey.current ??= crypto.randomUUID()
      const result = await importManualRelayFile({
        file: selectedFile,
        title: selected.title,
        sourceUrl: selected.source_url,
        sourceName: selected.source_name,
        authorizationNote: 'User completed manual relay and selected the local file for archive.',
        taskId: task.task_id,
        candidateId: selected.candidate_id,
        relayConfirmationId: activeRelayConfirmation.confirmation_id,
        idempotencyKey: importIdempotencyKey.current,
      })
      setImportResult(result)
      await onDashboardChange()
      setSelectedFile(null)
      importIdempotencyKey.current = null
      setRelayNote(`已归档 ${result.resource.title}；校验和已记录，安全扫描状态为待处理。`)
    } catch {
      setRelayNote('本地文件归档失败；未假定任何资源、校验和或 Manifest 已创建。')
    } finally {
      setIsImporting(false)
    }
  }

  return (
    <div className={inspectorVisible ? 'v15-execution' : 'v15-execution drawer-collapsed'} data-page="execution-manual-relay">
      {!inspectorVisible ? (
        <button
          ref={openerRef}
          type="button"
          className="v15-drawer-open-control"
          data-v15-drawer-open="execution"
          aria-label="打开人工接力检查舱"
          aria-controls="v15-execution-inspector"
          aria-expanded={false}
          title="打开人工接力检查舱"
          onClick={openInspector}
        >
          <PanelRightOpen size={16} />
          <span>人工接力</span>
        </button>
      ) : null}
      <section className="v15-execution-queue-panel" aria-label="获取队列">
        <div className="v15-execution-panel-head">
          <div>
            <span>获取队列</span>
            <strong>{queue.length}</strong>
          </div>
          <button type="button" aria-label="筛选获取队列" title="当前队列已按工作项和风险排序" disabled>
            <Filter size={16} />
          </button>
        </div>

        <div className="v15-execution-queue-head" role="row">
          <span>#</span>
          <span>资源名称</span>
          <span>来源</span>
          <span>状态</span>
          <span>优</span>
        </div>

        <div className="v15-execution-queue-body">
          {queue.map((candidate, index) => {
            const isSelected = selected?.candidate_id === candidate.candidate_id
            const queueState = candidateQueueState(candidate)
            const priority = candidatePriority(candidate)
            return (
              <button
                type="button"
                className={isSelected ? 'v15-execution-queue-row selected' : 'v15-execution-queue-row'}
                aria-pressed={isSelected}
                key={candidate.candidate_id}
                onClick={() => {
                  setSelectedCandidateId(candidate.candidate_id)
                  openInspector()
                }}
              >
                <span>{String(index + 1).padStart(2, '0')}</span>
                <strong>{candidate.title}</strong>
                <span>{compactSourceLabel(candidate.source_name)}</span>
                <V15Pill tone={queueState.tone}>{queueState.label}</V15Pill>
                <span className={`v15-execution-priority ${priority.tone}`}>
                  <i />
                  {priority.label}
                </span>
              </button>
            )
          })}
          {!queue.length ? (
            <div className="v15-execution-empty">
              <FileText size={28} />
              <strong>暂无待执行资源</strong>
              <span>候选审查确认后，获取队列会在这里生成。</span>
            </div>
          ) : null}
        </div>
      </section>

      <section className="v15-execution-step-panel" aria-label="执行步骤">
        <div className="v15-execution-step-head">
          <span>执行步骤</span>
          <strong>{relayConfirmed ? '接力已确认' : '接力暂停'}</strong>
        </div>
        <div className="v15-execution-step-list">
          {steps.map((step, index) => (
            <div className={`v15-execution-step ${step.state}`} key={step.label}>
              <span>
                {step.state === 'done' ? <CheckCircle2 size={20} /> : step.state === 'active' ? <Clock3 size={20} /> : <Archive size={18} />}
              </span>
              <i />
              <div>
                <strong>{step.label}</strong>
                <em>{step.detail}</em>
              </div>
              {index < steps.length - 1 ? <b /> : null}
            </div>
          ))}
        </div>
        <div className="v15-execution-step-foot">
          <ShieldCheck size={15} />
          <span>接力边界：系统不接触密码、Cookie、Token 或 2FA。</span>
        </div>
      </section>

      <section className="v15-execution-preview-panel" aria-label="授权预览和归档状态">
        <div className="v15-execution-preview-head">
          <div>
            <span>授权预览 / 下载监听</span>
            <strong>{selected?.title ?? task?.title ?? '等待资源'}</strong>
          </div>
          <button type="button" aria-label="关闭授权预览" title="预览固定在执行工作台中" onClick={() => setExecutionActionStatus('授权预览固定在执行工作台中；当前布局不支持折叠该安全提示。')}>
            <X size={16} />
          </button>
        </div>

        <div className="v15-execution-preview-card">
          <span>当前资源</span>
          <h2>{selected?.title ?? '等待候选资源进入获取队列'}</h2>
          <dl>
            <div>
              <dt>来源路径</dt>
              <dd>{selected?.source_url ?? '等待来源链接'}</dd>
            </div>
            <div>
              <dt>目标路径</dt>
              <dd>{importedResource?.local_path ?? '由归档服务在导入后分配'}</dd>
            </div>
            <div>
              <dt>实际文件规模</dt>
              <dd>{selectedFile ? formatByteSize(selectedFile.size) : importedResource ? formatImportedByteSize(importedResource) : '尚未选择文件'}</dd>
            </div>
            <div>
              <dt>文件数量</dt>
              <dd>{filePreview.length}</dd>
            </div>
          </dl>
          {discoveryTask ? (
            <button type="button" disabled={discoveryStatus === 'loading'} onClick={() => void startPublicDiscovery()}>
              <Globe2 size={16} />{discoveryStatus === 'loading' ? '正在公开发现...' : discoveryTask.status === 'partial_failure' ? '重新公开发现' : '启动公开发现'}
            </button>
          ) : null}
          {canPublicDownload ? (
            <button type="button" disabled={publicDownloadStatus === 'loading'} onClick={() => void startPublicDownload()}>
              <Download size={16} />{publicDownloadStatus === 'loading' ? '正在公开获取...' : '公开获取并归档'}
            </button>
          ) : null}
        </div>

        {searchRelayTask && manualRelayStep ? (
          <section className="v15-execution-search-relay" aria-label="人工搜索接力">
            <div className="v15-execution-search-relay-copy">
              <span>{manualRelayStep.display_name}</span>
              <strong>{manualRelayStep.next_action ?? '等待服务端下一步'}</strong>
              <small>{manualRelayStep.reason}</small>
            </div>
            {plannedActionUrl ? (
              <a href={plannedActionUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={16} />
                {plannedRelayActionLabel(manualRelayStep)}
              </a>
            ) : (
              <span className="v15-execution-search-relay-unavailable">服务端未提供可打开的公开搜索地址</span>
            )}
            <form onSubmit={(event) => {
              event.preventDefault()
              void attachRelaySource()
            }}>
              <label>
                <Link2 size={15} />
                <span>公开资源 URL</span>
                <input
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="公开资源 URL"
                  placeholder="https://..."
                  value={relaySourceUrl}
                  disabled={relaySourceStatus === 'loading'}
                  onChange={(event) => {
                    setRelaySourceUrl(event.target.value)
                    if (relaySourceStatus !== 'idle') {
                      setRelaySourceStatus('idle')
                      setRelaySourceNote('')
                    }
                  }}
                />
              </label>
              <button type="submit" disabled={relaySourceStatus === 'loading'}>
                {relaySourceStatus === 'loading' ? <LoaderCircle size={16} /> : <Link2 size={16} />}
                {relaySourceStatus === 'loading' ? '正在回填...' : '回填公开 URL'}
              </button>
            </form>
            {relaySourceNote ? (
              <p className={`v15-execution-search-relay-status ${relaySourceStatus}`} role="status" aria-live="polite">
                {relaySourceNote}
              </p>
            ) : null}
          </section>
        ) : null}

        <div className="v15-execution-file-list" aria-label="文件清单预览">
          <div className="v15-execution-section-title">
            <span>本地文件</span>
            <strong>共 {filePreview.length} 个文件</strong>
          </div>
          {filePreview.map((file) => (
            <div className="v15-execution-file-row" key={file.name}>
              <FileCheck2 size={16} />
              <span>{file.name}</span>
              <em>{file.size}</em>
            </div>
          ))}
          {!filePreview.length ? <div className="v15-execution-empty">尚未选择可归档的本地文件。</div> : null}
        </div>

        <div className="v15-execution-listener">
          <span>
            <Globe2 size={16} />
            执行状态：{publicDownloadStatus === 'loading'
              ? '正在公开获取'
              : publicDownloadStatus === 'success'
                ? '公开获取已归档'
                : publicDownloadStatus === 'error'
                  ? '公开获取失败，可人工接力'
                  : publicDownloadBlockedReason || (relayConfirmed ? '已记录人工接力确认，等待导入本地文件' : '等待人工完成授权')}
          </span>
          <V15Pill tone={publicDownloadStatus === 'success' ? 'success' : publicDownloadStatus === 'error' || publicDownloadBlockedReason ? 'warning' : relayConfirmed ? 'info' : 'warning'}>
            {publicDownloadStatus === 'loading' ? '获取中' : publicDownloadStatus === 'success' ? '已归档' : publicDownloadStatus === 'error' ? '获取失败' : publicDownloadBlockedReason ? '已阻断' : relayConfirmed ? '等待本地文件' : '等待人工'}
          </V15Pill>
        </div>
        {discoveryNote ? <p className="v15-execution-action-status" role="status" aria-live="polite">{discoveryNote}</p> : null}
        {publicDownloadNote ? <p className="v15-execution-action-status" role="status" aria-live="polite">{publicDownloadNote}</p> : null}
      </section>

      {inspectorVisible ? <aside id="v15-execution-inspector" className="v15-execution-relay-panel" aria-label="人工接力检查" onKeyDown={handleDrawerKeyDown}>
        <div className="v15-execution-relay-head">
          <button ref={closeButtonRef} type="button" data-v15-drawer-close="execution" aria-label="关闭人工接力检查" title="关闭人工接力检查" onClick={closeInspector}>
            <X size={16} />
          </button>
          <span>人工接力检查</span>
          <h2>隐私边界（强制遵守）</h2>
        </div>

        <div className="v15-execution-privacy-box">
          <ShieldAlert size={18} />
          <strong>系统不保存密码、Cookie、Token 或 2FA</strong>
          <span>请在浏览器中手动完成登录或验证，系统只从授权后的下载继续。</span>
          <button type="button" disabled={relaySaving || relayConfirmed || !task || !selected} onClick={() => void resumeRelay()}>
            <UserRound size={17} />
            {relaySaving ? '正在确认...' : relayConfirmed ? '已确认，等待导入文件' : '我已完成，继续接管'}
          </button>
          {canContinueWithLocalFile ? (
            <>
              <label className="v15-execution-file-import">
                <span>{selectedFile ? selectedFile.name : '选择已下载文件'}</span>
                <input type="file" aria-label="选择人工完成后的本地文件" onChange={(event) => {
                  setSelectedFile(event.target.files?.[0] ?? null)
                  importIdempotencyKey.current = null
                }} />
              </label>
              <button type="button" className="secondary" disabled={isImporting || !selectedFile} onClick={() => void importSelectedFile()}>
                <Archive size={16} />{isImporting ? '归档中...' : '归档本地文件'}
              </button>
            </>
          ) : (
            <p className="v15-execution-local-continuation-locked">
              先附加候选并写入匹配的人工接力确认，之后才可选择本地文件。
            </p>
          )}
          <button type="button" className="secondary" disabled={!cancelAction || isCancellingRun} title={cancelAction ? '取消当前等待中的运行' : '当前运行不可取消'} onClick={() => cancelAction && void cancelCurrentRun()}>
            <XCircle size={16} />
            {isCancellingRun ? '取消中...' : cancelAction?.label ?? '当前不可取消'}
          </button>
        </div>

        <div className="v15-execution-warning-copy">
          <strong>当前阻塞</strong>
          <p>需要人工在浏览器中完成登录或验证。确认后只记录人工接力；下载、完整性校验与归档尚未由本地 API 执行。</p>
          <strong>下一步行动</strong>
          <ol>
            <li>登录浏览器会话并打开资源页面。</li>
            <li>确认授权范围与来源说明。</li>
            <li>记录人工接力后，选择已经下载的本地文件归档。</li>
          </ol>
        </div>

        <div className="v15-execution-checklist">
          <div className="v15-execution-section-title">
            <span>检查清单</span>
            <strong>{relayChecklist.filter((item) => item.complete).length}/{relayChecklist.length}</strong>
          </div>
          {relayChecklist.map((item, index) => {
            const Icon = sourceIcons[index % sourceIcons.length]
            return (
              <div className="v15-execution-check-row" key={item.label}>
                <Icon size={15} />
                <span>{item.label}</span>
                {item.complete ? <CheckCircle2 size={15} /> : <Clock3 size={15} />}
              </div>
            )
          })}
        </div>

        {relayNote ? <div className={`v15-execution-relay-note ${relayStatus}`} role="status" aria-live="polite">{relayNote}</div> : null}
      </aside> : null}

      <section className="v15-execution-log-panel" aria-label="执行日志">
        <div className="v15-execution-log-head">
          <div>
            <button type="button" className="active">执行日志</button>
            <button type="button" disabled title="当前版本仅提供执行日志">事件总览</button>
            <button type="button" disabled title="请在资源库执行归档校验">完整性校验</button>
            <button type="button" disabled title="请在资源库查看归档记录">归档记录</button>
            <button type="button" disabled title="当前版本未提供独立连接器日志视图">连接器日志</button>
          </div>
          <div>
            <button type="button" disabled={!retryableSource || isRetryingSource} title={retryableSource ? `仅重试 ${retryableSource.display_name}` : '当前运行没有可重试来源'} onClick={() => void retryCurrentSource()}><RotateCcw size={15} />{isRetryingSource ? '重试中' : '重试'}</button>
            <button type="button" disabled title="当前运行不支持暂停；可在等待状态取消"><Pause size={15} />暂停</button>
            {cancelAction ? <button type="button" disabled={isCancellingRun} onClick={() => void cancelCurrentRun()}><XCircle size={15} />{isCancellingRun ? '取消中...' : cancelAction.label}</button> : null}
            <button type="button" className="primary" disabled title="请在右侧检查舱选择本地文件归档"><Download size={15} />归档</button>
          </div>
        </div>

        <div className="v15-execution-log-table">
          <div className="v15-execution-log-row head">
            <span>时间</span>
            <span>任务</span>
            <span>事件类型</span>
            <span>详情</span>
            <span>状态</span>
            <span>耗时</span>
          </div>
          {logRows.map((row) => (
            <div className="v15-execution-log-row" key={`${row.time}-${row.task}-${row.detail}`}>
              <span>{row.time}</span>
              <strong>{row.task}</strong>
              <em className={row.tone}>{row.type}</em>
              <span>{row.detail}</span>
              <V15Pill tone={row.tone}>{row.status}</V15Pill>
              <span>{row.duration}</span>
            </div>
          ))}
          {!logRows.length ? <div className="v15-execution-empty">当前候选尚无服务端审计记录。</div> : null}
        </div>

        {executionActionStatus ? <p className="v15-execution-action-status" role="status" aria-live="polite">{executionActionStatus}</p> : null}

        <div className="v15-execution-log-foot">
          <span>共 {logRows.length} 条记录（显示最新）</span>
          <span>仅显示服务端审计记录</span>
          <span>{activeRelayConfirmation ? `接力回执：${activeRelayConfirmation.confirmation_id}` : '尚无接力回执'}</span>
          <i />
        </div>
      </section>
    </div>
  )
}

function V15Pill({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return <span className={`v15-execution-pill ${tone}`}>{children}</span>
}

function activeExecutionTask(tasks: Task[]) {
  return tasks.find((task) => task.status === 'waiting_human')
    ?? tasks.find((task) => task.status === 'acquiring' || task.status === 'verifying')
    ?? tasks[0]
    ?? null
}

function findDiscoverableKeywordTask(tasks: Task[]) {
  return tasks.find((task) => task.task_type === 'keyword' && (task.status === 'searching' || task.status === 'partial_failure')) ?? null
}

function publicDownloadBlockReason(candidate: Candidate) {
  if (isNetdiskCandidate(candidate)) return '公开获取已阻断：网盘公开分享线索保持人工接力。'
  if (candidate.decision !== 'confirmed') return '公开获取已阻断：候选尚未人工确认。'
  if (candidate.acquisition_method !== 'direct') return '公开获取已阻断：该候选需要人工接力。'
  if (candidate.authorization_status !== 'authorized') return '公开获取已阻断：授权状态未确认。'
  if (candidate.routing?.route !== 'direct_acquire') return '公开获取已阻断：当前路由不允许直接获取。'
  return '公开获取已阻断：候选不满足公开获取条件。'
}

function buildExecutionQueue(candidates: Candidate[]) {
  return [...candidates].sort((a, b) => {
    const weight = (candidate: Candidate) => (
      (candidate.acquisition_method === 'manual_relay' ? 3 : 0)
      + (candidate.risk_level === 'warning' ? 2 : 0)
      + (candidate.risk_level === 'blocker' ? 4 : 0)
      + (candidate.authorization_status === 'needs_note' ? 2 : 0)
    )
    return weight(b) - weight(a)
  })
}

function buildExecutionSteps(candidate: Candidate | null, relayConfirmed: boolean, imported: boolean) {
  return [
    {
      label: '候选关联',
      detail: candidate ? '已关联当前候选' : '等待选择候选',
      state: candidate ? 'done' : 'active',
    },
    {
      label: '人工授权',
      detail: relayConfirmed ? '已记录人工确认' : '需要你在浏览器中完成操作',
      state: relayConfirmed ? 'done' : candidate ? 'active' : 'waiting',
    },
    {
      label: '本地文件导入',
      detail: imported ? '归档写入已完成' : relayConfirmed ? '等待选择已下载文件' : '等待人工确认',
      state: imported ? 'done' : relayConfirmed ? 'active' : 'waiting',
    },
    {
      label: '归档验证',
      detail: imported ? '等待校验归档记录' : '等待本地文件导入',
      state: imported ? 'active' : 'waiting',
    },
  ] as Array<{ label: string; detail: string; state: 'done' | 'active' | 'waiting' }>
}

function buildExecutionFilePreview(selectedFile: File | null, importedResource: Resource | null) {
  if (selectedFile) return [{ name: selectedFile.name, size: formatByteSize(selectedFile.size) }]
  if (importedResource) {
    const filename = typeof importedResource.metadata.filename === 'string'
      ? importedResource.metadata.filename
      : importedResource.title
    return [{ name: filename, size: formatImportedByteSize(importedResource) }]
  }
  return []
}

function buildRelayChecklist(
  candidate: Candidate | null,
  relayConfirmed: boolean,
  selectedFile: File | null,
  imported: boolean,
) {
  return [
    { label: '候选关联', complete: candidate !== null },
    { label: '来源路径', complete: Boolean(candidate?.source_url) },
    { label: '人工接力', complete: relayConfirmed },
    { label: '本地文件', complete: selectedFile !== null || imported },
    { label: '归档回执', complete: imported },
  ]
}

function candidateQueueState(candidate: Candidate) {
  if (candidate.risk_level === 'blocker') return { label: '已阻断', tone: 'danger' as const }
  if (candidate.decision !== 'confirmed') return { label: '待审查', tone: 'info' as const }
  if (candidate.acquisition_method === 'manual_relay') return { label: '待人工授权', tone: 'warning' as const }
  if (candidate.duplicate_risk !== 'safe') return { label: '待去重复核', tone: 'info' as const }
  if (candidate.authorization_status === 'authorized' && candidate.acquisition_method === 'direct') return { label: '可公开获取', tone: 'success' as const }
  return { label: '待处理', tone: 'info' as const }
}

function candidatePriority(candidate: Candidate) {
  if (candidate.risk_level === 'blocker' || candidate.authorization_status === 'blocked') return { label: '阻断', tone: 'danger' }
  if (candidate.acquisition_method === 'manual_relay' || candidate.risk_level === 'warning') return { label: '高', tone: 'warning' }
  if (candidate.duplicate_risk !== 'safe') return { label: '中', tone: 'info' }
  return { label: '低', tone: 'success' }
}

function compactSourceLabel(sourceName: string) {
  return sourceName
    .replace('清华大学出版社', '清华出版')
    .replace('Public course notes', 'Course notes')
    .replace('University Open Video', 'Open Video')
    .replace('Open Library Metadata', 'Open Library')
    .slice(0, 12)
}

function formatByteSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatImportedByteSize(resource: Resource) {
  const bytes = resource.metadata.bytes
  return typeof bytes === 'number' && Number.isFinite(bytes)
    ? formatByteSize(bytes)
    : '已归档'
}
