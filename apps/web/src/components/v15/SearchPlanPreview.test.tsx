// @ts-expect-error -- Vitest executes in Node, while the production Web tsconfig intentionally excludes Node types.
import { readFileSync } from 'node:fs'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { SearchIntent, SearchPlanPreview as SearchPlanPreviewModel } from '../../lib/schemas'
import * as searchPlanModule from './SearchPlanPreview'

type SearchPlanPreviewProps = {
  preview: SearchPlanPreviewModel | null
  intentDraft: SearchIntent | null
  includeLocal: boolean
  planStatus: 'idle' | 'loading' | 'ready' | 'error'
  statusMessage: string
  primaryLabel: string
  primaryDisabled: boolean
  onIntentChange: (intent: SearchIntent) => void
  onIncludeLocalChange: (includeLocal: boolean) => void
  onPrimaryAction: () => void
}

const SearchPlanPreview = searchPlanModule.SearchPlanPreview as (props: SearchPlanPreviewProps) => ReactNode
const updateSearchIntentDraft = (searchPlanModule as typeof searchPlanModule & {
  updateSearchIntentDraft?: (
    intent: SearchIntent,
    edit: { field: 'account' | 'keywords' | 'platform'; value: string },
  ) => SearchIntent
}).updateSearchIntentDraft

const wechatIntent: SearchIntent = {
  mode: 'platform_specific',
  platforms: ['wechat'],
  account_or_source: '牛南山',
  keywords: ['王道教材'],
  resource_types: ['book'],
  language: 'zh',
  time_range: null,
  include_local: true,
  access_expectation: 'manual_relay_allowed',
  parse_confidence: 97,
  needs_user_review: false,
}

const wechatPreview: SearchPlanPreviewModel = {
  intent: wechatIntent,
  plan: {
    plan_id: 'plan_preview_wechat',
    task_id: null,
    intent: wechatIntent,
    steps: [
      {
        step_id: 'plan_preview_wechat_local',
        source_id: 'local_catalog',
        display_name: '本地资源库',
        target_platform: 'local',
        connector_kind: 'local_index',
        execution_mode: 'automatic',
        activation: 'immediate',
        query_summary: '王道教材',
        reason: '优先检查已归档资源与去重记录。',
        fallback: null,
        availability: 'ready',
        route_status: 'planned',
        candidate_count: 0,
        safe_error_code: null,
        safe_error_summary: null,
        next_action: null,
        action_url: null,
      },
      {
        step_id: 'plan_preview_wechat_web',
        source_id: 'wechat_web_index',
        display_name: '微信公众号公开索引',
        target_platform: 'wechat',
        connector_kind: 'web_index',
        execution_mode: 'automatic',
        activation: 'immediate',
        query_summary: 'site:mp.weixin.qq.com “牛南山” “王道教材”',
        reason: '检索公开可索引文章。',
        fallback: '公开索引不可用时转人工接力。',
        availability: 'ready',
        route_status: 'planned',
        candidate_count: 0,
        safe_error_code: null,
        safe_error_summary: null,
        next_action: null,
        action_url: null,
      },
      {
        step_id: 'plan_preview_wechat_manual',
        source_id: 'wechat_manual_relay',
        display_name: '微信公众号人工接力',
        target_platform: 'wechat',
        connector_kind: 'manual_relay',
        execution_mode: 'manual',
        activation: 'on_empty_or_unavailable',
        query_summary: '牛南山 王道教材',
        reason: '公开索引无结果或不可用时由用户接力。',
        fallback: null,
        availability: 'ready',
        route_status: 'planned',
        candidate_count: 0,
        safe_error_code: null,
        safe_error_summary: null,
        next_action: '在公开平台搜索中继续',
        action_url: null,
      },
    ],
    created_at: '2026-07-16T00:00:00Z',
    warnings: [],
    requires_user_review: false,
  },
}

function renderPreview(overrides: Partial<SearchPlanPreviewProps> = {}) {
  return renderToStaticMarkup(
    <SearchPlanPreview
      preview={wechatPreview}
      intentDraft={wechatIntent}
      includeLocal
      planStatus="ready"
      statusMessage="搜索计划已更新"
      primaryLabel="开始搜索"
      primaryDisabled={false}
      onIntentChange={() => undefined}
      onIncludeLocalChange={() => undefined}
      onPrimaryAction={() => undefined}
      {...overrides}
    />,
  )
}

