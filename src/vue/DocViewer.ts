import {
  defineComponent,
  h,
  onBeforeUnmount,
  onMounted,
  ref,
  toRaw,
  watch,
  type ComponentPublicInstance,
  type PropType,
} from 'vue'
import {
  createViewerApi,
  mountViewer,
  tuningKey,
  type MountLabels,
  type MountOptions,
  type ViewerApi,
  type ViewerMount,
} from '../core/viewer/mount'
import { initialViewerState } from '../core/viewer/controller'
import type { Annotation, AnnotateOptions, AnnotationChange } from '../core/annotate/types'
import { messagesKey } from '../core/messages'
import type {
  AnyDocType,
  ArchiveLimits,
  CodeTuning,
  CsvTuning,
  DocSource,
  DocxTuning,
  FetchOptions,
  HtmlTuning,
  PdfFormValue,
  PdfTuning,
  RendererLoader,
  RendererRegistration,
  RenderMeta,
  RenderTuning,
  RenderWarning,
  TiffTuning,
  WatermarkOptions,
  XlsxTuning,
} from '../core/types'
import type { DocumentSelection, ViewerState, ViewMode } from '../core/viewer/types'

/** The props of `<DocViewer>` (the same names and meanings as the React component's). */
export interface DocViewerProps extends RenderTuning {
  source: DocSource | null | undefined
  type?: AnyDocType
  renderers?: Record<string, RendererLoader | RendererRegistration>
  fallback?: AnyDocType | RendererLoader
  fetchOptions?: FetchOptions
  pagination?: boolean
  initialViewMode?: ViewMode
  initialZoom?: number | 'fit-width' | 'auto'
  gestures?: boolean
  height?: number | string
  watermark?: string | WatermarkOptions
  theme?: 'light' | 'dark' | 'auto'
  styleNonce?: string
  labels?: Partial<MountLabels>
  statusOverlay?: boolean
  keyboardShortcuts?: boolean
  ariaLabel?: string
  alt?: string
  annotate?: AnnotateOptions
  annotations?: readonly Annotation[]
}

/** What a template ref to `<DocViewer>` exposes: the controller methods (`goToPage()`, `search()`, `print()`, ...). */
export type DocViewerInstance = ComponentPublicInstance & ViewerApi

const TUNING = ['pdf', 'pptx', 'docx', 'csv', 'xlsx', 'tiff', 'html', 'code', 'limits'] as const

/**
 * Client-side document viewer for PDF / DOCX / XLSX / PPTX / images / text.
 *
 * ```vue
 * <DocViewer :source="file" pagination height="600px" @load="onLoad" @page-change="onPage" />
 * ```
 *
 * Rendering happens in `onMounted`, so it is inert during server-side rendering. Changing `source`, `type`, a
 * tuning object's values or the renderer strings loads again; callbacks and `watermark` never do.
 * Events: `load`, `error`, `warning`, `progress`, `pageChange`, `selectionChange`, `stateChange`,
 * `annotationsChange` (the whole list and the change) and `formChange` (every PDF form field's value).
 */
