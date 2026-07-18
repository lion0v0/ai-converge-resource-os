import type { RouteKey } from './schemas'

export const routePaths: Record<RouteKey, string> = {
  home: '/app',
  candidates: '/candidates',
  sources: '/sources',
  execution: '/execution',
  library: '/library',
  handoff: '/handoff',
  audit: '/audit',
  accounts: '/accounts',
  settings: '/settings',
}

export function pathToRoute(pathname: string): RouteKey {
  const normalized = pathname.replace(/\/+$/, '') || '/'
  const match = Object.entries(routePaths).find(([, path]) => path === normalized)
  return match ? (match[0] as RouteKey) : 'home'
}

export function routeToPath(route: RouteKey): string {
  return routePaths[route]
}
