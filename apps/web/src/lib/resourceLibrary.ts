import type {
  DedupeGroupDetail,
  ManifestExport,
  Resource,
  ResourceMetadataRevision,
  ResourceReadinessPreview,
} from './schemas'

export type V15ResourceTone = 'success' | 'warning' | 'danger' | 'info'
export type V15ResourceStatusItem = {
  label: string
  value: string
  tone: V15ResourceTone
  detail: string
}

export function dedupeReviewForResource(
  groups: DedupeGroupDetail[],
  resourceId: string | undefined,
): DedupeGroupDetail | undefined {
  if (!resourceId) return undefined
  return groups.find((group) => group.members.some((member) => member.resource_id === resourceId))
}

export function requiresDedupeReview(resource: Resource): boolean {
  return resource.dedupe.action === 'review'
}

export function visibleMetadataRevisions(
  revisions: ResourceMetadataRevision[],
): ResourceMetadataRevision[] {
  return [...revisions].reverse()
}

export function v15ResourceStatusRail(resources: Resource[]): V15ResourceStatusItem[] {
  const metadataMissing = resources.filter((resource) => Object.keys(resource.metadata ?? {}).length === 0).length
  const suspectedDuplicate = resources.filter(requiresDedupeReview).length
  const hashAnomaly = resources.filter((resource) => !/^[a-f0-9]{64}$/i.test(resource.sha256)).length
  const exportable = resources.filter((resource) => (
    resource.risk_level === 'safe'
    && resource.dedupe.action === 'keep'
    && /^[a-f0-9]{64}$/i.test(resource.sha256)
  )).length
  const manifestReady = resources.filter((resource) => resource.exported && resource.risk_level === 'safe').length

  return [
    { label: '已归档', value: String(resources.length), tone: 'success', detail: '本地归档资源' },
    { label: '待补元数据', value: String(metadataMissing), tone: metadataMissing ? 'warning' : 'success', detail: '需要补全标签或来源字段' },
    { label: '疑似重复', value: String(suspectedDuplicate), tone: suspectedDuplicate ? 'warning' : 'success', detail: '需要合并或保留判断' },
    { label: '可导出', value: String(exportable), tone: 'success', detail: '通过风险与哈希预检' },
    { label: 'Manifest 就绪', value: String(manifestReady), tone: 'success', detail: '已进入交接清单' },
    { label: '哈希异常', value: String(hashAnomaly), tone: hashAnomaly ? 'danger' : 'success', detail: 'sha256 长度或格式异常' },
  ]
}

export function manifestResourceFromReadiness(
  preview: ResourceReadinessPreview | null | undefined,
): ManifestExport['resources'][number] | null {
  return preview?.manifest_preview?.manifest.resources[0] ?? null
}

export function resourceReadinessTone(
  preview: ResourceReadinessPreview | null | undefined,
): V15ResourceTone {
  if (!preview) return 'info'
  if (preview.status === 'valid') return 'success'
  if (preview.status === 'blocked') return 'danger'
  return 'warning'
}

export function resourceReadinessLabel(
  preview: ResourceReadinessPreview | null | undefined,
): string {
  if (!preview) return '正在读取'
  if (preview.status === 'valid') return '已校验'
  if (preview.status === 'blocked') return '校验阻断'
  if (preview.archive_scope === 'record_only') return '记录待复核'
  if (preview.archive_scope === 'ambiguous') return '归档待选择'
  if (preview.status === 'unavailable') return '缺少归档记录'
  return '需要复核'
}

export function resourceReadinessDetail(
  preview: ResourceReadinessPreview | null | undefined,
): string {
  if (!preview) return '正在从本地 API 读取归档与 Manifest 证据。'
  const firstIssue = preview.issues[0]
  if (!firstIssue) {
    return preview.status === 'valid'
      ? '归档校验和 Manifest 预览均由服务器提供。'
      : '服务器未返回可确认的归档就绪证据。'
  }

  const knownCopy: Record<string, string> = {
    archive_record_missing: '未找到归档记录，请先完成受控归档或人工接力导入。',
    archive_record_ambiguous: '发现多条归档记录，需先人工确认要校验的归档。',
    archive_scope_record_only: '当前只有记录性归档证据，不能在此声明文件已校验。',
    archive_not_verified: '归档尚未执行文件校验，可在受管归档范围内发起校验。',
    archive_health_blocked: '最近一次归档校验被阻断，请检查文件完整性后再试。',
    archive_health_warning: '最近一次归档校验需要人工复核。',
  }
  if (knownCopy[firstIssue.code]) return knownCopy[firstIssue.code]
  if (firstIssue.code.startsWith('manifest_')) {
    return firstIssue.severity === 'blocked'
      ? 'Manifest 校验未通过，请先处理资源问题。'
      : 'Manifest 校验返回警告，需要复核后再交接。'
  }
  return firstIssue.severity === 'blocked'
    ? '服务器阻断了当前归档就绪度，请处理后重新校验。'
    : '服务器要求人工复核当前归档证据。'
}
