import { useEffect, useRef, useState, type RefObject } from 'react'
import { createViewer, initialViewerState } from '../core/viewer/controller'
import type { DocumentSelection, ViewerController, ViewerState, ViewMode } from '../core/viewer/types'
import { messagesKey, type RenderMessages } from '../core/messages'
import { invalidWarning, parseAnnotationsLoose } from '../core/annotate/model'
import type { Annotation, AnnotateOptions, AnnotationChange } from '../core/annotate/types'
import type {
  AnyDocType,
  DocSource,
  FetchOptions,
  RendererLoader,
  RendererRegistration,
  RenderMeta,
  RenderTuning,
  RenderWarning,
  PdfFormValue,
  WatermarkOptions,
} from '../core/types'

export interface UseViewerInput extends RenderTuning {
  hostRef: RefObject<HTMLElement | null>
  stageRef: RefObject<HTMLElement | null>
  source: DocSource
  type?: AnyDocType
  renderers?: Record<string, RendererLoader | RendererRegistration>
  fallback?: AnyDocType | RendererLoader
  fetchOptions?: FetchOptions
  pagination: boolean
  initialViewMode: ViewMode
  onLoad?: (meta: RenderMeta) => void
  onError?: (error: Error) => void
  onWarning?: (warning: RenderWarning) => void
  onPageChange?: (page: number, total: number) => void
  onProgress?: (loaded: number, total?: number) => void
  onSelectionChange?: (selection: DocumentSelection | null) => void
  onFormChange?: (values: Record<string, PdfFormValue>) => void
  watermark?: string | WatermarkOptions
  annotate?: AnnotateOptions
  annotations?: readonly Annotation[]
  onAnnotationsChange?: (list: Annotation[], change: AnnotationChange) => void
  theme?: 'light' | 'dark' | 'auto'
  initialZoom?: number | 'fit-width' | 'auto'
  gestures?: boolean
  /** Alternative text of an image document. Changing it reloads the document. */
  alt?: string
  /** Keyboard shortcuts of the controller's `handleKeyDown()`. Default `true`. */
  keyboardShortcuts?: boolean
  /** A zoom the user asked for (see `ViewerOptions.onUserZoom`). */
  onUserZoom?: (zoom: number) => void
  /** Translations for what the renderers print on the page. Compared by value; a change reloads the document. */
  messages?: Partial<RenderMessages>
}

/** Always-current ref to a value (safe to read from async callbacks). */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value)
  useEffect(() => {
    ref.current = value
  })
  return ref
}

/**
 * Serialize per-format tuning by VALUE so a fresh object literal on every
 * render (`pdf={{ scale: 2 }}`) doesn't reload the document, while a real
 * change (e.g. `textLayer: false`) does. Functions are excluded.
 */
export function tuningKey(tuning: RenderTuning): string {
  return JSON.stringify(tuning, (_k, v) => (typeof v === 'function' ? undefined : v))
}

/** What the `annotations` prop says, as a string, so two arrays with the same content are the same value. */
function annotationsKey(list: unknown): string | null {
  if (list === undefined) return null
  try {
    return JSON.stringify(list)
  } catch {
    return 'unserializable'
  }
}

/**
 * Owns a {@link ViewerController} for a component: creates it once the host
 * element exists (re-creating only when the DOM shape changes, i.e.
 * `pagination` flips), loads whenever the source or tuning VALUES change, and
 * mirrors its state into React.
 */
