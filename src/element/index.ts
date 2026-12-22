import { eventCallbacks, type DocViewerEvent, type DocViewerEventName } from '../core/viewer/events'
import {
  VIEWER_API_METHODS,
  createViewerApi,
  mountViewer,
  type MountLabels,
  type MountOptions,
  type ViewerApi,
  type ViewerMount,
} from '../core/viewer/mount'
import { initialViewerState } from '../core/viewer/controller'
import type { DocSource, RenderTuning } from '../core/types'

export {
  type DocViewerEvent,
  type DocViewerEventName,
  type DocViewerEventDetail,
} from '../core/viewer/events'
export { type ViewerApi, type MountLabels as DocViewerLabels } from '../core/viewer/mount'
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

/** The properties of `<omni-doc-viewer>`. Attributes cover the simple ones (see `observedAttributes`); every property works. */
export interface DocViewerElementProperties extends RenderTuning {
  /** The document: URL string, File, Blob, ArrayBuffer, Uint8Array, Response or `{ base64 }`. Setting a string also sets the `src` attribute's meaning. */
  source: DocSource | null | undefined
  /** The `src` attribute: a URL. Reads back the source when it is a string, else `null`. */
  src: string | null
  type: MountOptions['type']
  renderers: MountOptions['renderers']
  fallback: MountOptions['fallback']
  fetchOptions: MountOptions['fetchOptions']
  pagination: boolean
  initialViewMode: MountOptions['initialViewMode']
  initialZoom: MountOptions['initialZoom']
  gestures: boolean
  height: MountOptions['height']
  watermark: MountOptions['watermark']
  theme: MountOptions['theme']
  styleNonce: string | undefined
  labels: Partial<MountLabels> | undefined
  statusOverlay: boolean
  keyboardShortcuts: boolean
  /** The accessible name of the viewer region (a property only: it replaces the browser's own `ariaLabel` reflection, and the host's `aria-label` attribute is left alone). */
  ariaLabel: string | null
  alt: string | undefined
  annotate: MountOptions['annotate']
  annotations: MountOptions['annotations']
}

/** The `<omni-doc-viewer>` element: its properties plus the controller methods (`goToPage()`, `search()`, `print()`, ...). */
export interface DocViewerElement extends HTMLElement, DocViewerElementProperties, ViewerApi {
  /** Typed for the viewer's events (`load`, `error`, `progress`, `pagechange`, ...). */
  addEventListener<K extends DocViewerEventName>(
    type: K,
    listener: (this: DocViewerElement, ev: DocViewerEvent<K>) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void
  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, ev: HTMLElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void
  removeEventListener<K extends DocViewerEventName>(
    type: K,
    listener: (this: DocViewerElement, ev: DocViewerEvent<K>) => unknown,
    options?: boolean | EventListenerOptions,
  ): void
  removeEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, ev: HTMLElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void
}

export interface DocViewerElementConstructor {
  new (): DocViewerElement
  readonly observedAttributes: readonly string[]
}

declare global {
  interface HTMLElementTagNameMap {
    'omni-doc-viewer': DocViewerElement
  }
}

/** Properties kept as plain values (set through the property or its attribute) and passed through to the shell. */
const VALUE_PROPS = [
  'type',
  'renderers',
  'fallback',
  'fetchOptions',
  'pagination',
  'initialViewMode',
  'initialZoom',
  'gestures',
  'height',
  'watermark',
  'theme',
  'styleNonce',
  'labels',
  'statusOverlay',
  'keyboardShortcuts',
  'ariaLabel',
  'alt',
  'annotate',
  'annotations',
  'pdf',
  'pptx',
  'docx',
  'csv',
  'xlsx',
  'tiff',
  'html',
  'code',
  'limits',
] as const

/** attribute name -> [property, converter]. */
const ATTRIBUTES: Record<string, [string, (value: string) => unknown]> = {
  src: ['source', (v) => v],
  type: ['type', (v) => v],
  theme: ['theme', (v) => v],
  pagination: ['pagination', toBoolean],
  gestures: ['gestures', toBoolean],
  'initial-view-mode': ['initialViewMode', (v) => v],
  // An empty or non-positive value is "not set" (the default applies), never zoom 0.
  'initial-zoom': ['initialZoom', (v) => (v === 'auto' || v === 'fit-width' ? v : Number(v) > 0 && v.trim() !== '' ? Number(v) : undefined)],
  height: ['height', (v) => (v.trim() === '' ? undefined : !Number.isNaN(Number(v)) ? Number(v) : v)],
  watermark: ['watermark', (v) => v],
  'style-nonce': ['styleNonce', (v) => v],
  'status-overlay': ['statusOverlay', toBoolean],
  'keyboard-shortcuts': ['keyboardShortcuts', toBoolean],
  alt: ['alt', (v) => v],
}

/** HTML boolean attribute: present means true, except an explicit `"false"`. */
function toBoolean(value: string): boolean {
  return value !== 'false'
}

function createElementClass(): DocViewerElementConstructor {
  class OmniDocViewer extends HTMLElement {
    static get observedAttributes(): string[] {
      return Object.keys(ATTRIBUTES)
    }

    private _values: Record<string, unknown> = {}
    private _source: DocSource | null | undefined
    private _mount: ViewerMount | null = null
    private _flushQueued = false
    /** The controller methods the prototype forwards to (internal). */
    readonly _api: ViewerApi = createViewerApi({
      controller: () => this._mount?.api.getController() ?? null,
      element: () => this._mount?.api.getElement() ?? null,
      fullscreen: () => this._mount?.api.toggleFullscreen() ?? Promise.resolve(),
      idleState: () => initialViewerState({ initialViewMode: this._values.initialViewMode as MountOptions['initialViewMode'] }),
    })

    get source(): DocSource | null | undefined {
      return this._source
    }
    set source(value: DocSource | null | undefined) {
      this._source = value
      this._schedule()
    }
    get src(): string | null {
      return typeof this._source === 'string' ? this._source : null
    }
    set src(value: string | null) {
      if (value === null || value === undefined) this.removeAttribute('src')
      else this.setAttribute('src', value)
    }

    constructor() {
      super()
      this._upgradeProperties()
    }

    /**
     * A framework may have set properties before this element was upgraded: they sit on the instance and shadow
     * the accessors. Every accessor on the prototype is re-applied through its setter; the list is read from the
     * prototype, so a new property can't be forgotten.
     */
    private _upgradeProperties(): void {
      const self = this as unknown as Record<string, unknown>
      for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(Object.getPrototypeOf(this)))) {
        if (!descriptor.set || !Object.prototype.hasOwnProperty.call(this, name)) continue
        const value = self[name]
        delete self[name]
        self[name] = value
      }
    }

