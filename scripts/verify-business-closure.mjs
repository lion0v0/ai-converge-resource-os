import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright-core'

const root = path.resolve(import.meta.dirname, '..')
const outputDir = path.join(root, 'docs', 'runtime-screenshots', 'business-closure-fast')
const baseUrl = process.env.VERIFY_BASE_URL ?? 'http://127.0.0.1:5174'
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const routes = ['/app', '/candidates', '/sources', '/execution', '/library', '/handoff', '/audit', '/accounts', '/settings']
const viewports = [
  { name: '1366x768', width: 1366, height: 768 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
]

function expect(condition, message) {
  if (!condition) throw new Error(message)
}

async function json(response) {
  const body = await response.json()
  if (!response.ok()) {
    throw new Error(`${response.status()} ${response.url()}: ${JSON.stringify(body)}`)
  }
  return body
}

async function verifyBusinessFlow(request) {
  await json(await request.post(`${baseUrl}/api/dev/reset-local-state`, {
    data: { confirm: 'RESET_LOCAL_STATE' },
  }))

  const task = await json(await request.post(`${baseUrl}/api/tasks`, {
    data: {
      title: '去微信公众号牛南山搜索王道教材',
      task_type: 'keyword',
    },
  }))
  const discovery = await json(await request.post(`${baseUrl}/api/tasks/${task.task_id}/discover`))
  expect(discovery.task.status === 'waiting_human', 'WeChat discovery must stop at manual relay')
  expect(discovery.search_plan.intent.mode === 'account_content_search', 'WeChat content intent was not classified')
  expect(
    discovery.search_plan.steps.map((step) => step.source_id).join(',')
      === 'local_catalog,wechat_web_index,wechat_manual_relay',
    'WeChat discovery broadcast to unrelated sources',
  )

  const originalRun = await json(await request.get(`${baseUrl}/api/runs/${discovery.run.run_id}`))
  const originalSteps = await json(await request.get(`${baseUrl}/api/runs/${discovery.run.run_id}/steps`))
  expect(
    originalSteps.map((step) => step.route_status).join(',') === 'empty,unconfigured,manual_required',
    'Per-source terminal states were not persisted',
  )

  const retry = await json(await request.post(
    `${baseUrl}/api/runs/${discovery.run.run_id}/steps/wechat_web_index/retry`,
  ))
  expect(retry.run.retry_of_run_id === discovery.run.run_id, 'Retry run lost its parent evidence')
  expect(retry.run.retry_source_id === 'wechat_web_index', 'Retry run lost its source evidence')
  expect(
    retry.search_plan.steps.map((step) => step.source_id).join(',')
      === 'wechat_web_index,wechat_manual_relay',
    'Single-source retry executed unrelated sources',
  )
  const unchangedRun = await json(await request.get(`${baseUrl}/api/runs/${discovery.run.run_id}`))
  expect(JSON.stringify(unchangedRun) === JSON.stringify(originalRun), 'Source retry mutated the original run')

  const sourceUrl = 'https://mp.weixin.qq.com/s/business-closure-article?b=2&a=1'
  const firstAttachment = await json(await request.post(`${baseUrl}/api/tasks/${task.task_id}/relay/source`, {
    data: { source_url: sourceUrl },
  }))
  const replayAttachment = await json(await request.post(`${baseUrl}/api/tasks/${task.task_id}/relay/source`, {
    data: { source_url: 'https://mp.weixin.qq.com/s/business-closure-article?a=1&b=2' },
  }))
  expect(
    firstAttachment.candidate.candidate_id === replayAttachment.candidate.candidate_id,
    'Canonical URL replay created a second candidate',
  )
  expect(
    firstAttachment.candidate.discovery_run_id === retry.run.run_id,
    'Manual relay did not preserve the latest retry run correlation',
  )
  const candidates = await json(await request.get(
    `${baseUrl}/api/candidates?task=${encodeURIComponent(task.task_id)}&scope=all`,
  ))
  expect(
    candidates.filter((candidate) => candidate.candidate_id === firstAttachment.candidate.candidate_id).length === 1,
    'Idempotent manual relay candidate was duplicated',
  )
  const updatedSteps = await json(await request.get(`${baseUrl}/api/runs/${retry.run.run_id}/steps`))
  expect(
    updatedSteps.some((step) => step.source_id === 'wechat_manual_relay' && step.route_status === 'found'),
    'Manual relay did not update the correlated source step',
  )

  const preview = await json(await request.post(`${baseUrl}/api/manifest/preview`, {
    data: { resource_ids: ['res_os_002'] },
  }))
  const manifest = await json(await request.post(`${baseUrl}/api/manifest/exports`, {
    data: {
      resource_ids: preview.validation.resource_ids,
      preview_id: preview.preview_id,
      selection_digest: preview.selection_digest,
    },
    headers: { 'Idempotency-Key': `browser-closure-${Date.now()}` },
  }))
  expect(manifest.operation_receipt.status === 'committed', 'Manifest receipt did not commit')
  const resources = await json(await request.get(`${baseUrl}/api/resources`))
  expect(resources.find((resource) => resource.resource_id === 'res_os_002')?.exported === true, 'Manifest export did not update Resource')

  return {
    taskId: task.task_id,
    runId: discovery.run.run_id,
    retryRunId: retry.run.run_id,
    candidateId: firstAttachment.candidate.candidate_id,
    manifestOperationId: manifest.operation_receipt.operation_id,
  }
}

async function verifyPages(browser) {
  const results = []
  const consoleErrors = []
  for (const viewport of viewports) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 1,
    })
    const page = await context.newPage()
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') {
        consoleErrors.push({ viewport: viewport.name, text: message.text() })
      }
    })
    for (const route of routes) {
      await page.goto(`${baseUrl}${route}`, { waitUntil: 'domcontentloaded' })
      await page.locator('.v15-reference-shell').waitFor({ state: 'visible', timeout: 15_000 })
      await page.waitForTimeout(150)
      const metrics = await page.evaluate(() => {
        const visibleControls = [...document.querySelectorAll('button, input, select, textarea, a[href], [role="button"]')]
          .filter((element) => {
            const style = getComputedStyle(element)
            const rect = element.getBoundingClientRect()
            return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
          })
        const horizontalOffenders = visibleControls.flatMap((element) => {
          const rect = element.getBoundingClientRect()
          return rect.left < -1 || rect.right > innerWidth + 1
            ? [{ tag: element.tagName, label: element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 60), left: rect.left, right: rect.right }]
            : []
        })
        return {
          pathname: location.pathname,
          devicePixelRatio,
          visualScale: visualViewport?.scale ?? 1,
          bodyOverflow: document.documentElement.scrollWidth > innerWidth + 1,
          horizontalOffenders,
        }
      })
      const routeName = route === '/app' ? 'home' : route.slice(1)
      await page.screenshot({
        path: path.join(outputDir, `${routeName}-${viewport.name}.png`),
        fullPage: false,
      })
      results.push({ viewport: viewport.name, route, ...metrics })
    }
    await context.close()
  }
  expect(consoleErrors.length === 0, `Browser console warnings/errors: ${JSON.stringify(consoleErrors)}`)
  expect(results.every((result) => result.devicePixelRatio === 1 && result.visualScale === 1), 'Browser was not at 100% scale')
  expect(results.every((result) => !result.bodyOverflow), 'A page has body-level horizontal overflow')
  expect(results.every((result) => result.horizontalOffenders.length === 0), 'A visible control is outside the viewport')
  return results
}

async function main() {
  await mkdir(outputDir, { recursive: true })
  const browser = await chromium.launch({ executablePath: chromePath, headless: true })
  try {
    const request = await browser.newPage()
    const business = await verifyBusinessFlow(request.request)
    await request.close()
    const pages = await verifyPages(browser)
    const report = { generatedAt: new Date().toISOString(), baseUrl, business, pages }
    await writeFile(path.join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    console.log(JSON.stringify({ report: path.relative(root, path.join(outputDir, 'report.json')), business, pageCount: pages.length }, null, 2))
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
