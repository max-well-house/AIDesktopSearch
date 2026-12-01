const {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  dialog,
  shell,
  screen,
} = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const appConfig = require('../app.config.json')
const {
  fetchHealth,
  fetchIndexStatus,
  postIndexScan,
  deleteIndexRoot,
    patchRootAutoWatch,
  postIndexWipe,
  postEmbeddingsSmoke,
  postEmbeddingsBackfill,
  postEmbeddingsPause,
  postEmbeddingsResume,
  fetchSearch,
  fetchChatModel,
  putChatModel,
  fetchOllamaSetup,
  postOllamaPull,
  fetchOllamaPull,
  ensureBackend,
  stopBackend,
  waitForChildExit,
} = require('./backendProcess')
const {
  DEFAULT_BOUNDS,
  MIN_WIDTH,
  MIN_HEIGHT,
  clearSavedWindowSize,
} = require('./windowState')
const {
  DEFAULT_LAUNCHER_SHORTCUT,
  getPreferSemanticSearch,
  setPreferSemanticSearch,
  getLauncherShortcut,
  setLauncherShortcut,
  getChatModel,
  setChatModel,
} = require('./prefs')
const { checkForUpdates } = require('./updates')
const { launchInstaller, startOllama, getInstallState } = require('./ollamaSetup')

const RENDERER_DEV_URL = process.env.ELECTRON_RENDERER_URL || 'http://127.0.0.1:5173'
const LAUNCHER_SHORTCUT_FALLBACK = 'Control+Shift+Space'

/** Currently registered accelerator (may differ from preferred if registration failed). */
let activeLauncherShortcut = null

/** Packaged: next to app.asar via extraResources. Dev: repo resources/. */
function getIconPath() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'icon.ico')
  }
  return path.join(__dirname, '..', 'resources', 'icon.ico')
}

let mainWindow = null
let tray = null
let isQuitting = false
/** True after before-quit has finished killing the backend (allows a second app.quit). */
let quitCleanupDone = false
/** Ignore a second Alt+Space handler within this window (system menu + globalShortcut). */
let ignoreToggleUntil = 0

