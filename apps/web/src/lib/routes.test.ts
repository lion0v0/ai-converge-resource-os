import { describe, expect, it } from 'vitest'
import { pathToRoute, routeToPath } from './routes'

describe('route helpers', () => {
  it('maps app paths to route keys', () => {
    expect(pathToRoute('/app')).toBe('home')
    expect(pathToRoute('/candidates')).toBe('candidates')
    expect(pathToRoute('/handoff')).toBe('handoff')
    expect(pathToRoute('/settings/')).toBe('settings')
  })

  it('falls back unknown paths to the workbench', () => {
    expect(pathToRoute('/missing')).toBe('home')
  })

  it('maps route keys back to browser paths', () => {
    expect(routeToPath('home')).toBe('/app')
    expect(routeToPath('library')).toBe('/library')
    expect(routeToPath('audit')).toBe('/audit')
  })
})
