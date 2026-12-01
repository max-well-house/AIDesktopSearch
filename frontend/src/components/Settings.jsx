import { useEffect, useState } from 'react'
import Accordion from '@mui/material/Accordion'
import AccordionDetails from '@mui/material/AccordionDetails'
import AccordionSummary from '@mui/material/AccordionSummary'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import FormControlLabel from '@mui/material/FormControlLabel'
import Switch from '@mui/material/Switch'
import Typography from '@mui/material/Typography'
import Box from '@mui/material/Box'
import AppMark from './brand/AppMark'
import OllamaSetup from './OllamaSetup'
import ChatModelPicker from './ChatModelPicker'
import { colors } from '../theme'
import appConfig from '@app-config'
import { CONTENT_TYPES_CAPTION } from '../supportedContentTypes'
import {
  DEFAULT_LAUNCHER_SHORTCUT_LABEL,
  eventToAccelerator,
} from '../shortcutAccelerator'

function formatCheckedAt(iso) {
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString()
}

function ollamaLabel(ollama) {
  if (!ollama) return 'Unknown'
  if (ollama.status === 'available') {
    return ollama.version ? `Available (${ollama.version})` : 'Available'
  }
  if (ollama.status === 'unavailable') return 'Unavailable'
  if (ollama.status === 'not_installed') return 'Not installed'
  return 'Unknown'
}

function ollamaTone(ollama) {
  if (!ollama) return 'idle'
  if (ollama.status === 'available') return 'online'
  if (ollama.status === 'unavailable' || ollama.status === 'not_installed') {
    return 'off'
  }
  return 'idle'
}

function vectorStoreLabel(vectorStore) {
  if (!vectorStore) return 'Unknown'
  if (vectorStore.available) {
    return vectorStore.version
      ? `Available (sqlite-vec ${vectorStore.version})`
      : 'Available'
  }
  return vectorStore.note || 'Unavailable'
}

function vectorStoreTone(vectorStore) {
  if (!vectorStore) return 'idle'
  return vectorStore.available ? 'online' : 'off'
}

function embeddingLabel(models) {
  if (!models) return 'Unknown'
  return models.embedding ? 'Available (nomic-embed-text)' : 'Unavailable — pull nomic-embed-text'
}

function embeddingTone(models) {
  if (!models) return 'idle'
  return models.embedding ? 'online' : 'off'
}

function chatLabel(models, selectedName) {
  if (!models) return 'Unknown'
  const name = selectedName || 'llama3.2:3b'
  return models.chat ? `Available (${name})` : `Unavailable — pull ${name}`
}

function chatTone(models) {
  if (!models) return 'idle'
  return models.chat ? 'online' : 'off'
}

function gpuLabel(gpu) {
  if (!gpu) return 'Unknown'
  if (gpu.available === true) {
    return gpu.name ? `Available (${gpu.name})` : 'Available'
  }
  if (gpu.available === false) {
    return gpu.note || 'Unavailable'
  }
  return gpu.note ? `Unknown — ${gpu.note}` : 'Unknown'
}

function gpuTone(gpu) {
  if (!gpu) return 'idle'
  if (gpu.available === true) return 'online'
  if (gpu.available === false) return 'off'
  return 'idle'
}

function formatIndexed(count) {
  if (count == null) return '—'
  if (count === 0) return '0 files'
  if (count === 1) return '1 file'
  return `${count.toLocaleString()} files`
}

function ExpandIcon() {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        display: 'inline-block',
        width: 0,
        height: 0,
        borderLeft: '5px solid transparent',
        borderRight: '5px solid transparent',
        borderTop: `6px solid ${colors.textSecondary}`,
      }}
    />
  )
}

/**
 * Settings — corpus home + preferences (#80 / #124).
 * Primary: folders, summary, contextual Pause. Lab under Details.
 * This page scrolls; launcher stays non-scrolling.
 */
