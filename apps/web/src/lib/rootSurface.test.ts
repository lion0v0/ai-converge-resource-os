import { describe, expect, it } from 'vitest'
import { rootSurfaceForPath } from './rootSurface'

describe('root surface selection', () => {
  it('reserves only the root path for the entry experience', () => {
    expect(rootSurfaceForPath('/')).toBe('entry')
    expect(rootSurfaceForPath('///')).toBe('entry')
  })

  it('keeps the workbench and operational routes inside the product surface', () => {
    expect(rootSurfaceForPath('/app')).toBe('workbench')
    expect(rootSurfaceForPath('/app/')).toBe('workbench')
    expect(rootSurfaceForPath('/candidates')).toBe('workbench')
    expect(rootSurfaceForPath('/missing')).toBe('workbench')
  })
})
