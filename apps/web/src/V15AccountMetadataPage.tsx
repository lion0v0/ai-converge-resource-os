import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import {
  Code2,
  Database,
  Download,
  Eye,
  FileText,
  Filter,
  History,
  Info,
  KeyRound,
  PanelRightOpen,
  Radio,
  RefreshCw,
  Rss,
  Save,
  ShieldCheck,
  UserRound,
  X,
} from 'lucide-react'
import { createAccountMetadata } from './lib/api'
import {
  sanitizeAccountMetadataDraft,
  validateAccountMetadataDraft,
  v15AccountAuditRows,
  v15AccountSafetyRail,
  type V15AccountTone,
} from './lib/accountMetadata'
import type { AccountMetadata, AuditEvent, Dashboard } from './lib/schemas'
import { accountUnavailableMessage } from './lib/interactionClosure'
import { useInspectionDrawer } from './lib/useInspectionDrawer'
import { useWorkspaceStore } from './store/useWorkspaceStore'

type IconType = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>

const emptyAccountDraft: AccountMetadata = {
  site: '',
  account_label: '',
  external_password_manager_ref: '',
  sensitive_flow: '人工接力，系统只接管授权后的下载与校验步骤',
  last_relay_at: null,
  notes: '',
  extra: {},
}

const forbiddenFields = ['密码', 'Token', 'Cookie', '2FA 种子', '会话', '私钥', '恢复码']

