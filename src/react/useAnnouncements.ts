import { useEffect, useRef, type RefObject } from 'react'
import type { ViewerState } from '../core/viewer/types'
import type { DocViewerLabels } from './labels'
import { useLatest } from './useViewer'

/** Quiet time before a page / zoom / search announcement is spoken, so scrolling and typing do not chatter. */
const PAGE_DELAY_MS = 450
const ZOOM_DELAY_MS = 650
const SEARCH_DELAY_MS = 300

/** Inline so it works before (or without) the injected stylesheet: visually hidden, still read aloud. */
export const SR_ONLY_STYLE = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  border: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
} as const

/**
 * Screen-reader announcements for the viewer, written into two live regions the caller renders (polite and
 * assertive): the document loaded (type, page count), the page changed (debounced, so scrolling does not spam),
 * the search result ("3 of 12"), the zoom the user changed, and (for a custom error UI) errors (assertive). The regions are written directly, not through
 * React state, so the same text can be announced twice in a row.
 */
export function useAnnouncements(
  state: ViewerState,
  labels: DocViewerLabels,
  enabled: boolean,
  /** Set to `true` by the controller's `onUserZoom`: only a zoom the user asked for is spoken, never a re-fit. */
  userZoomRef: { current: boolean },
  /** Speak errors here. Off when the viewer's own error text is already an alert. */
  speakErrors: boolean,
): { politeRef: RefObject<HTMLDivElement>; assertiveRef: RefObject<HTMLDivElement> } {
  const politeRef = useRef<HTMLDivElement>(null)
  const assertiveRef = useRef<HTMLDivElement>(null)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const toggle = useRef(false)
  const lastPage = useRef(1)
  const lastZoom = useRef(state.zoom)
  const t = useLatest(labels)
  const live = useLatest(state)

  const say = (topic: string, kind: 'polite' | 'assertive', text: string, delay: number): void => {
    clearTimeout(timers.current.get(topic))
    timers.current.set(
      topic,
      setTimeout(() => {
        timers.current.delete(topic)
        const el = (kind === 'assertive' ? assertiveRef : politeRef).current
        if (!el) return
        // A trailing no-break space makes a repeat of the same text a change, which is what gets announced.
        toggle.current = !toggle.current
        el.textContent = toggle.current ? `${text}\u00a0` : text
      }, delay),
    )
  }

  // Declared before the page / zoom effects: on a load it resets what they compare with.
  useEffect(() => {
    const s = live.current
    if (s.status === 'loaded') {
      lastPage.current = s.page
      lastZoom.current = s.zoom
      userZoomRef.current = false
      if (enabled) say('doc', 'polite', t.current.documentLoaded(s.type ?? 'document', s.capabilities.paged ? s.pageCount : undefined), 50)
    } else if (s.status === 'error' && s.error) {
      if (enabled && speakErrors) say('doc', 'assertive', t.current.error(s.error.message), 0)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `say`, `t` and `live` are stable by design
  }, [state.status, state.error, enabled, speakErrors])

  useEffect(() => {
    if (state.status !== 'loaded' || state.page === lastPage.current) return
    lastPage.current = state.page
    if (enabled) say('page', 'polite', t.current.pageChanged(state.page, state.pageCount), PAGE_DELAY_MS)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.page, state.status, state.pageCount, enabled])

  useEffect(() => {
    if (state.status !== 'loaded' || state.zoom === lastZoom.current) return
    lastZoom.current = state.zoom
    const asked = userZoomRef.current
    userZoomRef.current = false
    if (enabled && asked) {
      say('zoom', 'polite', t.current.zoomChanged(Math.round(state.zoom * 100)), ZOOM_DELAY_MS)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.zoom, state.status, enabled])

  const { status: searchStatus, query, total, current } = state.search
  useEffect(() => {
    if (!enabled || searchStatus !== 'done' || !query.trim()) return
    say('search', 'polite', total ? t.current.searchResult(current, total) : t.current.noMatches, SEARCH_DELAY_MS)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchStatus, query, total, current, enabled])

  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const id of pending.values()) clearTimeout(id)
      pending.clear()
    }
  }, [])

  return { politeRef, assertiveRef }
}
