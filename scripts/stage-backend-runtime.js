/**
 * Stage a standalone Windows Python runtime + backend sources for electron-builder extraResources (#111).
 * Output: .packaging/runtime (embeddable Python on Windows, venv on Unix) and .packaging/backend (sources). Gitignored.
 */
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const packagingDir = path.join(root, '.packaging')
const cacheDir = path.join(packagingDir, 'cache')
const runtimeDir = path.join(packagingDir, 'runtime')
const backendOut = path.join(packagingDir, 'backend')
const backendSrc = path.join(root, 'backend')
const requirements = path.join(backendSrc, 'requirements.txt')

function resolveHostPython() {
  if (process.env.AIDESKTOP_STAGE_PYTHON) {
    return process.env.AIDESKTOP_STAGE_PYTHON
  }
  const winVenv = path.join(root, '.venv', 'Scripts', 'python.exe')
  const nixVenv = path.join(root, '.venv', 'bin', 'python')
  if (process.platform === 'win32' && fs.existsSync(winVenv)) return winVenv
  if (fs.existsSync(nixVenv)) return nixVenv

  const which = process.platform === 'win32' ? 'where' : 'which'
  const probe = spawnSync(which, ['python'], { encoding: 'utf8', windowsHide: true })
  if (probe.status === 0) {
    const first = String(probe.stdout || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean)
    if (first) return first
  }
  throw new Error(
    'No Python found for staging. Create .venv or set AIDESKTOP_STAGE_PYTHON.',
  )
}

function getPythonVersion(python) {
  const out = execFileSync(
    python,
    ['-c', 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}")'],
    { encoding: 'utf8', windowsHide: true },
  )
  return String(out || '').trim()
}

function rmrf(dir) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function shouldSkip(name) {
  return (
    name === '__pycache__' ||
    name === '.venv' ||
    name === 'venv' ||
    name.endsWith('.pyc') ||
    name.endsWith('.pyo')
  )
}

function copyBackendTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (shouldSkip(entry.name)) continue
    const from = path.join(src, entry.name)
    const to = path.join(dest, entry.name)
    if (entry.isDirectory()) {
      copyBackendTree(from, to)
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to)
    }
  }
}

function run(python, args, label, opts = {}) {
  console.log(`[stage-backend] ${label}`)
  execFileSync(python, args, {
    cwd: opts.cwd || root,
    stdio: 'inherit',
    windowsHide: true,
    env: { ...process.env, PYTHONUTF8: '1' },
  })
}

function stageWindowsEmbeddable(hostPython) {
  const version = process.env.AIDESKTOP_EMBED_PYTHON_VERSION || getPythonVersion(hostPython)
  const [major, minor] = version.split('.')
  const zipName = `python-${version}-embed-amd64.zip`
  const zipUrl = `https://www.python.org/ftp/python/${version}/${zipName}`
  const cachedZip = path.join(cacheDir, zipName)

  fs.mkdirSync(cacheDir, { recursive: true })
  if (!fs.existsSync(cachedZip)) {
    console.log(`[stage-backend] download ${zipUrl}`)
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `Invoke-WebRequest -Uri '${zipUrl}' -OutFile '${cachedZip}' -UseBasicParsing`,
      ],
      { stdio: 'inherit', windowsHide: true },
    )
  } else {
    console.log(`[stage-backend] reuse cached ${cachedZip}`)
  }

  fs.mkdirSync(runtimeDir, { recursive: true })
  console.log(`[stage-backend] extract ${zipName} → ${runtimeDir}`)
  execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Expand-Archive -Path '${cachedZip}' -DestinationPath '${runtimeDir}' -Force`,
    ],
    { stdio: 'inherit', windowsHide: true },
  )

  const pthFile = path.join(runtimeDir, `python${major}${minor}._pth`)
  const pthBody = [
    `python${major}${minor}.zip`,
    '.',
    'Lib/site-packages',
    '../backend',
    'import site',
    '',
  ].join('\n')
  fs.writeFileSync(pthFile, pthBody, 'utf8')

  const sitePackages = path.join(runtimeDir, 'Lib', 'site-packages')
  fs.mkdirSync(sitePackages, { recursive: true })
  run(
    hostPython,
    [
      '-m',
      'pip',
      'install',
      '--upgrade',
      '--target',
      sitePackages,
      '-r',
      requirements,
    ],
    `install requirements → ${sitePackages}`,
  )

  return path.join(runtimeDir, 'python.exe')
}

function stageUnixVenv(hostPython) {
  run(hostPython, ['-m', 'venv', runtimeDir], `create venv → ${runtimeDir}`)
  const py = path.join(runtimeDir, 'bin', 'python')
  if (!fs.existsSync(py)) {
    throw new Error(`Staged python missing at ${py}`)
  }
  run(py, ['-m', 'pip', 'install', '--upgrade', 'pip'], 'upgrade pip')
  run(py, ['-m', 'pip', 'install', '-r', requirements], 'install requirements')
  return py
}

function main() {
  if (!fs.existsSync(requirements)) {
    throw new Error(`Missing ${requirements}`)
  }
  if (!fs.existsSync(path.join(backendSrc, 'main.py'))) {
    throw new Error(`Missing ${path.join(backendSrc, 'main.py')}`)
  }

  const hostPython = resolveHostPython()
  console.log(`[stage-backend] host Python: ${hostPython}`)

  fs.mkdirSync(packagingDir, { recursive: true })
  rmrf(runtimeDir)
  rmrf(backendOut)

  const py =
    process.platform === 'win32'
      ? stageWindowsEmbeddable(hostPython)
      : stageUnixVenv(hostPython)

  if (!fs.existsSync(py)) {
    throw new Error(`Staged python missing at ${py}`)
  }

  console.log(`[stage-backend] copy backend → ${backendOut}`)
  copyBackendTree(backendSrc, backendOut)

  const smoke =
    'import fastapi, uvicorn, fitz, sqlite_vec, docx, httpx, main; print("smoke ok:", main.app.title)'
  run(py, ['-c', smoke], 'import smoke (standalone runtime + backend/main.py)', {
    cwd: backendOut,
  })

  console.log('[stage-backend] ready for electron-builder extraResources')
}

main()
