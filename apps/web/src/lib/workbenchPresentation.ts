import type { RouteKey, WorkItemView, WorkbenchSummary } from './schemas'
import type { WorkItemContext } from './workItemContext'

export function selectActiveWorkItem(
  summary: WorkbenchSummary,
  context: WorkItemContext,
): WorkItemView | null {
  const allItems = [...summary.recovery_queue, ...summary.active_queue]
  if (context.task) {
    const contextualItem = allItems.find((item) => item.task.task_id === context.task)
    if (contextualItem) return contextualItem
  }
  return summary.recovery_queue[0] ?? summary.active_queue[0] ?? null
}

export function workItemRoute(item: WorkItemView): RouteKey {
  if (item.next_action === 'review_candidates') return 'candidates'
  if (item.next_action === 'confirm_manual_relay' || item.next_action === 'import_local_file' || item.next_action === 'acquire_resource' || item.next_action === 'monitor_acquisition') return 'execution'
  if (item.next_action === 'verify_archive' || item.next_action === 'prepare_manifest') return 'library'
  if (item.next_action === 'preview_manifest' || item.next_action === 'review_manifest') return 'handoff'
  if (item.next_action === 'review_recovery') return 'audit'
  return 'home'
}

export function workItemActionLabel(action: string): string {
  const labels: Record<string, string> = {
    start_discovery: '开始发现',
    discover_candidates: '发现候选',
    review_candidates: '审查候选',
    acquire_resource: '执行获取',
    monitor_acquisition: '查看执行',
    confirm_manual_relay: '继续人工接力',
    verify_archive: '校验归档',
    prepare_manifest: '准备交接',
    preview_manifest: '预览 Manifest',
    review_manifest: '查看交接',
    review_recovery: '处理恢复',
    no_action: '查看任务',
  }
  return labels[action] ?? '查看工作项'
}

export function workItemBlockerLabel(blocker: WorkItemView['blockers'][number]): string {
  const labels: Record<string, string> = {
    MANUAL_RELAY_REQUIRED: '请在已授权页面完成手动接力后再继续。',
    LOCAL_FILE_IMPORT_REQUIRED: '接力已确认，请选择已下载的本地文件归档。',
    AUTHORIZATION_REQUIRED: '需要先确认资源访问授权。',
    SOURCE_UNREACHABLE: '来源暂时不可达，请检查后重试。',
    ARCHIVE_VERIFICATION_REQUIRED: '归档文件需要完成完整性校验。',
    MANIFEST_VALIDATION_REQUIRED: 'Manifest 需要先完成服务端校验。',
  }
  return labels[blocker.code] ?? '此工作项需要人工检查后再继续。'
}
