import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  FileJson,
  FileText,
  GitBranch,
  Globe2,
  Info,
  ListChecks,
  PanelRightOpen,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react'
import { exportManifest, previewManifest, toApiError } from './lib/api'
import { previewResponseMatchesCurrentRequest, v15HandoffAuditTrail, v15HandoffPreviewIssues, v15HandoffQualityRail, v15HandoffScopedResources, v15HandoffValidationHistory, v15HandoffValidationIssues, v15PreviewAllowsExport, type V15HandoffTone } from './lib/handoff'
import { useInspectionDrawer } from './lib/useInspectionDrawer'
import type { Dashboard, ManifestExport, ManifestPreview, Resource } from './lib/schemas'
import { useWorkspaceStore } from './store/useWorkspaceStore'
import type { WorkItemContext } from './lib/workItemContext'

type IconType = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>
type ExportMode = 'all' | 'selected'
type ValidationFilter = 'all' | 'success' | 'warning' | 'danger'

const qualityIcons: IconType[] = [GitBranch, ShieldCheck, RefreshCw, FileText, ListChecks, ShieldCheck, Code2]

export function V15HandoffPage({
  dashboard,
  onDashboardChange,
  workItemContext,
}: {
  dashboard: Dashboard
  onDashboardChange: () => Promise<void>
  workItemContext: WorkItemContext
}) {
  const selectedId = useWorkspaceStore((state) => state.selectedResourceId)
  const setSelectedResourceId = useWorkspaceStore((state) => state.setSelectedResourceId)
  const setRecommendedBackgroundMode = useWorkspaceStore((state) => state.setRecommendedBackgroundMode)
  const [exportMode, setExportMode] = useState<ExportMode>('all')
  const [isExporting, setIsExporting] = useState(false)
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [exportStatus, setExportStatus] = useState('等待导出确认')
  const [preview, setPreview] = useState<ManifestPreview | null>(null)
  const [manifest, setManifest] = useState<ManifestExport | null>(null)
  const [previewExpanded, setPreviewExpanded] = useState(true)
  const [validationFilter, setValidationFilter] = useState<ValidationFilter>('all')
  const { inspectorVisible, openerRef, closeButtonRef, closeInspector, openInspector, handleDrawerKeyDown } = useInspectionDrawer()
  const exportIdempotencyKey = useRef<string | null>(null)

  const resources = dashboard.resources
  const contextualResourceId = workItemContext.resource
    && resources.some((resource) => resource.resource_id === workItemContext.resource)
    ? workItemContext.resource
    : null
  const selected = resources.find((resource) => resource.resource_id === contextualResourceId)
    ?? resources.find((resource) => resource.resource_id === selectedId)
    ?? resources[0]
    ?? null
  const scopedResources = v15HandoffScopedResources(resources, selected?.resource_id ?? null, exportMode)
  const queue = resources
  const selectedResourceIds = scopedResources.map((resource) => resource.resource_id)
  const localIssues = v15HandoffValidationIssues(scopedResources)
  const issues = preview ? v15HandoffPreviewIssues(preview, scopedResources) : localIssues
  const qualityRail = v15HandoffQualityRail(scopedResources, preview)
  const selectionFingerprint = `${exportMode}:${scopedResources.map((resource) => [
    resource.resource_id,
    resource.metadata_version,
    resource.sha256,
    resource.local_path,
    resource.audit_ref,
    resource.authorization_note,
    resource.risk_level,
    resource.dedupe.action,
  ].join(':')).join('|')}`
  const previousSelectionFingerprint = useRef(selectionFingerprint)
  const currentSelectionFingerprint = useRef(selectionFingerprint)
  const previewRequestGeneration = useRef(0)
  currentSelectionFingerprint.current = selectionFingerprint
  const localReadyCount = scopedResources.filter((resource) => (
    resource.risk_level === 'safe'
    && resource.dedupe.action === 'keep'
    && /^[a-f0-9]{64}$/i.test(resource.sha256)
    && Boolean(resource.authorization_note.trim())
  )).length
  const previewBlockingResourceIds = new Set(preview?.validation.errors.flatMap((issue) => issue.resource_id ? [issue.resource_id] : []) ?? [])
  const previewHasGlobalBlocker = preview?.validation.errors.some((issue) => !issue.resource_id) ?? false
  const readyCount = preview
    ? previewHasGlobalBlocker ? 0 : selectedResourceIds.filter((resourceId) => !previewBlockingResourceIds.has(resourceId)).length
    : localReadyCount
  const warningCount = preview ? preview.validation.warnings.length : issues.filter((issue) => issue.tone === 'warning').length
  const blockerCount = preview ? preview.validation.errors.length : issues.filter((issue) => issue.tone === 'danger').length
  const manifestJson = useMemo(() => (
    manifest
      ? JSON.stringify(compactManifest(manifest), null, 2)
      : preview
        ? JSON.stringify(compactManifest(preview.manifest), null, 2)
        : ''
  ), [manifest, preview])
  const recentAudit = dashboard.audit_events.slice(-5).reverse()
  const filteredValidationHistory = v15HandoffValidationHistory(recentAudit).filter((row) => (
    validationFilter === 'all' || row.tone === validationFilter
  ))

  useEffect(() => {
    setRecommendedBackgroundMode('focus-grid')
  }, [setRecommendedBackgroundMode])

  useEffect(() => {
    if (contextualResourceId && contextualResourceId !== selectedId) {
      setSelectedResourceId(contextualResourceId)
      setExportMode('selected')
    }
  }, [contextualResourceId, selectedId, setSelectedResourceId])

  useEffect(() => {
    if (previousSelectionFingerprint.current === selectionFingerprint) return
    previousSelectionFingerprint.current = selectionFingerprint
    previewRequestGeneration.current += 1
    setPreview(null)
    setManifest(null)
    setIsPreviewing(false)
    exportIdempotencyKey.current = null
    setExportStatus('范围已变更，请生成新的服务器预览')
  }, [selectionFingerprint])

  const clearPreview = () => {
    previewRequestGeneration.current += 1
    setPreview(null)
    setManifest(null)
    setIsPreviewing(false)
    exportIdempotencyKey.current = null
    setExportStatus('范围已变更，请生成新的服务器预览')
  }

  const runExport = async () => {
    if (!preview) {
      setExportStatus('请先生成服务器 Manifest 预览')
      return
    }
    if (!v15PreviewAllowsExport(preview)) {
      setExportStatus('当前预览存在阻断项，无法导出')
      return
    }
    setIsExporting(true)
    setExportStatus('正在提交已确认的 Manifest 预览...')
    try {
      const idempotencyKey = exportIdempotencyKey.current ?? createManifestExportKey()
      exportIdempotencyKey.current = idempotencyKey
      const result = await exportManifest(preview, idempotencyKey)
      setManifest(result)
      setExportStatus(`已导出 ${result.resources.length} 项，回执 ${result.operation_receipt?.operation_id ?? '已记录'}`)
      void onDashboardChange().catch(() => {
        setExportStatus(`已导出 ${result.resources.length} 项，仪表盘刷新失败但导出回执已保留`)
      })
    } catch (error) {
      const apiError = toApiError(error)
      setExportStatus(apiError.code === 'MANIFEST_PREVIEW_STALE'
        ? '预览已过期，请重新生成后再导出'
        : `导出失败：${apiError.message}`)
    } finally {
      setIsExporting(false)
    }
  }

  const runPreview = async () => {
    const request = {
      selectionFingerprint,
      generation: previewRequestGeneration.current + 1,
    }
    previewRequestGeneration.current = request.generation
    const isCurrentRequest = () => previewResponseMatchesCurrentRequest(request, {
      selectionFingerprint: currentSelectionFingerprint.current,
      generation: previewRequestGeneration.current,
    })
    setIsPreviewing(true)
    setExportStatus('正在生成服务器 Manifest 预览...')
    try {
      const result = await previewManifest(selectedResourceIds)
      if (!isCurrentRequest()) return
      setPreview(result)
      setManifest(null)
      openInspector()
      setPreviewExpanded(true)
      exportIdempotencyKey.current = null
      setExportStatus(result.validation.status === 'blocked'
        ? `预览发现 ${result.validation.errors.length} 个阻断项`
        : `预览就绪：${result.manifest.resources.length} 项，${result.validation.status}`)
    } catch (error) {
      if (!isCurrentRequest()) return
      setPreview(null)
      exportIdempotencyKey.current = null
      setExportStatus(`预览失败：${toApiError(error).message}`)
    } finally {
      if (isCurrentRequest()) setIsPreviewing(false)
    }
  }

  return (
    <div className={inspectorVisible ? 'v15-handoff' : 'v15-handoff drawer-collapsed'} data-page="handoff-manifest-export">
      {!inspectorVisible ? (
        <button
          ref={openerRef}
          type="button"
          className="v15-drawer-open-control"
          data-v15-drawer-open="handoff"
          aria-label="打开 Manifest 检查舱"
          aria-controls="v15-handoff-inspector"
          aria-expanded={false}
          title="打开 Manifest 检查舱"
          onClick={openInspector}
        >
          <PanelRightOpen size={16} />
        </button>
      ) : null}
      <section className="v15-handoff-quality-strip" aria-label="导出质量门总览">
        {qualityRail.map((item, index) => {
          const Icon = qualityIcons[index] ?? ShieldCheck
          return (
            <div className={`v15-handoff-quality-card ${item.tone}`} key={item.label}>
              <Icon size={18} />
              <span>{item.label}</span>
              <strong>{item.value}</strong>
              <small>{item.detail}</small>
            </div>
          )
        })}
      </section>

      <section className="v15-handoff-queue-panel" aria-label="Manifest 导出队列">
        <div className="v15-handoff-toolbar">
          <div>
            <span>导出队列</span>
            <strong>{resources.length} 项资源</strong>
          </div>
          <div className="v15-handoff-toolbar-actions">
            <div className="v15-handoff-scope-switch" role="group" aria-label="Manifest 导出范围">
              <button type="button" aria-pressed={exportMode === 'all'} className={exportMode === 'all' ? 'active' : ''} onClick={() => { clearPreview(); setExportMode('all') }}>
                <RefreshCw size={15} />全部资源
              </button>
              <button type="button" aria-pressed={exportMode === 'selected'} className={exportMode === 'selected' ? 'active' : ''} disabled={!selected} onClick={() => { clearPreview(); setExportMode('selected') }}>
                仅当前资源
              </button>
            </div>
            <button type="button" disabled={isPreviewing || !resources.length} onClick={() => void runPreview()}>{isPreviewing ? '生成中' : preview ? '刷新预览' : '生成预览'}</button>
            <button type="button" className="primary" disabled={isExporting || isPreviewing || !v15PreviewAllowsExport(preview)} onClick={() => void runExport()}>
              <Upload size={15} />{isExporting ? '导出中' : `导出 Manifest（${preview?.manifest.resources.length ?? selectedResourceIds.length} 项）`}
            </button>
          </div>
        </div>

        <div className="v15-handoff-ledger" role="table" aria-label="导出资源清单">
          <div className="v15-handoff-head" role="row">
            <span />
            <span>资源名称</span>
            <span>来源 / 路径</span>
            <span>哈希</span>
            <span>授权状态</span>
            <span>Manifest 状态</span>
            <span>操作</span>
          </div>
          <div className="v15-handoff-body">
            {queue.map((resource) => {
              const isSelected = selected?.resource_id === resource.resource_id
              const hashValid = /^[a-f0-9]{64}$/i.test(resource.sha256)
              const authReady = Boolean(resource.authorization_note.trim())
              const manifestReady = hashValid && authReady && resource.risk_level === 'safe'
              return (
                <button
                  type="button"
                  className={isSelected ? 'v15-handoff-row selected' : 'v15-handoff-row'}
                  aria-pressed={isSelected}
                  key={resource.resource_id}
                  onClick={() => {
                    clearPreview()
                    setSelectedResourceId(resource.resource_id)
                    openInspector()
                  }}
                >
                  <span className="v15-handoff-check"><CheckCircle2 size={15} /></span>
                  <span className="v15-handoff-resource-cell">
                    <ResourceIcon resource={resource} />
                    <span>
                      <strong>{resource.title}</strong>
                      <small>{resourceTypeLabel(resource.resource_type)} · {estimatedSize(resource)}</small>
                    </span>
                  </span>
                  <span><strong>{compactSourceLabel(resource.source_name)}</strong><small>{compactPath(resource.local_path)}</small></span>
                  <span className="mono">{shortHash(resource.sha256, 16)}<CheckCircle2 size={14} /></span>
                  <V15HandoffTag tone={authReady ? 'success' : 'warning'}>{authReady ? '完整' : '需补齐'}</V15HandoffTag>
                  <V15HandoffTag tone={manifestReady ? 'success' : 'warning'}>{manifestReady ? '就绪' : '警告'}</V15HandoffTag>
                  <span className="v15-handoff-detail-button">详情</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="v15-handoff-ledger-foot">
          <span>已选择 {selectedResourceIds.length} / {resources.length} 项</span>
          <span><CheckCircle2 size={14} /> 就绪 {readyCount}</span>
          <span><AlertTriangle size={14} /> 需处理 {warningCount}</span>
          <span>阻断 {blockerCount}</span>
          <strong>预计体积：{estimatedTotalSize(scopedResources)}</strong>
        </div>
      </section>

      {inspectorVisible ? <aside id="v15-handoff-inspector" className={previewExpanded ? 'v15-handoff-inspector' : 'v15-handoff-inspector preview-collapsed'} aria-label="清单预览与导出检查" onKeyDown={handleDrawerKeyDown}>
        <div className="v15-handoff-drawer-head">
          <div className="v15-handoff-drawer-copy"><span>清单预览 / resource_manifest.json</span><h2>JSON 预览</h2></div>
          <div className="v15-handoff-drawer-actions">
            <button type="button" aria-label={previewExpanded ? '折叠清单预览' : '展开清单预览'} title={previewExpanded ? '折叠清单预览' : '展开清单预览'} aria-expanded={previewExpanded} onClick={() => setPreviewExpanded((expanded) => !expanded)}>
              {previewExpanded ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
            </button>
            <button ref={closeButtonRef} type="button" data-v15-drawer-close="handoff" aria-label="关闭 Manifest 检查舱" title="关闭 Manifest 检查舱" onClick={closeInspector}><X size={16} /></button>
          </div>
        </div>

        {previewExpanded ? <pre className="v15-handoff-json">{manifestJson || '等待服务器预览'}</pre> : <div className="v15-handoff-preview-collapsed">预览已折叠，当前导出门禁仍以服务器校验结果为准。</div>}

        <div className="v15-handoff-issue-box">
          <div className="v15-handoff-section-head">
            <span>验证警告</span>
            <strong>{issues.length}</strong>
          </div>
          {issues.map((issue) => (
            <div className={`v15-handoff-issue ${issue.tone}`} key={`${issue.code}-${issue.resourceId ?? issue.title}`}>
              {issue.tone === 'danger' ? <AlertTriangle size={16} /> : <Info size={16} />}
              <span>
                <strong>{issue.code}：{issue.message}</strong>
                <small>{issue.title}</small>
              </span>
              <button type="button" disabled={!issue.resourceId} title={issue.resourceId ? '在导出队列中定位该资源' : '该问题没有可定位的单个资源'} onClick={() => {
                if (!issue.resourceId) return
                setSelectedResourceId(issue.resourceId)
                openInspector()
                setExportStatus(`已定位到 ${issue.title}，请处理 ${issue.code}`)
              }}>定位</button>
            </div>
          ))}
          {!issues.length ? (
            <div className="v15-handoff-issue success">
              <ShieldCheck size={16} />
              <span><strong>已脱敏，未包含个人信息、账号或 Cookie 等敏感信息</strong><small>全部资源</small></span>
            </div>
          ) : null}
        </div>

        <div className="v15-handoff-target-box">
          <div>
            <span>导出目标</span>
            <strong>408 Obsidian + AI learning system</strong>
            <small><CheckCircle2 size={13} /> 目标由本地环境配置管理</small>
          </div>
          <button type="button" disabled title="导出目标由本地配置管理，当前工作台不能直接修改">更改目标</button>
        </div>

        <div className="v15-handoff-recent-export">
          <div className="v15-handoff-section-head">
            <span>{manifest ? '本次导出' : '导出回执'}</span>
          </div>
          {recentExports(manifest).map((row) => (
            <div className="v15-handoff-export-row" key={row.id}>
              <span>{row.time}</span>
              <V15HandoffTag tone="success">成功</V15HandoffTag>
              <span>{row.count} 项</span>
              <span>{row.size}</span>
              <strong>{row.hash}</strong>
            </div>
          ))}
          {!manifest ? <div className="v15-handoff-export-empty">生成预览并导出后，这里会显示本次回执。</div> : null}
        </div>
      </aside> : null}

      <section className="v15-handoff-history-panel" aria-label="验证历史和导出轨迹">
        <div className="v15-handoff-history-card validation">
          <div className="v15-handoff-section-head">
            <span>验证历史</span>
            <select aria-label="验证历史级别" value={validationFilter} onChange={(event) => setValidationFilter(event.target.value as ValidationFilter)}>
              <option value="all">全部级别</option>
              <option value="success">通过</option>
              <option value="warning">注意</option>
              <option value="danger">阻断</option>
            </select>
          </div>
          {filteredValidationHistory.map((row) => (
            <div className="v15-handoff-history-row" key={row.id}>
              <span>{row.time}</span>
              <V15HandoffTag tone={row.tone}>{row.level}</V15HandoffTag>
              <strong>{row.event}</strong>
              <em>{row.detail}</em>
            </div>
          ))}
          {!filteredValidationHistory.length ? (
            <div className="v15-handoff-history-empty">
              <ShieldCheck size={16} />
              <span>尚无验证记录</span>
            </div>
          ) : null}
        </div>

        <div className="v15-handoff-history-card trail">
          <div className="v15-handoff-section-head">
            <span>导出结果 / 审计轨迹</span>
            <strong>{exportStatus}</strong>
          </div>
          {v15HandoffAuditTrail(recentAudit).map((row) => (
            <div className="v15-handoff-history-row" key={row.id}>
              <span>{row.time}</span>
              <V15HandoffTag tone={row.tone}>{row.level}</V15HandoffTag>
              <strong>{row.event}</strong>
              <em>{row.detail}</em>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

function V15HandoffTag({ tone, children }: { tone: V15HandoffTone; children: ReactNode }) {
  return <span className={`v15-handoff-tag ${tone}`}>{children}</span>
}

function ResourceIcon({ resource }: { resource: Resource }) {
  const type = `${resource.resource_type} ${resource.source_name}`.toLowerCase()
  if (type.includes('github') || type.includes('repo')) return <Code2 size={28} />
  if (type.includes('json') || type.includes('note')) return <FileJson size={28} />
  if (type.includes('web')) return <Globe2 size={28} />
  return <FileText size={28} />
}

function compactManifest(manifest: ManifestExport) {
  return {
    manifest_version: manifest.manifest_version,
    generated_at: manifest.generated_at,
    export_target: manifest.export_target,
    resources: manifest.resources.slice(0, 3).map((resource) => ({
      id: resource.resource_id,
      title: resource.title,
      type: resource.resource_type,
      source: resource.source_name,
      sha256: shortHash(resource.sha256, 12),
    })),
    audit_refs: manifest.audit_refs.slice(0, 4),
    no_secrets: manifest.no_secrets,
  }
}

function createManifestExportKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `manifest-export-${crypto.randomUUID()}`
  }
  return `manifest-export-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function recentExports(manifest: ManifestExport | null) {
  if (!manifest) return []
  return [{
    id: `${manifest.generated_at}-${manifest.resources.length}`,
    time: formatClock(manifest.generated_at),
    count: manifest.resources.length,
    size: '本地导出未记录文件体积',
    hash: manifest.audit_refs[0] ?? '无审计引用',
  }]
}

function estimatedSize(resource: Resource) {
  const scale = resource.resource_type === 'repo' ? 380 : resource.resource_type === 'video' ? 180 : resource.resource_type === 'web' ? 45 : 128
  return `${scale} MB`
}

function estimatedTotalSize(resources: Resource[]) {
  const total = resources.reduce((sum, resource) => {
    if (resource.resource_type === 'repo') return sum + 380
    if (resource.resource_type === 'video') return sum + 180
    if (resource.resource_type === 'web') return sum + 45
    return sum + 128
  }, 0)
  return total >= 1024 ? `${(total / 1024).toFixed(2)} GB` : `${total} MB`
}

function resourceTypeLabel(type: Resource['resource_type']) {
  if (type === 'pdf') return 'PDF'
  if (type === 'repo') return 'Repo'
  if (type === 'web') return 'Web'
  if (type === 'video') return 'SRT'
  if (type === 'note') return 'Note'
  return type.toUpperCase()
}

function compactSourceLabel(sourceName: string) {
  return sourceName
    .replace('清华大学出版社', '清华出版')
    .replace('Public course notes', 'Course notes')
    .replace('University Open Video', 'Open Video')
    .slice(0, 14)
}

function compactPath(path: string) {
  return path
    .replace('E:/AIConverge/Archive/2026/', '/archive/')
    .replace(/^.*\/Archive\/2026\//, '/archive/')
}

function shortHash(value: string, size = 12) {
  if (!value) return 'pending'
  if (value.length <= size) return value
  return `${value.slice(0, size)}...`
}

function formatClock(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '刚刚'
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}
