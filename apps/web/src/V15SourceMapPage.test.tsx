import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { mockDashboard } from './lib/mockData'
import type { Dashboard, SearchConnectorDescriptor } from './lib/schemas'
import * as sourceMapModule from './V15SourceMapPage'

type SourceConnectorLibraryProps = {
  connectors?: SearchConnectorDescriptor[]
}

const SourceConnectorLibrary = (sourceMapModule as typeof sourceMapModule & {
  V15SourceConnectorLibrary?: (props: SourceConnectorLibraryProps) => ReactNode
}).V15SourceConnectorLibrary

function connector(overrides: Partial<SearchConnectorDescriptor>): SearchConnectorDescriptor {
  return {
    source_id: 'wechat_web_index',
    display_name: '微信公众号公开索引',
    target_platform: 'wechat',
    connector_kind: 'web_index',
    availability: 'unconfigured',
    boundary: '公开索引发现文章线索；公众号内搜索走人工接力。',
    ...overrides,
  }
}

describe('V15 Source Map connector library', () => {
  it('lists WeChat web-index and manual-relay descriptors with honest boundaries', () => {
    expect(SourceConnectorLibrary).toBeTypeOf('function')
    if (!SourceConnectorLibrary) return

    const markup = renderToStaticMarkup(
      <SourceConnectorLibrary
        connectors={[
          connector({}),
          connector({
            source_id: 'wechat_manual_relay',
            display_name: '微信公众号人工接力',
            connector_kind: 'manual_relay',
            availability: 'ready',
            boundary: '公开索引不可用时由用户接力。',
          }),
        ]}
      />,
    )

    expect(markup).toContain('微信公众号公开索引')
    expect(markup).toContain('微信公众号人工接力')
    expect(markup).toContain('微信公众号')
    expect(markup).toContain('网页索引')
    expect(markup).toContain('未配置')
    expect(markup).toContain('人工接力')
    expect(markup).toContain('登录、验证码、2FA 与账号访问由用户控制')
    expect(markup).toContain('公众号/平台内搜索由用户完成')
    expect(markup.match(/data-connector-source=/g)).toHaveLength(2)
  })

  it('keeps connector capability read-only and does not expose secret configuration controls', () => {
    expect(SourceConnectorLibrary).toBeTypeOf('function')
    if (!SourceConnectorLibrary) return

    const markup = renderToStaticMarkup(
      <SourceConnectorLibrary
        connectors={[
          connector({
            source_id: 'wechat_manual_relay',
            display_name: '微信公众号人工接力',
            connector_kind: 'manual_relay',
            availability: 'ready',
          }),
        ]}
      />,
    )

    expect(markup).not.toMatch(/<(?:input|textarea|select)\b/i)
    expect(markup).not.toMatch(/type="(?:password|file)"/i)
  })

  it('renders legacy dashboards without connectors and preserves persisted adapters', () => {
    expect(SourceConnectorLibrary).toBeTypeOf('function')
    if (!SourceConnectorLibrary) return

    const legacyDashboard: Dashboard = {
      ...mockDashboard,
      discovery_scope: {
        adapters: mockDashboard.discovery_scope.adapters,
        general_web_configured: mockDashboard.discovery_scope.general_web_configured,
      },
    }
    const pageMarkup = renderToStaticMarkup(<sourceMapModule.V15SourceMapPage dashboard={legacyDashboard} />)
    const libraryMarkup = renderToStaticMarkup(<SourceConnectorLibrary connectors={undefined} />)

    expect(pageMarkup).toContain('通用网页')
    expect(pageMarkup).toContain('GitHub')
    expect(libraryMarkup).toContain('连接器能力数据不可用')
    expect(libraryMarkup).not.toContain('健康')
  })
})
