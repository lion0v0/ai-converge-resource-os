import { spawn } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '..')
const outputDir = process.env.AUDIT_OUTPUT_DIR ?? path.join(projectRoot, 'docs', 'runtime-screenshots', 'v15-ui-audit')
const userDataDir = path.join(projectRoot, 'data', '.audit-chrome-profile')
const baseUrl = process.env.AUDIT_BASE_URL ?? 'http://127.0.0.1:5173'
const workbenchHomePath = '/app'
const port = Number(process.env.AUDIT_CHROME_PORT ?? 9322)

function selectRequestedItems(envName, items, key) {
  const requested = new Set(
    (process.env[envName] ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  )
  if (!requested.size) return items

  const available = new Set(items.map((item) => item[key]))
  const unknown = [...requested].filter((value) => !available.has(value))
  if (unknown.length) {
    throw new Error(`Unknown ${envName} value(s): ${unknown.join(', ')}`)
  }
  return items.filter((item) => requested.has(item[key]))
}

const allViewports = [
  { label: '1024x768', width: 1024, height: 768 },
  { label: '1279x800', width: 1279, height: 800 },
  { label: '1280x790', width: 1280, height: 790 },
  { label: '1280x800', width: 1280, height: 800 },
  { label: '1366x768', width: 1366, height: 768 },
  { label: '1440x900', width: 1440, height: 900 },
  { label: '1536x730', width: 1536, height: 730 },
  { label: '1920x1080', width: 1920, height: 1080 },
]
const viewports = selectRequestedItems('AUDIT_VIEWPORTS', allViewports, 'label')

const allRoutes = [
  { name: 'home', path: workbenchHomePath },
  { name: 'candidates', path: '/candidates' },
  { name: 'sources', path: '/sources' },
  { name: 'execution', path: '/execution' },
  { name: 'library', path: '/library' },
  { name: 'handoff', path: '/handoff' },
  { name: 'audit', path: '/audit' },
  { name: 'accounts', path: '/accounts' },
  { name: 'settings', path: '/settings' },
]
const routes = selectRequestedItems('AUDIT_ROUTES', allRoutes, 'name')
const includeOverlays = process.env.AUDIT_SKIP_OVERLAYS !== '1'
const includeKeywordFlow = process.env.AUDIT_SKIP_KEYWORD !== '1'

const compactDrawerCycles = {
  home: {
    drawerSelector: '.v15-inspector',
    closeSelector: '[data-v15-drawer-close="home"]',
    openSelector: '[data-v15-drawer-open="home"]',
  },
  candidates: {
    drawerSelector: '.v15-candidate-inspector',
    closeSelector: '[data-v15-drawer-close="candidates"]',
    openSelector: '[data-v15-drawer-open="candidates"]',
  },
  library: {
    drawerSelector: '.v15-library-inspector',
    closeSelector: '[data-v15-drawer-close="library"]',
    openSelector: '[data-v15-drawer-open="library"]',
  },
  sources: {
    drawerSelector: '.v15-source-inspector',
    closeSelector: '[data-v15-drawer-close="sources"]',
    openSelector: '[data-v15-drawer-open="sources"]',
  },
  execution: {
    drawerSelector: '.v15-execution-relay-panel',
    closeSelector: '[data-v15-drawer-close="execution"]',
    openSelector: '[data-v15-drawer-open="execution"]',
  },
  handoff: {
    drawerSelector: '.v15-handoff-inspector',
    closeSelector: '[data-v15-drawer-close="handoff"]',
    openSelector: '[data-v15-drawer-open="handoff"]',
  },
  audit: {
    drawerSelector: '.v15-audit-inspector',
    closeSelector: '[data-v15-drawer-close="audit"]',
    openSelector: '[data-v15-drawer-open="audit"]',
  },
  accounts: {
    drawerSelector: '.v15-account-inspector',
    closeSelector: '[data-v15-drawer-close="accounts"]',
    openSelector: '[data-v15-drawer-open="accounts"]',
  },
  settings: {
    drawerSelector: '.v15-settings-health-drawer',
    closeSelector: '[data-v15-drawer-close="settings"]',
    openSelector: '[data-v15-drawer-open="settings"]',
  },
}

const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean)

function findChrome() {
  const chromePath = chromeCandidates.find((candidate) => existsSync(candidate))
  if (!chromePath) {
    throw new Error('Chrome or Edge executable not found. Set CHROME_PATH to run the UI audit.')
  }
  return chromePath
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForJson(url, timeoutMs = 10000) {
  const started = Date.now()
  let lastError
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url)
      if (response.ok) return response.json()
      lastError = new Error(`${response.status} ${response.statusText}`)
    } catch (error) {
      lastError = error
    }
    await delay(150)
  }
  throw lastError ?? new Error(`Timed out waiting for ${url}`)
}

class CdpClient {
  constructor(webSocketUrl) {
    this.webSocketUrl = webSocketUrl
    this.nextId = 1
    this.pending = new Map()
    this.events = new Map()
  }