ipcMain.handle('api:health', async () => fetchHealth())
ipcMain.handle('api:index-status', async () => fetchIndexStatus())
ipcMain.handle('api:index-scan', async (_event, folderPath) => {
  if (!folderPath || typeof folderPath !== 'string') {
    return { ok: false, error: 'Folder path required', url: null }
  }
  return postIndexScan(folderPath)
})
ipcMain.handle('api:index-root-delete', async (_event, rootId) => {
  const id = Number(rootId)
  if (!Number.isInteger(id) || id < 1) {
    return { ok: false, error: 'Valid root id required', url: null }
  }
  return deleteIndexRoot(id)
})
ipcMain.handle('api:index-root-auto-watch', async (_event, rootId, autoWatch) => {
  const id = Number(rootId)
  if (!Number.isInteger(id) || id < 1) {
    return { ok: false, error: 'Valid root id required', url: null }
  }
  return patchRootAutoWatch(id, Boolean(autoWatch))
})
ipcMain.handle('api:index-wipe', async () => postIndexWipe())
ipcMain.handle('api:embeddings-smoke', async () => postEmbeddingsSmoke())
ipcMain.handle('api:embeddings-backfill', async () => postEmbeddingsBackfill())
ipcMain.handle('api:embeddings-pause', async () => postEmbeddingsPause())
ipcMain.handle('api:embeddings-resume', async () => postEmbeddingsResume())
ipcMain.handle('api:search', async (_event, query, limit, mode, history) => {
  const q = query == null ? '' : String(query)
  const capped = limit == null ? 50 : Number(limit)
  if (!Number.isFinite(capped) || capped < 1) {
    return { ok: false, error: 'Valid limit required', url: null }
  }
  const searchMode =
    mode == null || mode === '' ? 'auto' : String(mode)
  return fetchSearch(q, Math.min(Math.floor(capped), 200), searchMode, history)
})
ipcMain.handle('api:chat-model', async () => fetchChatModel())
ipcMain.handle('api:chat-model-set', async (_event, model) => {
  const name = model == null ? '' : String(model).trim()
  if (!name) {
    return { ok: false, error: 'Chat model required', url: null }
  }
  const result = await putChatModel(name)
  if (result.ok) {
    setChatModel(name)
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('prefs:chat-model-changed', name)
    }
  }
  return result
})
ipcMain.handle('prefs:get-chat-model', async () => {
  try {
    return { ok: true, chatModel: getChatModel() }
  } catch (err) {
    return { ok: false, error: err.message || String(err) }
  }
})
ipcMain.handle('api:ollama-setup', async () => fetchOllamaSetup())
ipcMain.handle('api:ollama-pull', async () => postOllamaPull())
ipcMain.handle('api:ollama-pull-status', async () => fetchOllamaPull())
ipcMain.handle('ollama:install-status', async () => getInstallState())
ipcMain.handle('ollama:launch-installer', async () => {
  const sendProgress = (payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ollama:install-progress', payload)
    }
  }
  return launchInstaller(sendProgress)
})
ipcMain.handle('ollama:start', async (_event, binaryPath) => {
  return startOllama(binaryPath)
})
ipcMain.handle('api:open-path', async (_event, filePath) => {
  if (!filePath || typeof filePath !== 'string') {
    return { ok: false, error: 'File path required' }
  }
  const resolved = path.resolve(filePath)
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: 'File not found' }
  }
  try {
    const openError = await shell.openPath(resolved)
    if (openError) {
      return { ok: false, error: openError }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err.message || String(err) }
  }
})
ipcMain.handle('prefs:get-open-at-login', async () => {
  try {
    return { ok: true, enabled: getOpenAtLogin() }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
})
ipcMain.handle('prefs:set-open-at-login', async (_event, enabled) => {
  try {
    setOpenAtLogin(Boolean(enabled))
    rebuildTrayMenu()
    return { ok: true, enabled: getOpenAtLogin() }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
})
ipcMain.handle('prefs:get-prefer-semantic', async () => {
  try {
    return { ok: true, enabled: getPreferSemanticSearch() }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
})
ipcMain.handle('prefs:set-prefer-semantic', async (_event, enabled) => {
  try {
    const next = setPreferSemanticSearch(Boolean(enabled))
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('prefs:prefer-semantic-changed', next)
    }
    return { ok: true, enabled: next }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
})
ipcMain.handle('updates:check', async () => {
  try {
    return await checkForUpdates()
  } catch (err) {
    return {
      status: 'error',
      message: err?.message || String(err) || 'Update check failed.',
    }
  }
})
ipcMain.handle('shell:open-external', async (_event, url) => {
  if (!url || typeof url !== 'string') {
    return { ok: false, error: 'URL required' }
  }
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, error: 'Invalid URL' }
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only https links are allowed' }
  }
  try {
    await shell.openExternal(parsed.toString())
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
})
ipcMain.handle('prefs:get-launcher-shortcut', async () => {
  try {
    return {
      ok: true,
      accelerator: activeLauncherShortcut || getLauncherShortcut(),
      preferred: getLauncherShortcut(),
      defaultAccelerator: DEFAULT_LAUNCHER_SHORTCUT,
    }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
})
ipcMain.handle('prefs:set-launcher-shortcut', async (_event, accelerator) => {
  try {
    if (!accelerator || typeof accelerator !== 'string') {
      return { ok: false, error: 'Shortcut required' }
    }
    const result = applyLauncherShortcut(accelerator.trim())
    return {
      ok: result.ok,
      accelerator: result.accelerator,
      preferred: result.preferred,
      defaultAccelerator: DEFAULT_LAUNCHER_SHORTCUT,
      error: result.error,
    }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
})
ipcMain.handle('prefs:reset-launcher-shortcut', async () => {
  try {
    const result = applyLauncherShortcut(DEFAULT_LAUNCHER_SHORTCUT)
    return {
      ok: result.ok,
      accelerator: result.accelerator,
      preferred: result.preferred,
      defaultAccelerator: DEFAULT_LAUNCHER_SHORTCUT,
      error: result.error,
    }
  } catch (err) {
    return { ok: false, error: err?.message || String(err) }
  }
})
ipcMain.handle('dialog:pick-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined, {
    title: 'Choose a folder to index',
    properties: ['openDirectory'],
  })
  if (result.canceled || !result.filePaths?.length) {
    return { ok: false, canceled: true, path: null }
  }
  return { ok: true, canceled: false, path: result.filePaths[0] }
})
ipcMain.handle('launcher:hide', async (_event, opts) => {
  if (opts && opts.scrubNextShow) expectClearBeforeShow = true
  hideLauncher()
})
ipcMain.handle('launcher:show-prepared', async () => {
  if (showPrepResolve) {
    showPrepResolve()
    showPrepResolve = null
  }
})

let expectClearBeforeShow = false
let showPrepResolve = null

function showLauncher() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()

  // After Escape: show invisible, scrub stale compositor frame, then fade in.
  if (expectClearBeforeShow) {
    void showLauncherClean()
    return
  }

  if (mainWindow.getOpacity() !== 1) mainWindow.setOpacity(1)
  mainWindow.show()
  mainWindow.focus()
}

