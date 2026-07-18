import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { mockDashboard } from './lib/mockData'
import type { Dashboard, SearchAvailability, SearchConnectorDescriptor } from './lib/schemas'
import { V15SettingsPage } from './V15SettingsPage'

function searxngConnector(availability: SearchAvailability): SearchConnectorDescriptor {
  return {
    source_id: 'searxng_public',
    display_name: '通用网页',
    target_platform: 'web',
    connector_kind: 'web_index',
    availability,
    boundary: '只发现公开网页元数据；登录或受限内容不自动获取。',
  }
}

function dashboardWithConnectors(
  connectors: SearchConnectorDescriptor[],
  generalWebConfigured: boolean,
): Dashboard {
  return {
    ...mockDashboard,
    discovery_scope: {
      ...mockDashboard.discovery_scope,
      general_web_configured: generalWebConfigured,
      connectors,
    },
  }
}

function connectorSection(markup: string) {
  const labelIndex = markup.indexOf('aria-label="发现连接器"')
  expect(labelIndex).toBeGreaterThan(-1)
  const start = markup.lastIndexOf('<section', labelIndex)
  const end = markup.indexOf('</section>', labelIndex)
  return markup.slice(start, end + '</section>'.length)
}

describe('V15 Settings connector ownership', () => {
  it('renders the safety boundary in concise Chinese', () => {
    const markup = renderToStaticMarkup(<V15SettingsPage dashboard={mockDashboard} />)

    expect(markup).toContain('仅处理公开或已授权资源')
    expect(markup).toContain('不保存密码、Token、Cookie、2FA 或长期会话')
    expect(markup).toContain('人工接力只记录脱敏事件')
    expect(markup).not.toContain('public/authorized resources only')
    expect(markup).not.toContain('redacted event')
  })

  it('does not infer a SearXNG connection when the descriptor is absent or unconfigured', () => {
    const absentMarkup = connectorSection(renderToStaticMarkup(
      <V15SettingsPage dashboard={dashboardWithConnectors([], true)} />,
    ))
    const unconfiguredMarkup = connectorSection(renderToStaticMarkup(
      <V15SettingsPage dashboard={dashboardWithConnectors([searxngConnector('unconfigured')], true)} />,
    ))

    expect(absentMarkup).toContain('连接器未报告')
    expect(absentMarkup).not.toContain('已连接')
    expect(unconfiguredMarkup).toContain('未配置')
    expect(unconfiguredMarkup).not.toContain('已连接')
  })

  it('shows configured SearXNG as environment-owned from its real descriptor', () => {
    const markup = connectorSection(renderToStaticMarkup(
      <V15SettingsPage dashboard={dashboardWithConnectors([searxngConnector('ready')], false)} />,
    ))

    expect(markup).toContain('SearXNG')
    expect(markup).toContain('由运行环境配置并持有')
    expect(markup).toContain('已连接')
    expect(markup).toContain('href="/sources"')
    expect(markup).toContain('在资源地图查看所有权与详情')
  })

  it('keeps SearXNG configuration read-only with no secret or endpoint controls', () => {
    const markup = connectorSection(renderToStaticMarkup(
      <V15SettingsPage dashboard={dashboardWithConnectors([searxngConnector('ready')], false)} />,
    ))

    expect(markup).not.toMatch(/<(?:input|textarea|select)\b/i)
    expect(markup).not.toMatch(/type="(?:password|file)"/i)
    expect(markup).not.toMatch(/name="[^"]*(?:url|api.?key|token|cookie|password|extraction|captcha|credential)[^"]*"/i)
  })

  it('renders legacy dashboards without connectors as capability unavailable', () => {
    const legacyDashboard: Dashboard = {
      ...mockDashboard,
      discovery_scope: {
        adapters: mockDashboard.discovery_scope.adapters,
        general_web_configured: mockDashboard.discovery_scope.general_web_configured,
      },
    }
    const markup = renderToStaticMarkup(<V15SettingsPage dashboard={legacyDashboard} />)

    expect(markup).toContain('系统设置矩阵')
    expect(markup).toContain('连接器能力数据不可用')
    expect(connectorSection(markup)).not.toContain('已连接')
  })
})
