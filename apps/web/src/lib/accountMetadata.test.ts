import { describe, expect, it } from 'vitest'
import {
  sanitizeAccountMetadataDraft,
  validateAccountMetadataDraft,
  v15AccountSafetyRail,
  v15AccountAuditRows,
} from './accountMetadata'
import type { AccountMetadata, AuditEvent } from './schemas'

function account(overrides: Partial<AccountMetadata> = {}): AccountMetadata {
  return {
    site: 'GitHub 开源课程 repo',
    account_label: '开源课程收藏账号',
    external_password_manager_ref: '1Password 条目 A-17',
    sensitive_flow: '登录 -> 邮箱验证 -> 2FA 人工确认',
    last_relay_at: '2026-07-08T10:12:00+08:00',
    notes: '仅记录账号提示，敏感信息在外部密码管理器维护。',
    extra: {},
    ...overrides,
  }
}

function event(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    event_id: 'audit_account_001',
    timestamp: '2026-07-08T10:18:00+08:00',
    actor: 'system',
    action: '账号提示脱敏保存',
    task_or_resource: 'GitHub 开源课程 repo',
    result: 'ok',
    duration_ms: 120,
    redacted: true,
    detail: '账号提示已脱敏保存，未包含凭据字段。',
    ...overrides,
  }
}

describe('V15 account metadata view model', () => {
  it('allows human relay hints but rejects credential-like field names and values', () => {
    expect(validateAccountMetadataDraft(account())).toBe('')
    expect(validateAccountMetadataDraft(account({ notes: '需要人工完成 2FA，不保存验证码。' }))).toBe('')

    expect(validateAccountMetadataDraft(account({ notes: 'password=123456' }))).toContain('备注')
    expect(validateAccountMetadataDraft(account({ external_password_manager_ref: 'Cookie backup A-17' }))).toContain('外部密码管理器引用')
    expect(validateAccountMetadataDraft(account({ extra: { recovery_token: 'redacted' } }))).toContain('extra.recovery_token')
    expect(validateAccountMetadataDraft(account({ extra: { nested: { session_secret: 'redacted' } } }))).toContain('extra.nested.session_secret')
  })

  it('normalizes a draft before save without preserving blank optional fields', () => {
    const draft = sanitizeAccountMetadataDraft(account({
      site: '  Zotero 论文合集  ',
      account_label: '  学术文献管理账号  ',
      external_password_manager_ref: '   ',
      notes: '',
    }))

    expect(draft).toMatchObject({
      site: 'Zotero 论文合集',
      account_label: '学术文献管理账号',
      external_password_manager_ref: null,
      notes: null,
      extra: {},
    })
  })

  it('derives the V15 safety rail and compact audit rows', () => {
    const accounts = [
      account({ site: 'GitHub 开源课程 repo' }),
      account({ site: 'Zotero 论文合集', last_relay_at: null }),
      account({ site: 'B站公开课字幕包', external_password_manager_ref: null }),
    ]
    const rail = v15AccountSafetyRail(accounts, [
      event({ result: 'ok', redacted: true }),
      event({ event_id: 'audit_account_warn', result: 'warning', redacted: true }),
    ])

    expect(rail.map((item) => [item.label, item.value, item.tone])).toEqual([
      ['账号提示', '3 条', 'success'],
      ['敏感字段', '0 落库', 'success'],
      ['外部引用', '2 已绑定', 'warning'],
      ['人工接力', '2 记录', 'info'],
      ['审计脱敏', '2/2', 'success'],
      ['策略', '仅提示', 'success'],
    ])

    expect(v15AccountAuditRows([event({ duration_ms: 420 })])[0]).toMatchObject({
      action: '账号提示脱敏保存',
      result: '成功',
      tone: 'success',
      duration: '0.42s',
    })
  })
})