export const DocViewer = defineComponent({
  name: 'DocViewer',
  props: {
    source: { type: null as unknown as PropType<DocSource | null | undefined>, default: undefined },
    type: String as PropType<AnyDocType>,
    renderers: Object as PropType<Record<string, RendererLoader | RendererRegistration>>,
    fallback: [String, Function] as PropType<AnyDocType | RendererLoader>,
    fetchOptions: [Object, Function] as PropType<FetchOptions>,
    pagination: { type: Boolean, default: false },
    initialViewMode: String as PropType<ViewMode>,
    initialZoom: [Number, String] as PropType<number | 'fit-width' | 'auto'>,
    gestures: { type: Boolean, default: true },
    height: [Number, String] as PropType<number | string>,
    watermark: [String, Object] as PropType<string | WatermarkOptions>,
    theme: String as PropType<'light' | 'dark' | 'auto'>,
    styleNonce: String,
    labels: Object as PropType<Partial<MountLabels>>,
    statusOverlay: { type: Boolean, default: true },
    keyboardShortcuts: { type: Boolean, default: true },
    ariaLabel: String,
    alt: String,
    annotate: Object as PropType<AnnotateOptions>,
    annotations: Array as PropType<readonly Annotation[]>,
    pdf: Object as PropType<PdfTuning>,
    pptx: Object as PropType<RenderTuning['pptx']>,
    docx: Object as PropType<DocxTuning>,
    csv: Object as PropType<CsvTuning>,
    xlsx: Object as PropType<XlsxTuning>,
    tiff: Object as PropType<TiffTuning>,
    html: Object as PropType<HtmlTuning>,
    code: Object as PropType<CodeTuning>,
    limits: Object as PropType<ArchiveLimits>,
  },
  emits: {
    load: (_meta: RenderMeta) => true,
    error: (_error: Error) => true,
    warning: (_warning: RenderWarning) => true,
    progress: (_loaded: number, _total?: number) => true,
    pageChange: (_page: number, _total: number) => true,
    selectionChange: (_selection: DocumentSelection | null) => true,
    stateChange: (_state: ViewerState) => true,
    annotationsChange: (_list: Annotation[], _change: AnnotationChange) => true,
    formChange: (_values: Record<string, PdfFormValue>) => true,
  },
  setup(props, { emit, expose }) {
    const el = ref<HTMLElement | null>(null)
    let mount: ViewerMount | null = null

    // Plain (non-reactive) objects: the viewer compares and reads them itself.
    const options = (): MountOptions => ({
      source: toRaw(props.source),
      type: props.type,
      renderers: toRaw(props.renderers),
      fallback: toRaw(props.fallback),
      fetchOptions: toRaw(props.fetchOptions),
      pagination: props.pagination,
      initialViewMode: props.initialViewMode,
      initialZoom: props.initialZoom,
      gestures: props.gestures,
      height: props.height,
      watermark: toRaw(props.watermark),
      theme: props.theme,
      styleNonce: props.styleNonce,
      labels: toRaw(props.labels),
      statusOverlay: props.statusOverlay,
      keyboardShortcuts: props.keyboardShortcuts,
      ariaLabel: props.ariaLabel,
      alt: props.alt,
      annotate: toRaw(props.annotate),
      annotations: toRaw(props.annotations),
      pdf: toRaw(props.pdf),
      pptx: toRaw(props.pptx),
      docx: toRaw(props.docx),
      csv: toRaw(props.csv),
      xlsx: toRaw(props.xlsx),
      tiff: toRaw(props.tiff),
      html: toRaw(props.html),
      code: toRaw(props.code),
      limits: toRaw(props.limits),
      onLoad: (meta) => emit('load', meta),
      onError: (error) => emit('error', error),
      onWarning: (warning) => emit('warning', warning),
      onProgress: (loaded, total) => emit('progress', loaded, total),
      onPageChange: (page, total) => emit('pageChange', page, total),
      onSelectionChange: (selection) => emit('selectionChange', selection),
      onStateChange: (state) => emit('stateChange', state),
      onAnnotationsChange: (list, change) => emit('annotationsChange', list, change),
      onFormChange: (values) => emit('formChange', values),
    })

    onMounted(() => {
      if (el.value) mount = mountViewer(el.value, options())
    })

    // Reading the tuning objects through `tuningKey` / `messagesKey` makes edits INSIDE them reactive too.
    watch(
      () => {
        for (const k of TUNING) void tuningKey({ [k]: props[k] })
        void messagesKey(props.labels)
        // Every key, not just the renderer strings: the loading / error / password texts repaint in place.
        if (props.labels) for (const k of Object.keys(props.labels)) void (props.labels as Record<string, unknown>)[k]
        void JSON.stringify(props.watermark ?? null)
        // Edits INSIDE these objects count too.
        void JSON.stringify(props.annotate ?? null)
        void JSON.stringify(props.annotations ?? null)
        return [
          props.source,
          props.type,
          props.renderers,
          props.fallback,
          props.fetchOptions,
          props.pagination,
          props.initialViewMode,
          props.initialZoom,
          props.gestures,
          props.height,
          props.theme,
          props.styleNonce,
          props.statusOverlay,
          props.keyboardShortcuts,
          props.ariaLabel,
          props.alt,
          props.annotate,
          props.annotations,
          props.labels,
          props.watermark,
          ...TUNING.map((k) => props[k]),
        ]
      },
      () => mount?.update(options()),
      { flush: 'post' },
    )

    onBeforeUnmount(() => {
      mount?.destroy()
      mount = null
    })

    expose(
      createViewerApi({
        controller: () => mount?.api.getController() ?? null,
        element: () => mount?.api.getElement() ?? null,
        fullscreen: () => mount?.api.toggleFullscreen() ?? Promise.resolve(),
        idleState: () => initialViewerState({ initialViewMode: props.initialViewMode }),
      }),
    )

    return () => h('div', { ref: el })
  },
})
