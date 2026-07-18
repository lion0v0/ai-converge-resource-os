import { lazy, Suspense } from 'react'
import { rootSurfaceForPath } from './lib/rootSurface'

const EntryPage = lazy(() => import('./entry/EntryPage'))
const WorkbenchRoot = lazy(() => import('./WorkbenchRoot'))

export default function Root() {
  const RootSurface = rootSurfaceForPath(window.location.pathname) === 'entry' ? EntryPage : WorkbenchRoot
  return <Suspense fallback={null}><RootSurface /></Suspense>
}
