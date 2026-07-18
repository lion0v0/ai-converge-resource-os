// @ts-expect-error -- Vitest executes in Node, while the production Web tsconfig intentionally excludes Node types.
import { readFileSync } from 'node:fs'
// @ts-expect-error -- Vitest executes in Node, while the production Web tsconfig intentionally excludes Node types.
import { spawnSync } from 'node:child_process'
// @ts-expect-error -- Vitest executes in Node, while the production Web tsconfig intentionally excludes Node types.
import { fileURLToPath } from 'node:url'
// @ts-expect-error -- Vitest executes in Node, while the production Web tsconfig intentionally excludes Node types.
import { env as processEnv, execPath } from 'node:process'
import { describe, expect, it } from 'vitest'

const referenceCss = readFileSync(new URL('./styles/v15-reference.css', import.meta.url), 'utf8')
const settingsCss = readFileSync(new URL('./V15SettingsPage.css', import.meta.url), 'utf8')
const appSource = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8')
const auditSource = readFileSync(new URL('./V15AuditPage.tsx', import.meta.url), 'utf8')
const handoffSource = readFileSync(new URL('./V15HandoffPage.tsx', import.meta.url), 'utf8')
const baseCss = readFileSync(new URL('./styles.css', import.meta.url), 'utf8')
const auditScriptUrl = new URL('../../../scripts/audit-v15-ui.mjs', import.meta.url)
const auditScriptPath = fileURLToPath(auditScriptUrl)
const auditScript = readFileSync(auditScriptUrl, 'utf8')

describe('V15 desktop layout contracts', () => {
  it('keeps compact audit filters at least 44px wide', () => {
    expect(referenceCss).toMatch(/\.v15-reference-shell \.v15-audit-filter-tabs button\s*\{[^}]*min-width:\s*44px;/s)
  })

  it('allocates enough matrix height on medium-width tall desktops', () => {
    expect(settingsCss).toMatch(/@media \(min-width: 1024px\) and \(max-width: 1535px\) and \(min-height: 821px\)[\s\S]*?\.v15-settings\s*\{[^}]*grid-template-rows:\s*58px minmax\(0, 1fr\) 206px;/s)
  })

  it('keeps compact inspection drawers from shrinking their task surfaces', () => {
    expect(referenceCss).toMatch(/@media \(min-width: 1024px\) and \(max-width: 1535px\)[\s\S]*?\.v15-reference-shell \.v15-candidate,[\s\S]*?\.v15-reference-shell \.v15-library\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);/s)
  })

  it('keeps the wide desktop status pulse compact and single-line', () => {
    expect(referenceCss).toMatch(/@media \(min-width: 1536px\)[\s\S]*?\.v15-reference-shell \.v15-home\s*\{[^}]*grid-template-rows:\s*88px minmax\(0, 1fr\) 190px;/s)
    expect(referenceCss).toMatch(/@media \(min-width: 1536px\)[\s\S]*?\.v15-reference-shell \.v15-home\.has-context\s*\{[^}]*grid-template-rows:\s*minmax\(84px, auto\) 88px minmax\(0, 1fr\) 190px;/s)
    expect(referenceCss).toMatch(/@media \(min-width: 1536px\)[\s\S]*?\.v15-reference-shell \.v15-home \.v15-pulse-card strong\s*\{[^}]*font-size:\s*20px;[^}]*white-space:\s*nowrap;/s)
  })

  it('keeps compact settings cards and matrix rows inside their tracks', () => {
    expect(settingsCss).toMatch(/@media \(min-width: 1024px\) and \(max-width: 1535px\)[\s\S]*?\.v15-settings-rail\s*\{[^}]*grid-template-columns:\s*repeat\(6, minmax\(0, 1fr\)\);/s)
    expect(settingsCss).toContain('grid-template-rows: 58px 413px minmax(187px, 1fr);')
    expect(settingsCss).toMatch(/@media \(min-width: 1024px\) and \(max-width: 1535px\) and \(max-height: 799px\)\s*\{\s*\.v15-settings\s*\{[^}]*grid-template-rows:\s*58px 371px minmax\(197px, 1fr\);/s)
    expect(settingsCss).toContain('grid-template-rows: 58px 371px minmax(197px, 1fr);')
    expect(settingsCss).toContain('grid-template-rows: 58px 373px minmax(195px, 1fr);')
    expect(referenceCss).toContain('grid-template-rows: 52px 375px minmax(161px, 1fr);')
  })

  it('audits the workbench route across every supported desktop breakpoint', () => {
    expect(auditScript).toContain("const workbenchHomePath = '/app'")
    for (const viewport of ['1024x768', '1279x800', '1280x790', '1280x800', '1366x768', '1440x900', '1536x730', '1920x1080']) {
      expect(auditScript).toContain(`label: '${viewport}'`)
    }
    expect(auditScript).toContain('TOPBAR_BRAND_COMMAND_OVERLAP')
    expect(auditScript).toContain('SETTINGS_HEALTH_RAIL_OVERFLOW')
    expect(auditScript).toContain('SETTINGS_GRID_OVERFLOW')
    expect(auditScript).toContain('COMPACT_DRAWER_TASK_SURFACE_SHRANK')
  })

  it.each([
    ['AUDIT_VIEWPORTS', '1280x790,typo-size'],
    ['AUDIT_ROUTES', 'home,typo-route'],
  ])('rejects unknown %s filters before launching Chrome', (variable, value) => {
    const result = spawnSync(execPath, [auditScriptPath], {
      encoding: 'utf8',
      timeout: 2_000,
      env: {
        ...processEnv,
        AUDIT_SKIP_KEYWORD: '1',
        [variable]: value,
      },
    })

    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain(`Unknown ${variable} value(s)`)
  })

  it('requires a complete and unique audit result matrix', () => {
    expect(auditScript).toContain('AUDIT_RESULT_MATRIX_INCOMPLETE')
    expect(auditScript).toContain('AUDIT_RESULT_MATRIX_DUPLICATE')
  })

  it('does not render ornamental slash marks in pulse cards', () => {
    expect(appSource).not.toMatch(/<i\s+aria-hidden="true"\s*\/>/)
    expect(baseCss).not.toMatch(/\.v15-pulse-card\s*>\s*i\s*\{/)
  })

  it('keeps the audit footer truthful and removes decorative edge particles', () => {
    expect(auditSource).not.toMatch(/>48<\/button>|>49<\/button>|>50<\/button>/)
    expect(auditSource).not.toContain('v15-audit-chain-particles')
    expect(baseCss).not.toMatch(/\.v15-audit-chain-particles\s*\{/)
  })

  it('keeps ordinary shell status and help copy in Chinese', () => {
    expect(appSource).not.toContain('Local API Ready')
    expect(appSource).not.toContain('Connecting worker')
    expect(appSource).not.toContain('CONTEXT HELP')
    expect(appSource).not.toContain('manifest 待导出')
  })

  it('uses a concise centered empty state for handoff validation history', () => {
    expect(handoffSource).toContain('尚无验证记录')
    expect(handoffSource).not.toContain('当前级别没有可显示的验证记录。')
    expect(baseCss).toMatch(/\.v15-handoff-history-empty\s*\{[^}]*justify-content:\s*center/s)
  })
})
