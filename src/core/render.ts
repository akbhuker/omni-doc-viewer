import { detect, detectFromExtension, encryptedOfficeError } from './detect'
import { isEncryptedOfficePackage } from './ole'
import { resolveRangeLoading } from './range'
import { detectionRegistry, getRegisteredRenderers, resolveRendererLoader } from './registry'
import { BUILTIN_LOADERS } from './renderers/loaders'
import { filenameFromUrl, normalizeSource, type RangeRequest } from './source'
import { setStyleNonce } from './styles'
import { applyTheme } from './theme'
import {
  type AnyDocType,
  FormatDetectionError,
  type RenderOptions,
  type RenderResult,
  type RenderWarning,
  UnsupportedFormatError,
} from './types'

function assertBrowser(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error(
      'omni-doc-viewer renders in the browser only. On the server, defer rendering to ' +
        'the client (e.g. Next.js `dynamic(() => import(...), { ssr: false })`).',
    )
  }
}

/**
 * Whether a URL source may be opened in pieces: range loading is on, the built-in PDF renderer is the one that
 * would draw it, and nothing (an explicit `type`, the URL's extension) says it is another format. The first
 * bytes then confirm it really is a PDF before the rest is left unfetched.
 */
function rangeRequestFor(options: RenderOptions): RangeRequest | undefined {
  const { source, type, renderers } = options
  if (typeof source !== 'string' || /^data:/i.test(source)) return undefined
  const config = resolveRangeLoading(options.pdf)
  if (!config) return undefined
  if (type && type !== 'pdf') return undefined
  // A renderer you supplied for 'pdf' expects the whole file.
  if (resolveRendererLoader('pdf', renderers) !== BUILTIN_LOADERS.pdf) return undefined
  if (!type) {
    const byName = detectFromExtension(filenameFromUrl(source) ?? '')
    if (byName && byName !== 'pdf') return undefined
  }
  return {
    chunkSize: config.chunkSize,
    accept: ({ bytes, filename, mime }) => {
      try {
        return detect({ bytes, filename, mime, override: type, registry: detectionRegistry(renderers) }) === 'pdf'
      } catch {
        return false
      }
    },
  }
}

/**
 * Render a document into a container element, fully client-side.
 *
 * Detects the format (override > extension > magic bytes), lazy-loads the
 * matching engine, and renders. Returns a handle whose `destroy()` tears
 * everything down.
 *
 * @example
 * const view = await renderDocument({ container, source: file })
 * // ...later
 * view.destroy()
 */
export async function renderDocument(options: RenderOptions): Promise<RenderResult> {
  const { container, source, type, signal, onError, fetchOptions, onProgress } = options
  try {
    assertBrowser()
    if (!container) throw new Error('`container` is required.')
    if (options.styleNonce) setStyleNonce(options.styleNonce)
    if (options.theme) applyTheme(container, options.theme)

    const { bytes, filename, mime, range } = await normalizeSource(source, {
      signal,
      fetchOptions,
      onProgress,
      range: rangeRequestFor(options),
    })
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

    let docType: AnyDocType
    let renderers = options.renderers
    try {
      docType = detect({ bytes, filename, mime, override: type, registry: detectionRegistry(renderers) })
    } catch (err) {
      if (!(err instanceof FormatDetectionError) || options.fallback === undefined) throw err
      if (typeof options.fallback === 'function') {
        renderers = { ...renderers, __fallback: options.fallback }
        docType = '__fallback'
      } else docType = options.fallback
    }
    // Password-protected OOXML is an OLE wrapper the built-in renderers can't
    // parse. Fail clearly unless the caller supplies their own renderer (which
    // may decrypt). Deliberately outside the `fallback` handling above.
    if (
      (docType === 'docx' || docType === 'xlsx' || docType === 'pptx') &&
      !renderers?.[docType] &&
      !getRegisteredRenderers().has(docType) &&
      isEncryptedOfficePackage(bytes)
    ) {
      throw encryptedOfficeError(docType)
    }
    const loader = resolveRendererLoader(docType, renderers)
    if (!loader) {
      throw new UnsupportedFormatError(`No renderer is registered for type "${docType}".`, docType)
    }
    const { render } = await loader()
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

    // Clear any previous content before drawing.
    container.replaceChildren()

    const warn = (w: Omit<RenderWarning, 'format'> & { format?: AnyDocType }): void => {
      options.onWarning?.({ ...w, format: w.format ?? docType })
    }
    const result = await render({ container, bytes, range, type: docType, filename, mime, options, signal, warn })
    // Keep the rendered bytes on the handle so download/print never need to
    // re-fetch (or hit cross-origin restrictions on the original URL). A document read in
    // pieces only has its first part here, which is not "the bytes that were rendered":
    // the renderer offers `getBytes()` for the whole file instead.
    return Object.assign(result, { bytes: range ? undefined : bytes, filename })
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err))
    onError?.(error)
    throw error
  }
}
