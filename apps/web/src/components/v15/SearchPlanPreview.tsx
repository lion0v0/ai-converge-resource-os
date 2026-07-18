import {
  CheckCircle2,
  CircleAlert,
  Clock3,
  Database,
  Globe2,
  LoaderCircle,
  Play,
  RefreshCw,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import type {
  SearchConnectorKind,
  SearchIntent,
  SearchPlanPreview as SearchPlanPreviewModel,
  SearchPlatform,
  SearchPlanStep,
} from '../../lib/schemas'

export type SearchPlanPreviewProps = {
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

export type SearchIntentEdit = {
  field: 'account' | 'keywords' | 'platform'
  value: string
}

const platformOptions: Array<{ value: '' | SearchPlatform; label: string }> = [
  { value: '', label: '通用公开来源' },
  { value: 'web', label: '通用网页' },
  { value: 'github', label: 'GitHub' },
  { value: 'gitee', label: 'Gitee' },
  { value: 'arxiv', label: 'arXiv' },
  { value: 'bilibili', label: '哔哩哔哩' },
  { value: 'wechat', label: '微信公众号' },
  { value: 'zhihu', label: '知乎' },
  { value: 'csdn', label: 'CSDN' },
  { value: 'baidu_netdisk', label: '百度网盘' },
  { value: 'quark_netdisk', label: '夸克网盘' },
  { value: 'local', label: '本地资源库' },
]

const manualRelayPlatforms = new Set<SearchPlatform>([
  'bilibili',
  'wechat',
  'zhihu',
  'csdn',
  'baidu_netdisk',
  'quark_netdisk',
])

const connectorLabels: Record<SearchConnectorKind, string> = {
  public_api: '公开 API',
  web_index: '网页索引',
  local_index: '本地索引',
  manual_relay: '人工接力',
}

const availabilityLabels: Record<SearchPlanStep['availability'], string> = {
  ready: '可用',
  unconfigured: '未配置',
  degraded: '降级',
  blocked: '已阻止',
}

const routeStatusLabels: Record<SearchPlanStep['route_status'], string> = {
  planned: '已计划',
  running: '运行中',
  found: '有结果',
  empty: '无结果',
  unconfigured: '未配置',
  manual_required: '需人工',
  platform_blocked: '平台受限',
  failed: '失败',
  skipped: '已跳过',
  cancelled: '已取消',
}

function keywordValues(value: string): string[] {
  return value
    .split(/\s*[、,/]\s*/)
    .map((keyword) => keyword.trim())
    .filter(Boolean)
    .slice(0, 8)
}

// oxlint-disable react/only-export-components -- pure intent-edit helper is directly unit tested.
export function updateSearchIntentDraft(intent: SearchIntent, edit: SearchIntentEdit): SearchIntent {
  if (edit.field === 'account') {
    return { ...intent, account_or_source: edit.value || null }
  }
  if (edit.field === 'keywords') {
    return { ...intent, keywords: keywordValues(edit.value) }
  }

  const platform = edit.value as SearchPlatform | ''
  const platforms = platform ? [platform] : []
  return {
    ...intent,
    mode: platform === 'local' ? 'local_only' : platform ? 'platform_specific' : 'broad',
    platforms,
    access_expectation: platform && manualRelayPlatforms.has(platform) ? 'manual_relay_allowed' : 'public_only',
  }
}
// oxlint-enable react/only-export-components

function connectorIcon(connector: SearchConnectorKind): LucideIcon {
  if (connector === 'local_index') return Database
  if (connector === 'manual_relay') return UserRound
  return Globe2
}

function statusIcon(step: SearchPlanStep): LucideIcon {
  if (step.route_status === 'failed' || step.route_status === 'platform_blocked' || step.availability === 'blocked') return CircleAlert
  if (step.route_status === 'running') return LoaderCircle
  if (step.route_status === 'manual_required' || step.execution_mode === 'manual') return Clock3
  return CheckCircle2
}

function stepTone(step: SearchPlanStep): 'ready' | 'pending' | 'warning' | 'danger' {
  if (step.route_status === 'failed' || step.route_status === 'platform_blocked' || step.availability === 'blocked') return 'danger'
  if (step.execution_mode === 'manual' || step.route_status === 'manual_required' || step.availability === 'unconfigured') return 'warning'
  if (step.route_status === 'running') return 'pending'
  return 'ready'
}

export function SearchPlanPreview({
  preview,
  intentDraft,
  includeLocal,
  planStatus,
  statusMessage,
  primaryLabel,
  primaryDisabled,
  onIntentChange,
  onIncludeLocalChange,
  onPrimaryAction,
}: SearchPlanPreviewProps) {
  const editableIntent = intentDraft
  const selectedPlatform = editableIntent?.platforms[0] ?? ''
  const planSteps = preview?.plan.steps ?? []
  const ActionIcon = planStatus === 'ready' ? Play : planStatus === 'loading' ? LoaderCircle : RefreshCw

  return (
    <section className={editableIntent ? 'search-plan-preview has-intent' : 'search-plan-preview'} aria-label="搜索计划" data-plan-status={planStatus}>
      <header className="search-plan-header">
        <div>
          <Globe2 size={18} aria-hidden="true" />
          <span>
            <strong>搜索计划</strong>
            <small>{preview ? `${planSteps.length} 个服务器来源` : '等待服务器计划'}</small>
          </span>
        </div>
        {preview?.plan.requires_user_review ? <em>需要确认</em> : <em>{preview ? '可确认' : '未就绪'}</em>}
      </header>

      {editableIntent ? (
        <form
          className="search-plan-fields"
          aria-label="搜索意图"
          onSubmit={(event) => {
            event.preventDefault()
            if (!primaryDisabled) onPrimaryAction()
          }}
        >
          <label>
            <span>平台</span>
            <select
              name="platform"
              aria-label="搜索平台"
              value={selectedPlatform}
              disabled={planStatus === 'loading'}
              onChange={(event) => onIntentChange(updateSearchIntentDraft(editableIntent, { field: 'platform', value: event.target.value }))}
            >
              {platformOptions.map((option) => <option key={option.value || 'broad'} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label>
            <span>账号 / 来源</span>
            <input
              name="account_or_source"
              type="text"
              aria-label="账号或来源"
              value={editableIntent.account_or_source ?? ''}
              maxLength={120}
              disabled={planStatus === 'loading'}
              onChange={(event) => onIntentChange(updateSearchIntentDraft(editableIntent, { field: 'account', value: event.target.value }))}
            />
          </label>
          <label className="search-plan-keywords">
            <span>关键词</span>
            <input
              name="keywords"
              type="text"
              aria-label="搜索关键词"
              value={editableIntent.keywords.join(' / ')}
              disabled={planStatus === 'loading'}
              onChange={(event) => onIntentChange(updateSearchIntentDraft(editableIntent, { field: 'keywords', value: event.target.value }))}
            />
          </label>
          <label className="search-plan-local-toggle">
            <input
              type="checkbox"
              checked={includeLocal}
              disabled={planStatus === 'loading'}
              onChange={(event) => onIncludeLocalChange(event.target.checked)}
            />
            <span><Database size={15} aria-hidden="true" />包含本地资源库</span>
          </label>
        </form>
      ) : null}

      <div className="search-plan-route-pane">
        {planSteps.length ? (
          <ol className="search-plan-routes" aria-label="服务器来源顺序">
            {planSteps.map((step, index) => {
              const ConnectorIcon = connectorIcon(step.connector_kind)
              const StatusIcon = statusIcon(step)
              return (
                <li key={step.step_id} data-tone={stepTone(step)}>
                  <span className="search-plan-route-order">{index + 1}</span>
                  <ConnectorIcon size={16} aria-hidden="true" />
                  <span className="search-plan-route-copy">
                    <strong>{step.display_name}</strong>
                    <small>{step.reason}</small>
                    {step.next_action ? <small className="search-plan-next-action">下一步：{step.next_action}</small> : null}
                  </span>
                  <span className="search-plan-route-meta">
                    <StatusIcon size={14} aria-hidden="true" />
                    <em>{connectorLabels[step.connector_kind]} · {step.execution_mode === 'automatic' ? '自动' : '人工'}</em>
                    <small>{availabilityLabels[step.availability]} · {routeStatusLabels[step.route_status]}</small>
                  </span>
                </li>
              )
            })}
          </ol>
        ) : (
          <div className="search-plan-route-empty">
            {planStatus === 'loading' ? <LoaderCircle size={18} aria-hidden="true" /> : <Globe2 size={18} aria-hidden="true" />}
            <span>{planStatus === 'loading' ? '正在读取服务器路由...' : '输入关键词后生成服务器搜索计划'}</span>
          </div>
        )}
      </div>

      {preview?.plan.warnings.length ? (
        <ul className="search-plan-warnings" aria-label="计划提示">
          {preview.plan.warnings.map((warning) => <li key={warning}><CircleAlert size={14} aria-hidden="true" />{warning}</li>)}
        </ul>
      ) : null}

      <footer className="search-plan-actions">
        <div
          className="search-plan-action-status"
          role={planStatus === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          {statusMessage}
        </div>
        <button
          type="button"
          className="search-plan-primary"
          aria-label={primaryLabel}
          disabled={primaryDisabled}
          onClick={onPrimaryAction}
        >
          <ActionIcon size={16} aria-hidden="true" />
          {primaryLabel}
        </button>
      </footer>
    </section>
  )
}