async function showLauncherClean() {
  if (!mainWindow || mainWindow.isDestroyed()) return

  mainWindow.setOpacity(0)
  mainWindow.show()
  mainWindow.focus()

  await new Promise((resolve) => {
    showPrepResolve = resolve
    mainWindow.webContents.send('launcher:scrub-before-show')
    setTimeout(resolve, 100)
  })
  showPrepResolve = null
  expectClearBeforeShow = false

  if (!mainWindow.isDestroyed()) {
    mainWindow.setOpacity(1)
    mainWindow.focus()
  }
}

function hideLauncher() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.hide()
}

/** Pause: hide but keep query (Alt+Space toggle / tray click). */
function pauseLauncher() {
  hideLauncher()
}

/**
 * Done (Escape): renderer clears + paints, then hides.
 * Next show uses opacity-0 scrub so reopen never flashes stale search text.
 */
function dismissLauncher() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  expectClearBeforeShow = true
  mainWindow.webContents.send('launcher:dismiss')
}

/** Alt+Space: hide+keep query when focused; otherwise show/focus. */
function toggleLauncher() {
  const now = Date.now()
  if (now < ignoreToggleUntil) return
  ignoreToggleUntil = now + 120

  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    pauseLauncher()
    return
  }
  showLauncher()
}

/**
 * Windows routes focused-window Alt+Space to the system window menu, which
 * beats Electron globalShortcut. Detect that trigger (menu at window origin),
 * suppress the menu, and pause like a focused toggle.
 */
function handleSystemContextMenu(event, point) {
  if (process.platform !== 'win32' || !mainWindow || mainWindow.isDestroyed()) return
  // Only intercept when the active launcher shortcut is still Alt+Space.
  if (activeLauncherShortcut !== DEFAULT_LAUNCHER_SHORTCUT) return

  let dip = point
  try {
    dip = screen.screenToDipPoint(point)
  } catch {
    // keep physical point
  }
  const [winX, winY] = mainWindow.getPosition()
  // Alt+Space opens the menu at the window origin (y can be winY or winY-1).
  const fromAltSpace =
    Math.abs(dip.x - winX) <= 2 && Math.abs(dip.y - winY) <= 2
  if (!fromAltSpace) return

  event.preventDefault()
  ignoreToggleUntil = Date.now() + 120
  pauseLauncher()
}

function shouldStartHidden() {
  if (process.argv.includes('--hidden')) return true
  try {
    // Must pass the same path/args used when registering (Windows).
    return Boolean(app.getLoginItemSettings(loginItemPathArgs()).wasOpenedAsHidden)
  } catch {
    return false
  }
}

/** path/args must match setLoginItemSettings or Windows getLoginItemSettings lies. */
function loginItemPathArgs() {
  if (app.isPackaged) {
    return { path: process.execPath, args: [] }
  }
  return { path: process.execPath, args: [app.getAppPath(), '--hidden'] }
}

function loginItemOptions(openAtLogin) {
  return {
    ...loginItemPathArgs(),
    openAtLogin: Boolean(openAtLogin),
    openAsHidden: true,
  }
}

function getOpenAtLogin() {
  try {
    return Boolean(app.getLoginItemSettings(loginItemPathArgs()).openAtLogin)
  } catch {
    return false
  }
}

function setOpenAtLogin(enabled) {
  app.setLoginItemSettings(loginItemOptions(enabled))
}

function resetWindowSize() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  // Caption maximize / fullscreen must clear before setBounds sticks on Windows.
  if (mainWindow.isFullScreen()) {
    mainWindow.setFullScreen(false)
  }
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize()
  }

  const { width, height } = DEFAULT_BOUNDS
  const display = screen.getDisplayMatching(mainWindow.getBounds())
  const area = display.workArea
  const bounds = {
    width,
    height,
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
  }

  // Defer one tick so unmaximize/fullscreen settle before applying defaults.
  setImmediate(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    mainWindow.setBounds(bounds)
    showLauncher()
  })
}

function rebuildTrayMenu() {
  if (!tray) return

  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Show',
        click: () => showLauncher(),
      },
      {
        label: 'Start with Windows',
        type: 'checkbox',
        checked: getOpenAtLogin(),
        click: (menuItem) => {
          setOpenAtLogin(menuItem.checked)
          // Rebuild so checked state is re-read with matching path/args.
          rebuildTrayMenu()
        },
      },
      {
        label: 'Reset window size',
        click: () => resetWindowSize(),
      },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          isQuitting = true
          app.quit()
        },
      },
    ]),
  )
}

function createTray() {
  if (tray) return

  const iconPath = getIconPath()
  const icon = nativeImage.createFromPath(iconPath)
  if (icon.isEmpty()) {
    console.error('[tray] icon missing or empty at', iconPath)
    return
  }
  tray = new Tray(icon)
  tray.setToolTip(appConfig.name)
  rebuildTrayMenu()
  tray.on('click', () => {
    // Tray click steals focus before this runs, so do not use isFocused()
    // (that would only show/refocus and never hide).
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow()
      return
    }
    if (mainWindow.isVisible()) {
      pauseLauncher()
      return
    }
    showLauncher()
  })
}

