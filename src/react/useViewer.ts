import { useEffect, useRef, useState, type RefObject } from 'react'
import { createViewer, initialViewerState } from '../core/viewer/controller'
import type { DocumentSelection, ViewerController, ViewerState, ViewMode } from '../core/viewer/types'
import { messagesKey, type RenderMessages } from '../core/messages'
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
  theme?: 'light' | 'dark' | 'auto'
  initialZoom?: number | 'fit-width' | 'auto'
  gestures?: boolean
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
  const key = tuningKey({ pdf: input.pdf, pptx: input.pptx, docx: input.docx, csv: input.csv, xlsx: input.xlsx, html: input.html, code: input.code, limits: input.limits })
  // Inline label functions get a new identity every render: compare what they SAY, not what they are.
  const msgKey = messagesKey(input.messages)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let controller = controllerRef.current
    if (!controller || createdFor.current?.pagination !== pagination) {
      const previous = controller
      controller = createViewer({
        host,
        scrollElement: stageRef.current ?? undefined,
        pagination,
        initialViewMode,
        initialZoom: previous ? previous.getState().zoom : initialZoom,
        gestures,
        onLoad: (m) => latest.current.onLoad?.(m),
        onError: (e) => latest.current.onError?.(e),
        onWarning: (w) => latest.current.onWarning?.(w),
        onPageChange: (p, t) => latest.current.onPageChange?.(p, t),
        onProgress: (l, t) => latest.current.onProgress?.(l, t),
        onSelectionChange: (s) => latest.current.onSelectionChange?.(s),
        onFormChange: (v) => latest.current.onFormChange?.(v),
        watermark: latest.current.watermark,
        messages: latest.current.messages,
      })
      previous?.destroy()
      controllerRef.current = controller
      createdFor.current = { pagination }
      controller.subscribe(setState)
    }
    const { pdf, pptx, docx, csv, xlsx, html, code, limits, fetchOptions, theme, renderers, fallback, messages } = latest.current
    controller
      .load(source, { type, pdf, pptx, docx, csv, xlsx, html, code, limits, fetchOptions, theme, renderers, fallback, messages })
      .catch(() => {
      /* surfaced through state + onError */
    })
    // `key` stands in for pdf/pptx/docx (compared by value); callbacks are read via `latest`.
    // initialZoom/gestures are read when the controller is created.
  }, [hostRef, stageRef, source, type, key, msgKey, pagination, initialViewMode, theme, initialZoom, gestures, latest])

  // A watermark change repaints the overlays in place; it never reloads the document.
  const watermarkKey = JSON.stringify(input.watermark ?? null)
  useEffect(() => {
    controllerRef.current?.setWatermark(latest.current.watermark)
  }, [watermarkKey, latest])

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
