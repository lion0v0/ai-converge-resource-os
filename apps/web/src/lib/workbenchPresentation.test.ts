import { describe, expect, it } from 'vitest'
import { selectActiveWorkItem, workItemBlockerLabel, workItemRoute } from './workbenchPresentation'
import type { WorkItemView, WorkbenchSummary } from './schemas'

function item(taskId: string, nextAction: string, blockers: WorkItemView['blockers'] = []): WorkItemView {
  return {
    task: {
      task_id: taskId,
      title: taskId,
      task_type: 'keyword',
      source_url: null,
      status: blockers.length ? 'waiting_human' : 'reviewing',
      current_stage: nextAction,
      risk_level: blockers.length ? 'warning' : 'info',
      created_at: '2026-07-11T00:00:00Z',
      updated_at: '2026-07-11T00:01:00Z',
    },
    candidate_ids: [],
    run_ids: [],
    resource_ids: [],
    archive_ids: [],
    correlation_status: 'complete',
    missing_links: [],
    blockers,
    next_action: nextAction,
    last_durable_event_id: null,
  }
}

const summary: WorkbenchSummary = {
  recovery_queue: [item('task_relay', 'confirm_manual_relay', [{
    code: 'MANUAL_RELAY_REQUIRED',
    message: 'Manual relay confirmation is required.',
    severity: 'warning',
    retryable: false,
  }])],
  active_queue: [item('task_review', 'review_candidates')],
  counts: { total: 2, recovery: 1, active: 1, partial: 0 },
  server_time: '2026-07-11T00:02:00Z',
}

describe('workbench presentation', () => {
  it('uses the URL task before the recovery queue and then falls back to the next recovery item', () => {
    expect(selectActiveWorkItem(summary, { task: 'task_review' })?.task.task_id).toBe('task_review')
    expect(selectActiveWorkItem(summary, { task: 'missing_task' })?.task.task_id).toBe('task_relay')
    expect(selectActiveWorkItem(summary, {})?.task.task_id).toBe('task_relay')
  })

  it('uses product-owned blocker copy instead of raw server messages', () => {
    expect(workItemBlockerLabel({
      code: 'MANUAL_RELAY_REQUIRED',
      message: 'Manual relay confirmation is required before local import can continue.',
      severity: 'warning',
      retryable: false,
    })).toBe('请在已授权页面完成手动接力后再继续。')
    expect(workItemBlockerLabel({
      code: 'LOCAL_FILE_IMPORT_REQUIRED',
      message: 'Manual relay is confirmed; import the local file to continue.',
      severity: 'warning',
      retryable: false,
    })).toBe('接力已确认，请选择已下载的本地文件归档。')
  })

  it('routes actions to their owning V15 journey without a generic run-all action', () => {
    expect(workItemRoute(item('task_relay', 'confirm_manual_relay'))).toBe('execution')
    expect(workItemRoute(item('task_import', 'import_local_file'))).toBe('execution')
    expect(workItemRoute(item('task_review', 'review_candidates'))).toBe('candidates')
    expect(workItemRoute(item('task_export', 'preview_manifest'))).toBe('handoff')
    expect(workItemRoute(item('task_archive', 'verify_archive'))).toBe('library')
    expect(workItemRoute(item('task_idle', 'no_action'))).toBe('home')
  })
})
