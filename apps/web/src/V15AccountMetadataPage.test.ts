// @ts-expect-error -- Vitest executes in Node, while the production Web tsconfig intentionally excludes Node types.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { accountUnavailableMessage } from './lib/interactionClosure'

const accountPageSource = readFileSync(new URL('./V15AccountMetadataPage.tsx', import.meta.url), 'utf8')

describe('account metadata interaction closure', () => {
  it('provides explicit reasons for controls without backend contracts', () => {
    expect(accountUnavailableMessage('filter')).toContain('查询 API')
    expect(accountUnavailableMessage('history')).toContain('变更历史查询 API')
    expect(accountUnavailableMessage('export')).toContain('不生成虚假导出文件')
  })

  it('keeps account action feedback inside the ledger footer', () => {
    const footerStart = accountPageSource.indexOf('<div className="v15-account-pagination">')
    const footerEnd = accountPageSource.indexOf('</div>', footerStart)
    const feedback = accountPageSource.indexOf('v15-account-action-status', footerStart)

    expect(footerStart).toBeGreaterThan(-1)
    expect(feedback).toBeGreaterThan(footerStart)
    expect(feedback).toBeLessThan(footerEnd)
    expect(accountPageSource).not.toContain('第 1 页 / 共 1 页')
    expect(accountPageSource).not.toContain('显示 25 条 / 页')
  })
})
