import { describe, expect, it } from 'vitest'
import { mockDashboard } from './mockData'
import { navBadgeForRoute } from './navigation'
import type { Dashboard } from './schemas'

function cloneDashboard(): Dashboard {
  return structuredClone(mockDashboard)
}

describe('navigation badges', () => {
  it('uses live dashboard state for action-oriented route badges', () => {
    const dashboard = cloneDashboard()
    dashboard.candidates[0].decision = 'confirmed'
    dashboard.candidates.push({
      ...dashboard.candidates[0],
      candidate_id: 'cand_generated_nav_test',
      decision: 'pending',
    })
    dashboard.tasks.push({
      ...dashboard.tasks[0],
      task_id: 'task_waiting_nav_test',
      status: 'waiting_human',
    })

    const pendingCandidates = dashboard.candidates.filter((candidate) => candidate.decision === 'pending').length
    const waitingTasks = dashboard.tasks.filter((task) => task.status === 'waiting_human').length
    const pendingExports = dashboard.resources.filter((resource) => !resource.exported).length
    const pendingAuditEvents = dashboard.audit_events.filter((event) => event.result !== 'ok').length

    expect(navBadgeForRoute('candidates', dashboard)).toBe(String(pendingCandidates))
    expect(navBadgeForRoute('execution', dashboard)).toBe(String(waitingTasks))
    expect(navBadgeForRoute('library', dashboard)).toBe(String(pendingExports))
    expect(navBadgeForRoute('handoff', dashboard)).toBe(String(pendingExports))
    expect(navBadgeForRoute('audit', dashboard)).toBe(String(pendingAuditEvents))
  })

  it('hides zero-count badges', () => {
    const dashboard = cloneDashboard()
    dashboard.candidates = dashboard.candidates.map((candidate) => ({ ...candidate, decision: 'confirmed' }))
    dashboard.tasks = dashboard.tasks.map((task) => ({ ...task, status: 'searching' }))
    dashboard.resources = dashboard.resources.map((resource) => ({ ...resource, exported: true }))
    dashboard.audit_events = dashboard.audit_events.map((event) => ({ ...event, result: 'ok' }))

    expect(navBadgeForRoute('candidates', dashboard)).toBeUndefined()
    expect(navBadgeForRoute('execution', dashboard)).toBeUndefined()
    expect(navBadgeForRoute('library', dashboard)).toBeUndefined()
    expect(navBadgeForRoute('handoff', dashboard)).toBeUndefined()
    expect(navBadgeForRoute('audit', dashboard)).toBeUndefined()
  })
})
