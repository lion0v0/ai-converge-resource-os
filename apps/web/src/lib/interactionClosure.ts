import type { Run } from './schemas'

export function accountUnavailableMessage(action: 'filter' | 'history' | 'export'): string {
  if (action === 'filter') return '筛选需要账号元数据查询 API；当前显示全部已加载记录。'
  if (action === 'history') return '变更历史查询 API 尚未接入；当前仅展示最新账号提示。'
  return '审计日志导出 API 尚未接入；当前页面不生成虚假导出文件。'
}

export function cancellableRunAction(run: Pick<Run, 'status'>): { label: string } | null {
  if (run.status === 'queued') return { label: '取消待执行' }
  if (run.status === 'waiting_human') return { label: '取消等待' }
  return null
}
