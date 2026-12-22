import type { PdfFormValue, RenderMeta, RenderWarning } from '../types'
import type { Annotation, AnnotationChange } from '../annotate/types'
import type { MountOptions } from './mount'
import type { DocumentSelection, ViewerState } from './types'

/** What each viewer event carries in `event.detail`. The `<omni-doc-viewer>` element and the Svelte action fire these as DOM events. */
export interface DocViewerEventDetail {
  /** The document rendered. */
  load: RenderMeta
  /** Rendering failed. */
  error: Error
  /** Download progress; `total` is undefined when the size is unknown. */
  progress: { loaded: number; total?: number }
  /** The current page changed (1-based). */
  pagechange: { page: number; total: number }
  /** A recoverable problem the renderer worked around. */
  warning: RenderWarning
  /** The text selection inside the document changed (`null` once it collapses). */
  selectionchange: DocumentSelection | null
  /** Any state change: status, page, zoom, search, ... */
  statechange: ViewerState
  /** The user (or an annotation method) changed the annotations: the whole list and what changed. */
  annotationschange: { annotations: Annotation[]; change: AnnotationChange }
  /** The reader changed a PDF form field: every field's value, keyed by field name. */
  formchange: Record<string, PdfFormValue>
}

export type DocViewerEventName = keyof DocViewerEventDetail

/** A viewer event: a `CustomEvent` whose `detail` is typed by its name. */
export type DocViewerEvent<K extends DocViewerEventName = DocViewerEventName> = CustomEvent<DocViewerEventDetail[K]>

/** The event names, in one list (the element reads it to document and test them). */
export const DOC_VIEWER_EVENTS: readonly DocViewerEventName[] = [
  'load',
  'error',
  'progress',
  'pagechange',
  'warning',
  'selectionchange',
  'statechange',
  'annotationschange',
  'formchange',
]

/** The `MountOptions` callbacks that dispatch each event on `target` as a non-bubbling `CustomEvent`. */
export function eventCallbacks(
  target: EventTarget,
): Pick<
  MountOptions,
  | 'onLoad'
  | 'onError'
  | 'onProgress'
  | 'onPageChange'
  | 'onWarning'
  | 'onSelectionChange'
  | 'onStateChange'
  | 'onAnnotationsChange'
  | 'onFormChange'
> {
  const fire = <K extends DocViewerEventName>(name: K, detail: DocViewerEventDetail[K]) =>
    target.dispatchEvent(new CustomEvent(name, { detail }))
  return {
    onLoad: (meta) => fire('load', meta),
    onError: (error) => fire('error', error),
    onProgress: (loaded, total) => fire('progress', { loaded, total }),
    onPageChange: (page, total) => fire('pagechange', { page, total }),
    onWarning: (warning) => fire('warning', warning),
    onSelectionChange: (selection) => fire('selectionchange', selection),
    onStateChange: (state) => fire('statechange', state),
    onAnnotationsChange: (annotations, change) => fire('annotationschange', { annotations, change }),
    onFormChange: (values) => fire('formchange', values),
  }
}
