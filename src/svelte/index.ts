import { eventCallbacks } from '../core/viewer/events'
import { mountViewer, type MountOptions } from '../core/viewer/mount'

export {
  type DocViewerEvent,
  type DocViewerEventName,
  type DocViewerEventDetail,
} from '../core/viewer/events'
export type { ViewerApi, MountLabels as DocViewerLabels } from '../core/viewer/mount'
export type {
  ViewMode,
  LoadProgress,
  ViewerState,
  ViewerController,
  DocumentSelection,
  SelectionRect,
} from '../core/viewer/types'
export {
  type DocType,
  type DocSource,
  type Base64Source,
  type FetchOptions,
  type DocxTuning,
  type CsvTuning,
  type XlsxTuning,
  type TiffTuning,
  type HtmlTuning,
  type CodeTuning,
  type ArchiveLimits,
  type AnyDocType,
  type RendererLoader,
  type RendererRegistration,
  type PdfTuning,
  type PdfPasswordProvider,
  type RenderWarning,
  type RenderMeta,
  type RenderTuning,
  type OutlineItem,
  type OutlineProvider,
  type WatermarkOptions,
  type PdfFormField,
  type PdfFormFieldType,
  type PdfFormValue,
} from '../core/types'
export type {
  Annotation,
  AnnotationType,
  AnnotationRect,
  AnnotationPatch,
  AnnotationChange,
  AnnotationTool,
  AnnotationLoadResult,
  AnnotateOptions,
  NewAnnotation,
} from '../core/annotate/types'
export { setPdfWorkerSrc } from '../core/renderers/pdf/worker'
export { registerRenderer, unregisterRenderer } from '../core/registry'

/**
 * Options of the `docViewer` action: everything `<DocViewer>` takes as props, plus the callbacks
 * (`onLoad`, `onError`, ...). `source` is required to show anything.
 */
export type DocViewerActionOptions = MountOptions

/** What a Svelte action returns. */
export interface DocViewerAction {
  update(options: DocViewerActionOptions): void
  destroy(): void
}

/**
 * Svelte action that turns an element into a document viewer. It works in Svelte 4 and 5 and needs no
 * compiler support, because an action is just a function.
 *
 * ```svelte
 * <div use:docViewer={{ source: file, pagination: true, height: 600 }}
 *      on:load={(e) => console.log(e.detail.pageCount)} />
 * ```
 *
 * Events are fired on the element as `CustomEvent`s (`load`, `error`, `progress`, `pagechange`, `warning`,
 * `selectionchange`, `statechange`, `annotationschange`, `formchange`; see `DocViewerEvent`), and the matching `onLoad`, ... callbacks run too.
 * `onController` receives the controller (for `goToPage()`, `search()`, ...) once the viewer exists.
 * `update` re-reads the options: a new `source` or tuning value loads again, the rest is applied in place.
 */
export function docViewer(node: HTMLElement, options: DocViewerActionOptions = {}): DocViewerAction {
  const merged = (o: DocViewerActionOptions): MountOptions => {
    const events = eventCallbacks(node)
    // Both the DOM event and the callback the app passed run.
    return {
      ...o,
      onLoad: (v) => (events.onLoad?.(v), o.onLoad?.(v)),
      onError: (v) => (events.onError?.(v), o.onError?.(v)),
      onWarning: (v) => (events.onWarning?.(v), o.onWarning?.(v)),
      onProgress: (l, t) => (events.onProgress?.(l, t), o.onProgress?.(l, t)),
      onPageChange: (p, t) => (events.onPageChange?.(p, t), o.onPageChange?.(p, t)),
      onSelectionChange: (v) => (events.onSelectionChange?.(v), o.onSelectionChange?.(v)),
      onStateChange: (v) => (events.onStateChange?.(v), o.onStateChange?.(v)),
      onAnnotationsChange: (l, c) => (events.onAnnotationsChange?.(l, c), o.onAnnotationsChange?.(l, c)),
      onFormChange: (v) => (events.onFormChange?.(v), o.onFormChange?.(v)),
    }
  }
  const mount = mountViewer(node, merged(options))
  return {
    update: (next) => mount.update(merged(next)),
    destroy: () => mount.destroy(),
  }
}