export function V15AccountMetadataPage({
  dashboard,
  onDashboardChange,
}: {
  dashboard: Dashboard
  onDashboardChange: () => Promise<void>
}) {
  const setRecommendedBackgroundMode = useWorkspaceStore((state) => state.setRecommendedBackgroundMode)
  const accounts = useMemo(() => buildDisplayAccounts(dashboard.account_metadata), [dashboard.account_metadata])
  const auditEvents = useMemo(() => buildDisplayAuditEvents(dashboard.audit_events), [dashboard.audit_events])
  const rail = v15AccountSafetyRail(accounts, auditEvents)
  const auditRows = v15AccountAuditRows(auditEvents).slice(0, 6)
  const [selectedAccountIndex, setSelectedAccountIndex] = useState(0)
  const selectedAccount = accounts[selectedAccountIndex] ?? accounts[0] ?? emptyAccountDraft
  const [form, setForm] = useState<AccountMetadata>(selectedAccount)
  const [saveStatus, setSaveStatus] = useState('等待编辑账号提示')
  const [isSaving, setIsSaving] = useState(false)
  const [accountActionStatus, setAccountActionStatus] = useState('')
  const { inspectorVisible, openerRef, closeButtonRef, closeInspector, openInspector, handleDrawerKeyDown } = useInspectionDrawer()

  useEffect(() => {
    setRecommendedBackgroundMode('calm-graphite')
  }, [setRecommendedBackgroundMode])

  useEffect(() => {
    if (selectedAccountIndex >= accounts.length) {
      setSelectedAccountIndex(0)
    }
  }, [accounts.length, selectedAccountIndex])

  useEffect(() => {
    setForm(selectedAccount)
    setSaveStatus('等待编辑账号提示')
  }, [selectedAccount])

  const updateField = (field: keyof AccountMetadata, value: string | null) => {
    setForm((current) => ({
      ...current,
      [field]: value,
    }))
    setSaveStatus('本地草稿已更新，保存前将执行敏感字段预检')
  }

  const saveAccount = async () => {
    const validation = validateAccountMetadataDraft(form)
    if (validation) {
      setSaveStatus(validation)
      return
    }

    setIsSaving(true)
    setSaveStatus('正在保存账号提示，执行 no-secrets 预检...')
    try {
      await createAccountMetadata(sanitizeAccountMetadataDraft(form))
      await onDashboardChange()
      setSaveStatus('已保存账号提示，敏感字段预检通过')
    } catch {
      setSaveStatus('保存失败：请确认没有密码、Token、Cookie、2FA 种子、session 或 secret 字段')
    } finally {
      setIsSaving(false)
    }
  }

  const relayDate = toDateInput(form.last_relay_at)
  const refreshAccounts = async () => {
    setAccountActionStatus('正在刷新账号元数据...')
    try {
      await onDashboardChange()
      setAccountActionStatus('账号元数据已从本地 API 刷新。')
    } catch {
      setAccountActionStatus('刷新失败，请检查本地 API。')
    }
  }

  return (
    <div className={inspectorVisible ? 'v15-account' : 'v15-account drawer-collapsed'} data-page="account-metadata">
      {!inspectorVisible ? (
        <button
          ref={openerRef}
          type="button"
          className="v15-drawer-open-control"
          data-v15-drawer-open="accounts"
          aria-label="打开账号提示检查舱"
          aria-controls="v15-account-inspector"
          aria-expanded={false}
          title="打开账号提示检查舱"
          onClick={openInspector}
        >
          <PanelRightOpen size={16} />
        </button>
      ) : null}
      <section className="v15-account-safety-rail" aria-label="账号元数据安全边界">
        <div className="v15-account-policy-line">
          <ShieldCheck size={17} />
          <strong>不保存密码</strong>
          <span>不保存 Token</span>
          <span>不保存 Cookie</span>
          <span>不保存 2FA</span>
          <span>仅保存账号提示</span>
        </div>
        <div className="v15-account-rail-grid">
          {rail.map((item) => (
            <div className={`v15-account-rail-card ${item.tone}`} key={item.label}>
              <span>{item.label}</span>
              <strong>{item.value}</strong>
              <small>{item.detail}</small>
            </div>
          ))}
        </div>
      </section>

      <section className="v15-account-ledger-panel" aria-label="账号元数据列表">
        <div className="v15-account-toolbar">
          <div>
            <span>账号元数据</span>
            <strong>仅记录账号提示与外部引用，不存储任何敏感凭证信息。</strong>
          </div>
          <div className="v15-account-toolbar-actions">
            <button type="button" onClick={() => setAccountActionStatus(accountUnavailableMessage('filter'))}><Filter size={15} />筛选</button>
            <button type="button" onClick={() => void refreshAccounts()}><RefreshCw size={15} />刷新</button>
            <span>共 {accounts.length} 条</span>
          </div>
        </div>

        <div className="v15-account-table" role="table" aria-label="账号提示 ledger">
          <div className="v15-account-head" role="row">
            <span>站点</span>
            <span>账号标签</span>
            <span>外部密码管理器引用</span>
            <span>最近人工接力</span>
            <span>备注</span>
          </div>
          <div className="v15-account-body">
            {accounts.map((account, index) => {
              const selected = index === selectedAccountIndex
              return (
                <button
                  type="button"
                  className={selected ? 'v15-account-row selected' : 'v15-account-row'}
                  aria-pressed={selected}
                  key={accountKey(account, index)}
                  onClick={() => {
                    setSelectedAccountIndex(index)
                    openInspector()
                  }}
                >
                  <span className="v15-account-site">
                    <AccountIcon account={account} />
                    <strong>{account.site}</strong>
                  </span>
                  <span>{account.account_label}</span>
                  <span>{account.external_password_manager_ref ?? '未绑定'}</span>
                  <span>{formatDate(account.last_relay_at)}</span>
                  <span>{account.notes ?? '仅账号提示，敏感信息已脱敏'}</span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="v15-account-pagination">
          <span className="v15-account-page-count">已显示全部 {accounts.length} 条</span>
          <p
            className={accountActionStatus.includes('失败') ? 'v15-account-action-status danger' : 'v15-account-action-status'}
            role={accountActionStatus.includes('失败') ? 'alert' : 'status'}
            aria-live="polite"
          >
            <Info size={14} />
            <span>{accountActionStatus || '账号元数据仅保存在本地'}</span>
          </p>
        </div>
      </section>

      {inspectorVisible ? <aside id="v15-account-inspector" className="v15-account-inspector" aria-label="账号提示详情" onKeyDown={handleDrawerKeyDown}>
        <div className="v15-account-drawer-head">
          <div>
            <span>账号提示详情</span>
            <h2>{selectedAccount.site || '等待账号提示'}</h2>
          </div>
          <button ref={closeButtonRef} type="button" data-v15-drawer-close="accounts" aria-label="关闭账号检查舱" title="关闭账号检查舱" onClick={closeInspector}>
            <X size={16} />
          </button>
        </div>

        <div className="v15-account-inspector-summary">
          <AccountFact label="站点" value={selectedAccount.site || '未填写'} />
          <AccountFact label="账号标签" value={selectedAccount.account_label || '未填写'} />
          <AccountFact label="允许字段" value="站点 / 账号标签 / 外部引用 / 备注 / 最近人工接力 / 审计备注" />
          <AccountFact label="禁止字段" value={forbiddenFields.join(' / ')} danger />
          <AccountFact label="最近人工接力" value={formatDate(selectedAccount.last_relay_at)} />
          <AccountFact label="审计备注" value={selectedAccount.notes ?? '账号提示由人工接力更新，敏感信息已在外部密码管理器维护。'} />
          <AccountFact label="安全策略" value="仅记录账号提示，不保存任何凭证信息；所有字段遵循白名单策略。" />
        </div>

        <div className="v15-account-status-grid">
          <StatusTile icon={ShieldCheck} label="已脱敏" value="敏感信息已脱敏" tone="success" />
          <StatusTile icon={Eye} label="仅提示" value="只记录账号提示" tone="warning" />
          <StatusTile icon={UserRound} label="人工接力记录" value={`最近 ${formatDate(selectedAccount.last_relay_at)}`} tone="warning" />
          <StatusTile icon={History} label="可回滚点" value="保留变更历史" tone="success" />
        </div>

        <button type="button" className="v15-account-history-button" onClick={() => setAccountActionStatus(accountUnavailableMessage('history'))}>
          <History size={15} />查看变更历史
        </button>
      </aside> : null}

      <section className="v15-account-editor" aria-label="添加或编辑账号提示">
        <div className="v15-account-section-head">
          <div>
            <span>添加 / 编辑账号提示</span>
            <strong>仅记录账号提示，不保存密码 / Token / Cookie / 2FA。</strong>
          </div>
          <div className="v15-account-editor-actions">
            <button type="button" className="primary" disabled={isSaving || !form.site.trim() || !form.account_label.trim()} onClick={() => void saveAccount()}>
              <Save size={15} />{isSaving ? '保存中' : '保存提示'}
            </button>
            <button type="button" disabled={isSaving} onClick={() => setForm(selectedAccount)}>
              <RefreshCw size={15} />取消
            </button>
            <button type="button" className="warning" onClick={() => setSaveStatus('接力记录需由获取执行页写入审计日志，本页只保存账号提示。')}>
              <UserRound size={15} />标记接力
            </button>
          </div>
        </div>

        <div className="v15-account-form-grid">
          <label>
            <span>站点 *</span>
            <input value={form.site} placeholder="选择或输入站点名称" onChange={(event) => updateField('site', event.target.value)} />
          </label>
          <label>
            <span>账号标签 *</span>
            <input value={form.account_label} placeholder="如：开源课程收藏账号" onChange={(event) => updateField('account_label', event.target.value)} />
          </label>
          <label>
            <span>外部密码管理器引用 *</span>
            <input value={form.external_password_manager_ref ?? ''} placeholder="如：1Password 条目 A-17" onChange={(event) => updateField('external_password_manager_ref', event.target.value || null)} />
          </label>
          <label>
            <span>最近人工接力 *</span>
            <input type="date" value={relayDate} onChange={(event) => updateField('last_relay_at', event.target.value ? `${event.target.value}T00:00:00+08:00` : null)} />
          </label>
          <label className="wide">
            <span>备注</span>
            <input value={form.notes ?? ''} placeholder="仅记录安全提示或使用说明，不包含敏感信息" onChange={(event) => updateField('notes', event.target.value || null)} />
          </label>
        </div>

        <div className={saveStatus.includes('拒绝') || saveStatus.includes('失败') ? 'v15-account-save-note danger' : 'v15-account-save-note'} role={saveStatus.includes('拒绝') || saveStatus.includes('失败') ? 'alert' : 'status'} aria-live="polite">
          <Info size={15} />{saveStatus}
        </div>
      </section>

      <section className="v15-account-audit-log" aria-label="账号元数据执行和审计日志">
        <div className="v15-account-audit-head">
          <div>
            <span>执行 / 审计日志</span>
            <strong>字段拦截、人工接力、Manifest 校验和脱敏保存</strong>
          </div>
          <select aria-label="审计日志级别">
            <option>全部级别</option>
            <option>信息</option>
            <option>警告</option>
            <option>错误</option>
          </select>
          <button type="button" onClick={() => setAccountActionStatus(accountUnavailableMessage('export'))}><Download size={15} />导出日志</button>
        </div>
        <div className="v15-account-audit-table" role="table" aria-label="账号元数据脱敏审计日志">
          <div className="v15-account-audit-row head" role="row">
            <span>时间</span>
            <span>级别</span>
            <span>事件类型</span>
            <span>描述</span>
            <span>对象</span>
            <span>操作者</span>
            <span>结果</span>
          </div>
          {auditRows.map((row) => (
            <div className="v15-account-audit-row" role="row" key={row.id}>
              <span>{row.time}</span>
              <AccountBadge tone={row.tone}>{row.level}</AccountBadge>
              <strong>{row.action}</strong>
              <span>{row.redacted ? '字段校验通过，未检测到禁用字段' : '需要复核脱敏状态'}</span>
              <span>{row.target}</span>
              <span>{row.actor}</span>
              <AccountBadge tone={row.tone}>{row.result}</AccountBadge>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

function AccountBadge({ tone, children }: { tone: V15AccountTone; children: ReactNode }) {
  return <span className={`v15-account-badge ${tone}`}>{children}</span>
}

function AccountFact({ label, value, danger = false }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className={danger ? 'v15-account-fact danger' : 'v15-account-fact'}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function StatusTile({ icon: Icon, label, value, tone }: { icon: IconType; label: string; value: string; tone: V15AccountTone }) {
  return (
    <div className={`v15-account-status-tile ${tone}`}>
      <Icon size={24} />
      <span>
        <strong>{label}</strong>
        <small>{value}</small>
      </span>
    </div>
  )
}

function AccountIcon({ account }: { account: AccountMetadata }) {
  const label = `${account.site} ${account.account_label}`.toLowerCase()
  const Icon = label.includes('github') || label.includes('gitee')
    ? Code2
    : label.includes('rss') || label.includes('博客')
      ? Rss
      : label.includes('kaggle') || label.includes('数据')
        ? Database
        : label.includes('zotero') || label.includes('论文')
          ? FileText
          : label.includes('b站') || label.includes('字幕')
            ? Radio
            : KeyRound
  return <Icon size={18} />
}

function buildDisplayAccounts(accounts: AccountMetadata[]): AccountMetadata[] {
  return accounts.map((account) => ({ ...account, extra: account.extra ?? {} }))
}

function buildDisplayAuditEvents(events: AuditEvent[]): AuditEvent[] {
  return events
}


function accountKey(account: AccountMetadata, index: number) {
  return `${account.site}-${account.account_label}-${index}`
}

function formatDate(value: string | null | undefined) {
  if (!value) return '暂无记录'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '暂无记录'
  return date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
}

function toDateInput(value: string | null | undefined) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString().slice(0, 10)
}
