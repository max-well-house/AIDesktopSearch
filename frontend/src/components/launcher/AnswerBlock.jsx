import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import { colors } from '../../theme'
import ResultsList, { resultOptionId } from './ResultsList'

/**
 * Inline RAG answer + openable citation rows (#71 / #72).
 * Citations share keyboard selection with file hits via parent index offset.
 */
export default function AnswerBlock({
  answer,
  citations = [],
  selectedIndex = 0,
  onActivate,
}) {
  if (!answer && !citations.length) return null

  return (
    <Box sx={{ mb: citations.length || answer ? 1.5 : 0 }}>
      {answer ? (
        <Box
          sx={{
            px: 1.5,
            py: 1.25,
            mb: citations.length ? 1 : 0,
            borderRadius: 1.5,
            border: `1px solid ${colors.border}`,
            bgcolor: colors.surface,
          }}
        >
          <Typography
            variant="caption"
            sx={{
              color: colors.accentTeal,
              fontWeight: 600,
              letterSpacing: '0.04em',
              textTransform: 'uppercase',
              display: 'block',
              mb: 0.75,
            }}
          >
            Answer
          </Typography>
          <Typography
            variant="body2"
            sx={{
              color: colors.textPrimary,
              whiteSpace: 'pre-wrap',
              lineHeight: 1.45,
              fontSize: '0.9375rem',
            }}
          >
            {answer}
          </Typography>
        </Box>
      ) : null}

      {citations.length > 0 ? (
        <Box>
          <Typography
            variant="caption"
            sx={{
              color: colors.textSecondary,
              display: 'block',
              px: 0.5,
              mb: 0.5,
              fontWeight: 600,
            }}
          >
            Sources
          </Typography>
          <ResultsList
            hits={citations}
            selectedIndex={selectedIndex}
            onActivate={onActivate}
            listId="search-citations"
            ariaLabel="Answer sources"
            idPrefix="search-citation"
          />
        </Box>
      ) : null}
    </Box>
  )
}

export function citationOptionId(index) {
  return `search-citation-${index}`
}

// Re-export for callers that build a combined active-descendant id.
export { resultOptionId }
