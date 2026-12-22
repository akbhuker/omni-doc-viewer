import { DEFAULT_MESSAGES, type RenderMessages } from '../core/messages'

/**
 * Every user-visible string in the React viewer, for translation: the toolbar,
 * search bar and password prompt below, plus the strings the renderers and the
 * thumbnail / outline sidebars put on the page ({@link RenderMessages}, e.g.
 * `rowsShown`, `hiddenSheet`, `imageAlt`; `pageLabel` serves both).
 */
export interface DocViewerLabels extends RenderMessages {
  toolbar: string
  previousPage: string
  nextPage: string
  pageNumber: string
  zoomIn: string
  zoomOut: string
  resetZoom: string
  fitWidth: string
  fitPage: string
  fullscreen: string
  exitFullscreen: string
  rotate: string
  thumbnails: string
  outline: string
  search: string
  download: string
  print: string
  /** Toolbar button: place a note (a comment on one spot) with the next click. */
  addNote: string
  singlePage: string
  continuous: string
  switchToContinuous: string
  switchToSinglePage: string
  loading: string
  loadingProgress: (percent: number) => string
  error: (message: string) => string
  searchPlaceholder: string
  nextMatch: string
  previousMatch: string
  closeSearch: string
  noMatches: string
  matchCase: string
  wholeWord: string
  matches: (current: number, total: number) => string
  passwordTitle: string
  passwordIncorrect: string
  passwordPlaceholder: string
  passwordSubmit: string
  passwordCancel: string
}

export const DEFAULT_LABELS: DocViewerLabels = {
  ...DEFAULT_MESSAGES,
  toolbar: 'Document navigation',
  previousPage: 'Previous page',
  nextPage: 'Next page',
  pageNumber: 'Page number',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  resetZoom: 'Reset zoom',
  fitWidth: 'Fit width',
  fitPage: 'Fit page',
  fullscreen: 'Fullscreen',
  exitFullscreen: 'Exit fullscreen',
  rotate: 'Rotate',
  thumbnails: 'Thumbnails',
  outline: 'Outline',
  search: 'Search',
  download: 'Download',
  print: 'Print',
  addNote: 'Add note',
  singlePage: 'Single page',
  continuous: 'Continuous',
  switchToContinuous: 'Switch to continuous scrolling',
  switchToSinglePage: 'Switch to single page',
  loading: 'Loading document…',
  loadingProgress: (pct) => `Loading document… ${pct}%`,
  error: (message) => `Could not display document: ${message}`,
  searchPlaceholder: 'Find in document',
  nextMatch: 'Next match',
  previousMatch: 'Previous match',
  closeSearch: 'Close search',
  noMatches: 'No matches',
  matchCase: 'Match case',
  wholeWord: 'Whole word',
  matches: (current, total) => `${current} / ${total}`,
  passwordTitle: 'This document is password-protected',
  passwordIncorrect: 'Incorrect password, please try again',
  passwordPlaceholder: 'Password',
  passwordSubmit: 'Open',
  passwordCancel: 'Cancel',
}
