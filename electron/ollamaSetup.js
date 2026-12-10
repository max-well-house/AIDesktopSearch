/**
 * Guided Ollama install / start (#133).
 *
 * Download + launch the official Windows installer (UAC). Start a found
 * binary detached — never parent Ollama under Electron.
 */
const { app, net, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const SETUP_URL = 'https://ollama.com/download/OllamaSetup.exe'
const FALLBACK_PAGE = 'https://ollama.com/download/windows'
const MIN_INSTALLER_BYTES = 10 * 1024 * 1024

/** @type {{ phase: string, received: number, total: number, error: string | null, path: string | null }} */
let installState = {
  phase: 'idle',
  received: 0,
  total: 0,
  error: null,
  path: null,
}

function installerDest() {
  return path.join(app.getPath('userData'), 'ollama-setup', 'OllamaSetup.exe')
}

function getInstallState() {
  return { ...installState, fallbackUrl: FALLBACK_PAGE }
}

function cachedInstallerPath() {
  const dest = installerDest()
  try {
    const st = fs.statSync(dest)
    if (st.isFile() && st.size >= MIN_INSTALLER_BYTES) {
      return dest
    }
  } catch {
    // missing / unreadable
  }
  return null
}

/**
 * @param {(payload: object) => void} onProgress
 * @returns {Promise<string>}
 */
async function downloadInstaller(onProgress) {
  const dest = installerDest()
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const tmp = `${dest}.part`
  try {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
  } catch {
    // ignore
  }

  const response = await net.fetch(SETUP_URL, { cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`Download failed (${response.status} ${response.statusText})`)
  }
  const total = Number(response.headers.get('content-length')) || 0
  if (!response.body) {
    throw new Error('Download returned an empty body')
  }

  const reader = response.body.getReader()
  const out = fs.createWriteStream(tmp)
  let received = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const buf = Buffer.from(value)
      received += buf.length
      await new Promise((resolve, reject) => {
        out.write(buf, (err) => (err ? reject(err) : resolve()))
      })
      onProgress({ received, total })
    }
  } finally {
    await new Promise((resolve) => out.end(resolve))
  }

  if (received < MIN_INSTALLER_BYTES) {
    try {
      fs.unlinkSync(tmp)
    } catch {
      // ignore
    }
    throw new Error('Downloaded installer looks too small — check your network and retry.')
  }
  try {
    if (fs.existsSync(dest)) fs.unlinkSync(dest)
  } catch {
    // ignore
  }
  fs.renameSync(tmp, dest)
  return dest
}

/**
 * Download (or reuse) OllamaSetup.exe and open it so Windows shows UAC.
 * @param {(payload: object) => void} [sendProgress]
 */
async function launchInstaller(sendProgress) {
  const emit = (payload) => {
    installState = { ...installState, ...payload }
    if (typeof sendProgress === 'function') {
      sendProgress(getInstallState())
    }
  }

  if (installState.phase === 'downloading' || installState.phase === 'launching') {
    return { ok: true, ...getInstallState(), alreadyRunning: true }
  }

  emit({ phase: 'downloading', received: 0, total: 0, error: null, path: null })
  try {
    let dest = cachedInstallerPath()
    if (!dest) {
      dest = await downloadInstaller(({ received, total }) => {
        emit({ phase: 'downloading', received, total, error: null, path: null })
      })
    }
    emit({ phase: 'launching', path: dest, error: null })
    const openError = await shell.openPath(dest)
    if (openError) {
      emit({
        phase: 'error',
        error: openError,
        path: dest,
      })
      return { ok: false, error: openError, fallbackUrl: FALLBACK_PAGE, ...getInstallState() }
    }
    emit({ phase: 'launched', path: dest, error: null })
    return { ok: true, fallbackUrl: FALLBACK_PAGE, ...getInstallState() }
  } catch (err) {
    const error = err?.message || String(err)
    emit({ phase: 'error', error, path: installState.path })
    return { ok: false, error, fallbackUrl: FALLBACK_PAGE, ...getInstallState() }
  }
}

const OLLAMA_VERSION_URL = 'http://127.0.0.1:11434/api/version'

async function ollamaApiUp() {
  try {
    const response = await net.fetch(OLLAMA_VERSION_URL, {
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    })
    return response.ok
  } catch {
    return false
  }
}

/** Ollama's tray app starts the server itself; prefer it over a bare `serve`. */
function trayAppBeside(binaryPath) {
  const candidate = path.join(path.dirname(binaryPath), 'ollama app.exe')
  return fs.existsSync(candidate) ? candidate : null
}

async function waitForOllama(timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await ollamaApiUp()) return true
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  return false
}

async function startOllama(binaryPath) {
  const resolved = binaryPath && typeof binaryPath === 'string' ? binaryPath.trim() : ''
  if (!resolved) {
    return { ok: false, error: 'Ollama is not installed yet.', fallbackUrl: FALLBACK_PAGE }
  }
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: 'Could not find Ollama on this PC.', fallbackUrl: FALLBACK_PAGE }
  }

  if (await ollamaApiUp()) {
    return { ok: true, alreadyRunning: true }
  }

  const base = path.basename(resolved).toLowerCase()
  const isApp = base.includes('app')
  const tray = isApp ? resolved : trayAppBeside(resolved)
  try {
    if (tray) {
      const openError = await shell.openPath(tray)
      if (openError) {
        return { ok: false, error: openError, fallbackUrl: FALLBACK_PAGE }
      }
    } else {
      const child = spawn(resolved, ['serve'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      child.unref()
    }
    const up = await waitForOllama(8000)
    if (!up) {
      return {
        ok: false,
        error:
          'Ollama did not come up. Open Ollama from the Start menu, then come back here.',
        fallbackUrl: FALLBACK_PAGE,
      }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err?.message || String(err), fallbackUrl: FALLBACK_PAGE }
  }
}

module.exports = {
  SETUP_URL,
  FALLBACK_PAGE,
  getInstallState,
  launchInstaller,
  startOllama,
}
