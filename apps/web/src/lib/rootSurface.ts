export type RootSurface = 'entry' | 'workbench'

export function rootSurfaceForPath(pathname: string): RootSurface {
  const normalized = pathname.replace(/\/+$/, '') || '/'
  return normalized === '/' ? 'entry' : 'workbench'
}