    connectedCallback(): void {
      this._upgradeProperties()
      this._flush()
    }

    disconnectedCallback(): void {
      // A move within the page fires disconnect then connect in one task: only a real removal tears the viewer down.
      queueMicrotask(() => {
        if (this.isConnected) return
        this._mount?.destroy()
        this._mount = null
      })
    }

    attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
      const entry = ATTRIBUTES[name]
      if (!entry) return
      const [prop, convert] = entry
      const next = value === null ? undefined : convert(value)
      if (prop === 'source') this._source = next as DocSource | undefined
      else this._values[prop] = next
      this._schedule()
    }

    /** Several property writes in one task cause one update. */
    private _schedule(): void {
      if (!this.isConnected || this._flushQueued) return
      this._flushQueued = true
      queueMicrotask(() => {
        this._flushQueued = false
        if (this.isConnected) this._flush()
      })
    }

    private _flush(): void {
      const options: MountOptions = {
        ...(this._values as MountOptions),
        source: this._source,
        ...eventCallbacks(this),
      }
      if (this._mount) this._mount.update(options)
      else this._mount = mountViewer(this, options)
    }
  }

  for (const name of VALUE_PROPS) {
    Object.defineProperty(OmniDocViewer.prototype, name, {
      configurable: true,
      enumerable: true,
      get(this: { _values: Record<string, unknown> }) {
        return this._values[name]
      },
      set(this: { _values: Record<string, unknown>; _schedule(): void }, value: unknown) {
        this._values[name] = value
        this._schedule()
      },
    })
  }
  for (const name of VIEWER_API_METHODS) {
    Object.defineProperty(OmniDocViewer.prototype, name, {
      configurable: true,
      writable: true,
      value(this: { _api: Record<string, (...args: unknown[]) => unknown> }, ...args: unknown[]) {
        return this._api[name]!(...args)
      },
    })
  }
  return OmniDocViewer as unknown as DocViewerElementConstructor
}

/**
 * Register the viewer element (once per tag name). Returns its class, or `undefined` where there is no DOM
 * (server-side rendering), so calling it from shared code is safe. Importing this module has no side effect;
 * `omni-doc-viewer/element/define` calls this for `<omni-doc-viewer>`.
 */
export function defineDocViewerElement(tagName = 'omni-doc-viewer'): DocViewerElementConstructor | undefined {
  if (typeof window === 'undefined' || typeof customElements === 'undefined' || typeof HTMLElement === 'undefined') {
    return undefined
  }
  const existing = customElements.get(tagName)
  if (existing) return existing as unknown as DocViewerElementConstructor
  const cls = createElementClass()
  customElements.define(tagName, cls as unknown as CustomElementConstructor)
  return cls
}