  async connect() {
    this.socket = new WebSocket(this.webSocketUrl)
    this.socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data)
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id)
        this.pending.delete(message.id)
        if (message.error) reject(new Error(`${message.error.message}: ${message.error.data ?? ''}`))
        else resolve(message.result)
        return
      }
      if (message.method && this.events.has(message.method)) {
        for (const listener of this.events.get(message.method)) listener(message.params ?? {})
      }
    })
    await new Promise((resolve, reject) => {
      this.socket.addEventListener('open', resolve, { once: true })
      this.socket.addEventListener('error', reject, { once: true })
    })
  }

  on(method, listener) {
    const listeners = this.events.get(method) ?? []
    listeners.push(listener)
    this.events.set(method, listeners)
  }

  waitFor(method, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${method}`)), timeoutMs)
      const listener = (params) => {
        clearTimeout(timeout)
        resolve(params)
      }
      const listeners = this.events.get(method) ?? []
      listeners.push(listener)
      this.events.set(method, listeners)
    })
  }

  send(method, params = {}) {
    const id = this.nextId++
    const payload = JSON.stringify({ id, method, params })
    const promise = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
    })
    this.socket.send(payload)
    return promise
  }

  close() {
    this.socket?.close()
  }
}

function auditExpression() {
  const rectFor = (selector) => {
    const element = document.querySelector(selector)
    if (!element) return null
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      right: Math.round(rect.right),
      bottom: Math.round(rect.bottom),
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      overflowX: style.overflowX,
      overflowY: style.overflowY,
    }
  }

  const isVisible = (element) => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 1 && rect.height > 1
  }

  const allElements = Array.from(document.querySelectorAll('body *')).slice(0, 2400).filter(isVisible)
  const outOfViewport = []
  const narrowText = []
  const smallControls = []
  const layoutInvariants = []
  const accessibilityInvariants = []

  for (const element of allElements) {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    const tag = element.tagName.toLowerCase()
    const visibleText = (element.textContent || '').trim().replace(/\s+/g, ' ')
    const text = (visibleText || element.getAttribute('aria-label') || element.getAttribute('placeholder') || '')
      .trim()
      .replace(/\s+/g, ' ')

    if ((rect.right > window.innerWidth + 1 || rect.left < -1) && outOfViewport.length < 12) {
      outOfViewport.push({
        tag,
        className: String(element.className || '').slice(0, 120),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
        text: text.slice(0, 100),
      })
    }

    const isControlledTruncation =
      style.textOverflow === 'ellipsis' &&
      style.overflow !== 'visible' &&
      style.whiteSpace === 'nowrap'

    if (text.length >= 8 && !isControlledTruncation && !['svg', 'path', 'button', 'kbd'].includes(tag) && rect.width > 0 && rect.width < 56 && narrowText.length < 12) {
      narrowText.push({
        tag,
        className: String(element.className || '').slice(0, 120),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        text: text.slice(0, 100),
      })
    }

    const isControl = tag === 'button' || tag === 'a' || ['button', 'menuitem', 'option'].includes(element.getAttribute('role') || '')
    const controlMinWidth = visibleText.length >= 4 ? 44 : 30
    if (isControl && (rect.width < controlMinWidth || rect.height < 32) && smallControls.length < 12) {
      smallControls.push({
        tag,
        className: String(element.className || '').slice(0, 120),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        text: text.slice(0, 100),
      })
    }
  }

  const brandTitle = rectFor('.brand strong')
  const commandComposer = rectFor('.command-composer')
  if (brandTitle && commandComposer && brandTitle.right > commandComposer.x) {
    layoutInvariants.push({
      code: 'TOPBAR_BRAND_COMMAND_OVERLAP',
      brandRight: brandTitle.right,
      commandLeft: commandComposer.x,
    })
  }

  if (location.pathname === '/app') {
    const home = document.querySelector('.v15-home')
    const pulseElement = document.querySelector('.v15-pulse-strip')
    const pulse = rectFor('.v15-pulse-strip')
    const queue = rectFor('.v15-queue-panel')
    const navLabel = document.querySelector('.nav-item span')
    const navLabelVisible = navLabel ? isVisible(navLabel) : false

    if (home && ((pulse?.height ?? 0) <= 1 || (queue?.height ?? 0) <= 1)) {
      layoutInvariants.push({
        code: 'HOME_GRID_TRACK_COLLAPSED',
        pulseHeight: pulse?.height ?? null,
        queueHeight: queue?.height ?? null,
      })
    }

    if (pulse && pulseElement && innerWidth >= 1024 && innerWidth <= 1535) {
      const escapedPulseCards = Array.from(pulseElement.querySelectorAll('.v15-pulse-card')).filter((card) => {
        if (!isVisible(card)) return false
        const rect = card.getBoundingClientRect()
        return rect.top < pulse.y - 1 || rect.bottom > pulse.bottom + 1 || rect.height < 24
      })
      if (escapedPulseCards.length > 0) {
        layoutInvariants.push({
          code: 'HOME_PULSE_CARD_CLIPPED',
          pulseHeight: pulse.height,
          cardCount: escapedPulseCards.length,
        })
      }
    }

    if (innerWidth >= 1280 && innerWidth <= 1320 && !navLabelVisible) {
      layoutInvariants.push({
        code: 'DESKTOP_RAIL_LABELS_HIDDEN',
        railWidth: rectFor('.nav-rail')?.width ?? null,
      })
    }
  }

  const isCompactDesktop = innerWidth >= 1024 && innerWidth <= 1279
  const isOverlayDesktop = innerWidth >= 1024 && innerWidth <= 1535
  if (isOverlayDesktop) {
    const navRail = rectFor('.nav-rail')
    const visibleNavLabels = Array.from(document.querySelectorAll('.nav-item span')).filter(isVisible)
    if (isCompactDesktop && (visibleNavLabels.length > 0 || (navRail?.width ?? 0) > 84)) {
      layoutInvariants.push({
        code: 'COMPACT_RAIL_NOT_ICON_FIRST',
        railWidth: navRail?.width ?? null,
        visibleLabelCount: visibleNavLabels.length,
      })
    }

    const compactInspectorSelectors = [
      '.v15-inspector',
      '.v15-candidate-inspector',
      '.v15-library-inspector',
      '.v15-execution-relay-panel',
      '.v15-handoff-inspector',
      '.v15-source-inspector',
      '.v15-audit-inspector',
      '.v15-account-inspector',
      '.v15-settings-health-drawer',
    ]
    const activeInspector = compactInspectorSelectors
      .map((selector) => ({ selector, element: document.querySelector(selector) }))
      .find(({ element }) => element && isVisible(element))
    if (activeInspector) {
      const inspectorStyle = getComputedStyle(activeInspector.element)
      const inspectorRect = activeInspector.element.getBoundingClientRect()
      const containingBlock = activeInspector.element.offsetParent
      const containingRect = containingBlock instanceof HTMLElement ? containingBlock.getBoundingClientRect() : null
      const isContained = containingRect
        ? inspectorRect.left >= containingRect.left - 1
          && inspectorRect.right <= containingRect.right + 1
          && inspectorRect.top >= containingRect.top - 1
          && inspectorRect.bottom <= containingRect.bottom + 1
        : false
      if (inspectorStyle.position !== 'absolute' || !isContained) {
        layoutInvariants.push({
          code: 'COMPACT_INSPECTOR_NOT_OVERLAY',
          selector: activeInspector.selector,
          position: inspectorStyle.position,
          contained: isContained,
          containingBlock: containingBlock?.className ?? null,
        })
      }
    }

    const compactFilterControls = Array.from(document.querySelectorAll(
      '.v15-candidate-filter-select, .v15-library-filter-select',
    )).filter(isVisible)
    const undersizedFilterControls = compactFilterControls
      .map((element) => ({
        className: String(element.className || '').slice(0, 120),
        width: Math.round(element.getBoundingClientRect().width),
        height: Math.round(element.getBoundingClientRect().height),
        label: element.getAttribute('aria-label') || '',
      }))
      .filter((control) => control.width < 72 || control.height < 32)
    if (undersizedFilterControls.length > 0) {
      layoutInvariants.push({
        code: 'COMPACT_FILTER_CONTROL_TOO_NARROW',
        count: undersizedFilterControls.length,
        first: undersizedFilterControls[0],
      })
    }
  }

  if (location.pathname === '/execution') {
    const relay = document.querySelector('.v15-execution-relay-panel')
    const relayOpener = document.querySelector('[data-v15-drawer-open="execution"]')
    const relayStyle = relay ? getComputedStyle(relay) : null
    const relayNeedsScroll = relay ? relay.scrollHeight > relay.clientHeight + 1 : false
    const relayCanScroll = relayStyle ? ['auto', 'scroll'].includes(relayStyle.overflowY) : false
    const lightPreviewActions = Array.from(document.querySelectorAll('.v15-execution-preview-card > button'))
      .filter(isVisible)
      .filter((button) => {
        const channels = getComputedStyle(button).backgroundColor.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? []
        return channels.length === 3 && channels.every((channel) => channel > 200)
      })
    if (relayNeedsScroll && !relayCanScroll) {
      layoutInvariants.push({
        code: 'EXECUTION_RELAY_UNSCROLLABLE',
        clientHeight: relay?.clientHeight ?? null,
        scrollHeight: relay?.scrollHeight ?? null,
      })
    }
    if (lightPreviewActions.length > 0) {
      layoutInvariants.push({
        code: 'EXECUTION_ACTION_LIGHT_SURFACE',
        count: lightPreviewActions.length,
      })
    }
    if (innerWidth < 1536 && relayOpener && isVisible(relayOpener) && !relayOpener.textContent?.trim()) {
      layoutInvariants.push({ code: 'EXECUTION_RELAY_TRIGGER_ICON_ONLY' })
    }
  }

  if (location.pathname === '/sources') {
    const sourceOpener = document.querySelector('[data-v15-drawer-open="sources"]')
    const sourceOpenerRect = sourceOpener && isVisible(sourceOpener) ? sourceOpener.getBoundingClientRect() : null
    const clippedHealthValues = Array.from(document.querySelectorAll('.v15-source-health-card'))
      .filter(isVisible)
      .filter((card) => {
        const value = card.querySelector('strong')
        if (!value || !isVisible(value)) return false
        const cardRect = card.getBoundingClientRect()
        const valueRect = value.getBoundingClientRect()
        const paddingRight = Number.parseFloat(getComputedStyle(card).paddingRight) || 0
        return value.scrollWidth > value.clientWidth + 1 || valueRect.right > cardRect.right - paddingRight + 1
      })
    const obscuredHealthValues = sourceOpenerRect
      ? Array.from(document.querySelectorAll('.v15-source-health-card strong'))
        .filter(isVisible)
        .filter((value) => {
          const rect = value.getBoundingClientRect()
          return rect.left < sourceOpenerRect.right
            && rect.right > sourceOpenerRect.left
            && rect.top < sourceOpenerRect.bottom
            && rect.bottom > sourceOpenerRect.top
        })
      : []
    if (clippedHealthValues.length > 0) {
      layoutInvariants.push({
        code: 'SOURCE_HEALTH_VALUE_CLIPPED',
        count: clippedHealthValues.length,
      })
    }
    if (obscuredHealthValues.length > 0) {
      layoutInvariants.push({
        code: 'SOURCE_HEALTH_VALUE_OBSCURED',
        count: obscuredHealthValues.length,
      })
    }
  }

  if (location.pathname === '/candidates') {
    const undersizedChecks = Array.from(document.querySelectorAll('.v15-candidate-check'))
      .filter(isVisible)
      .map((element) => element.getBoundingClientRect())
      .filter((rect) => rect.width < 36 || rect.height < 36)
    if (undersizedChecks.length > 0) {
      layoutInvariants.push({
        code: 'CANDIDATE_BATCH_HIT_TARGET_SMALL',
        count: undersizedChecks.length,
        first: undersizedChecks[0] ? {
          width: Math.round(undersizedChecks[0].width),
          height: Math.round(undersizedChecks[0].height),
        } : null,
      })
    }
  }

  if (location.pathname === '/settings') {
    const settings = document.querySelector('.v15-settings')
    const drawer = document.querySelector('.v15-settings-health-drawer')
    const settingsRail = document.querySelector('.v15-settings-rail')
    const matrix = document.querySelector('.v15-settings-matrix')
    const matrixPanel = document.querySelector('.v15-settings-matrix-panel')
    const logPanel = document.querySelector('.v15-settings-log-panel')
    const drawerStyle = drawer ? getComputedStyle(drawer) : null
    const drawerNeedsScroll = drawer ? drawer.scrollHeight > drawer.clientHeight + 1 : false
    const drawerCanScroll = drawerStyle ? ['auto', 'scroll'].includes(drawerStyle.overflowY) : false
    const matrixRect = matrix?.getBoundingClientRect() ?? null
    const settingsRect = settings?.getBoundingClientRect() ?? null
    const settingsRailRect = settingsRail?.getBoundingClientRect() ?? null
    const matrixPanelRect = matrixPanel?.getBoundingClientRect() ?? null
    const logPanelRect = logPanel?.getBoundingClientRect() ?? null
    const partiallyClippedRows = matrixRect
      ? Array.from(matrix.querySelectorAll('.v15-settings-row'))
        .filter(isVisible)
        .filter((row) => {
          const rect = row.getBoundingClientRect()
          return rect.top < matrixRect.bottom - 1 && rect.bottom > matrixRect.bottom + 1
        })
      : []
    const clippedDrawerCards = Array.from(document.querySelectorAll('.v15-settings-drawer-card'))
      .filter(isVisible)
      .filter((card) => card.scrollHeight > card.clientHeight + 1)
    const unnamedToggles = Array.from(document.querySelectorAll('.v15-settings-toggle input[type="checkbox"]'))
      .filter((input) => {
        const labels = Array.from(input.labels ?? [])
        return !input.getAttribute('aria-label') && !input.getAttribute('aria-labelledby') && !labels.some((label) => label.textContent?.trim())
      })

    if (drawerNeedsScroll && !drawerCanScroll) {
      layoutInvariants.push({
        code: 'SETTINGS_DRAWER_UNSCROLLABLE',
        clientHeight: drawer?.clientHeight ?? null,
        scrollHeight: drawer?.scrollHeight ?? null,
      })
    }

    if (settingsRail && settingsRail.scrollHeight > settingsRail.clientHeight + 1) {
      layoutInvariants.push({
        code: 'SETTINGS_HEALTH_RAIL_OVERFLOW',
        clientHeight: settingsRail.clientHeight,
        scrollHeight: settingsRail.scrollHeight,
      })
    }

    if (settingsRailRect && matrixPanelRect && settingsRailRect.bottom > matrixPanelRect.top + 1) {
      layoutInvariants.push({
        code: 'SETTINGS_HEALTH_RAIL_OVERLAP',
        railBottom: Math.round(settingsRailRect.bottom),
        matrixTop: Math.round(matrixPanelRect.top),
      })
    }

    if (
      settings
      && (
        settings.scrollHeight > settings.clientHeight + 1
        || (settingsRect && logPanelRect && logPanelRect.bottom > settingsRect.bottom + 1)
      )
    ) {
      layoutInvariants.push({
        code: 'SETTINGS_GRID_OVERFLOW',
        clientHeight: settings.clientHeight,
        scrollHeight: settings.scrollHeight,
        settingsBottom: settingsRect ? Math.round(settingsRect.bottom) : null,
        logBottom: logPanelRect ? Math.round(logPanelRect.bottom) : null,
      })
    }

    if (partiallyClippedRows.length > 0) {
      const firstRect = partiallyClippedRows[0].getBoundingClientRect()
      layoutInvariants.push({
        code: 'SETTINGS_MATRIX_ROW_PARTIALLY_CLIPPED',
        count: partiallyClippedRows.length,
        first: {
          top: Math.round(firstRect.top),
          bottom: Math.round(firstRect.bottom),
          matrixBottom: Math.round(matrixRect.bottom),
          text: partiallyClippedRows[0].textContent?.trim().replace(/\s+/g, ' ').slice(0, 120) ?? '',
        },
      })
    }

    if (clippedDrawerCards.length > 0) {
      layoutInvariants.push({
        code: 'SETTINGS_DRAWER_CARD_CLIPPED',
        count: clippedDrawerCards.length,
      })
    }

    if (unnamedToggles.length > 0) {
      accessibilityInvariants.push({
        code: 'SETTINGS_TOGGLE_UNNAMED',
        count: unnamedToggles.length,
      })
    }
  }

  if (location.pathname === '/accounts') {
    const saveNote = document.querySelector('.v15-account-save-note')
    const saveNoteRect = saveNote?.getBoundingClientRect() ?? null
    const overlappingInputs = saveNoteRect
      ? Array.from(document.querySelectorAll('.v15-account-form-grid input'))
        .filter(isVisible)
        .filter((input) => input.getBoundingClientRect().bottom > saveNoteRect.top + 1)
      : []

    if (overlappingInputs.length > 0) {
      const inputRect = overlappingInputs[0].getBoundingClientRect()
      layoutInvariants.push({
        code: 'ACCOUNT_EDITOR_STATUS_OVERLAP',
        count: overlappingInputs.length,
        first: {
          inputBottom: Math.round(inputRect.bottom),
          statusTop: Math.round(saveNoteRect.top),
          label: overlappingInputs[0].closest('label')?.querySelector('span')?.textContent?.trim() ?? '',
        },
      })
    }
  }

  const homeElement = document.querySelector('.v15-home')
  const candidateElement = document.querySelector('.v15-candidate')
  const homeStyle = homeElement ? getComputedStyle(homeElement) : null
  const candidateStyle = candidateElement ? getComputedStyle(candidateElement) : null
  const settingsGroups = location.pathname === '/settings'
    ? Array.from(document.querySelectorAll('.v15-settings-group')).map((group) => {
      const rect = group.getBoundingClientRect()
      const style = getComputedStyle(group)
      return {
        title: group.querySelector('.v15-settings-group-title strong')?.textContent?.trim() ?? '',
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        height: Math.round(rect.height),
        minHeight: style.minHeight,
        scrollHeight: group.scrollHeight,
      }
    })
    : []

  return {
    pathname: location.pathname,
    search: location.search,
    viewport: { width: innerWidth, height: innerHeight },
    document: {
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      clientHeight: document.documentElement.clientHeight,
      scrollHeight: document.documentElement.scrollHeight,
      bodyClientWidth: document.body.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
    },
    hasBodyHorizontalOverflow:
      document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 ||
      document.body.scrollWidth > document.body.clientWidth + 1,
    selected: {
      appStage: rectFor('.app-stage'),
      navRail: rectFor('.nav-rail'),
      topbar: rectFor('.topbar'),
      topbarStatusGrid: rectFor('.topbar-status-grid'),
      main: rectFor('main'),
      settings: rectFor('.v15-settings'),
      settingsRail: rectFor('.v15-settings-rail'),
      settingsDrawer: rectFor('.v15-settings-drawer'),
      settingsMatrixPanel: rectFor('.v15-settings-matrix-panel'),
      settingsMatrix: rectFor('.v15-settings-matrix'),
      settingsLogPanel: rectFor('.v15-settings-log-panel'),
      settingsGridRows: document.querySelector('.v15-settings')
        ? getComputedStyle(document.querySelector('.v15-settings')).gridTemplateRows
        : null,
      settingsGroups,
      inspectionDrawer: rectFor('.inspection-drawer, .v15-candidate-drawer, .v15-library-drawer, .v15-settings-drawer'),
      palette: rectFor('.palette'),
      home: rectFor('.v15-home'),
      homeContext: rectFor('.v15-home-context-strip, .v15-discovery-run-strip'),
      candidate: rectFor('.v15-candidate'),
      candidateLedger: rectFor('.v15-candidate-ledger-panel'),
      libraryLedger: rectFor('.v15-library-ledger-panel'),
      homeGrid: homeStyle ? {
        className: homeElement.className,
        selectorMatches: homeElement.matches('.v15-home.has-context'),
        columns: homeStyle.gridTemplateColumns,
        rows: homeStyle.gridTemplateRows,
        areas: homeStyle.gridTemplateAreas,
      } : null,
      candidateGrid: candidateStyle ? {
        className: candidateElement.className,
        columns: candidateStyle.gridTemplateColumns,
        rows: candidateStyle.gridTemplateRows,
        areas: candidateStyle.gridTemplateAreas,
      } : null,
    },
    outOfViewport,
    narrowText,
    smallControls,
    layoutInvariants,
    accessibilityInvariants,
  }
}

async function navigate(client, url) {
  const loaded = client.waitFor('Page.loadEventFired', 12000).catch(() => null)
  await client.send('Page.navigate', { url })
  await loaded
  await waitForReferenceShell(client, url)
}

async function waitForReferenceShell(client, url, timeoutMs = 12000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const shellVisible = await evaluate(client, `Boolean(document.querySelector('.app-shell.v15-reference-shell'))`).catch(() => false)
    if (shellVisible) return
    await delay(100)
  }
  throw new Error(`Timed out waiting for the V15 reference shell after navigating to ${url}.`)
}

async function evaluate(client, expression) {
  const result = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  })
  if (result.exceptionDetails) {
    const details = result.exceptionDetails
    const description = details.exception?.description || details.text || 'Runtime.evaluate failed'
    throw new Error(description)
  }
  return result.result.value
}

async function screenshot(client, screenshotPath) {
  const result = await client.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  await writeFile(screenshotPath, Buffer.from(result.data, 'base64'))
}

async function pressControlK(client) {
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Control',
    code: 'ControlLeft',
    windowsVirtualKeyCode: 17,
    nativeVirtualKeyCode: 17,
    modifiers: 2,
  })
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'k',
    code: 'KeyK',
    windowsVirtualKeyCode: 75,
    nativeVirtualKeyCode: 75,
    modifiers: 2,
  })
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'k',
    code: 'KeyK',
    windowsVirtualKeyCode: 75,
    nativeVirtualKeyCode: 75,
    modifiers: 2,
  })
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Control',
    code: 'ControlLeft',
    windowsVirtualKeyCode: 17,
    nativeVirtualKeyCode: 17,
    modifiers: 0,
  })
}

function drawerCycleExpression(config) {
  if (!document.querySelector(config.drawerSelector)) {
    const open = document.querySelector(config.openSelector)
    if (!open) return Promise.resolve({ passed: false, reason: 'drawer-opener-missing' })
    open.click()
    return new Promise((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve(drawerCycleExpression(config)))
      })
    })
  }

  const drawer = document.querySelector(config.drawerSelector)
  const close = document.querySelector(config.closeSelector)
  if (!drawer || !close) {
    return Promise.resolve({
      passed: false,
      reason: !drawer ? 'drawer-missing' : 'close-control-missing',
    })
  }

  close.click()
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const drawerClosed = document.querySelector(config.drawerSelector) === null
        const open = document.querySelector(config.openSelector)
        const focusReturned = document.activeElement === open
        if (!drawerClosed || !open) {
          resolve({ passed: false, drawerClosed, openerPresent: Boolean(open), focusReturned })
          return
        }
        open.click()
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const reopenedDrawer = document.querySelector(config.drawerSelector)
            const focusEntered = reopenedDrawer?.contains(document.activeElement) ?? false
            resolve({
              passed: reopenedDrawer !== null && focusEntered,
              drawerClosed,
              openerPresent: true,
              focusReturned,
              focusEntered,
            })
          })
        })
      })
    })
  })
}

function interactionClosureExpression(routeName) {
  if (routeName === 'home') {
    const buttons = Array.from(document.querySelectorAll('.v15-log-head button'))
    const warning = buttons.find((button) => button.textContent?.trim() === '警告')
    if (!warning) return Promise.resolve({ passed: false, reason: 'home-warning-filter-missing' })
    warning.click()
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const rows = Array.from(document.querySelectorAll('.v15-log-row'))
      const canvas = document.querySelector('.resource-flow')
      const density = canvas?.querySelector('.canvas-tools button:first-of-type')
      const zoom = canvas?.querySelector('.canvas-tools button:last-of-type')
      const beforeZoom = canvas?.querySelector('.canvas-tools span')?.textContent
      density?.click()
      zoom?.click()
      const canvasPassed = !canvas || (density?.getAttribute('aria-pressed') === 'true' && canvas.querySelector('.canvas-tools span')?.textContent !== beforeZoom)
      resolve({
        passed: warning.getAttribute('aria-pressed') === 'true' && rows.every((row) => row.querySelector('.warning')) && canvasPassed,
        pressed: warning.getAttribute('aria-pressed'),
        rowCount: rows.length,
        canvasPassed,
      })
    })))
  }
  if (routeName === 'accounts') {
    const filter = Array.from(document.querySelectorAll('.v15-account-toolbar-actions button'))
      .find((button) => button.textContent?.includes('筛选'))
    if (!filter) return Promise.resolve({ passed: false, reason: 'account-filter-missing' })
    filter.click()
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const status = document.querySelector('.v15-account-action-status')
      resolve({ passed: Boolean(status?.textContent?.includes('查询 API')), status: status?.textContent ?? null })
    })))
  }
  if (routeName === 'execution') {
    const buttons = Array.from(document.querySelectorAll('.v15-execution-log-head button'))
    const cancel = buttons.find((button) => ['取消待执行', '取消等待'].includes(button.textContent?.trim() ?? ''))
    const running = document.body.textContent?.includes('running') || document.body.textContent?.includes('执行中')
    return Promise.resolve({ passed: !running || !cancel, running, cancelLabel: cancel?.textContent?.trim() ?? null })
  }
  if (routeName === 'candidates') {
    const pause = Array.from(document.querySelectorAll('.v15-candidate-activity-head button'))
      .find((button) => button.textContent?.includes('暂停自动刷新'))
    const autoRefreshStatus = document.getElementById('candidate-auto-refresh-status')
    return Promise.resolve({
      passed: Boolean(
        pause?.disabled
        && pause.title.includes('按需刷新')
        && pause.getAttribute('aria-label')?.includes('未启动自动刷新')
        && autoRefreshStatus?.textContent?.includes('按需刷新')
      ),
      disabled: pause?.disabled ?? null,
      title: pause?.title ?? null,
      autoRefreshStatus: autoRefreshStatus?.textContent ?? null,
    })
  }
  if (routeName === 'settings') {
    const warning = Array.from(document.querySelectorAll('.v15-settings-log-tabs button'))
      .find((button) => button.textContent?.trim() === '警告')
    const select = document.querySelector('.v15-settings-log-toolbar select')
    if (!warning || !select) return Promise.resolve({ passed: false, reason: 'settings-log-filter-missing' })
    const allRows = Array.from(document.querySelectorAll('.v15-settings-log-row:not(.head)'))
    const expectedWarningCount = allRows.filter((row) => row.textContent?.includes('警告')).length
    warning.click()
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const warningRows = Array.from(document.querySelectorAll('.v15-settings-log-row:not(.head)'))
      const noWarningMessage = document.querySelector('.v15-settings-log-empty strong')?.textContent?.includes('当前筛选无日志')
      const warningPassed = warning.getAttribute('aria-pressed') === 'true' && (
        expectedWarningCount === 0
          ? noWarningMessage
          : warningRows.length === expectedWarningCount && warningRows.every((row) => row.textContent?.includes('警告'))
      )
      const component = warningRows[0]?.querySelectorAll('span')[2]?.textContent?.trim()
      if (component) {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
        setter?.call(select, component)
        select.dispatchEvent(new Event('change', { bubbles: true }))
      }
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const componentRows = Array.from(document.querySelectorAll('.v15-settings-log-row:not(.head)'))
        const componentPassed = !component || (
          select.value === component
          && componentRows.length > 0
          && componentRows.every((row) => row.textContent?.includes('警告') && row.textContent?.includes(component))
        )
        const clear = Array.from(document.querySelectorAll('.v15-settings-log-toolbar button'))
          .find((button) => button.textContent?.includes('清空视图'))
        const all = Array.from(document.querySelectorAll('.v15-settings-log-tabs button'))
          .find((button) => button.textContent?.trim() === '全部')
        if (!warningPassed || !componentPassed || !clear || !all) {
          resolve({
            passed: false,
            warningPressed: warning.getAttribute('aria-pressed'),
            component: select.value,
            expectedWarningCount,
            rowCount: componentRows.length,
            clearEnabled: clear ? !clear.disabled : null,
          })
          return
        }
        all.click()
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const restoredBeforeClear = Array.from(document.querySelectorAll('.v15-settings-log-row:not(.head)'))
          if (restoredBeforeClear.length === 0 || clear.disabled) {
            resolve({
              passed: false,
              warningPressed: warning.getAttribute('aria-pressed'),
              component: select.value,
              expectedWarningCount,
              rowCount: componentRows.length,
              restoredBeforeClear: restoredBeforeClear.length,
              clearEnabled: !clear.disabled,
            })
            return
          }
          clear.click()
          requestAnimationFrame(() => requestAnimationFrame(() => {
            const clearedMessage = document.querySelector('.v15-settings-log-empty strong')?.textContent
            const status = document.querySelector('.v15-settings-autosave')
            all.click()
            requestAnimationFrame(() => requestAnimationFrame(() => {
              const restoredRows = Array.from(document.querySelectorAll('.v15-settings-log-row:not(.head)'))
              resolve({
                passed: clearedMessage?.includes('当前视图已清空')
                  && status?.getAttribute('role') === 'status'
                  && status.textContent?.includes('已清空当前本地视图')
                  && restoredRows.length > 0,
                warningPressed: warning.getAttribute('aria-pressed'),
                component: select.value,
                expectedWarningCount,
                rowCount: componentRows.length,
                clearedMessage: clearedMessage ?? null,
                statusRole: status?.getAttribute('role') ?? null,
                restoredRowCount: restoredRows.length,
              })
            }))
          }))
        }))
      }))
    })))
  }
  return Promise.resolve({ passed: true, skipped: true })
}

function paletteKeyboardExpression() {
  const dialog = document.querySelector('[role="dialog"][aria-label="命令面板"]')
  const input = dialog?.querySelector('input[role="combobox"]')
  const trigger = document.querySelector('.command-composer')
  if (!dialog || !input || document.activeElement !== input) {
    return Promise.resolve({ passed: false, reason: 'palette-focus-not-entered' })
  }
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
  return new Promise((resolve) => requestAnimationFrame(() => {
    const focusContained = dialog.contains(document.activeElement)
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    requestAnimationFrame(() => requestAnimationFrame(() => resolve({
      passed: focusContained && !document.querySelector('[role="dialog"][aria-label="命令面板"]') && document.activeElement === trigger,
      focusContained,
      closed: !document.querySelector('[role="dialog"][aria-label="命令面板"]'),
      focusReturned: document.activeElement === trigger,
    })))
  }))
}

function reducedMotionExpression() {
  const toMilliseconds = (value) => value
    .split(',')
    .map((part) => part.trim())
    .map((part) => part.endsWith('ms') ? Number.parseFloat(part) : Number.parseFloat(part) * 1000)
    .filter(Number.isFinite)

  const offenders = []
  for (const element of Array.from(document.querySelectorAll('.v15-reference-shell *')).slice(0, 2400)) {
    const style = getComputedStyle(element)
    const animationActive = style.animationName.split(',').some((name) => name.trim() !== 'none')
    const animationDuration = Math.max(0, ...toMilliseconds(style.animationDuration))
    const transitionDuration = Math.max(0, ...toMilliseconds(style.transitionDuration))
    if ((animationActive && animationDuration > 0.02) || transitionDuration > 0.02) {
      offenders.push({
        tag: element.tagName.toLowerCase(),
        className: String(element.className || '').slice(0, 120),
        animationName: style.animationName,
        animationDuration,
        transitionDuration,
      })
      if (offenders.length >= 12) break
    }
  }

  const mediaMatches = matchMedia('(prefers-reduced-motion: reduce)').matches
  return {
    passed: mediaMatches && offenders.length === 0,
    mediaMatches,
    offenders,
  }
}

function prepareKeywordPlanExpression(query) {
  const input = document.querySelector('[role="dialog"][aria-label="命令面板"] input[role="combobox"]')
  if (!input) return Promise.resolve({ passed: false, reason: 'command-input-missing' })

  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, query)
  input.dispatchEvent(new Event('input', { bubbles: true }))

  return new Promise((resolve) => {
    const startedAt = Date.now()

    requestAnimationFrame(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }))
    })

    const timer = setInterval(() => {
      const preview = document.querySelector('.search-plan-preview')
      const planStatus = preview?.getAttribute('data-plan-status') ?? null
      const primary = preview?.querySelector('.search-plan-primary')
      const routeCount = preview?.querySelectorAll('.search-plan-routes li').length ?? 0
      const statusMessage = preview?.querySelector('.search-plan-action-status')?.textContent?.trim() ?? null
      const timedOut = Date.now() - startedAt > 30000
      const finished = planStatus === 'ready' || planStatus === 'error' || timedOut
      if (!finished) return

      clearInterval(timer)
      const primaryLabel = primary?.textContent?.trim() ?? null
      resolve({
        passed: planStatus === 'ready'
          && routeCount > 0
          && primaryLabel === '开始搜索'
          && primary?.disabled === false,
        timedOut,
        planStatus,
        primaryLabel,
        primaryDisabled: primary?.disabled ?? null,
        routeCount,
        statusMessage,
      })
    }, 25)
  })
}

function startKeywordDiscoveryExpression(requireRunning) {
  const input = document.querySelector('[role="dialog"][aria-label="命令面板"] input[role="combobox"]')
  if (!input) return Promise.resolve({ passed: false, reason: 'command-input-missing' })

  return new Promise((resolve) => {
    const startedAt = Date.now()
    requestAnimationFrame(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }))
    })

    const timer = setInterval(() => {
      const dialogOpen = Boolean(document.querySelector('[role="dialog"][aria-label="命令面板"]'))
      const runStrip = document.querySelector('.v15-discovery-run-strip')
      const params = new URLSearchParams(location.search)
      const taskId = params.get('task')
      const runId = params.get('run')
      const timedOut = Date.now() - startedAt > 15000
      const started = !dialogOpen && (
        requireRunning
          ? Boolean(runStrip?.classList.contains('running'))
          : Boolean(runStrip || taskId)
      )
      if (!started && !timedOut) return

      clearInterval(timer)
      resolve({
        passed: started && !timedOut,
        timedOut,
        dialogOpen,
        pathname: location.pathname,
        taskId,
        runId,
        runStatusClass: runStrip?.className ?? null,
        runningVisible: runStrip?.classList.contains('running') ?? false,
      })
    }, 25)
  })
}

function keywordOutcomeExpression(expected) {
  return new Promise((resolve) => {
    let sawRunningState = Boolean(document.querySelector('.v15-discovery-run-strip.running'))
    const startedAt = Date.now()

    const timer = setInterval(async () => {
      const runStrip = document.querySelector('.v15-discovery-run-strip')
      sawRunningState ||= Boolean(runStrip?.classList.contains('running'))
      const params = new URLSearchParams(location.search)
      const taskId = params.get('task')
      const runId = params.get('run')
      const candidatePageComplete = location.pathname === '/candidates' && Boolean(taskId && runId)
      const manualPageComplete = expected === 'manual'
        && location.pathname === '/execution'
        && Boolean(taskId && runId)
      const complete = candidatePageComplete || manualPageComplete
      const failed = runStrip?.classList.contains('failed') ?? false
      const timedOut = Date.now() - startedAt > 60000
      if (!complete && !failed && !timedOut) return

      clearInterval(timer)
      const scopeTitle = document.querySelector('.v15-candidate-scope-copy strong')?.textContent?.trim() ?? null
      const scopeRun = document.querySelector('.v15-candidate-scope-copy small')?.textContent?.trim() ?? null
      const currentScope = document.querySelector('.v15-candidate-scope-switch button[aria-pressed="true"]')?.textContent?.trim() ?? null
      const providerBoundary = document.querySelector('.v15-candidate-scopebar > p')?.textContent?.trim()
        ?? runStrip?.querySelector('p')?.textContent?.trim()
        ?? null
      const renderedCandidateCount = document.querySelectorAll('.v15-candidate-row').length
      const localMatchText = document.querySelector('.v15-candidate-local-matches strong')?.textContent?.trim() ?? null
      const manualRelay = document.querySelector('.v15-execution-search-relay')
      const manualAction = manualRelay?.querySelector('a')
      const manualActionText = manualAction?.textContent?.trim() ?? null
      const manualActionHref = manualAction?.getAttribute('href') ?? null
      let apiCandidateCount = null
      let runStatus = null
      let taskStatus = null
      let generalWebConfigured = null
      let localMatchCount = null
      let planStatuses = []
      if (taskId && runId) {
        try {
          const search = new URLSearchParams({ task: taskId, run: runId, scope: 'current' })
          const [candidateResponse, runResponse, dashboardResponse] = await Promise.all([
            fetch(`/api/candidates?${search}`),
            fetch(`/api/runs/${encodeURIComponent(runId)}`),
            fetch('/api/dashboard'),
          ])
          if (candidateResponse.ok) apiCandidateCount = (await candidateResponse.json()).length
          if (runResponse.ok) {
            const run = await runResponse.json()
            runStatus = run.status
            planStatuses = (run.search_plan?.steps ?? []).map((step) => `${step.source_id}:${step.route_status}`)
          }
          if (dashboardResponse.ok) {
            const dashboard = await dashboardResponse.json()
            const task = dashboard.tasks.find((item) => item.task_id === taskId)
            const focused = dashboard.focused_discovery?.task?.task_id === taskId
              ? dashboard.focused_discovery
              : null
            taskStatus = task?.status ?? null
            generalWebConfigured = focused?.general_web_configured ?? null
            localMatchCount = focused?.local_matches?.length ?? null
          }
        } catch {
          // The result below remains failed when runtime evidence cannot be read.
        }
      }

      const candidatePassed = expected === 'candidate'
        && complete
        && sawRunningState
        && ['succeeded', 'partial_failure'].includes(runStatus)
        && apiCandidateCount > 0
        && renderedCandidateCount === apiCandidateCount
        && currentScope === '本次运行'
      const manualPassed = expected === 'manual'
        && manualPageComplete
        && runStatus === 'waiting_human'
        && taskStatus === 'waiting_human'
        && generalWebConfigured === false
        && planStatuses.some((status) => status.endsWith(':manual_required'))
        && apiCandidateCount === 0
        && Boolean(manualRelay)
        && Boolean(manualActionText)
        && Boolean(manualActionHref)
      const localPassed = expected === 'local'
        && complete
        && localMatchCount > 0
        && planStatuses.some((status) => status === 'local_catalog:found')
        && localMatchText?.includes(`本地已有 ${localMatchCount} 项`)

      resolve({
        passed: !failed && !timedOut && (candidatePassed || manualPassed || localPassed),
        expected,
        timedOut,
        failed,
        sawRunningState,
        pathname: location.pathname,
        taskId,
        runId,
        scopeTitle,
        scopeRun,
        currentScope,
        providerBoundary,
        renderedCandidateCount,
        apiCandidateCount,
        runStatus,
        taskStatus,
        generalWebConfigured,
        localMatchCount,
        localMatchText,
        manualActionText,
        manualActionHref,
        planStatuses,
      })
    }, 25)
  })
}

async function run() {
  await rm(outputDir, { recursive: true, force: true })
  await mkdir(outputDir, { recursive: true })
  await rm(userDataDir, { recursive: true, force: true })
  await mkdir(userDataDir, { recursive: true })

  const chrome = spawn(findChrome(), [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    'about:blank',
  ], {
    stdio: ['ignore', 'ignore', 'pipe'],
  })

  try {
    const target = await waitForJson(`http://127.0.0.1:${port}/json/new?about:blank`, 12000).catch(async () => {
      const tabs = await waitForJson(`http://127.0.0.1:${port}/json/list`, 12000)
      return tabs.find((tab) => tab.type === 'page')
    })

    if (!target?.webSocketDebuggerUrl) throw new Error('Unable to create a Chrome page target for UI audit.')

    const client = new CdpClient(target.webSocketDebuggerUrl)
    await client.connect()
    await client.send('Page.enable')
    await client.send('Runtime.enable')
    await client.send('Log.enable')

    const browserMessages = []
    client.on('Runtime.consoleAPICalled', (event) => {
      if (['error', 'warning'].includes(event.type)) {
        browserMessages.push({ type: event.type, text: event.args?.map((arg) => arg.value ?? arg.description ?? '').join(' ').slice(0, 400) })
      }
    })
    client.on('Runtime.exceptionThrown', (event) => {
      browserMessages.push({ type: 'exception', text: String(event.exceptionDetails?.text || event.exceptionDetails?.exception?.description || '').slice(0, 500) })
    })
    client.on('Log.entryAdded', (event) => {
      if (['error', 'warning'].includes(event.entry?.level)) {
        browserMessages.push({ type: event.entry.level, text: String(event.entry.text || '').slice(0, 400), source: event.entry.source })
      }
    })

    const results = []

    for (const viewport of viewports) {
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: false,
      })

      for (const route of routes) {
        const messageStart = browserMessages.length
        await navigate(client, `${baseUrl}${route.path}`)
        await delay(500)
        const metrics = await evaluate(client, `(${auditExpression.toString()})()`)
        if (!metrics.selected.appStage) {
          metrics.appLoaded = false
        }
        if (viewport.label === '1440x900' && ['home', 'accounts', 'execution', 'candidates', 'settings'].includes(route.name)) {
          metrics.interactionClosure = await evaluate(client, `(${interactionClosureExpression.toString()})(${JSON.stringify(route.name)})`)
          if (!metrics.interactionClosure.passed) metrics.accessibilityInvariants.push({ code: 'INTERACTION_CLOSURE_FAILED', route: route.name, ...metrics.interactionClosure })
        }
        const screenshotPath = path.join(outputDir, `${route.name}-${viewport.label}.png`)
        await screenshot(client, screenshotPath)
        const drawerConfig = viewport.width < 1536 ? compactDrawerCycles[route.name] : null
        if (drawerConfig) {
          const drawerCycle = await evaluate(client, `(${drawerCycleExpression.toString()})(${JSON.stringify(drawerConfig)})`)
          metrics.drawerCycle = drawerCycle
          if (!drawerCycle.passed) {
            metrics.layoutInvariants.push({
              code: 'COMPACT_DRAWER_CYCLE_FAILED',
              route: route.name,
              ...drawerCycle,
            })
          } else {
            await delay(100)
            const drawerOpenMetrics = await evaluate(client, `(${auditExpression.toString()})()`)
            const drawerScreenshotPath = path.join(outputDir, `${route.name}-${viewport.label}-drawer-open.png`)
            await screenshot(client, drawerScreenshotPath)
            metrics.drawerOpenAudit = {
              screenshotPath: drawerScreenshotPath,
              hasBodyHorizontalOverflow: drawerOpenMetrics.hasBodyHorizontalOverflow,
              outOfViewport: drawerOpenMetrics.outOfViewport.length,
              narrowText: drawerOpenMetrics.narrowText.length,
              smallControls: drawerOpenMetrics.smallControls.length,
              layoutInvariants: drawerOpenMetrics.layoutInvariants.length,
              accessibilityInvariants: drawerOpenMetrics.accessibilityInvariants.length,
            }
            const taskSurfaceKey = route.name === 'candidates'
              ? 'candidateLedger'
              : route.name === 'library'
                ? 'libraryLedger'
                : null
            if (taskSurfaceKey) {
              const closedWidth = metrics.selected[taskSurfaceKey]?.width ?? null
              const openWidth = drawerOpenMetrics.selected[taskSurfaceKey]?.width ?? null
              metrics.drawerOpenAudit.taskSurface = { closedWidth, openWidth }
              if (closedWidth !== null && openWidth !== null && openWidth + 1 < closedWidth) {
                metrics.layoutInvariants.push({
                  code: 'COMPACT_DRAWER_TASK_SURFACE_SHRANK',
                  route: route.name,
                  closedWidth,
                  openWidth,
                })
              }
            }
            if (drawerOpenMetrics.hasBodyHorizontalOverflow) {
              metrics.layoutInvariants.push({ code: 'DRAWER_OPEN_BODY_OVERFLOW', route: route.name })
            }
            metrics.outOfViewport.push(...drawerOpenMetrics.outOfViewport.map((item) => ({ ...item, state: 'drawer-open' })))
            metrics.narrowText.push(...drawerOpenMetrics.narrowText.map((item) => ({ ...item, state: 'drawer-open' })))
            metrics.smallControls.push(...drawerOpenMetrics.smallControls.map((item) => ({ ...item, state: 'drawer-open' })))
            metrics.layoutInvariants.push(...drawerOpenMetrics.layoutInvariants.map((item) => ({ ...item, state: 'drawer-open' })))
            metrics.accessibilityInvariants.push(...drawerOpenMetrics.accessibilityInvariants.map((item) => ({ ...item, state: 'drawer-open' })))
          }
        }

        results.push({
          route: route.name,
          path: route.path,
          viewport: viewport.label,
          metrics,
          messages: browserMessages.slice(messageStart),
          screenshotPath,
        })
      }

      if (includeOverlays) {
        const messageStart = browserMessages.length
        await navigate(client, `${baseUrl}${workbenchHomePath}`)
        await delay(500)
        await pressControlK(client)
        await delay(300)
        const metrics = await evaluate(client, `(${auditExpression.toString()})()`)
        if (!metrics.selected.appStage) {
          metrics.appLoaded = false
        }
        const screenshotPath = path.join(outputDir, `command-palette-${viewport.label}.png`)
        await screenshot(client, screenshotPath)
        metrics.paletteKeyboard = await evaluate(client, `(${paletteKeyboardExpression.toString()})()`)
        if (!metrics.paletteKeyboard.passed) metrics.accessibilityInvariants.push({ code: 'PALETTE_KEYBOARD_FAILED', ...metrics.paletteKeyboard })
        results.push({
          route: 'command-palette',
          path: 'overlay',
          viewport: viewport.label,
          metrics,
          messages: browserMessages.slice(messageStart),
          screenshotPath,
        })
      }

      const reducedMotionMessageStart = browserMessages.length
      await client.send('Emulation.setEmulatedMedia', {
        media: '',
        features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
      })
      await navigate(client, `${baseUrl}${workbenchHomePath}`)
      await delay(150)
      const reducedMotionMetrics = await evaluate(client, `(${auditExpression.toString()})()`)
      reducedMotionMetrics.reducedMotion = await evaluate(client, `(${reducedMotionExpression.toString()})()`)
      if (!reducedMotionMetrics.reducedMotion.passed) {
        reducedMotionMetrics.accessibilityInvariants.push({
          code: 'REDUCED_MOTION_FAILED',
          ...reducedMotionMetrics.reducedMotion,
        })
      }
      const reducedMotionScreenshotPath = path.join(outputDir, `reduced-motion-${viewport.label}.png`)
      await screenshot(client, reducedMotionScreenshotPath)
      results.push({
        route: 'reduced-motion',
        path: workbenchHomePath,
        viewport: viewport.label,
        metrics: reducedMotionMetrics,
        messages: browserMessages.slice(reducedMotionMessageStart),
        screenshotPath: reducedMotionScreenshotPath,
      })
      await client.send('Emulation.setEmulatedMedia', {
        media: '',
        features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
      })
    }

    if (includeKeywordFlow) {
      const keywordFlows = [
        {
          id: 'github-candidates',
          query: 'GitHub 408 知识图谱',
          expected: 'candidate',
          requireRunning: true,
        },
        {
          id: 'wechat-manual',
          query: '去微信公众号“牛南山”搜索“王道教材”',
          expected: 'manual',
          requireRunning: false,
        },
        {
          id: 'local-match',
          query: '操作系统',
          expected: 'local',
          requireRunning: false,
        },
      ]

      for (const viewport of viewports) {
        await client.send('Emulation.setDeviceMetricsOverride', {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          mobile: false,
        })

        for (const flow of keywordFlows) {
          await navigate(client, `${baseUrl}${workbenchHomePath}`)
          await pressControlK(client)
          await delay(100)

          let messageStart = browserMessages.length
          const planFlow = await evaluate(
            client,
            `(${prepareKeywordPlanExpression.toString()})(${JSON.stringify(flow.query)})`,
          )
          const planMetrics = await evaluate(client, `(${auditExpression.toString()})()`)
          planMetrics.keywordPlan = planFlow
          if (!planFlow.passed) {
            planMetrics.accessibilityInvariants.push({
              code: 'KEYWORD_PLAN_PREVIEW_FAILED',
              flow: flow.id,
              ...planFlow,
            })
          }
          const planScreenshotPath = path.join(outputDir, `keyword-${flow.id}-plan-${viewport.label}.png`)
          await screenshot(client, planScreenshotPath)
          results.push({
            route: `keyword-${flow.id}-plan`,
            path: 'command-palette-plan-preview',
            viewport: viewport.label,
            metrics: planMetrics,
            messages: browserMessages.slice(messageStart),
            screenshotPath: planScreenshotPath,
          })
          if (!planFlow.passed) continue

          messageStart = browserMessages.length
          const startFlow = await evaluate(
            client,
            `(${startKeywordDiscoveryExpression.toString()})(${JSON.stringify(flow.requireRunning)})`,
          )
          if (flow.requireRunning) {
            const runningMetrics = await evaluate(client, `(${auditExpression.toString()})()`)
            runningMetrics.keywordStart = startFlow
            if (!startFlow.passed || !startFlow.runningVisible) {
              runningMetrics.accessibilityInvariants.push({
                code: 'KEYWORD_RUNNING_STATE_FAILED',
                flow: flow.id,
                ...startFlow,
              })
            }
            const runningScreenshotPath = path.join(outputDir, `keyword-${flow.id}-running-${viewport.label}.png`)
            await screenshot(client, runningScreenshotPath)
            results.push({
              route: `keyword-${flow.id}-running`,
              path: `${runningMetrics.pathname}${runningMetrics.search}`,
              viewport: viewport.label,
              metrics: runningMetrics,
              messages: browserMessages.slice(messageStart),
              screenshotPath: runningScreenshotPath,
            })
          }
          if (!startFlow.passed) continue

          messageStart = browserMessages.length
          const outcomeFlow = await evaluate(
            client,
            `(${keywordOutcomeExpression.toString()})(${JSON.stringify(flow.expected)})`,
          )
          await delay(100)
          const outcomeMetrics = await evaluate(client, `(${auditExpression.toString()})()`)
          outcomeMetrics.keywordOutcome = outcomeFlow
          if (!outcomeFlow.passed) {
            outcomeMetrics.accessibilityInvariants.push({
              code: 'KEYWORD_DISCOVERY_FLOW_FAILED',
              flow: flow.id,
              ...outcomeFlow,
            })
          }
          const outcomeScreenshotPath = path.join(outputDir, `keyword-${flow.id}-${flow.expected}-${viewport.label}.png`)
          await screenshot(client, outcomeScreenshotPath)
          results.push({
            route: `keyword-${flow.id}-${flow.expected}`,
            path: `${outcomeMetrics.pathname}${outcomeMetrics.search}`,
            viewport: viewport.label,
            metrics: outcomeMetrics,
            messages: browserMessages.slice(messageStart),
            screenshotPath: outcomeScreenshotPath,
          })
        }
      }
    }

    const keywordStatesPerViewport = includeKeywordFlow ? 7 : 0
    const expectedResultCount = viewports.length * (
      routes.length
      + (includeOverlays ? 1 : 0)
      + 1
      + keywordStatesPerViewport
    )
    const resultKeys = results.map((result) => `${result.viewport}:${result.route}`)
    const uniqueResultKeys = new Set(resultKeys)
    if (uniqueResultKeys.size !== resultKeys.length) {
      throw new Error(`AUDIT_RESULT_MATRIX_DUPLICATE: expected unique route/viewport states, received ${resultKeys.length - uniqueResultKeys.size} duplicate(s).`)
    }
    if (results.length !== expectedResultCount) {
      throw new Error(`AUDIT_RESULT_MATRIX_INCOMPLETE: expected ${expectedResultCount} states, received ${results.length}.`)
    }

    client.close()

    const summary = {
      generatedAt: new Date().toISOString(),
      baseUrl,
      outputDir,
      counts: {
        pages: results.length,
        messages: results.reduce((sum, result) => sum + result.messages.length, 0),
        bodyHorizontalOverflow: results.filter((result) => result.metrics.hasBodyHorizontalOverflow).length,
        outOfViewport: results.reduce((sum, result) => sum + result.metrics.outOfViewport.length, 0),
        narrowText: results.reduce((sum, result) => sum + result.metrics.narrowText.length, 0),
        smallControls: results.reduce((sum, result) => sum + result.metrics.smallControls.length, 0),
        layoutInvariantFailures: results.reduce((sum, result) => sum + result.metrics.layoutInvariants.length, 0),
        accessibilityInvariantFailures: results.reduce((sum, result) => sum + result.metrics.accessibilityInvariants.length, 0),
        appNotLoaded: results.filter((result) => result.metrics.appLoaded === false).length,
      },
      results,
    }

    const reportPath = path.join(outputDir, 'audit-report.json')
    await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`, 'utf8')

    const compact = results.map((result) => ({
      viewport: result.viewport,
      route: result.route,
      overflow: result.metrics.hasBodyHorizontalOverflow,
      outOfViewport: result.metrics.outOfViewport.length,
      narrowText: result.metrics.narrowText.length,
      smallControls: result.metrics.smallControls.length,
      layoutInvariants: result.metrics.layoutInvariants,
      accessibilityInvariants: result.metrics.accessibilityInvariants,
      messages: result.messages.length,
      screenshot: result.screenshotPath ? path.relative(projectRoot, result.screenshotPath) : null,
    }))

    console.log(JSON.stringify({ reportPath: path.relative(projectRoot, reportPath), counts: summary.counts, compact }, null, 2))
    if (summary.counts.appNotLoaded > 0) {
      throw new Error(`UI audit could not load the app for ${summary.counts.appNotLoaded} page(s). Is the Vite dev server running at ${baseUrl}?`)
    }
    if (summary.counts.messages > 0) {
      throw new Error(`UI audit captured ${summary.counts.messages} console warning/error message(s).`)
    }
    if (summary.counts.bodyHorizontalOverflow > 0) {
      throw new Error(`UI audit found body horizontal overflow on ${summary.counts.bodyHorizontalOverflow} page(s).`)
    }
    if (summary.counts.outOfViewport > 0) {
      throw new Error(`UI audit found ${summary.counts.outOfViewport} out-of-viewport element(s).`)
    }
    if (summary.counts.narrowText > 0) {
      throw new Error(`UI audit found ${summary.counts.narrowText} narrow text element(s).`)
    }
    if (summary.counts.smallControls > 0) {
      throw new Error(`UI audit found ${summary.counts.smallControls} undersized control(s).`)
    }
    if (summary.counts.layoutInvariantFailures > 0) {
      throw new Error(`UI audit found ${summary.counts.layoutInvariantFailures} layout invariant failure(s).`)
    }
    if (summary.counts.accessibilityInvariantFailures > 0) {
      throw new Error(`UI audit found ${summary.counts.accessibilityInvariantFailures} accessibility invariant failure(s).`)
    }
  } finally {
    chrome.kill()
  }
}

run().catch((error) => {
  console.error(error)
  process.exit(1)
})
