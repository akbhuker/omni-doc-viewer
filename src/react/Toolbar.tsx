import {
  useEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react'
import { MAX_ZOOM, MIN_ZOOM } from '../core/viewer/constants'
import type { ViewMode } from '../core/viewer/types'
import { Icon, IconContinuous, IconSinglePage } from './icons'
import { DEFAULT_LABELS, type DocViewerLabels } from './labels'

export type { ViewMode }

/** Toolbar sections that can be switched off with the `toolbarItems` prop. */
export type ToolbarItem =
  | 'pages'
  | 'zoom'
  | 'fitWidth'
  | 'fitPage'
  | 'rotate'
  | 'search'
  | 'thumbnails'
  | 'outline'
  | 'download'
  | 'print'
  | 'viewMode'
  | 'fullscreen'
  | 'annotate'

export interface ToolbarProps {
  current: number
  total: number
  zoom: number
  viewMode: ViewMode
  disabled: boolean
  onPrev: () => void
  onNext: () => void
  onJump: (n: number) => void
  onZoomIn: () => void
  onZoomOut: () => void
  onZoomReset: () => void
  onFitWidth: () => void
  /** Present to show the "fit page" button next to "fit width". */
  onFitPage?: () => void
  onDownload: () => void
  onPrint: () => void
  onToggleMode: () => void
  /** Present when fullscreen is available; toggles it. */
  onFullscreen?: () => void
  fullscreen?: boolean
  /** Present when the document supports rotation. */
  onRotate?: () => void
  /** Present when the document supports search; toggles the find bar. */
  onSearch?: () => void
  searchOpen?: boolean
  /** Present when thumbnails are enabled; toggles the sidebar. */
  onThumbnails?: () => void
  thumbnailsOpen?: boolean
  /** Present when the outline sidebar is enabled and the document has an outline; toggles it. */
  onOutline?: () => void
  outlineOpen?: boolean
  /** Present when annotations can be added; toggles the "place a note" tool. */
  onAddNote?: () => void
  addNoteActive?: boolean
  labels?: Partial<DocViewerLabels>
  items?: Partial<Record<ToolbarItem, boolean>>
  /** Extra controls rendered in the actions group. */
  extra?: ReactNode
  /** Advertise the viewer's keyboard shortcuts on the buttons (`aria-keyshortcuts`). Default `true`. */
  shortcuts?: boolean
}

/**
 * Controls the arrow keys move between: the viewer's own enabled buttons (the page field keeps its own arrows, and
 * anything passed as `extra` is the application's: it keeps normal Tab stops and its own keys).
 */
const rovingControls = (bar: HTMLElement): HTMLElement[] =>
  Array.from(bar.querySelectorAll<HTMLElement>('button:not(:disabled)')).filter((el) => !el.closest('[data-odv-extra]'))

/**
 * Roving tab index (WAI-ARIA toolbar pattern): the bar's own buttons are ONE tab stop, the arrow keys / Home / End
 * move between them, and Tab leaves. The bar is read from the DOM after every render, so a button that becomes
 * disabled (Previous on page 1) while it has focus hands focus to its neighbour.
 */
function useRovingToolbar(ref: RefObject<HTMLDivElement>): {
  onKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void
  onFocus: (e: ReactFocusEvent<HTMLDivElement>) => void
  onBlur: (e: ReactFocusEvent<HTMLDivElement>) => void
} {
  /** The button that is the tab stop (remembered while focus is elsewhere). */
  const stop = useRef<HTMLElement | null>(null)
  /** The button that has focus right now; null whenever focus is outside the bar. */
  const focused = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const bar = ref.current
    if (!bar) return
    // The focused control just became disabled: keep keyboard users where they were instead of at the page top.
    const lost = focused.current
    if (lost && (lost as HTMLButtonElement).disabled && (document.activeElement === document.body || document.activeElement === lost)) {
      const all = Array.from(bar.querySelectorAll<HTMLElement>('button')).filter((el) => !el.closest('[data-odv-extra]'))
      const from = all.indexOf(lost)
      const heir = [...all.slice(from + 1), ...all.slice(0, from).reverse()].find((el) => !(el as HTMLButtonElement).disabled)
      if (heir) {
        stop.current = heir
        focused.current = heir
        heir.focus()
      }
    }
    const controls = rovingControls(bar)
    const tab = stop.current && controls.includes(stop.current) ? stop.current : controls[0]
    for (const el of controls) el.tabIndex = el === tab ? 0 : -1
  })

  const own = (target: HTMLElement): boolean => target.tagName === 'BUTTON' && !target.closest('[data-odv-extra]')

  const onFocus = (e: ReactFocusEvent<HTMLDivElement>): void => {
    const target = e.target as HTMLElement
    const bar = ref.current
    if (!bar || !own(target)) {
      focused.current = null
      return
    }
    stop.current = focused.current = target
    for (const el of rovingControls(bar)) el.tabIndex = el === target ? 0 : -1
  }

  const onBlur = (e: ReactFocusEvent<HTMLDivElement>): void => {
    // A button that was just disabled loses focus without the user leaving: keep it for the effect above.
    if (e.target instanceof HTMLButtonElement && e.target.disabled) return
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focused.current = null
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const bar = ref.current
    const target = e.target as HTMLElement
    // Arrow keys inside the page field, or in the application's own `extra` controls, belong to them.
    if (!bar || !own(target)) return
    const controls = rovingControls(bar)
    const at = controls.indexOf(target)
    if (at < 0) return
    let next: number
    if (e.key === 'ArrowRight') next = (at + 1) % controls.length
    else if (e.key === 'ArrowLeft') next = (at - 1 + controls.length) % controls.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = controls.length - 1
    else return
    e.preventDefault()
    e.stopPropagation()
    controls[next]!.focus()
  }

  return { onKeyDown, onFocus, onBlur }
}

