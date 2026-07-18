import { describe, expect, it } from 'vitest'
import * as viteConfig from './vite.config'

type ViteConfigExports = {
  resolveApiProxyTarget?: (environment: Record<string, string | undefined>) => string
}

const config = viteConfig as ViteConfigExports

describe('Vite API proxy target', () => {
  it('exposes a deterministic proxy target resolver', () => {
    expect(config.resolveApiProxyTarget).toBeTypeOf('function')
  })

  it('defaults to the active local API on port 8002', () => {
    expect(config.resolveApiProxyTarget).toBeTypeOf('function')
    if (!config.resolveApiProxyTarget) return

    expect(config.resolveApiProxyTarget({})).toBe('http://127.0.0.1:8002')
  })

  it('keeps explicit target and port overrides', () => {
    expect(config.resolveApiProxyTarget).toBeTypeOf('function')
    if (!config.resolveApiProxyTarget) return

    expect(config.resolveApiProxyTarget({ VITE_API_PROXY_TARGET: 'http://127.0.0.1:9100' }))
      .toBe('http://127.0.0.1:9100')
    expect(config.resolveApiProxyTarget({ API_PORT: '8123' })).toBe('http://127.0.0.1:8123')
  })
})