describe('SearchPlanPreview', () => {
  it('pins the action footer to an explicit grid area with or without intent fields or warnings', () => {
    const css = readFileSync(new URL('../../styles/v15-reference.css', import.meta.url), 'utf8')

    expect(css).toMatch(/\.search-plan-preview\s*\{[^}]*grid-template-areas:\s*"header"\s*"routes"\s*"warnings"\s*"footer";/s)
    expect(css).toMatch(/\.search-plan-preview\.has-intent\s*\{[^}]*grid-template-areas:\s*"header"\s*"fields"\s*"routes"\s*"warnings"\s*"footer";/s)
    expect(css).toMatch(/\.search-plan-actions\s*\{[^}]*grid-area:\s*footer;/s)
    expect(css).toMatch(/\.search-plan-warnings\s*\{[^}]*grid-area:\s*warnings;/s)
  })

  it('keeps the server-plan action available before an intent preview exists', () => {
    const markup = renderPreview({
      preview: null,
      intentDraft: null,
      planStatus: 'idle',
      statusMessage: '等待服务器搜索计划',
      primaryLabel: '生成搜索计划',
      primaryDisabled: false,
    })

    expect(markup).toContain('aria-label="搜索计划"')
    expect(markup).toContain('等待服务器搜索计划')
    expect(markup).toContain('aria-label="生成搜索计划"')
    expect(markup).not.toContain('aria-label="搜索平台"')
  })

  it('renders the editable WeChat intent and only the ordered server-selected sources', () => {
    const markup = renderPreview()

    expect(markup).toContain('aria-label="搜索计划"')
    expect(markup).toContain('aria-label="搜索平台"')
    expect(markup).toMatch(/<option value="wechat" selected="">微信公众号<\/option>/)
    expect(markup).toMatch(/name="account_or_source"[^>]*value="牛南山"/)
    expect(markup).toMatch(/name="keywords"[^>]*value="王道教材"/)
    expect(markup).toMatch(/type="checkbox"[^>]*checked=""/)

    const localIndex = markup.indexOf('本地资源库')
    const webIndex = markup.indexOf('微信公众号公开索引')
    const manualIndex = markup.indexOf('微信公众号人工接力')
    expect(localIndex).toBeGreaterThan(-1)
    expect(webIndex).toBeGreaterThan(localIndex)
    expect(manualIndex).toBeGreaterThan(webIndex)
    expect(markup).toContain('网页索引')
    expect(markup).toContain('可用')
    expect(markup).toContain('人工')
    expect(markup).toContain('在公开平台搜索中继续')
    const sourceListMarkup = markup.slice(markup.indexOf('<ol'), markup.indexOf('</ol>') + 5)
    expect(sourceListMarkup).not.toContain('GitHub')
    expect(sourceListMarkup).not.toContain('arXiv')
    expect(markup).not.toMatch(/type="(?:password|file)"/)
  })

  it('keeps loading and error feedback adjacent to the disabled plan action', () => {
    const loadingMarkup = renderPreview({
      preview: null,
      planStatus: 'loading',
      statusMessage: '正在更新服务器搜索计划...',
      primaryLabel: '正在规划',
      primaryDisabled: true,
    })
    expect(loadingMarkup).toContain('role="status"')
    expect(loadingMarkup).toContain('正在更新服务器搜索计划...')
    expect(loadingMarkup).toMatch(/<button[^>]*disabled=""/)
    expect(loadingMarkup).toContain('aria-label="正在规划"')
    expect(loadingMarkup).toContain('正在规划')
    expect(loadingMarkup).not.toContain('搜索计划已更新')

    const errorMarkup = renderPreview({
      preview: null,
      planStatus: 'error',
      statusMessage: '计划生成失败，请重试',
      primaryLabel: '重试计划',
      primaryDisabled: false,
    })
    expect(errorMarkup).toContain('role="alert"')
    expect(errorMarkup).toContain('计划生成失败，请重试')
  })

  it('produces structured intents for account, keyword, and platform edits', () => {
    expect(updateSearchIntentDraft).toBeTypeOf('function')
    if (!updateSearchIntentDraft) return

    expect(updateSearchIntentDraft(wechatIntent, { field: 'account', value: '牛南山读书会' })).toMatchObject({
      account_or_source: '牛南山读书会',
      platforms: ['wechat'],
    })
    expect(updateSearchIntentDraft(wechatIntent, { field: 'keywords', value: '王道教材 / 操作系统' }).keywords).toEqual([
      '王道教材',
      '操作系统',
    ])
    expect(updateSearchIntentDraft(wechatIntent, { field: 'platform', value: 'zhihu' })).toMatchObject({
      mode: 'platform_specific',
      platforms: ['zhihu'],
      access_expectation: 'manual_relay_allowed',
    })
    expect(updateSearchIntentDraft(wechatIntent, { field: 'platform', value: 'github' })).toMatchObject({
      mode: 'platform_specific',
      platforms: ['github'],
      access_expectation: 'public_only',
    })
  })
})