/** The platform's shortcut for find, shown in the Search button's tooltip. */
function findShortcut(): string {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
  return mac ? '⌘F' : 'Ctrl+F'
}

export function Toolbar({
  current,
  total,
  zoom,
  viewMode,
  disabled,
  onPrev,
  onNext,
  onJump,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onFitWidth,
  onFitPage,
  onDownload,
  onPrint,
  onToggleMode,
  onFullscreen,
  fullscreen = false,
  onRotate,
  onSearch,
  searchOpen = false,
  onThumbnails,
  thumbnailsOpen = false,
  onOutline,
  outlineOpen = false,
  onAddNote,
  addNoteActive = false,
  labels,
  items,
  extra,
  shortcuts = true,
}: ToolbarProps): ReactElement {
  const t = { ...DEFAULT_LABELS, ...labels }
  const barRef = useRef<HTMLDivElement>(null)
  const roving = useRovingToolbar(barRef)
  const keys = (value: string): string | undefined => (shortcuts ? value : undefined)
  const show = (item: ToolbarItem) => items?.[item] !== false
  const [draft, setDraft] = useState(String(current))
  // Keep the input in sync as the page changes via scroll / buttons. This is
  // the "adjust state while rendering" pattern (no effect, no extra commit).
  const [syncedCurrent, setSyncedCurrent] = useState(current)
  if (syncedCurrent !== current) {
    setSyncedCurrent(current)
    setDraft(String(current))
  }

  const commit = () => {
    const n = parseInt(draft, 10)
    if (Number.isFinite(n)) onJump(n)
    else setDraft(String(current))
  }

  return (
    <div
      ref={barRef}
      className="odv-pg-bar"
      role="toolbar"
      aria-label={t.toolbar}
      aria-orientation="horizontal"
      onFocus={roving.onFocus}
      onBlur={roving.onBlur}
      onKeyDown={roving.onKeyDown}
    >
      {show('pages') && (
        <div className="odv-pg-grp">
          <button
            type="button"
            className="odv-pg-btn"
            onClick={onPrev}
            disabled={disabled || current <= 1}
            aria-label={t.previousPage}
            aria-keyshortcuts={keys('PageUp p')}
            title={t.previousPage}
          >
            <Icon d="M15 18l-6-6 6-6" />
          </button>
          <span className="odv-pg-pages">
            <input
              className="odv-pg-input"
              aria-label={t.pageNumber}
              inputMode="numeric"
              value={draft}
              disabled={disabled}
              onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ''))}
              onFocus={(e) => e.target.select()}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              }}
            />
            <span className="odv-pg-total">/ {total}</span>
          </span>
          <button
            type="button"
            className="odv-pg-btn"
            onClick={onNext}
            disabled={disabled || current >= total}
            aria-label={t.nextPage}
            aria-keyshortcuts={keys('PageDown n')}
            title={t.nextPage}
          >
            <Icon d="M9 18l6-6-6-6" />
          </button>
        </div>
      )}

      {show('thumbnails') && onThumbnails && (
        <button
          type="button"
          className={`odv-pg-btn${thumbnailsOpen ? ' is-active' : ''}`}
          onClick={onThumbnails}
          disabled={disabled}
          aria-label={t.thumbnails}
          data-odv-btn="thumbnails"
          aria-pressed={thumbnailsOpen}
          title={t.thumbnails}
        >
          <Icon d="M4 5h6v6H4zM14 5h6v6h-6zM4 13h6v6H4zM14 13h6v6h-6z" />
        </button>
      )}
      {show('outline') && onOutline && (
        <button
          type="button"
          className={`odv-pg-btn${outlineOpen ? ' is-active' : ''}`}
          onClick={onOutline}
          disabled={disabled}
          aria-label={t.outline}
          data-odv-btn="outline"
          aria-pressed={outlineOpen}
          title={t.outline}
        >
          <Icon d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
        </button>
      )}
      {show('zoom') && <span className="odv-pg-sep odv-pg-zoomsep" />}

      {show('zoom') && (
        <div className="odv-pg-grp odv-pg-zoomgrp">
          <button
            type="button"
            className="odv-pg-btn"
            onClick={onZoomOut}
            disabled={disabled || zoom <= MIN_ZOOM}
            aria-label={t.zoomOut}
            aria-keyshortcuts={keys('-')}
            title={t.zoomOut}
          >
            <Icon d="M5 12h14" />
          </button>
          <button
            type="button"
            className="odv-pg-pct"
            onClick={onZoomReset}
            disabled={disabled}
            aria-label={t.resetZoomAt(Math.round(zoom * 100))}
            aria-keyshortcuts={keys('0')}
            title={t.resetZoom}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="odv-pg-btn"
            onClick={onZoomIn}
            disabled={disabled || zoom >= MAX_ZOOM}
            aria-label={t.zoomIn}
            aria-keyshortcuts={keys('+')}
            title={t.zoomIn}
          >
            <Icon d="M12 5v14M5 12h14" />
          </button>
          {show('fitWidth') && (
            <button
              type="button"
              className="odv-pg-btn"
              onClick={onFitWidth}
              disabled={disabled}
              aria-label={t.fitWidth}
              title={t.fitWidth}
            >
              <Icon d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3M8 12h8M8 12l2.5-2.5M8 12l2.5 2.5M16 12l-2.5-2.5M16 12l-2.5 2.5" />
            </button>
          )}
          {show('fitPage') && onFitPage && (
            <button
              type="button"
              className="odv-pg-btn"
              onClick={onFitPage}
              disabled={disabled}
              aria-label={t.fitPage}
              title={t.fitPage}
            >
              <Icon d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3M9 9h6v6H9z" />
            </button>
          )}
          {show('rotate') && onRotate && (
            <button
              type="button"
              className="odv-pg-btn"
              onClick={onRotate}
              disabled={disabled}
              aria-label={t.rotate}
              title={t.rotate}
            >
              <Icon d="M21 12a9 9 0 1 1-3-6.7M21 3v6h-6" />
            </button>
          )}
        </div>
      )}

      <span className="odv-pg-spacer" />

      <div className="odv-pg-grp odv-pg-actions">
        {show('search') && onSearch && (
          <button
            type="button"
            className={`odv-pg-btn${searchOpen ? ' is-active' : ''}`}
            onClick={onSearch}
            disabled={disabled}
            aria-label={t.search}
            data-odv-btn="search"
            aria-pressed={searchOpen}
            aria-keyshortcuts={keys('Control+F Meta+F')}
            title={shortcuts ? t.searchWithShortcut(findShortcut()) : t.search}
            suppressHydrationWarning
          >
            <Icon d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.35-4.35" />
          </button>
        )}
        {show('annotate') && onAddNote && (
          <button
            type="button"
            className={`odv-pg-btn${addNoteActive ? ' is-active' : ''}`}
            onClick={onAddNote}
            disabled={disabled}
            aria-label={t.addNote}
            aria-pressed={addNoteActive}
            title={t.addNote}
          >
            <Icon d="M4 4h16v12H9l-5 4zM12 8v4M10 10h4" />
          </button>
        )}
        {show('download') && (
          <button
            type="button"
            className="odv-pg-btn"
            onClick={onDownload}
            disabled={disabled}
            aria-label={t.download}
            title={t.download}
          >
            <Icon d="M12 3v12M7 10l5 5 5-5M5 21h14" />
          </button>
        )}
        {show('print') && (
          <button
            type="button"
            className="odv-pg-btn"
            onClick={onPrint}
            disabled={disabled}
            aria-label={t.print}
            title={t.print}
          >
            <Icon d="M6 9V3h12v6M6 18H4v-6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v6h-2M8 14h8v7H8z" />
          </button>
        )}
        {show('fullscreen') && onFullscreen && (
          <button
            type="button"
            className={`odv-pg-btn${fullscreen ? ' is-active' : ''}`}
            onClick={onFullscreen}
            disabled={disabled}
            aria-label={fullscreen ? t.exitFullscreen : t.fullscreen}
            title={fullscreen ? t.exitFullscreen : t.fullscreen}
          >
            <Icon
              d={
                fullscreen
                  ? 'M9 4v3a2 2 0 0 1-2 2H4M15 4v3a2 2 0 0 0 2 2h3M9 20v-3a2 2 0 0 0-2-2H4M15 20v-3a2 2 0 0 1 2-2h3'
                  : 'M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3'
              }
            />
          </button>
        )}
        {extra && (
          <span data-odv-extra style={{ display: 'contents' }}>
            {extra}
          </span>
        )}
      </div>

      {show('viewMode') && (
        <button
          type="button"
          className="odv-pg-mode"
          onClick={onToggleMode}
          disabled={disabled}
          aria-label={
            viewMode === 'paged' ? `${t.singlePage}: ${t.switchToContinuous}` : `${t.continuous}: ${t.switchToSinglePage}`
          }
          title={viewMode === 'paged' ? t.switchToContinuous : t.switchToSinglePage}
        >
          {viewMode === 'paged' ? (
            <>
              <IconSinglePage />
              <span className="odv-pg-modelabel">{t.singlePage}</span>
            </>
          ) : (
            <>
              <IconContinuous />
              <span className="odv-pg-modelabel">{t.continuous}</span>
            </>
          )}
        </button>
      )}
    </div>
  )
}
