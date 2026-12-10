import { useEffect, useMemo, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import LinearProgress from '@mui/material/LinearProgress'
import Typography from '@mui/material/Typography'
import { colors } from '../theme'

function formatBytes(n) {
  const bytes = Number(n) || 0
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function pullPercent(pull) {
  const total = Number(pull?.total_bytes) || 0
  const done = Number(pull?.completed_bytes) || 0
  if (total <= 0) return null
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

function installPercent(install) {
  const total = Number(install?.total) || 0
  const done = Number(install?.received) || 0
  if (total <= 0) return null
  return Math.max(0, Math.min(100, Math.round((done / total) * 100)))
}

/**
 * Settings: guided Ollama install + default model pull (#133).
 * Primary path is buttons — no terminal tutorial.
 */
export default function OllamaSetup({ onReadyChange }) {
  const [setup, setSetup] = useState(null)
  const [install, setInstall] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const onReadyRef = useRef(onReadyChange)
  onReadyRef.current = onReadyChange

  async function refreshSetup() {
    if (!window.api?.getOllamaSetup) return
    const result = await window.api.getOllamaSetup()
    if (result?.ok) {
      setSetup(result.data)
      return result.data
    }
    return null
  }

  useEffect(() => {
    void refreshSetup()
    if (window.api?.getOllamaInstallStatus) {
      void window.api.getOllamaInstallStatus().then((s) => {
        if (s) setInstall(s)
      })
    }
  }, [])

  useEffect(() => {
    if (!window.api?.onOllamaInstallProgress) return undefined
    return window.api.onOllamaInstallProgress((payload) => {
      setInstall(payload)
    })
  }, [])

  const ollamaStatus = setup?.ollama_status
  const pullState = setup?.pull?.state
  const installing =
    install?.phase === 'downloading' || install?.phase === 'launching'
  const pulling = pullState === 'running'
  const waitingForEngine =
    install?.phase === 'launched' && ollamaStatus !== 'available'

  const shouldPoll = installing || pulling || waitingForEngine || busy

  useEffect(() => {
    if (!shouldPoll) return undefined
    const id = setInterval(() => {
      void (async () => {
        const next = await refreshSetup()
        if (
          next?.ollama_status === 'available' &&
          (next.missing_models || []).length > 0 &&
          next.pull?.state !== 'running' &&
          waitingForEngine
        ) {
          if (window.api?.startOllamaPull) {
            const pull = await window.api.startOllamaPull()
            if (pull?.ok && pull.data) {
              setSetup((prev) => (prev ? { ...prev, pull: pull.data } : prev))
            }
          }
        }
        if (typeof onReadyRef.current === 'function') {
          onReadyRef.current()
        }
      })()
    }, 2000)
    return () => clearInterval(id)
  }, [shouldPoll, waitingForEngine])

  const missing = setup?.missing_models || []
  const engineReady = ollamaStatus === 'available' && missing.length === 0
  const fallbackUrl =
    install?.fallbackUrl || 'https://ollama.com/download/windows'

  const copy = useMemo(() => {
    if (!setup) {
      return {
        body: 'Checks whether the local AI engine is installed.',
        tone: 'idle',
      }
    }
    if (installing) {
      const pct = installPercent(install)
      return {
        body:
          pct == null
            ? 'Downloading the official Ollama installer…'
            : `Downloading installer… ${pct}% (${formatBytes(install.received)} of ${formatBytes(install.total)})`,
        tone: 'loading',
      }
    }
    if (waitingForEngine) {
      return {
        body: 'Finish the installer if Windows is asking. Meshen will continue when Ollama starts.',
        tone: 'loading',
      }
    }
    if (pulling) {
      const pct = pullPercent(setup.pull)
      const msg = setup.pull?.message || 'Downloading models…'
      return {
        body: pct == null ? msg : `${msg} (${pct}%)`,
        tone: 'loading',
      }
    }
    if (setup.pull?.state === 'error') {
      return {
        body: setup.pull.error || 'Model download failed.',
        tone: 'error',
      }
    }
    if (ollamaStatus === 'not_installed') {
      return {
        body: 'Meaning search and answers need a local AI engine (Ollama). Classic filename search keeps working if you skip this.',
        tone: 'idle',
      }
    }
    if (ollamaStatus === 'unavailable') {
      return {
        body: 'Ollama is installed but not running. Start it to enable meaning search and answers.',
        tone: 'off',
      }
    }
    if (missing.length > 0) {
      return {
        body: `Download the default models (${missing.join(', ')}). One-time, stays on this PC.`,
        tone: 'idle',
      }
    }
    return {
      body: 'Local AI is ready. Meaning search and question answers stay on this PC.',
      tone: 'online',
    }
  }, [setup, installing, waitingForEngine, pulling, install, ollamaStatus, missing])

  async function onInstall() {
    if (!window.api?.launchOllamaInstaller) {
      setError('Electron bridge missing for installer.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await window.api.launchOllamaInstaller()
      if (result && !result.ok) {
        setError(result.error || 'Could not open the installer.')
        setInstall(result)
      } else if (result) {
        setInstall(result)
      }
    } catch (err) {
      setError(err?.message || String(err))
    } finally {
      setBusy(false)
    }
  }

  async function onStart() {
    if (!window.api?.startOllama) {
      setError('Electron bridge missing for Start Ollama.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await window.api.startOllama(setup?.binary_path)
      if (result && !result.ok) {
        setError(result.error || 'Could not start Ollama.')
      } else if (result?.ok) {
        // Ollama answers on its port but Meshen's backend may still show it offline.
        const next = await refreshSetup()
        if (next && next.ollama_status !== 'available') {
          setError(
            'Ollama is running, but Meshen has not picked it up yet. Quit Meshen from the tray icon and open it again.',
          )
        }
      }
    } catch (err) {
      setError(err?.message || String(err))
    } finally {
      setBusy(false)
      void refreshSetup()
      if (typeof onReadyChange === 'function') onReadyChange()
    }
  }

  async function onPull() {
    if (!window.api?.startOllamaPull) {
      setError('Electron bridge missing for model download.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await window.api.startOllamaPull()
      if (!result?.ok) {
        setError(result?.error || 'Could not start model download.')
      } else if (result.data) {
        setSetup((prev) => (prev ? { ...prev, pull: result.data } : prev))
      }
    } catch (err) {
      setError(err?.message || String(err))
    } finally {
      setBusy(false)
    }
  }

  async function onOpenFallback() {
    if (!window.api?.openExternal) return
    await window.api.openExternal(fallbackUrl)
  }

  const showProgress = installing || pulling
  const percent = installing ? installPercent(install) : pullPercent(setup?.pull)
  const showInstall = ollamaStatus === 'not_installed' && !installing && !waitingForEngine
  const showStart = ollamaStatus === 'unavailable' && !waitingForEngine
  const showPull =
    ollamaStatus === 'available' && missing.length > 0 && !pulling
  const showFallback = Boolean(error) || install?.phase === 'error' || copy.tone === 'error'

  return (
    <Box sx={{ mb: 2 }}>
      <Typography
        variant="subtitle2"
        sx={{ mb: 1, color: colors.textPrimary, fontWeight: 600 }}
      >
        Local AI
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {copy.body}
      </Typography>
      {showProgress ? (
        <LinearProgress
          variant={percent == null ? 'indeterminate' : 'determinate'}
          value={percent ?? 0}
          sx={{ mb: 1.5, borderRadius: 1, height: 6 }}
        />
      ) : null}
      {error ? (
        <Typography variant="body2" color="error" sx={{ mb: 1 }}>
          {error}
        </Typography>
      ) : null}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
        {showInstall ? (
          <Button
            variant="contained"
            color="primary"
            size="small"
            disabled={busy}
            onClick={() => void onInstall()}
          >
            {busy ? 'Starting…' : 'Install local AI engine'}
          </Button>
        ) : null}
        {showStart ? (
          <Button
            variant="contained"
            color="primary"
            size="small"
            disabled={busy}
            onClick={() => void onStart()}
          >
            {busy ? 'Starting…' : 'Start Ollama'}
          </Button>
        ) : null}
        {showPull ? (
          <Button
            variant="contained"
            color="primary"
            size="small"
            disabled={busy}
            onClick={() => void onPull()}
          >
            {busy ? 'Starting…' : 'Download models'}
          </Button>
        ) : null}
        {showFallback ? (
          <Button
            variant="outlined"
            color="primary"
            size="small"
            onClick={() => void onOpenFallback()}
          >
            Open download page
          </Button>
        ) : null}
      </Box>
      {showInstall ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          Opens the official installer. Windows will ask for permission. Classic search
          still works if you cancel.
        </Typography>
      ) : null}
      {engineReady ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          Footer Semantic turns ready as indexed files embed; AI turns ready with the chat model.
        </Typography>
      ) : null}
    </Box>
  )
}