function installApplicationMenu() {
  if (app.isPackaged) {
    Menu.setApplicationMenu(null)
    return
  }
  // Dev-only: Reload + DevTools without the permanent File/Edit/View bar chrome.
  const template = [
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow({ show = true } = {}) {
  mainWindow = new BrowserWindow({
    width: DEFAULT_BOUNDS.width,
    height: DEFAULT_BOUNDS.height,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    center: true,
    show,
    backgroundColor: '#0D1117',
    autoHideMenuBar: true,
    // Dark native caption (kills the white Windows title strip — #121 follow-up).
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#0D1117',
      symbolColor: '#E8EEF2',
      height: 32,
    },
    title: appConfig.name,
    icon: getIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow.on('close', (event) => {
    if (isQuitting) return
    event.preventDefault()
    hideLauncher()
  })

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault()
      dismissLauncher()
    }
  })

  mainWindow.on('system-context-menu', handleSystemContextMenu)

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(RENDERER_DEV_URL)
  } else {
    // Packaged + `npm start`: load built assets from the app root (works with asar).
    mainWindow.loadFile(path.join(app.getAppPath(), 'frontend/dist/index.html'))
  }
}

function broadcastLauncherShortcut(accelerator) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('prefs:launcher-shortcut-changed', accelerator)
  }
}

/**
 * Register preferred shortcut; on failure try default then Control+Shift+Space.
 * @returns {{ ok: boolean, accelerator: string | null, preferred: string, error?: string }}
 */
function registerLauncherShortcut(preferredIn) {
  const preferred =
    typeof preferredIn === 'string' && preferredIn.trim()
      ? preferredIn.trim()
      : getLauncherShortcut()

  globalShortcut.unregisterAll()
  activeLauncherShortcut = null

  const candidates = []
  const pushUnique = (accel) => {
    if (accel && !candidates.includes(accel)) candidates.push(accel)
  }
  pushUnique(preferred)
  pushUnique(DEFAULT_LAUNCHER_SHORTCUT)
  pushUnique(LAUNCHER_SHORTCUT_FALLBACK)

  for (const accel of candidates) {
    try {
      if (globalShortcut.register(accel, toggleLauncher)) {
        activeLauncherShortcut = accel
        console.log(`Global shortcut registered: ${accel}`)
        broadcastLauncherShortcut(accel)
        const ok = accel === preferred
        return {
          ok,
          accelerator: accel,
          preferred,
          error: ok
            ? undefined
            : `Could not register ${preferred}; using ${accel} instead.`,
        }
      }
    } catch (err) {
      console.warn(`Failed to register ${accel}:`, err?.message || err)
    }
  }

  console.warn(
    `Failed to register global shortcuts (tried ${candidates.join(', ')})`,
  )
  broadcastLauncherShortcut(null)
  return {
    ok: false,
    accelerator: null,
    preferred,
    error: `Could not register ${preferred} (or fallbacks). Try another combo.`,
  }
}

function applyLauncherShortcut(accelerator) {
  const preferred = setLauncherShortcut(accelerator)
  return registerLauncherShortcut(preferred)
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      showLauncher()
    }
  })
}

app.whenReady().then(async () => {
  clearSavedWindowSize()
  installApplicationMenu()
  await ensureBackend()
  // Sync prefs → backend when attached or env was stale (#99).
  try {
    await putChatModel(getChatModel())
  } catch (err) {
    console.warn('[chat-model] sync failed:', err?.message || err)
  }
  const startHidden = shouldStartHidden()
  createWindow({ show: !startHidden })
  // Shortcut must register even if tray icon fails — otherwise hide is one-way.
  try {
    createTray()
  } catch (err) {
    console.error('[tray] failed to create:', err)
  }
  registerLauncherShortcut()

  if (startHidden) {
    hideLauncher()
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    } else {
      showLauncher()
    }
  })
})

app.on('before-quit', async (event) => {
  // Tray Quit sets isQuitting so the window close handler does not hide-to-tray.
  isQuitting = true
  if (quitCleanupDone) return
  event.preventDefault()
  clearSavedWindowSize()
  if (tray) {
    tray.destroy()
    tray = null
  }
  stopBackend()
  await waitForChildExit(5000)
  quitCleanupDone = true
  app.quit()
})

// Tray keeps the process alive while the window is hidden (not destroyed).
app.on('window-all-closed', () => {
  if (process.platform === 'darwin') return
  // Do not quit — tray + hidden window are the steady state on Windows.
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
})
