import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { ViewerSearchState } from '../core/viewer/types'
import { isComposingEvent } from '../core/viewer/keys'
import { Icon } from './icons'

export interface SearchBarLabels {
  placeholder: string
  nextMatch: string
  previousMatch: string
  close: string
  noMatches: string
  matchCase: string
  wholeWord: string
  matches: (current: number, total: number) => string
}

export const DEFAULT_SEARCH_LABELS: SearchBarLabels = {
  placeholder: 'Find in document',
  nextMatch: 'Next match',
  previousMatch: 'Previous match',
  close: 'Close search',
  noMatches: 'No matches',
  matchCase: 'Match case',
  wholeWord: 'Whole word',
  matches: (current, total) => `${current} / ${total}`,
}

export interface SearchBarProps {
  state: ViewerSearchState
  onQuery: (query: string) => void
  /**
   * Shows the match-case / whole-word toggles. Called when one is flipped with
   * the new options and the current input text (any pending debounce is
   * flushed): re-run the search with both.
   */
  onOptionsChange?: (options: { caseSensitive: boolean; wholeWord: boolean }, query: string) => void
  onNext: () => void
  onPrev: () => void
  onClose: () => void
  autoFocus?: boolean
  labels?: Partial<SearchBarLabels>
  /** Debounce for typing, in ms. Default 200. */
  debounceMs?: number
  /**
   * Make the match counter a polite live region so a screen reader hears "3 / 12". Turn it off when something else
   * (the viewer's own live region) already announces the result. Default `true`.
   */
  liveCount?: boolean
}

/** Find-in-document bar: debounced input, match counter, next/prev, close. */
export function SearchBar({
  state,
  onQuery,
  onOptionsChange,
  onNext,
  onPrev,
  onClose,
  autoFocus = true,
  labels,
  debounceMs = 200,
  liveCount = true,
}: SearchBarProps): ReactElement {
  const t = { ...DEFAULT_SEARCH_LABELS, ...labels }
  const [draft, setDraft] = useState(state.query)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocus])
  useEffect(() => () => clearTimeout(timer.current), [])

  const schedule = (value: string) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => onQuery(value), debounceMs)
  }

  const caseSensitive = !!state.caseSensitive
  const wholeWord = !!state.wholeWord
  const toggle = (next: { caseSensitive: boolean; wholeWord: boolean }) => {
    clearTimeout(timer.current)
    onOptionsChange?.(next, draft)
  }

  const showCount = state.status === 'done' && state.query.trim() !== ''
  const count = showCount ? (state.total ? t.matches(state.current, state.total) : t.noMatches) : ''

  return (
    <div className="odv-sb" role="search">
      <input
        ref={inputRef}
        type="search"
        className="odv-sb-input"
        placeholder={t.placeholder}
        aria-label={t.placeholder}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value)
          schedule(e.target.value)
        }}
        onKeyDown={(e) => {
          // Enter / Escape that confirm or cancel an IME composition are not "search" and "close".
          if (isComposingEvent(e.nativeEvent)) return
          if (e.key === 'Enter') {
            e.preventDefault()
            clearTimeout(timer.current)
            if (draft !== state.query) onQuery(draft)
            else if (e.shiftKey) onPrev()
            else onNext()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            onClose()
          }
        }}
      />
      {onOptionsChange && (
        <>
          <button
            type="button"
            className={`odv-pg-btn odv-sb-toggle${caseSensitive ? ' is-active' : ''}`}
            onClick={() => toggle({ caseSensitive: !caseSensitive, wholeWord })}
            aria-pressed={caseSensitive}
            aria-label={t.matchCase}
            title={t.matchCase}
          >
            <span aria-hidden="true" className="odv-sb-glyph odv-sb-case" data-glyph="Aa">
              <span className="odv-sb-glyph-text">Aa</span>
            </span>
          </button>
          <button
            type="button"
            className={`odv-pg-btn odv-sb-toggle${wholeWord ? ' is-active' : ''}`}
            onClick={() => toggle({ caseSensitive, wholeWord: !wholeWord })}
            aria-pressed={wholeWord}
            aria-label={t.wholeWord}
            title={t.wholeWord}
          >
            <span aria-hidden="true" className="odv-sb-glyph odv-sb-word" data-glyph="ab">
              <span className="odv-sb-glyph-text">ab</span>
            </span>
          </button>
        </>
      )}
      <span className={`odv-sb-count${showCount && !state.total ? ' is-empty' : ''}`} aria-live={liveCount ? 'polite' : undefined}>
        {state.status === 'searching' ? '…' : count}
      </span>
      <button
        type="button"
        className="odv-pg-btn"
        onClick={onPrev}
        disabled={!state.total}
        aria-label={t.previousMatch}
        title={t.previousMatch}
      >
        <Icon d="M18 15l-6-6-6 6" />
      </button>
      <button
        type="button"
        className="odv-pg-btn"
        onClick={onNext}
        disabled={!state.total}
        aria-label={t.nextMatch}
        title={t.nextMatch}
      >
        <Icon d="M6 9l6 6 6-6" />
      </button>
      <button type="button" className="odv-pg-btn" onClick={onClose} aria-label={t.close} title={t.close}>
        <Icon d="M18 6L6 18M6 6l12 12" />
      </button>
    </div>
  )
}