export function useViewer(input: UseViewerInput): {
  controllerRef: RefObject<ViewerController | null>
  state: ViewerState
} {
  const { hostRef, stageRef, source, type, pagination, initialViewMode, theme, initialZoom, gestures } = input
  const controllerRef = useRef<ViewerController | null>(null)
  const createdFor = useRef<{ pagination: boolean } | null>(null)
  const [state, setState] = useState<ViewerState>(() =>
    initialViewerState({ initialViewMode }),
  )

  const latest = useLatest(input)
  /** The source the viewer last loaded, and the content key of the `annotations` prop it was last given. */
  const appliedSource = useRef<unknown>(undefined)
  const appliedAnnotations = useRef<string | null>(null)
  const key = tuningKey({ pdf: input.pdf, pptx: input.pptx, docx: input.docx, csv: input.csv, xlsx: input.xlsx, tiff: input.tiff, html: input.html, code: input.code, limits: input.limits })
  // Inline label functions get a new identity every render: compare what they SAY, not what they are.
  const msgKey = messagesKey(input.messages)
  // Annotation options are compared by value too; a change reloads the document (the annotations stay).
  const annotateKey = JSON.stringify(input.annotate ?? null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let controller = controllerRef.current
    // A document that was not loaded yet for this source: its annotations come from the prop, never from the last one.
    const newSource = appliedSource.current !== source
    if (!controller || createdFor.current?.pagination !== pagination) {
      const previous = controller
      controller = createViewer({
        host,
        scrollElement: stageRef.current ?? undefined,
        pagination,
        initialViewMode,
        initialZoom: previous ? previous.getState().zoom : initialZoom,
        gestures,
        keyboardShortcuts: latest.current.keyboardShortcuts,
        onUserZoom: (z) => latest.current.onUserZoom?.(z),
        onLoad: (m) => latest.current.onLoad?.(m),
        onError: (e) => latest.current.onError?.(e),
        onWarning: (w) => latest.current.onWarning?.(w),
        onPageChange: (p, t) => latest.current.onPageChange?.(p, t),
        onProgress: (l, t) => latest.current.onProgress?.(l, t),
        onSelectionChange: (s) => latest.current.onSelectionChange?.(s),
        onFormChange: (v) => latest.current.onFormChange?.(v),
        watermark: latest.current.watermark,
        messages: latest.current.messages,
        // A replacement controller carries the list over for the same document (not when `source` changed in the same
        // render: that list belongs to the old document); the first one gets the `annotations` prop with its first load.
        annotations: previous && !newSource ? previous.getAnnotations() : undefined,
        onAnnotationsChange: (list, change) => latest.current.onAnnotationsChange?.(list, change),
      })
      previous?.destroy()
      controllerRef.current = controller
      createdFor.current = { pagination }
      controller.subscribe(setState)
    }
    const { pdf, pptx, docx, csv, xlsx, tiff, html, code, limits, fetchOptions, theme, renderers, fallback, messages, annotate, alt } = latest.current
    // The `annotations` prop is the list for a document: handed over with the first load of each source (the viewer
    // clears its own list for a new source), not with a reload for other reasons, which keeps what the user did.
    appliedSource.current = source
    if (newSource) appliedAnnotations.current = annotationsKey(latest.current.annotations)
    controller
      .load(source, {
        type, pdf, pptx, docx, csv, xlsx, tiff, html, code, limits, fetchOptions, theme, renderers, fallback, messages, annotate, alt,
        ...(newSource && latest.current.annotations !== undefined ? { annotations: latest.current.annotations } : {}),
      })
      .catch(() => {
      /* surfaced through state + onError */
    })
    // `key` stands in for pdf/pptx/docx (compared by value); callbacks are read via `latest`.
    // initialZoom/gestures are read when the controller is created.
  }, [hostRef, stageRef, source, type, key, msgKey, annotateKey, input.alt, pagination, initialViewMode, theme, initialZoom, gestures, latest])

  // A watermark change repaints the overlays in place; it never reloads the document.
  const watermarkKey = JSON.stringify(input.watermark ?? null)
  useEffect(() => {
    controllerRef.current?.setWatermark(latest.current.watermark)
  }, [watermarkKey, latest])

  // The `annotations` prop is applied when its CONTENT changes from what it was the last time (not whenever it
  // differs from the viewer's own list, which would undo the user's edits on any re-render with an old list), and
  // only if that is not already what the viewer shows (feeding `onAnnotationsChange` back changes nothing).
  const annotationsProp = input.annotations
  useEffect(() => {
    const controller = controllerRef.current
    if (!controller || annotationsProp === undefined) return
    const key = annotationsKey(annotationsProp)
    if (key === appliedAnnotations.current) return
    appliedAnnotations.current = key
    if (!Array.isArray(annotationsProp)) {
      // Not a list: the same outcome as an invalid entry (nothing shown from it, one warning), never an exception.
      const w = invalidWarning(1, ['annotations must be an array'])
      if (w) latest.current.onWarning?.(w)
      controller.setAnnotations([])
      return
    }
    const wanted = parseAnnotationsLoose(annotationsProp).annotations
    if (JSON.stringify(wanted) !== JSON.stringify(controller.getAnnotations())) controller.setAnnotations(annotationsProp)
  }, [annotationsProp, controllerRef, latest])

  useEffect(
    () => () => {
      controllerRef.current?.destroy()
      controllerRef.current = null
      createdFor.current = null
    },
    [],
  )

  return { controllerRef, state }
}
