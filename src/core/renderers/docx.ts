import { type Renderer } from '../types'
import { createDomSearchProvider } from '../search/dom'
import { ensureStyles } from '../styles'
import { createDocxOutline } from './docx-outline'
import { assertArchiveSafe } from '../zip-guard'
import { loadSanitizer } from '../sanitize'
import {
  describeCounts,
  emptyCounts,
  guardImageSources,
  installAnchorNavigation,
  sanitizeOfficeDom,
  totalCount,
  watchOfficeDom,
} from '../office-sanitize'

/** Class docx-preview prefixes its markup and generated selectors with. */
const DOCX_CLASS = 'odv-docx-content'

/**
 * docx-preview ships a grey, padded wrapper meant for standalone use; inside
 * our stage it shows as a grey band and its pages lack our page styling.
 */
const DOCX_CSS = `
.odv-docx .odv-docx-content-wrapper,.odv-docx .docx-wrapper{background:transparent!important;padding:0!important;
  display:flex;flex-flow:column;align-items:center;align-items:safe center;gap:14px}
.odv-docx .odv-docx-content-wrapper>section,.odv-docx .docx-wrapper>section{margin-bottom:0!important;
  background:var(--odv-page-bg,#fff)!important;box-shadow:var(--odv-page-shadow,0 1px 4px rgba(0,0,0,.18))!important;
  flex:0 0 auto;max-width:var(--odv-page-max-width,100%);box-sizing:border-box}
`

/** Tags the engine must never get to create: they load or run whatever the document names. */
const REFUSED_TAGS = new Set(['iframe', 'frame', 'frameset', 'object', 'embed', 'applet'])

/** Per-document id prefix: see `OfficeSanitizeOptions.idPrefix`. */
let documentSeq = 0

/**
 * Wrap the engine's element factory. `w:altChunk` (embedded HTML) makes
 * docx-preview create an unsandboxed `<iframe>` and set its `srcdoc` once the
 * chunk is loaded, which would run the chunk's scripts in our origin while the
 * render is still in progress. So no frame, object or embed is ever created:
 * the engine gets an inert placeholder `<div>` instead (its `srcdoc =` then
 * only sets a plain property on it), and `inlineAltChunks` fills it with
 * sanitized markup after the render.
 */
function guardedH(baseH: (elem: unknown) => Node): (elem: unknown) => Node {
  return (elem) => {
    const tag =
      elem && typeof elem === 'object' && !(elem instanceof Node) ? String((elem as { tagName?: unknown }).tagName ?? '') : ''
    if (REFUSED_TAGS.has(tag.toLowerCase())) {
      const placeholder = document.createElement('div')
      placeholder.className = 'odv-docx-altchunk'
      placeholder.setAttribute(ALTCHUNK_ATTR, '')
      return placeholder
    }
    return guardImageSources(baseH(elem))
  }
}

const ALTCHUNK_ATTR = 'data-odv-altchunk'

/**
 * Fill the placeholders made by {@link guardedH} with the chunk's sanitized
 * markup (the engine left the HTML in a `srcdoc` property). Without a working
 * sanitizer they stay empty.
 */
function inlineAltChunks(
  wrapper: HTMLElement,
  purify: Awaited<ReturnType<typeof loadSanitizer>> | undefined,
  opts: { scopeClass: string; idPrefix: string },
  counts: ReturnType<typeof emptyCounts>,
): void {
  for (const chunk of Array.from(wrapper.querySelectorAll<HTMLElement>(`[${ALTCHUNK_ATTR}]`))) {
    const html = (chunk as unknown as { srcdoc?: unknown }).srcdoc
    delete (chunk as unknown as { srcdoc?: unknown }).srcdoc
    chunk.removeAttribute(ALTCHUNK_ATTR)
    if (!purify || typeof html !== 'string') continue
    const fragment = purify.sanitize(html, {
      RETURN_DOM_FRAGMENT: true,
      USE_PROFILES: { html: true },
      FORBID_TAGS: ['style', 'link', 'meta', 'base', 'form', 'input', 'button', 'select', 'textarea'],
    }) as unknown as DocumentFragment
    counts.elements += purify.removed.length
    chunk.appendChild(fragment)
    sanitizeOfficeDom(chunk, opts, counts)
  }
}

export const render: Renderer = async ({ container, bytes, options, warn, signal }) => {
  await assertArchiveSafe(bytes, 'docx', options.limits, { signal })
  const engine: any = await import('docx-preview')
  const { renderAsync } = engine
  // The engine's own element factory, which we wrap below (absent from test doubles).
  let baseH: ((elem: unknown) => Node) | undefined
  try {
    baseH = engine.defaultOptions?.h
  } catch {
    /* a module double without `defaultOptions` */
  }

  ensureStyles('odv-docx-styles', DOCX_CSS)
  const wrapper = document.createElement('div')
  wrapper.className = 'odv-docx'
  container.appendChild(wrapper)

  const purify = await loadSanitizer().catch(() => undefined)
  const sanitizeOpts = { scopeClass: DOCX_CLASS, idPrefix: `odv-docx-${++documentSeq}-` }

  // docx-preview parses the OOXML and emits semantic HTML with paged layout.
  await renderAsync(bytes, wrapper, undefined, {
    className: DOCX_CLASS,
    inWrapper: true,
    ignoreWidth: false,
    ignoreHeight: false,
    breakPages: true,
    experimental: true,
    useBase64URL: true,
    // Consumer overrides (headers/footers/comments/changes/page breaks…).
    ...options.docx,
    // Elements are built (and start loading) before any clean-up can run, so
    // the factory is ours. Without it embedded HTML chunks can't be kept safe.
    ...(typeof baseH === 'function' ? { h: guardedH(baseH) } : { renderAltChunks: false }),
  })

  // The document is untrusted and docx-preview writes its markup straight into
  // the page: clean it before the browser gets to lay it out (so nothing is
  // fetched), and keep cleaning what the engine adds later.
  const counts = emptyCounts()
  inlineAltChunks(wrapper, purify, sanitizeOpts, counts)
  sanitizeOfficeDom(wrapper, sanitizeOpts, counts)
  installAnchorNavigation(wrapper)
  let warned = false
  const warnUnsafe = () => {
    if (warned || totalCount(counts) === 0) return
    warned = true
    warn({
      code: 'docx/removed-unsafe-content',
      message: `Removed unsafe content from this Word document (${describeCounts(counts)}).`,
      details: { ...counts },
    })
  }
  warnUnsafe()
  const stopWatching = watchOfficeDom(wrapper, sanitizeOpts, counts, warnUnsafe)

  // With breakPages, docx-preview emits one <section> per laid-out page.
  // These are our navigable "pages"; fall back to the whole wrapper if the
  // document didn't paginate (e.g. a single continuous section).
  const sections = Array.from(
    wrapper.querySelectorAll<HTMLElement>('section'),
  )
  const pages = sections.length > 0 ? sections : [wrapper]

  const outline = await createDocxOutline(bytes, wrapper, pages, DOCX_CLASS)

  return {
    type: 'docx',
    meta: { type: 'docx', pageCount: pages.length },
    pages,
    search: createDomSearchProvider({ root: wrapper, pages }),
    outline,
    destroy() {
      stopWatching()
      container.replaceChildren()
    },
  }
}
