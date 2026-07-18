import type { Dashboard, RouteKey } from './schemas'

export function navBadgeForRoute(route: RouteKey, dashboard: Dashboard): string | undefined {
  if (route === 'candidates') {
    return countBadge(dashboard.candidates.filter((candidate) => candidate.decision === 'pending').length)
  }
  if (route === 'execution') {
    return countBadge(dashboard.tasks.filter((task) => task.status === 'waiting_human').length)
  }
  if (route === 'library' || route === 'handoff') {
    return countBadge(dashboard.resources.filter((resource) => !resource.exported).length)
  }
  if (route === 'audit') {
    return countBadge(dashboard.audit_events.filter((event) => event.result !== 'ok').length)
  }
  return undefined
}

function countBadge(count: number): string | undefined {
  return count > 0 ? String(count) : undefined
}