export default function Settings({ onBack }) {
  const [phase, setPhase] = useState('idle')
  const [payload, setPayload] = useState(null)
  const [error, setError] = useState(null)
  const [url, setUrl] = useState(null)
  const [indexStatus, setIndexStatus] = useState(null)
  const [busyKey, setBusyKey] = useState(null)
  const [corpusMessage, setCorpusMessage] = useState(null)
  const [corpusTone, setCorpusTone] = useState('online')
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [openAtLogin, setOpenAtLoginState] = useState(null)
  const [preferSemantic, setPreferSemanticState] = useState(null)
  const [labMessage, setLabMessage] = useState(null)
  const [labTone, setLabTone] = useState('online')
  const [updateInfo, setUpdateInfo] = useState(null)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [launcherShortcut, setLauncherShortcutState] = useState(null)
  const [shortcutCapturing, setShortcutCapturing] = useState(false)
  const [chatModelName, setChatModelName] = useState(null)

  async function refreshIndexStatus() {
    if (!window.api?.getIndexStatus) return
    const result = await window.api.getIndexStatus()
    if (result.ok) setIndexStatus(result.data)
  }

  async function refreshHealthQuiet() {
    if (!window.api?.checkHealth) return
    try {
      const result = await window.api.checkHealth()
      if (result.ok) {
        setPayload(result.data)
        setUrl(result.url)
        setPhase('online')
      }
    } catch {
      // Keep last known snapshot during quiet polls.
    }
  }

  useEffect(() => {
    void refreshIndexStatus()
    void refreshHealthQuiet()
    if (window.api?.getOpenAtLogin) {
      void window.api.getOpenAtLogin().then((result) => {
        if (result?.ok) setOpenAtLoginState(Boolean(result.enabled))
      })
    }
    if (window.api?.getPreferSemanticSearch) {
      void window.api.getPreferSemanticSearch().then((result) => {
        if (result?.ok) setPreferSemanticState(Boolean(result.enabled))
      })
    }
    if (window.api?.getLauncherShortcut) {
      void window.api.getLauncherShortcut().then((result) => {
        if (result?.ok) {
          setLauncherShortcutState(
            result.accelerator || result.preferred || DEFAULT_LAUNCHER_SHORTCUT_LABEL,
          )
        }
      })
    }
  }, [])

  useEffect(() => {
    if (!shortcutCapturing) return undefined
    function onKeyDown(event) {
      event.preventDefault()
      event.stopPropagation()
      const accel = eventToAccelerator(event)
      if (!accel) return
      setShortcutCapturing(false)
      void applyLauncherShortcut(accel)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [shortcutCapturing])

  async function applyLauncherShortcut(accelerator) {
    if (!window.api?.setLauncherShortcut) {
      setCorpusFeedback('error', 'Electron bridge missing for shortcut.')
      return
    }
    setBusyKey('shortcut')
    try {
      const result = await window.api.setLauncherShortcut(accelerator)
      if (result?.accelerator) {
        setLauncherShortcutState(result.accelerator)
      }
      if (!result?.ok) {
        setCorpusFeedback(
          'error',
          result?.error || `Could not register ${accelerator}`,
        )
        return
      }
      if (result.error) {
        setCorpusFeedback('error', result.error)
        return
      }
      setCorpusFeedback('online', `Launcher shortcut set to ${result.accelerator}.`)
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function resetLauncherShortcut() {
    if (!window.api?.resetLauncherShortcut) {
      setCorpusFeedback('error', 'Electron bridge missing for shortcut reset.')
      return
    }
    setShortcutCapturing(false)
    setBusyKey('shortcut')
    try {
      const result = await window.api.resetLauncherShortcut()
      if (result?.accelerator) {
        setLauncherShortcutState(result.accelerator)
      }
      if (!result?.ok) {
        setCorpusFeedback(
          'error',
          result?.error || 'Could not reset launcher shortcut',
        )
        return
      }
      setCorpusFeedback(
        'online',
        `Launcher shortcut reset to ${result.accelerator || DEFAULT_LAUNCHER_SHORTCUT_LABEL}.`,
      )
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function toggleOpenAtLogin(next) {
    if (!window.api?.setOpenAtLogin) {
      setCorpusFeedback('error', 'Electron bridge missing for Start with Windows.')
      return
    }
    setBusyKey('open-at-login')
    try {
      const result = await window.api.setOpenAtLogin(next)
      if (!result.ok) {
        setCorpusFeedback('error', result.error || 'Could not update Start with Windows')
        return
      }
      setOpenAtLoginState(Boolean(result.enabled))
      setCorpusFeedback(
        'online',
        result.enabled
          ? 'Will start with Windows (hidden in tray).'
          : 'Won’t start with Windows.',
      )
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function togglePreferSemantic(next) {
    if (!window.api?.setPreferSemanticSearch) {
      setCorpusFeedback('error', 'Electron bridge missing for Semantic preference.')
      return
    }
    setBusyKey('prefer-semantic')
    try {
      const result = await window.api.setPreferSemanticSearch(next)
      if (!result.ok) {
        setCorpusFeedback('error', result.error || 'Could not update Semantic preference')
        return
      }
      setPreferSemanticState(Boolean(result.enabled))
      setCorpusFeedback(
        'online',
        result.enabled
          ? 'Semantic search preferred when ready (footer light).'
          : 'Semantic footer light off — search routing unchanged.',
      )
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  const embedQueueDepth = indexStatus?.embed_queue_depth ?? 0
  const embedPaused = Boolean(indexStatus?.embed_paused)
  const showEmbedPause = embedQueueDepth > 0 || embedPaused
  const pollEmbed = showEmbedPause

  useEffect(() => {
    if (!pollEmbed) return undefined
    const id = setInterval(() => {
      void refreshIndexStatus()
      void refreshHealthQuiet()
    }, 2000)
    return () => clearInterval(id)
  }, [pollEmbed])

  async function checkHealth() {
    setPhase('loading')
    setError(null)
    setPayload(null)

    try {
      if (!window.api?.checkHealth) {
        setError(
          'Electron bridge missing. Use the Electron window from `npm run dev`, not a browser tab on :5173.',
        )
        setPhase('error')
        setDetailsOpen(true)
        return
      }

      const result = await window.api.checkHealth()
      setUrl(result.url)

      if (result.ok) {
        setPayload(result.data)
        setPhase('online')
        await refreshIndexStatus()
        return
      }

      setError(result.error)
      setPhase('error')
      setDetailsOpen(true)
    } catch (err) {
      setError(err?.message || String(err))
      setPhase('error')
      setDetailsOpen(true)
    }
  }

  function setCorpusFeedback(tone, message) {
    setCorpusTone(tone)
    setCorpusMessage(message)
  }

  function setLabFeedback(tone, message) {
    setLabTone(tone)
    setLabMessage(message)
  }

  async function verifyVectorStore() {
    if (!window.api?.embeddingsSmoke) {
      setLabFeedback('error', 'Electron bridge missing for vector store check.')
      setDetailsOpen(true)
      return
    }
    setBusyKey('embeddings-smoke')
    setDetailsOpen(true)
    setLabFeedback('online', 'Verifying…')
    try {
      const result = await window.api.embeddingsSmoke()
      if (!result.ok) {
        setLabFeedback('error', result.error || 'Vector store check failed')
        return
      }
      const data = result.data
      if (!data?.ok) {
        setLabFeedback('error', data?.error || 'Vector store check failed')
        return
      }
      setLabFeedback('online', 'Vector store verified.')
      await refreshIndexStatus()
      if (phase === 'online') {
        const health = await window.api.checkHealth()
        if (health.ok) setPayload(health.data)
      }
    } catch (err) {
      setLabFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function pauseEmbeddings() {
    if (!window.api?.embeddingsPause) return
    setBusyKey('embeddings-pause')
    try {
      const result = await window.api.embeddingsPause()
      if (!result.ok) {
        setCorpusFeedback('error', result.error || 'Pause failed')
        return
      }
      setIndexStatus((prev) =>
        prev
          ? {
              ...prev,
              embed_paused: true,
              embed_queue_depth: result.data?.queue_depth ?? prev.embed_queue_depth,
            }
          : prev,
      )
      setCorpusFeedback('online', 'Paused.')
      await refreshIndexStatus()
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function resumeEmbeddings() {
    if (!window.api?.embeddingsResume) return
    setBusyKey('embeddings-resume')
    try {
      const result = await window.api.embeddingsResume()
      if (!result.ok) {
        setCorpusFeedback('error', result.error || 'Resume failed')
        return
      }
      setIndexStatus((prev) =>
        prev
          ? {
              ...prev,
              embed_paused: false,
              embed_queue_depth: result.data?.queue_depth ?? prev.embed_queue_depth,
            }
          : prev,
      )
      setCorpusFeedback('online', 'Resumed.')
      await refreshIndexStatus()
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function addFolder() {
    if (!window.api?.pickFolder || !window.api?.scanFolder) {
      setCorpusFeedback('error', 'Electron bridge missing for folder management.')
      return
    }

    const picked = await window.api.pickFolder()
    if (picked.canceled || !picked.ok || !picked.path) return

    setBusyKey('add')
    setCorpusMessage(null)
    try {
      const result = await window.api.scanFolder(picked.path)
      if (!result.ok) {
        setCorpusFeedback('error', result.error || 'Scan failed')
        return
      }
      await refreshIndexStatus()
      setCorpusFeedback(
        'online',
        `Added ${result.data.root_path} — saved ${result.data.files_upserted.toLocaleString()} file(s).`,
      )
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function rescanRoot(root) {
    if (!window.api?.scanFolder) {
      setCorpusFeedback('error', 'Electron bridge missing for scan.')
      return
    }

    setBusyKey(`scan-${root.id}`)
    setCorpusMessage(null)
    try {
      const result = await window.api.scanFolder(root.path)
      if (!result.ok) {
        setCorpusFeedback('error', result.error || 'Rescan failed')
        return
      }
      await refreshIndexStatus()
      setCorpusFeedback(
        'online',
        `Rescanned — saved ${result.data.files_upserted.toLocaleString()} file(s)` +
          (result.data.files_removed
            ? `, removed ${result.data.files_removed.toLocaleString()} stale`
            : '') +
          '.',
      )
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function removeRoot(root) {
    if (!window.api?.removeRoot) {
      setCorpusFeedback('error', 'Electron bridge missing for remove.')
      return
    }

    setBusyKey(`remove-${root.id}`)
    setCorpusMessage(null)
    try {
      const result = await window.api.removeRoot(root.id)
      if (!result.ok) {
        setCorpusFeedback('error', result.error || 'Remove failed')
        return
      }
      await refreshIndexStatus()
      setCorpusFeedback(
        'online',
        `Removed ${result.data.root_path} (${result.data.files_removed.toLocaleString()} file(s) cleared).`,
      )
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function toggleAutoWatch(root, next) {
    if (!window.api?.setRootAutoWatch) {
      setCorpusFeedback('error', 'Electron bridge missing for auto-update.')
      return
    }
    setBusyKey(`watch-${root.id}`)
    setCorpusMessage(null)
    try {
      const result = await window.api.setRootAutoWatch(root.id, next)
      if (!result.ok) {
        setCorpusFeedback('error', result.error || 'Could not update auto-update')
        return
      }
      await refreshIndexStatus()
      setCorpusFeedback(
        'online',
        next
          ? `Auto-update on for ${root.path}`
          : `Auto-update off — use Rescan for ${root.path}`,
      )
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function wipeIndex() {
    if (!window.api?.wipeIndex) {
      setCorpusFeedback('error', 'Electron bridge missing for privacy wipe.')
      return
    }
    const confirmed = window.confirm(
      'Wipe the search index?\n\n' +
        'This deletes Meshen’s index database (folder list, filenames, document text, embeddings). ' +
        'Your original files on disk are not deleted.\n\n' +
        'This is stronger than removing one folder (VACUUM), but not a forensic erase of old disk pages.',
    )
    if (!confirmed) return

    setBusyKey('wipe')
    setCorpusMessage(null)
    try {
      const result = await window.api.wipeIndex()
      if (!result.ok) {
        setCorpusFeedback('error', result.error || 'Wipe failed')
        return
      }
      await refreshIndexStatus()
      setCorpusFeedback(
        'online',
        'Index wiped and recreated empty. Add a folder to start again.',
      )
    } catch (err) {
      setCorpusFeedback('error', err?.message || String(err))
    } finally {
      setBusyKey(null)
    }
  }

  async function runCheckForUpdates() {
    if (!window.api?.checkForUpdates) {
      setUpdateInfo({
        status: 'error',
        message: 'Electron bridge missing for update check.',
      })
      return
    }
    setUpdateBusy(true)
    setUpdateInfo(null)
    try {
      const result = await window.api.checkForUpdates()
      setUpdateInfo(result || { status: 'error', message: 'Update check failed.' })
    } catch (err) {
      setUpdateInfo({
        status: 'error',
        message: err?.message || String(err),
      })
    } finally {
      setUpdateBusy(false)
    }
  }

  async function openUpdateLink(url) {
    if (!url || !window.api?.openExternal) return
    try {
      const result = await window.api.openExternal(url)
      if (!result?.ok) {
        setUpdateInfo((prev) => ({
          ...(prev || {}),
          status: 'error',
          message: result?.error || 'Could not open link.',
        }))
      }
    } catch (err) {
      setUpdateInfo({
        status: 'error',
        message: err?.message || String(err),
      })
    }
  }

  let apiLabel = 'Not checked'
  if (phase === 'loading') apiLabel = 'Checking...'
  if (phase === 'online') apiLabel = 'Online'
  if (phase === 'error') apiLabel = 'Unable to reach backend'

  const ollama = payload?.capabilities?.ollama
  const gpu = payload?.capabilities?.gpu
  const vectorStore = payload?.capabilities?.vector_store
  const models = payload?.capabilities?.models
  const roots = indexStatus?.roots ?? []
  const busy = busyKey != null

  let semanticSummary = 'Semantic: not ready'
  let semanticTone = 'idle'
  if (embedPaused) {
    semanticSummary = `Embedding paused · ${embedQueueDepth.toLocaleString()} queued`
    semanticTone = 'off'
  } else if (embedQueueDepth > 0) {
    semanticSummary = `Embedding… ${embedQueueDepth.toLocaleString()} queued`
    semanticTone = 'loading'
  } else if (indexStatus?.semantic_query_ready) {
    semanticSummary = 'Semantic ready'
    semanticTone = 'online'
  }

  return (
    <Box
      sx={{
        height: '100%',
        overflow: 'auto',
        WebkitOverflowScrolling: 'touch',
        bgcolor: colors.drawer,
      }}
    >
      <Box className="page" component="main" sx={{ maxWidth: '36rem', pb: 3, pt: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2.5 }}>
          <AppMark size={36} />
          <Typography variant="h4" component="h1" sx={{ m: 0 }}>
            Settings
          </Typography>
        </Box>

        <Box sx={{ mb: 2 }}>
          <Typography
            variant="subtitle2"
            sx={{ mb: 1, color: colors.textPrimary, fontWeight: 600 }}
          >
            Preferences
          </Typography>
          <FormControlLabel
            sx={{ mb: 1.5, ml: 0, alignItems: 'center' }}
            control={
              <Switch
                checked={Boolean(openAtLogin)}
                disabled={busy || openAtLogin == null}
                onChange={(event) => void toggleOpenAtLogin(event.target.checked)}
                size="small"
              />
            }
            label={
              <Typography variant="body2" color="text.primary">
                Start with Windows
              </Typography>
            }
          />
          <FormControlLabel
            sx={{ mb: 1.5, ml: 0, alignItems: 'center' }}
            control={
              <Switch
                checked={preferSemantic !== false}
                disabled={busy || preferSemantic == null}
                onChange={(event) => void togglePreferSemantic(event.target.checked)}
                size="small"
              />
            }
            label={
              <Typography variant="body2" color="text.primary">
                Prefer semantic search
              </Typography>
            }
          />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5, ml: 0 }}>
            Footer light only — does not change how search runs. Preferred on but not ready shows yellow.
          </Typography>

          <Typography variant="body2" color="text.primary" sx={{ mb: 0.5 }}>
            Launcher shortcut:{' '}
            <Box component="span" sx={{ fontFamily: 'ui-monospace, monospace' }}>
              {shortcutCapturing
                ? 'Press a new combo…'
                : launcherShortcut || DEFAULT_LAUNCHER_SHORTCUT_LABEL}
            </Box>
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            Default is {DEFAULT_LAUNCHER_SHORTCUT_LABEL}. Conflicts show as an error below; use Reset if
            registration fails.
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            <Button
              variant="outlined"
              color="primary"
              size="small"
              disabled={busy}
              onClick={() => setShortcutCapturing((v) => !v)}
            >
              {shortcutCapturing ? 'Cancel' : 'Change…'}
            </Button>
            <Button
              variant="outlined"
              color="primary"
              size="small"
              disabled={busy || shortcutCapturing}
              onClick={() => void resetLauncherShortcut()}
            >
              Reset to default
            </Button>
          </Box>
        </Box>

        <Box sx={{ mb: 2 }}>
          <Typography
            variant="subtitle2"
            sx={{ mb: 1, color: colors.textPrimary, fontWeight: 600 }}
          >
            Indexed folders
          </Typography>

          {roots.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              None yet.
            </Typography>
          ) : (
            <Box
              component="ul"
              sx={{
                listStyle: 'none',
                m: 0,
                mb: 1.5,
                p: 0,
                display: 'grid',
                gap: 1,
              }}
            >
              {roots.map((root) => (
                <Box
                  component="li"
                  key={root.id}
                  sx={{
                    border: `1px solid ${colors.border}`,
                    backgroundColor: colors.surface,
                    borderRadius: 1.5,
                    px: 1.25,
                    py: 1,
                  }}
                >
                  <Typography
                    variant="body2"
                    sx={{
                      color: colors.textPrimary,
                      wordBreak: 'break-all',
                      mb: 0.5,
                    }}
                  >
                    {root.path}
                  </Typography>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: 'block', mb: 0.5 }}
                  >
                    {formatIndexed(root.file_count)}
                    {root.last_scan_at
                      ? ` · scanned ${formatCheckedAt(root.last_scan_at)}`
                      : ' · not scanned yet'}
                  </Typography>
                  <FormControlLabel
                    sx={{ ml: 0, mb: 1 }}
                    control={
                      <Checkbox
                        size="small"
                        checked={root.auto_watch !== false}
                        disabled={busy}
                        onChange={(event) =>
                          void toggleAutoWatch(root, event.target.checked)
                        }
                      />
                    }
                    label={
                      <Typography variant="body2" color="text.secondary">
                        Auto-update (live watch). Off = Rescan only.
                      </Typography>
                    }
                  />
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    <Button
                      size="small"
                      variant="outlined"
                      color="primary"
                      disabled={busy}
                      onClick={() => rescanRoot(root)}
                    >
                      {busyKey === `scan-${root.id}` ? 'Scanning…' : 'Rescan'}
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      color="error"
                      disabled={busy}
                      onClick={() => removeRoot(root)}
                    >
                      {busyKey === `remove-${root.id}` ? 'Removing…' : 'Remove'}
                    </Button>
                  </Box>
                </Box>
              ))}
            </Box>
          )}

          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 1,
              alignItems: 'center',
              mb: 1,
            }}
          >
            <Button
              variant="contained"
              color="primary"
              onClick={addFolder}
              disabled={busy}
            >
              {busyKey === 'add' ? 'Adding…' : 'Add folder…'}
            </Button>
            {showEmbedPause ? (
              <Button
                variant={embedPaused ? 'contained' : 'outlined'}
                color="primary"
                onClick={embedPaused ? resumeEmbeddings : pauseEmbeddings}
                disabled={busy}
              >
                {busyKey === 'embeddings-pause' || busyKey === 'embeddings-resume'
                  ? '…'
                  : embedPaused
                    ? 'Resume'
                    : 'Pause'}
              </Button>
            ) : null}
          </Box>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            {CONTENT_TYPES_CAPTION}
          </Typography>
          {corpusMessage ? (
            <Typography
              variant="body2"
              className={`status status-${corpusTone === 'error' ? 'error' : 'online'}`}
              sx={{
                m: 0,
                px: 1.25,
                py: 0.85,
                borderRadius: 1.5,
                border: `1px solid ${colors.border}`,
                bgcolor: colors.surface,
              }}
            >
              {corpusMessage}
            </Typography>
          ) : null}
        </Box>

        <OllamaSetup
          onReadyChange={() => {
            void refreshHealthQuiet()
            void refreshIndexStatus()
          }}
        />

        <ChatModelPicker
          onChanged={(data) => {
            if (data?.selected) setChatModelName(data.selected)
            void refreshHealthQuiet()
            void refreshIndexStatus()
          }}
        />

        <Box sx={{ mb: 2 }}>
          <Typography
            variant="subtitle2"
            sx={{ mb: 1, color: colors.textPrimary, fontWeight: 600 }}
          >
            Corpus status
          </Typography>
          <p className={`status status-${indexStatus ? 'online' : 'idle'}`}>
            <span className="status-label">Index:</span>{' '}
            {formatIndexed(indexStatus?.file_count)}
            {indexStatus?.root_count
              ? ` · ${indexStatus.root_count} folder${indexStatus.root_count === 1 ? '' : 's'}`
              : ''}
          </p>
          <p className={`status status-${semanticTone}`} style={{ marginBottom: '0.5rem' }}>
            <span className="status-label">Search:</span> {semanticSummary}
            {indexStatus?.embedding_chunk_count != null && embedQueueDepth === 0 && !embedPaused
              ? ` · ${indexStatus.embedding_chunk_count.toLocaleString()} chunk${
                  indexStatus.embedding_chunk_count === 1 ? '' : 's'
                }`
              : ''}
          </p>
          {indexStatus?.last_indexed_at ? (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
              Last saved {formatCheckedAt(indexStatus.last_indexed_at)}
            </Typography>
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
              No folders indexed yet — add one above.
            </Typography>
          )}
          {indexStatus?.watched_roots > 0 ? (
            <Typography variant="body2" color="text.secondary">
              {indexStatus.watch_paused
                ? 'Live watching paused'
                : indexStatus.watching
                  ? `Live watching ${indexStatus.watched_roots} folder${indexStatus.watched_roots === 1 ? '' : 's'}`
                  : `Watchers attached (${indexStatus.watched_roots})`}
              {indexStatus.queue_depth > 0
                ? ` · ${indexStatus.queue_depth} pending`
                : ''}
            </Typography>
          ) : null}
        </Box>

        <Accordion
          disableGutters
          elevation={0}
          square={false}
          expanded={detailsOpen}
          onChange={(_event, expanded) => setDetailsOpen(expanded)}
          sx={{
            mb: 2,
            backgroundColor: colors.surface,
            border: `1px solid ${colors.border}`,
            borderRadius: '12px',
            overflow: 'hidden',
            '&:before': { display: 'none' },
            '&.Mui-expanded': {
              margin: 0,
              mb: 2,
              borderRadius: '12px',
            },
            '& .MuiAccordionSummary-root': {
              borderRadius: '12px',
            },
            '&.Mui-expanded .MuiAccordionSummary-root': {
              borderBottomLeftRadius: 0,
              borderBottomRightRadius: 0,
            },
          }}
        >
          <AccordionSummary
            expandIcon={<ExpandIcon />}
            sx={{
              minHeight: 44,
              px: 1.25,
              '& .MuiAccordionSummary-content': { my: 1, alignItems: 'center', gap: 1 },
            }}
          >
            <Typography variant="subtitle2" sx={{ fontWeight: 600, color: colors.textPrimary }}>
              Details
            </Typography>
            <Typography variant="body2" color="text.secondary" component="span">
              Backend: {apiLabel}
            </Typography>
          </AccordionSummary>
          <AccordionDetails sx={{ px: 1.25, pt: 0, pb: 1.5 }}>
            <p className={`status status-${phase}`} style={{ marginBottom: '0.75rem' }}>
              <span className="status-label">Backend:</span> {apiLabel}
            </p>

            {phase === 'online' && payload && (
              <>
                <p className={`status status-${ollamaTone(ollama)}`}>
                  <span className="status-label">Ollama:</span> {ollamaLabel(ollama)}
                </p>
                <p className={`status status-${vectorStoreTone(vectorStore)}`}>
                  <span className="status-label">Vector store:</span>{' '}
                  {vectorStoreLabel(vectorStore)}
                  {typeof vectorStore?.chunk_count === 'number'
                    ? ` · ${vectorStore.chunk_count.toLocaleString()} chunk${
                        vectorStore.chunk_count === 1 ? '' : 's'
                      }`
                    : ''}
                </p>
                <p className={`status status-${embeddingTone(models)}`}>
                  <span className="status-label">Embedding model:</span>{' '}
                  {embeddingLabel(models)}
                </p>
                <p className={`status status-${chatTone(models)}`}>
                  <span className="status-label">Chat model:</span>{' '}
                  {chatLabel(models, chatModelName)}
                </p>
                <p className={`status status-${gpuTone(gpu)}`}>
                  <span className="status-label">GPU:</span> {gpuLabel(gpu)}
                </p>
                <p
                  className={`status status-${
                    indexStatus?.embed_paused ? 'off' : 'online'
                  }`}
                >
                  <span className="status-label">Embed queue:</span>{' '}
                  {indexStatus?.embed_paused
                    ? 'Paused'
                    : embedQueueDepth > 0
                      ? 'Running'
                      : 'Idle'}
                  {indexStatus?.embed_queue_depth != null
                    ? ` · ${indexStatus.embed_queue_depth} queued`
                    : ''}
                  {(indexStatus?.embed_pending_files ?? 0) > 0
                    ? ` · ${indexStatus.embed_pending_files} pending`
                    : ''}
                  {indexStatus?.embed_completed != null
                    ? ` · ${indexStatus.embed_completed} done`
                    : ''}
                  {(indexStatus?.embed_failed ?? 0) > 0
                    ? ` · ${indexStatus.embed_failed} failed`
                    : ''}
                </p>
                {indexStatus?.embed_last_error ? (
                  <Typography variant="body2" color="error" sx={{ mb: 1 }}>
                    Last error: {indexStatus.embed_last_error}
                  </Typography>
                ) : null}

                <dl className="details">
                  <div>
                    <dt>API version</dt>
                    <dd>{payload.version}</dd>
                  </div>
                  <div>
                    <dt>Last checked</dt>
                    <dd>{formatCheckedAt(payload.timestamp)}</dd>
                  </div>
                  <div>
                    <dt>Embed dim</dt>
                    <dd>{vectorStore?.dimension ?? 768}</dd>
                  </div>
                </dl>
              </>
            )}

            {phase === 'error' && (
              <div className="error-box">
                <p>{error}</p>
                <p>
                  Electron could not reach the backend at {url}.
                  <br />
                  Ensure first-time setup created <code>.venv</code>, or start uvicorn
                  manually for debugging.
                </p>
              </div>
            )}

            <Box
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 1,
                alignItems: 'center',
                mb: 1,
              }}
            >
              <Button
                variant="contained"
                color="primary"
                onClick={checkHealth}
                disabled={phase === 'loading'}
              >
                Check
              </Button>
              <Button
                variant="outlined"
                color="primary"
                size="small"
                onClick={verifyVectorStore}
                disabled={busy || phase === 'loading'}
              >
                {busyKey === 'embeddings-smoke'
                  ? 'Verifying…'
                  : 'Verify vector store'}
              </Button>
            </Box>
            {labMessage ? (
              <Typography
                variant="body2"
                className={`status status-${labTone === 'error' ? 'error' : 'online'}`}
                sx={{
                  m: 0,
                  mt: 1,
                  px: 1.25,
                  py: 0.85,
                  borderRadius: 1.5,
                  border: `1px solid ${colors.border}`,
                  bgcolor: colors.hover,
                }}
              >
                {labMessage}
              </Typography>
            ) : null}
          </AccordionDetails>
        </Accordion>

        <Box sx={{ mb: 2 }}>
          <Typography
            variant="subtitle2"
            sx={{ mb: 1, color: colors.textPrimary, fontWeight: 600 }}
          >
            Privacy
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Remove a folder to drop its index rows. Wipe recreates the whole search
            database. Your original files on disk are never deleted.
          </Typography>
          <Button
            variant="outlined"
            color="error"
            onClick={() => void wipeIndex()}
            disabled={busy}
          >
            {busyKey === 'wipe' ? 'Wiping…' : 'Wipe search index…'}
          </Button>
        </Box>

        <Box sx={{ mb: 2 }}>
          <Typography
            variant="subtitle2"
            sx={{ mb: 1, color: colors.textPrimary, fontWeight: 600 }}
          >
            About
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            {appConfig.name} v{appConfig.version}
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', mb: 1 }}>
            <Button
              variant="outlined"
              color="primary"
              size="small"
              onClick={() => void runCheckForUpdates()}
              disabled={updateBusy || busy}
            >
              {updateBusy ? 'Checking…' : 'Check for updates'}
            </Button>
            {updateInfo?.status === 'newer' && updateInfo.releaseUrl ? (
              <Button
                variant="contained"
                color="primary"
                size="small"
                onClick={() => void openUpdateLink(updateInfo.releaseUrl)}
              >
                Open release
              </Button>
            ) : null}
            {updateInfo?.status === 'newer' && updateInfo.downloadUrl ? (
              <Button
                variant="outlined"
                color="primary"
                size="small"
                onClick={() => void openUpdateLink(updateInfo.downloadUrl)}
              >
                Download
              </Button>
            ) : null}
          </Box>
          {updateInfo ? (
            <Typography
              variant="body2"
              color={updateInfo.status === 'error' ? 'error' : 'text.secondary'}
              sx={{ m: 0 }}
            >
              {updateInfo.status === 'newer'
                ? `${updateInfo.notes || `Meshen ${updateInfo.latest} is available.`} (you have ${updateInfo.current}). Quit Meshen, then replace the portable exe.`
                : updateInfo.message ||
                  (updateInfo.status === 'current'
                    ? `You're on the latest version (${updateInfo.current || appConfig.version}).`
                    : 'Update check failed.')}
            </Typography>
          ) : null}
        </Box>

        {onBack ? (
          <Button variant="outlined" color="primary" onClick={onBack}>
            Close
          </Button>
        ) : null}
      </Box>
    </Box>
  )
}
