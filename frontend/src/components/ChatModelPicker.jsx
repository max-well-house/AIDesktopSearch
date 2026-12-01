import { useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import FormControl from '@mui/material/FormControl'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import Typography from '@mui/material/Typography'
import { colors } from '../theme'

function tierTone(tier) {
  if (tier === 'ok') return 'online'
  if (tier === 'tight') return 'idle'
  if (tier === 'not_recommended') return 'off'
  return 'idle'
}

/**
 * Settings: pick among installed Ollama chat models + soft fit warn (#99).
 * Embed stays locked to nomic-embed-text (not offered here).
 */
export default function ChatModelPicker({ onChanged }) {
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function refresh() {
    if (!window.api?.getChatModelStatus) return null
    const result = await window.api.getChatModelStatus()
    if (result?.ok) {
      setStatus(result.data)
      setError(null)
      return result.data
    }
    setError(result?.error || 'Could not load chat models')
    return null
  }

  useEffect(() => {
    void refresh()
  }, [])

  useEffect(() => {
    if (!window.api?.onChatModelChanged) return undefined
    return window.api.onChatModelChanged(() => {
      void refresh()
    })
  }, [])

  async function handleSelect(event) {
    const next = event.target.value
    if (!next || !window.api?.setChatModel) return
    setBusy(true)
    setError(null)
    try {
      const result = await window.api.setChatModel(next)
      if (!result?.ok) {
        setError(result?.error || 'Could not switch chat model')
        return
      }
      setStatus(result.data)
      if (typeof onChanged === 'function') onChanged(result.data)
    } finally {
      setBusy(false)
    }
  }

  const options = status?.options || []
  const selected = status?.selected || ''
  const warnTier =
    status?.tier === 'tight' || status?.tier === 'not_recommended'

  return (
    <Box sx={{ mb: 2 }}>
      <Typography
        variant="subtitle2"
        sx={{ mb: 0.75, color: colors.textPrimary, fontWeight: 600 }}
      >
        Chat model
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
        Answers use this Ollama model. Embeddings stay on nomic-embed-text.
        Fit tips are advisory — not a guarantee.
      </Typography>

      {options.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No chat models listed yet — finish Local AI setup, then refresh.
        </Typography>
      ) : (
        <FormControl fullWidth size="small" disabled={busy}>
          <Select
            value={options.some((o) => o.name === selected) ? selected : ''}
            displayEmpty
            onChange={handleSelect}
            sx={{
              bgcolor: colors.surface,
              borderRadius: 1.5,
              '& .MuiOutlinedInput-notchedOutline': {
                borderColor: colors.border,
              },
            }}
          >
            {options.map((opt) => (
              <MenuItem key={opt.name} value={opt.name}>
                {opt.name}
                {opt.recommended ? ' (recommended)' : ''}
                {opt.tier === 'tight' ? ' — tight' : ''}
                {opt.tier === 'not_recommended' ? ' — not recommended' : ''}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      )}

      {status?.note ? (
        <p
          className={`status status-${tierTone(status.tier)}`}
          style={{ marginTop: '0.5rem', marginBottom: 0 }}
        >
          {status.note}
        </p>
      ) : null}

      {warnTier ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', mt: 0.5 }}
        >
          Larger models can make the app feel slow. Prefer the recommended
          default unless you know your machine can handle it.
        </Typography>
      ) : null}

      {error ? (
        <Typography variant="body2" color="error" sx={{ mt: 0.75 }}>
          {error}
        </Typography>
      ) : null}

      <Box sx={{ mt: 1 }}>
        <Typography
          component="button"
          type="button"
          variant="caption"
          onClick={() => void refresh()}
          sx={{
            border: 'none',
            background: 'none',
            padding: 0,
            cursor: 'pointer',
            color: colors.accentTeal,
            textDecoration: 'underline',
          }}
        >
          Refresh installed models
        </Typography>
      </Box>
    </Box>
  )
}
