import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import {
  Archive,
  CheckCircle2,
  Clock3,
  Code2,
  Copy,
  Database,
  Download,
  FileJson,
  FileText,
  FolderArchive,
  Globe2,
  Hash,
  Layers3,
  Link2,
  MoreHorizontal,
  Search,
  Save,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  RotateCcw,
  X,
} from 'lucide-react'
import {
  loadResourceMetadataRevisions,
  previewResourceReadiness,
  restoreResourceMetadataRevision,
  selectDedupeKeeper,
  updateResourceMetadata,
  verifyArchiveRecord,
} from './lib/api'
import {
  dedupeReviewForResource,
  manifestResourceFromReadiness,
  resourceReadinessDetail,
  resourceReadinessLabel,
  resourceReadinessTone,
  visibleMetadataRevisions,
  v15ResourceStatusRail,
} from './lib/resourceLibrary'
import type {
  Dashboard,
  DedupeGroupDetail,
  Resource,
  ResourceMetadataRevision,
  ResourceReadinessPreview,
  RiskLevel,
} from './lib/schemas'
import { useWorkspaceStore } from './store/useWorkspaceStore'
import { useInspectionDrawer } from './lib/useInspectionDrawer'
import type { WorkItemContext } from './lib/workItemContext'

type IconType = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>
type StatusTone = 'success' | 'warning' | 'danger' | 'info'
type ResourceReferenceFilters = {
  source: string
  resourceType: string
  risk: RiskLevel | 'all'
  exportStatus: 'all' | 'ready' | 'pending'
}

const healthIcons: IconType[] = [Archive, Database, Layers3, FileJson, ShieldCheck, ShieldAlert]

type KeeperState = {
  status: 'idle' | 'saving' | 'saved' | 'refresh-error' | 'error'
  groupId?: string
  resourceId?: string
}

type MetadataState = {
  status: 'idle' | 'loading' | 'saving' | 'restoring' | 'saved' | 'refresh-error' | 'error'
  resourceId?: string
  message?: string
}

type ReadinessState = {
  status: 'idle' | 'loading' | 'ready' | 'stale' | 'error' | 'verifying'
  resourceId?: string
  preview?: ResourceReadinessPreview
  message?: string
}

// oxlint-disable react/only-export-components -- pure page-layout helpers are directly unit tested.
export function preserveReferenceSelection(selectedId: string | null, _inspectorVisible: boolean) {
  return selectedId
}

export function metadataEditorMode(resourceId: string | null | undefined, isOpen: boolean) {
  return resourceId && isOpen ? 'editor' : 'summary'
}
// oxlint-enable react/only-export-components

// oxlint-disable react/only-export-components -- pure reference-filter helper is directly unit tested.
export function filterResourcesForReference(resources: Resource[], filters: ResourceReferenceFilters) {
  return resources.filter((resource) => (
    (filters.source === 'all' || resource.source_name === filters.source)
    && (filters.resourceType === 'all' || resource.resource_type === filters.resourceType)
    && (filters.risk === 'all' || resource.risk_level === filters.risk)
    && (filters.exportStatus === 'all' || (filters.exportStatus === 'ready' ? resource.exported : !resource.exported))
  ))
}
// oxlint-enable react/only-export-components

export function V15ResourceLibraryPage({
  dashboard,
  onDashboardChange,
  workItemContext,
  onOpenHandoff,
}: {
  dashboard: Dashboard
  onDashboardChange: () => Promise<void>
  workItemContext: WorkItemContext
  onOpenHandoff: (context: WorkItemContext) => void
}) {
  const selectedId = useWorkspaceStore((state) => state.selectedResourceId)
  const setSelectedResourceId = useWorkspaceStore((state) => state.setSelectedResourceId)
  const setRecommendedBackgroundMode = useWorkspaceStore((state) => state.setRecommendedBackgroundMode)
  const [referenceFilters, setReferenceFilters] = useState<ResourceReferenceFilters>({
    source: 'all',
    resourceType: 'all',
    risk: 'all',
    exportStatus: 'all',
  })
  const [query, setQuery] = useState('')
  const [keeperState, setKeeperState] = useState<KeeperState>({ status: 'idle' })
  const [localResolvedGroups, setLocalResolvedGroups] = useState<Record<string, DedupeGroupDetail>>({})
  const [metadataHistory, setMetadataHistory] = useState<ResourceMetadataRevision[]>([])
  const [metadataDraft, setMetadataDraft] = useState('')
  const [metadataState, setMetadataState] = useState<MetadataState>({ status: 'idle' })
  const [localMetadataOverrides, setLocalMetadataOverrides] = useState<Record<string, Resource>>({})
  const [readinessState, setReadinessState] = useState<ReadinessState>({ status: 'idle' })
  const { inspectorVisible: drawerVisible, openerRef, closeButtonRef, closeInspector, openInspector, handleDrawerKeyDown } = useInspectionDrawer()
  const [metadataEditorOpen, setMetadataEditorOpen] = useState(false)
  const [manifestPreviewOpen, setManifestPreviewOpen] = useState(false)
  const [libraryActionStatus, setLibraryActionStatus] = useState('')
  const metadataEditorRef = useRef<HTMLTextAreaElement>(null)
  const readinessGeneration = useRef(0)

  const filteredByState = filterResourcesForReference(dashboard.resources, referenceFilters)
  const normalizedQuery = query.trim().toLowerCase()
  const filteredResources = normalizedQuery
    ? filteredByState.filter((resource) => (
      resource.title.toLowerCase().includes(normalizedQuery)
      || resource.source_name.toLowerCase().includes(normalizedQuery)
      || resource.resource_type.toLowerCase().includes(normalizedQuery)
      || resource.local_path.toLowerCase().includes(normalizedQuery)
      || resource.sha256.toLowerCase().includes(normalizedQuery)
    ))
    : filteredByState
  const contextualResourceId = workItemContext.resource
    && dashboard.resources.some((resource) => resource.resource_id === workItemContext.resource)
    ? workItemContext.resource
    : null
  const preservedSelectedId = contextualResourceId ?? preserveReferenceSelection(selectedId, drawerVisible)
  const selectedBase = filteredResources.find((item) => item.resource_id === preservedSelectedId) ?? filteredResources[0] ?? dashboard.resources[0] ?? null
  const selected = selectedBase ? localMetadataOverrides[selectedBase.resource_id] ?? selectedBase : null
  const statusRail = v15ResourceStatusRail(dashboard.resources)
  const dedupeGroups = dashboard.dedupe_groups.map((group) => localResolvedGroups[group.group_id] ?? group)
  const activeDedupeGroup = dedupeReviewForResource(dedupeGroups, selected?.resource_id)
  const duplicateGroup = activeDedupeGroup?.members
    .map((member) => dashboard.resources.find((resource) => resource.resource_id === member.resource_id))
    .filter((resource): resource is Resource => Boolean(resource)) ?? []
  const metadataRows = selected ? buildMetadataRows(selected) : []
  const selectedResourceId = selected?.resource_id
  const isSelectedReadiness = Boolean(selectedResourceId && readinessState.resourceId === selectedResourceId)
  const selectedReadiness = isSelectedReadiness ? readinessState.preview : undefined
  const readinessTone = resourceReadinessTone(selectedReadiness)
  const readinessLabel = resourceReadinessLabel(selectedReadiness)
  const readinessDetail = isSelectedReadiness && readinessState.status === 'error'
    ? readinessState.message ?? '无法读取归档就绪度，请检查本地 API 后重试。'
    : resourceReadinessDetail(selectedReadiness)
  const manifestSnippet = manifestResourceFromReadiness(selectedReadiness)
  const manifestValidation = selectedReadiness?.manifest_preview?.validation
  const canVerifyArchive = Boolean(selectedReadiness?.archive && selectedReadiness.archive_scope === 'managed_file')
  const readinessBusy = isSelectedReadiness && (readinessState.status === 'loading' || readinessState.status === 'verifying')
  const exportableCount = dashboard.resources.filter((resource) => (
    resource.risk_level === 'safe'
    && resource.dedupe.action === 'keep'
    && /^[a-f0-9]{64}$/i.test(resource.sha256)
  )).length
  const pendingExport = dashboard.resources.filter((resource) => !resource.exported).length
  const sourceOptions = Array.from(new Set(dashboard.resources.map((resource) => resource.source_name))).sort()
  const typeOptions = Array.from(new Set(dashboard.resources.map((resource) => resource.resource_type))).sort()

  useEffect(() => {
    setRecommendedBackgroundMode('calm-graphite')
  }, [setRecommendedBackgroundMode])

  useEffect(() => {
    if (contextualResourceId && contextualResourceId !== selectedId) {
      setSelectedResourceId(contextualResourceId)
    }
  }, [contextualResourceId, selectedId, setSelectedResourceId])

  useEffect(() => {
    if (metadataEditorOpen) metadataEditorRef.current?.focus()
  }, [metadataEditorOpen])

  const refreshResourceReadiness = useCallback(async (resourceId: string) => {
    const generation = readinessGeneration.current + 1
    readinessGeneration.current = generation
    setReadinessState((current) => {
      const previousPreview = current.resourceId === resourceId ? current.preview : undefined
      return previousPreview
        ? {
          status: 'stale',
          resourceId,
          preview: previousPreview,
          message: '正在刷新服务器归档证据。',
        }
        : { status: 'loading', resourceId }
    })

    try {
      const preview = await previewResourceReadiness(resourceId)
      if (generation !== readinessGeneration.current) return
      setReadinessState({ status: 'ready', resourceId, preview })
    } catch {
      if (generation !== readinessGeneration.current) return
      setReadinessState((current) => {
        const previousPreview = current.resourceId === resourceId ? current.preview : undefined
        return previousPreview
          ? {
            status: 'stale',
            resourceId,
            preview: previousPreview,
            message: '服务器刷新失败，以下证据可能已过期。',
          }
          : {
            status: 'error',
            resourceId,
            message: '无法读取归档就绪度，请检查本地 API 后重试。',
          }
      })
    }
  }, [])

  useEffect(() => {
    if (!selectedResourceId) {
      readinessGeneration.current += 1
      setReadinessState({ status: 'idle' })
      return
    }
    void refreshResourceReadiness(selectedResourceId)
  }, [refreshResourceReadiness, selectedResourceId])

  useEffect(() => {
    if (!selected) {
      setMetadataHistory([])
      setMetadataDraft('')
      setMetadataState({ status: 'idle' })
      return
    }

    let cancelled = false
    setMetadataDraft(JSON.stringify(selected.metadata, null, 2))
    setMetadataState({ status: 'loading', resourceId: selected.resource_id })
    void loadResourceMetadataRevisions(selected.resource_id)
      .then((history) => {
        if (cancelled) return
        setMetadataHistory(history)
        setMetadataState({ status: 'idle', resourceId: selected.resource_id })
      })
      .catch(() => {
        if (cancelled) return
        setMetadataHistory([])
        setMetadataState({
          status: 'error',
          resourceId: selected.resource_id,
          message: '无法加载元数据历史，请检查本地 API。',
        })
      })
    return () => {
      cancelled = true
    }
  }, [selected])

  const handleKeeperSelection = async (resourceId: string) => {
    if (!activeDedupeGroup || activeDedupeGroup.review_status !== 'pending') return
    const groupId = activeDedupeGroup.group_id
    setKeeperState({ status: 'saving', groupId, resourceId })
    try {
      const resolvedGroup = await selectDedupeKeeper(groupId, resourceId)
      try {
        await onDashboardChange()
        setLocalResolvedGroups((groups) => {
          const { [groupId]: _, ...remainingGroups } = groups
          return remainingGroups
        })
        setKeeperState({ status: 'saved', groupId, resourceId })
      } catch {
        setLocalResolvedGroups((groups) => ({ ...groups, [groupId]: resolvedGroup }))
        setKeeperState({ status: 'refresh-error', groupId, resourceId })
      }
    } catch {
      setKeeperState({ status: 'error', groupId, resourceId })
    }
  }

  const refreshMetadataDashboard = async (resource: Resource, action: 'saved' | 'restored') => {
    setLocalMetadataOverrides((overrides) => ({ ...overrides, [resource.resource_id]: resource }))
    try {
      await onDashboardChange()
      setLocalMetadataOverrides((overrides) => {
        const { [resource.resource_id]: _, ...remaining } = overrides
        return remaining
      })
      setMetadataState({
        status: 'saved',
        resourceId: resource.resource_id,
        message: action === 'saved' ? '元数据已保存并创建新版本。' : '已恢复目标版本，并追加一条恢复记录。',
      })
    } catch {
      setMetadataState({
        status: 'refresh-error',
        resourceId: resource.resource_id,
        message: '已保存，但刷新状态失败，请重新加载资源库。',
      })
    }
  }

  const handleMetadataSave = async () => {
    if (!selected) return
    let metadata: Resource['metadata']
    try {
      const parsed: unknown = JSON.parse(metadataDraft)
      if (parsed === null || Array.isArray(parsed) || typeof parsed !== 'object') {
        throw new Error('metadata must be an object')
      }
      metadata = parsed as Resource['metadata']
    } catch {
      setMetadataState({
        status: 'error',
        resourceId: selected.resource_id,
        message: '元数据必须是有效的 JSON 对象。',
      })
      return
    }

    setMetadataState({ status: 'saving', resourceId: selected.resource_id })
    try {
      const updated = await updateResourceMetadata(selected.resource_id, metadata, selected.metadata_version)
      await refreshMetadataDashboard(updated, 'saved')
    } catch {
      await recoverMetadataAfterUnknownWrite(selected.resource_id, '保存')
    }
  }

  const handleMetadataRestore = async (revision: ResourceMetadataRevision) => {
    if (!selected || revision.resource_id !== selected.resource_id) return
    setMetadataState({ status: 'restoring', resourceId: selected.resource_id })
    try {
      const restored = await restoreResourceMetadataRevision(
        selected.resource_id,
        revision.revision_id,
        selected.metadata_version,
      )
      await refreshMetadataDashboard(restored, 'restored')
    } catch {
      await recoverMetadataAfterUnknownWrite(selected.resource_id, '恢复')
    }
  }

  const selectResource = (resourceId: string) => {
    readinessGeneration.current += 1
    setSelectedResourceId(resourceId)
    openInspector()
    setMetadataEditorOpen(false)
    setManifestPreviewOpen(false)
    setLibraryActionStatus('')
  }

  const handleArchiveVerify = async () => {
    if (!selected || !selectedReadiness?.archive || selectedReadiness.archive_scope !== 'managed_file') {
      setLibraryActionStatus('当前资源没有可在本地校验的受管归档，请先处理归档范围或人工复核。')
      return
    }

    const resourceId = selected.resource_id
    const generation = readinessGeneration.current + 1
    readinessGeneration.current = generation
    setReadinessState({
      status: 'verifying',
      resourceId,
      preview: selectedReadiness,
      message: '正在校验受管归档文件。',
    })
    setLibraryActionStatus('正在校验受管归档文件。')
    try {
      await verifyArchiveRecord(selectedReadiness.archive.archive_id)
      if (generation !== readinessGeneration.current) return
      setLibraryActionStatus('归档校验已完成，正在读取最新服务器证据。')
      await refreshResourceReadiness(resourceId)
    } catch {
      if (generation !== readinessGeneration.current) return
      setReadinessState({
        status: 'stale',
        resourceId,
        preview: selectedReadiness,
        message: '归档校验未完成，以下结果保留为上一次服务器证据。',
      })
      setLibraryActionStatus('归档校验失败，请检查文件完整性或稍后重试。')
    }
  }

  const copyManifestSnippet = async () => {
    if (!manifestSnippet) {
      setLibraryActionStatus('请先选择资源，再复制 Manifest 片段。')
      return
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(manifestSnippet, null, 2))
      setLibraryActionStatus('Manifest 片段已复制到剪贴板。')
    } catch {
      setLibraryActionStatus('浏览器未授予剪贴板权限，片段保留在下方预览中可手动复制。')
    }
  }

  const recoverMetadataAfterUnknownWrite = async (
    resourceId: string,
    action: '保存' | '恢复',
  ) => {
    try {
      const history = await loadResourceMetadataRevisions(resourceId)
      setMetadataHistory(history)
      await onDashboardChange()
      setMetadataState({
        status: 'refresh-error',
        resourceId,
        message: `${action}请求未得到可确认的响应，已重新读取本地状态。`,
      })
    } catch {
      setMetadataState({
        status: 'error',
        resourceId,
        message: `${action}失败，资源可能已被其他操作更新，请重新加载后再试。`,
      })
    }
  }

  return (
    <div className={drawerVisible ? 'v15-library' : 'v15-library drawer-collapsed'} data-page="resource-library">
      <section className="v15-library-health-strip" aria-label="资源库健康指标">
        {statusRail.map((item, index) => {
          const Icon = healthIcons[index] ?? Archive
          return (
            <div className={`v15-library-health-card ${item.tone}`} key={item.label}>
              <Icon size={18} />
              <span>{item.label}</span>
              <strong>{item.value}</strong>
              <small>{item.detail}</small>
            </div>
          )
        })}
      </section>

      <section className="v15-library-ledger-panel" aria-label="资源归档账本">
        <div className="v15-library-toolbar">
          <label className="v15-library-search">
            <Search size={15} />
            <input
              aria-label="搜索归档资源"
              placeholder="搜索标题、来源、哈希、本地路径..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <select className="v15-library-filter-select" aria-label="按类型筛选归档资源" value={referenceFilters.resourceType} onChange={(event) => setReferenceFilters((current) => ({ ...current, resourceType: event.target.value }))}>
            <option value="all">类型：全部</option>
            {typeOptions.map((type) => <option key={type} value={type}>类型：{resourceTypeLabel(type)}</option>)}
          </select>
          <select className="v15-library-filter-select" aria-label="按来源筛选归档资源" value={referenceFilters.source} onChange={(event) => setReferenceFilters((current) => ({ ...current, source: event.target.value }))}>
            <option value="all">来源：全部</option>
            {sourceOptions.map((source) => <option key={source} value={source}>来源：{compactSourceLabel(source)}</option>)}
          </select>
          <select className="v15-library-filter-select" aria-label="按风险筛选归档资源" value={referenceFilters.risk} onChange={(event) => setReferenceFilters((current) => ({ ...current, risk: event.target.value as ResourceReferenceFilters['risk'] }))}>
            <option value="all">风险：全部</option>
            <option value="safe">风险：低</option>
            <option value="warning">风险：中</option>
            <option value="blocker">风险：阻断</option>
          </select>
          <select className="v15-library-filter-select" aria-label="按导出状态筛选归档资源" value={referenceFilters.exportStatus} onChange={(event) => setReferenceFilters((current) => ({ ...current, exportStatus: event.target.value as ResourceReferenceFilters['exportStatus'] }))}>
            <option value="all">导出：全部</option>
            <option value="ready">导出：就绪</option>
            <option value="pending">导出：待处理</option>
          </select>
          <button type="button" className="v15-library-tool-button" disabled={!selected} title={selected ? '打开当前资源的 Manifest 交接' : '请先选择资源'} onClick={() => selected && onOpenHandoff({
            task: selected.task_id ?? workItemContext.task,
            resource: selected.resource_id,
          })}>
            <Download size={15} />交接导出
          </button>
          <button type="button" className="v15-library-tool-button" onClick={() => {
            if (!selected) {
              setLibraryActionStatus('请先选择资源，再补充元数据。')
              return
            }
            setMetadataEditorOpen(true)
            openInspector()
            setLibraryActionStatus('已展开选中资源的元数据编辑器。')
          }}>
            <SlidersHorizontal size={15} />补元数据
          </button>
          <button type="button" className="v15-library-icon-button" aria-label="更多资源操作" title="批量移动和删除尚不可用" disabled>
            <MoreHorizontal size={16} />
          </button>
        </div>

        <div className="v15-library-ledger" role="table" aria-label="资源库 ledger">
          <div className="v15-library-head" role="row">
            <span />
            <span>标题</span>
            <span>类型</span>
            <span>来源</span>
            <span>本地路径</span>
            <span>哈希</span>
            <span>去重</span>
            <span>风险</span>
            <span>导出</span>
          </div>
          <div className="v15-library-body">
            {filteredResources.map((resource) => {
              const isSelected = selected?.resource_id === resource.resource_id
              const SourceIcon = sourceIcon(resource)
              return (
                <button
                  type="button"
                  className={isSelected ? 'v15-library-row selected' : 'v15-library-row'}
                  aria-pressed={isSelected}
                  key={resource.resource_id}
                  onClick={() => selectResource(resource.resource_id)}
                >
                  <span className="v15-library-check">{isSelected ? <CheckCircle2 size={15} /> : <i />}</span>
                  <strong>{resource.title}</strong>
                  <span>{resourceTypeLabel(resource.resource_type)}</span>
                  <span className="v15-library-source"><SourceIcon size={14} />{compactSourceLabel(resource.source_name)}</span>
                  <span>{compactPath(resource.local_path)}</span>
                  <span className="mono">{shortHash(resource.sha256)}</span>
                  <V15Tag tone={dedupeTone(resource)}>{dedupeLabel(resource)}</V15Tag>
                  <V15Tag tone={riskTone(resource.risk_level)}>{riskLabel(resource.risk_level)}</V15Tag>
                  <V15Tag tone={resource.exported ? 'success' : 'info'}>{resource.exported ? '就绪' : '待导出'}</V15Tag>
                </button>
              )
            })}
            {!filteredResources.length ? (
              <div className="v15-library-empty">
                <FolderArchive size={30} />
                <strong>当前筛选没有归档资源</strong>
                <span>清空搜索或切换筛选条件后继续审查资源库。</span>
              </div>
            ) : null}
          </div>
        </div>

        <div className="v15-library-ledger-foot">
          <span>共 {dashboard.resources.length.toLocaleString('zh-CN')} 条</span>
          <span>可导出 {exportableCount}</span>
          <span>待导出 {pendingExport}</span>
          <span>20 条 / 页</span>
        </div>
      </section>

      {drawerVisible ? <aside id="v15-library-inspector" className="v15-library-inspector" aria-label="资源检查舱" onKeyDown={handleDrawerKeyDown}>
        {selected ? (
          <>
            <div className="v15-library-drawer-head">
              <button ref={closeButtonRef} type="button" data-v15-drawer-close="library" aria-label="关闭资源检查舱" title="关闭资源检查舱" onClick={closeInspector}>
                <X size={17} />
              </button>
              <span>资源检查舱</span>
              <h2>{selected.title}</h2>
              <div>
                <V15Tag tone={selected.risk_level === 'safe' ? 'success' : 'warning'}>{selected.risk_level === 'safe' ? '可归档' : '需复核'}</V15Tag>
                <V15Tag tone={selected.exported ? 'success' : 'info'}>{selected.exported ? '已交接' : '未交接'}</V15Tag>
                <V15Tag tone={readinessTone}>{readinessLabel}</V15Tag>
                <V15Tag tone={dedupeTone(selected)}>{dedupeLabel(selected)}</V15Tag>
              </div>
            </div>

            <div className="v15-library-summary-grid" aria-label="选中资源摘要">
              <span><strong>{resourceTypeLabel(selected.resource_type)}</strong>资源类型</span>
              <span><strong>{riskLabel(selected.risk_level)}</strong>风险等级</span>
              <span><strong>{(selected.dedupe.similarity * 100).toFixed(1)}%</strong>去重相似度</span>
              <span><strong>{formatClock(selected.acquired_at)}</strong>最近入库</span>
            </div>

            <div className="v15-library-detail-list">
              <V15InspectorLine icon={Archive} label="归档证据" value={readinessLabel} />
              <V15InspectorLine icon={FileJson} label="Manifest 校验" value={manifestValidation ? manifestValidationLabel(manifestValidation.status) : '未生成服务器预览'} />
              <div className="v15-library-readiness-actions" aria-live="polite">
                <span>{readinessDetail}</span>
                <div>
                  {canVerifyArchive ? (
                    <button
                      type="button"
                      disabled={readinessBusy}
                      onClick={() => void handleArchiveVerify()}
                    >
                      <ShieldCheck size={14} />{readinessState.status === 'verifying' ? '校验中' : '校验归档'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={readinessBusy || !selectedResourceId}
                    onClick={() => selectedResourceId && void refreshResourceReadiness(selectedResourceId)}
                  >
                    <RotateCcw size={14} />{readinessState.status === 'loading' ? '读取中' : '刷新证据'}
                  </button>
                </div>
              </div>
              <V15InspectorLine icon={FileText} label="类型" value={resourceTypeLabel(selected.resource_type)} />
              <V15InspectorLine icon={Link2} label="来源链路" value={`${selected.source_name} / ${sourceHostLabel(selected.source_url)}`} />
              <V15InspectorLine icon={FolderArchive} label="本地路径" value={selected.local_path} />
              <V15InspectorLine icon={Hash} label="sha256" value={shortHash(selected.sha256, 18)} />
              <V15InspectorLine icon={Clock3} label="入库时间" value={formatDateTime(selected.acquired_at)} />
              <V15InspectorLine icon={FileJson} label="审计引用" value={selected.audit_ref} />
              <V15InspectorLine icon={ShieldCheck} label="安全扫描" value={selected.risk_level === 'safe' ? '通过，未发现阻断项' : '需要人工复核来源与授权说明'} />
              <V15InspectorLine icon={Layers3} label="去重依据" value={`${dedupeLabel(selected)}，相似度 ${(selected.dedupe.similarity * 100).toFixed(1)}%`} />
              <V15InspectorLine icon={ShieldAlert} label="授权说明" value={selected.authorization_note} />
            </div>

            <div className="v15-library-provenance">
              <div className="v15-library-section-head">
                <span>证据链</span>
                <strong>{selected.provenance.length} 个节点</strong>
              </div>
              {selected.provenance.slice(0, 4).map((node) => (
                <div className="v15-library-proof" key={`${node.label}-${node.timestamp}`}>
                  <i />
                  <span>{formatClock(node.timestamp)}</span>
                  <strong>{node.label}</strong>
                  <em>{node.detail}</em>
                </div>
              ))}
            </div>

            <div className="v15-library-export-box">
              <div>
                <span>Manifest 预览</span>
                <strong className={readinessTone}>{manifestValidation ? manifestValidationLabel(manifestValidation.status) : readinessLabel}</strong>
              </div>
              <button type="button" disabled={!manifestSnippet || readinessBusy} onClick={() => {
                setManifestPreviewOpen(true)
                setLibraryActionStatus('已打开服务器生成的选中资源 Manifest 预览。')
              }}>
                <FileJson size={16} />{manifestSnippet ? '查看预览' : '暂无预览'}
              </button>
            </div>
          </>
        ) : (
          <div className="v15-library-drawer-empty">
            <Database size={34} />
            <strong>等待资源入库</strong>
            <span>归档完成后，这里会显示风险、来源链、去重依据和 Manifest 状态。</span>
          </div>
        )}
      </aside> : (
        <button ref={openerRef} type="button" className="v15-library-open-drawer" data-v15-drawer-open="library" aria-controls="v15-library-inspector" onClick={openInspector}>
          <Database size={16} />资源详情
        </button>
      )}

      <section className="v15-library-workbench" aria-label="资源库连续工作台">
        <div className="v15-library-work-card duplicate">
          <div className="v15-library-section-head">
            <span>去重分组（疑似重复）</span>
            <strong>{activeDedupeGroup?.members.length ?? 0}</strong>
          </div>
          <div className="v15-library-duplicate-list">
            {activeDedupeGroup ? (
              <>
                <div className="v15-dedupe-summary">
                  <span>{activeDedupeGroup.evidence_summary}</span>
                  <em>{activeDedupeGroup.similarity_source} · {activeDedupeGroup.members.length} 项资源</em>
                  <strong>{activeDedupeGroup.review_status === 'resolved' ? `已保留：${activeDedupeGroup.selected_keeper_id ?? '已记录'}` : '等待人工确认'}</strong>
                </div>
                {duplicateGroup.map((resource) => (
                  <div className="v15-dedupe-member" key={resource.resource_id}>
                    <button
                      type="button"
                      className={selected?.resource_id === resource.resource_id ? 'v15-duplicate-select active' : 'v15-duplicate-select'}
                      aria-label={`Select resource ${resource.resource_id}`}
                      aria-pressed={selected?.resource_id === resource.resource_id}
                      onClick={() => selectResource(resource.resource_id)}
                    >
                      <span>{resource.title}</span>
                      <em>{resource.source_name}</em>
                      <strong>{shortHash(resource.sha256, 8)}</strong>
                    </button>
                    {activeDedupeGroup.review_status === 'pending' ? (
                      <button
                        type="button"
                        className="v15-keeper-action"
                        aria-label={`Keep resource ${resource.resource_id}`}
                        disabled={keeperState.status === 'saving'}
                        onClick={() => void handleKeeperSelection(resource.resource_id)}
                      >
                        {keeperState.status === 'saving' && keeperState.resourceId === resource.resource_id ? '保存中' : '保留'}
                      </button>
                    ) : null}
                  </div>
                ))}
                <p className="v15-dedupe-feedback" aria-live="polite">
                  {keeperState.groupId === activeDedupeGroup.group_id && keeperState.status === 'saving' ? '正在保存保留项...' : ''}
                  {keeperState.groupId === activeDedupeGroup.group_id && keeperState.status === 'saved' ? '保留项已保存。' : ''}
                  {keeperState.groupId === activeDedupeGroup.group_id && keeperState.status === 'refresh-error' ? '已保存，刷新状态失败，请重新加载资源库。' : ''}
                  {keeperState.groupId === activeDedupeGroup.group_id && keeperState.status === 'error' ? '保存保留项失败，请重试。' : ''}
                </p>
              </>
            ) : null}
            {!duplicateGroup.length ? <p>当前资源未命中重复组，保留为唯一归档。</p> : null}
          </div>
        </div>

        <div className="v15-library-work-card metadata">
          <div className="v15-library-section-head">
            <span>元数据版本（选中资源）</span>
            <strong>{selected ? `v${selected.metadata_version}` : '空'}</strong>
            <button
              type="button"
              aria-label="编辑选中资源元数据"
              title="编辑元数据"
              disabled={!selected}
              onClick={() => setMetadataEditorOpen(true)}
            >
              <SlidersHorizontal size={14} />
            </button>
          </div>
          <div className={metadataEditorMode(selectedResourceId, metadataEditorOpen) === 'editor' ? 'v15-library-metadata-workspace editor-open' : 'v15-library-metadata-workspace'}>
            <div className="v15-library-metadata-grid" aria-label="资源元数据预览">
              {metadataRows.map((row) => (
                <div key={row.label}>
                  <span>{row.label}</span>
                  <strong>{row.value}</strong>
                </div>
              ))}
            </div>
            {selected && metadataEditorMode(selectedResourceId, metadataEditorOpen) === 'editor' ? <section className="v15-library-metadata-history" aria-label="元数据版本历史">
              <textarea
                ref={metadataEditorRef}
                aria-label="资源元数据 JSON"
                value={metadataDraft}
                onChange={(event) => setMetadataDraft(event.target.value)}
                spellCheck={false}
              />
              <div className="v15-library-metadata-actions">
                <button
                  type="button"
                  disabled={metadataState.status === 'saving' || metadataState.status === 'restoring'}
                  onClick={() => void handleMetadataSave()}
                >
                  <Save size={14} />{metadataState.status === 'saving' ? '保存中' : '保存新版本'}
                </button>
                <span aria-live="polite">
                  {metadataState.resourceId === selected.resource_id ? metadataState.message : ''}
                </span>
              </div>
              <div className="v15-library-metadata-revisions">
                {visibleMetadataRevisions(metadataHistory).map((revision) => (
                  <div key={revision.revision_id}>
                    <span>v{revision.version}</span>
                    <em>{metadataOperationLabel(revision.operation)} · {formatClock(revision.created_at)}</em>
                    <button
                      type="button"
                      disabled={
                        revision.version === selected.metadata_version
                        || metadataState.status === 'saving'
                        || metadataState.status === 'restoring'
                      }
                      onClick={() => void handleMetadataRestore(revision)}
                    >
                      <RotateCcw size={13} />恢复
                    </button>
                  </div>
                ))}
                {metadataState.status === 'loading' ? <span>正在读取版本历史...</span> : null}
                {!metadataHistory.length && metadataState.status !== 'loading' ? <span>暂未取得版本历史。</span> : null}
              </div>
            </section> : null}
          </div>
        </div>

        <div className={manifestPreviewOpen ? 'v15-library-work-card manifest preview-open' : 'v15-library-work-card manifest'}>
          <div className="v15-library-section-head">
            <span>Manifest 片段（预览）</span>
            <button type="button" disabled={!manifestSnippet} onClick={() => void copyManifestSnippet()}><Copy size={14} />复制片段</button>
          </div>
          <pre>{manifestSnippet
            ? JSON.stringify(manifestSnippet, null, 2)
            : readinessBusy
              ? '正在读取服务器 Manifest 预览...'
              : `${readinessDetail}\n\n服务器尚未生成可用的选中资源 Manifest 预览。`}</pre>
          {libraryActionStatus ? <small className="v15-library-action-status" role="status" aria-live="polite">{libraryActionStatus}</small> : null}
        </div>
      </section>
    </div>
  )
}

function V15Tag({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return <span className={`v15-tag ${tone}`}>{children}</span>
}

function V15InspectorLine({ icon: Icon, label, value }: { icon: IconType; label: string; value: string }) {
  return (
    <div className="v15-library-detail-line">
      <Icon size={15} />
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function buildMetadataRows(resource: Resource) {
  const rows = [
    { label: '语言', value: metadataValue(resource.metadata.language) },
    { label: '主题', value: metadataValue(resource.metadata.topic) },
    { label: '规模', value: metadataValue(resource.metadata.pages ?? resource.metadata.files ?? resource.metadata.items) },
    { label: '入库时间', value: formatDateTime(resource.acquired_at) },
    { label: '来源可信度', value: resource.risk_level === 'safe' ? '低风险，可导出' : '需人工复核' },
    { label: '审计引用', value: resource.audit_ref },
  ]
  return rows.filter((row) => row.value !== '未知')
}

function sourceIcon(resource: Resource): IconType {
  const source = `${resource.source_name} ${resource.source_url}`.toLowerCase()
  if (source.includes('github')) return Code2
  if (source.includes('http')) return Globe2
  return Database
}

function riskTone(level: RiskLevel): StatusTone {
  if (level === 'safe') return 'success'
  if (level === 'info') return 'info'
  if (level === 'blocker') return 'danger'
  return 'warning'
}

function manifestValidationLabel(status: 'valid' | 'warning' | 'blocked') {
  if (status === 'valid') return '校验通过，未写出文件'
  if (status === 'blocked') return '校验阻断，不能交接'
  return '存在警告，需复核'
}

function riskLabel(level: RiskLevel) {
  if (level === 'safe') return '低'
  if (level === 'warning') return '中'
  if (level === 'blocker') return '阻断'
  return '信息'
}

function dedupeTone(resource: Resource): StatusTone {
  if (resource.dedupe.action === 'duplicate') return 'danger'
  if (resource.dedupe.action === 'review' || resource.dedupe.similarity >= 0.82) return 'warning'
  return 'success'
}

function dedupeLabel(resource: Resource) {
  if (resource.dedupe.action === 'duplicate') return '重复'
  if (resource.dedupe.action === 'review' || resource.dedupe.similarity >= 0.82) return '疑似重复'
  return '唯一'
}

function resourceTypeLabel(type: Resource['resource_type']) {
  if (type === 'pdf') return '文档集'
  if (type === 'web') return '网页集'
  if (type === 'repo') return '代码仓库'
  if (type === 'note') return '笔记'
  if (type === 'book') return '书籍'
  if (type === 'video') return '视频'
  return type.toUpperCase()
}

function compactSourceLabel(sourceName: string) {
  return sourceName
    .replace('清华大学出版社', '清华出版')
    .replace('Public course notes', 'Course notes')
    .replace('University Open Video', 'Open Video')
    .replace('Open Library Metadata', 'Open Library')
    .slice(0, 16)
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

function sourceHostLabel(value: string) {
  try {
    return new URL(value).hostname.replace(/^www\./, '')
  } catch {
    return '本地来源'
  }
}

function metadataValue(value: unknown) {
  if (value === null || value === undefined || value === '') return '未知'
  if (typeof value === 'number') return value.toLocaleString('zh-CN')
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

function metadataOperationLabel(operation: ResourceMetadataRevision['operation']) {
  if (operation === 'seed') return '初始快照'
  if (operation === 'restore') return '恢复快照'
  return '已更新'
}

function formatClock(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '刚刚'
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function formatDateTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '未知'
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}
