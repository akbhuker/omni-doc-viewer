import type JSZip from 'jszip'
import { ACCENT_TEXT } from '../accent'
import { RenderError, type ArchiveLimits, type Renderer, type RendererInput } from '../types'
import { createDomSearchProvider } from '../search/dom'
import { decodeText } from '../encoding'
import { loadSanitizer } from '../sanitize'
import { resolveMessages } from '../messages'
import { ensureStyles } from '../styles'
import { cleanTitle, createDomOutline } from '../outline'
import { createEpubOutline, parseNavDocument, parseNcx, type TocNode, type TocTarget } from './epub-outline'

/**
 * EPUB reader: container.xml -> OPF -> spine; every linear spine item becomes
 * one page element.
 *
 * SECURITY: a book is untrusted markup. Each chapter is parsed inertly,
 * sanitized with DOMPurify, and then walked a second time by this file:
 *  - the book's CSS, inline styles and class names are dropped (one stylesheet
 *    of ours styles everything),
 *  - nothing is ever fetched: images resolve only from inside the zip to
 *    object URLs; everything else (remote, `data:` other than raster images,
 *    unresolvable) is removed, as is anything with a non-local `url(...)`,
 *  - links are rewritten (internal -> viewer navigation, http/https/mailto ->
 *    new tab with noopener, every other scheme removed),
 *  - element ids are namespaced per chapter so chapters can't collide with
 *    each other or with the host page.
 * If the sanitizer can't be loaded the text is shown as plain text instead.
 */

const MAX_ENTRIES = 50_000
const MAX_SPINE = 3000
const MAX_CHAPTER_BYTES = 8_000_000
const MAX_IMAGE_BYTES = 25_000_000
const MAX_TOC_BYTES = 4_000_000

const FONT_EXT = /\.(?:ttf|otf|ttc|woff2?|eot)$/i
/** Font obfuscation schemes (the key is public, they don't protect content). */
const FONT_ALGORITHMS = new Set(['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'])

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
}
const SAFE_IMAGE_MIME = new Set(Object.values(IMAGE_MIME_BY_EXT))

const FORBID_TAGS = [
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button', 'select',
  'textarea', 'option', 'optgroup', 'datalist', 'output', 'keygen', 'style', 'link', 'base', 'meta', 'noscript',
  'template', 'audio', 'video', 'source', 'track', 'canvas', 'dialog', 'use', 'foreignobject', 'animate', 'set',
  'animatemotion', 'animatetransform', 'feimage', 'portal', 'slot',
]
const FORBID_SET = new Set(FORBID_TAGS)

/** Attributes that point at something to load; every one is removed unless handled explicitly. */
const URL_ATTRS = [
  'src', 'srcset', 'poster', 'background', 'data', 'action', 'formaction', 'cite', 'longdesc', 'manifest', 'ping',
  'lowsrc', 'dynsrc', 'usemap', 'profile', 'codebase', 'archive', 'icon', 'srcdoc', 'imagesrcset',
]

const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'li', 'ul', 'ol', 'tr', 'table', 'blockquote', 'pre', 'h1', 'h2', 'h3', 'h4',
  'h5', 'h6', 'br', 'hr', 'dt', 'dd', 'figure', 'figcaption', 'header', 'footer', 'aside', 'nav',
])

function invalid(message: string, details?: unknown): RenderError {
  return new RenderError(message, 'EPUB_INVALID', 'epub', details)
}

/**
 * Resolve `href` (relative to the file `base` inside the zip) to a normalized,
 * percent-decoded zip path. Returns `undefined` for URLs with a scheme,
 * protocol-relative URLs and anything that would climb out of the zip root.
 */
export function resolveZipPath(base: string, href: string): string | undefined {
  let h = href.trim()
  if (!h || /^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('//') || h.startsWith('\\\\')) return undefined
  const hash = h.indexOf('#')
  if (hash >= 0) h = h.slice(0, hash)
  const q = h.indexOf('?')
  if (q >= 0) h = h.slice(0, q)
  if (!h) return undefined
  try {
    h = decodeURIComponent(h)
  } catch {
    return undefined
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(h)) return undefined
  h = h.replace(/\\/g, '/')
  const out: string[] = []
  if (!h.startsWith('/')) {
    const cut = base.lastIndexOf('/')
    if (cut >= 0) out.push(...base.slice(0, cut).split('/').filter(Boolean))
  }
  for (const seg of h.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (out.length === 0) return undefined // would leave the zip root
      out.pop()
    } else out.push(seg)
  }
  return out.length ? out.join('/') : undefined
}

function parseXml(text: string): Document | undefined {
  try {
    const doc = new DOMParser().parseFromString((text.charCodeAt(0) === 0xfeff ? text.slice(1) : text), 'application/xml')
    if (!doc.documentElement || doc.getElementsByTagName('parsererror').length > 0) return undefined
    return doc
  } catch {
    return undefined
  }
}

/** Elements by local name, whatever their namespace prefix. */
const byLocal = (root: Document | Element, name: string): Element[] =>
  Array.from(root.getElementsByTagName('*')).filter((e) => e.localName === name)

interface ZipIndex {
  /** exact path -> entry */
  exact: Map<string, JSZip.JSZipObject>
  /** lower-cased path -> entry (books are sloppy about case) */
  folded: Map<string, JSZip.JSZipObject>
  /** Bytes inflated so far (the book-wide budget). */
  used: number
  /** The budget ran out and something was left unread. */
  exhausted: boolean
  /** Book-wide budget and ratio limit: `EPUB_LIMITS` unless the caller set `RenderOptions.limits`. */
  totalBytes: number
  maxRatio: number
}

function indexZip(zip: JSZip, limits?: ArchiveLimits): ZipIndex {
  const exact = new Map<string, JSZip.JSZipObject>()
  const folded = new Map<string, JSZip.JSZipObject>()
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue
    exact.set(name, entry)
    if (!folded.has(name.toLowerCase())) folded.set(name.toLowerCase(), entry)
  }
  return {
    exact,
    folded,
    used: 0,
    exhausted: false,
    totalBytes: limits?.maxUncompressedBytes ?? EPUB_LIMITS.totalBytes,
    maxRatio: limits?.maxCompressionRatio ?? EPUB_LIMITS.maxRatio,
  }
}

const find = (idx: ZipIndex, path: string | undefined): JSZip.JSZipObject | undefined =>
  path === undefined ? undefined : (idx.exact.get(path) ?? idx.folded.get(path.toLowerCase()))

/**
 * Inflation limits. Exported (mutable) so tests can exercise the total budget with small books;
 * nothing else should touch it.
 */
export const EPUB_LIMITS = {
  /** Total bytes inflated across the whole book. */
  totalBytes: 200_000_000,
  /** Real markup/text deflates ~3-30:1 (deflate's ceiling is ~1032:1); far past this on a sizeable entry is a bomb. */
  maxRatio: 150,
  /** The ratio rule only applies once an entry has produced this much. */
  ratioFloor: 1_000_000,
}

/** The slice of JSZip's (untyped) StreamHelper used here. */
interface StreamLike {
  on(event: 'data', cb: (chunk: Uint8Array) => void): StreamLike
  on(event: 'error', cb: () => void): StreamLike
  on(event: 'end', cb: () => void): StreamLike
  pause(): StreamLike
  resume(): StreamLike
}

/**
 * Read one entry, counting the bytes it REALLY inflates to. The sizes in the zip headers are written by
 * whoever made the archive, so they are only used to refuse early; the stream is stopped (and what it
 * produced dropped) the moment it passes `limit`, the book-wide budget, or a plausible compression ratio.
 * Resolves `undefined` when refused or unreadable.
 */
function readBytes(idx: ZipIndex, entry: JSZip.JSZipObject, limit: number): Promise<Uint8Array | undefined> {
  const info = (entry as any)._data as { uncompressedSize?: number; compressedSize?: number } | undefined
  const declaredOut = Number(info?.uncompressedSize) || 0
  const compressed = Number(info?.compressedSize) || 0
  const ratioBad = (out: number): boolean => compressed > 0 && out > EPUB_LIMITS.ratioFloor && out / compressed > idx.maxRatio
  if (declaredOut > limit || ratioBad(declaredOut)) return Promise.resolve(undefined)
  const room = idx.totalBytes - idx.used
  if (room <= 0) {
    idx.exhausted = true
    return Promise.resolve(undefined)
  }
  const allowed = Math.min(limit, room)
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = []
    let size = 0
    let done = false
    const helper = (entry as unknown as { internalStream(type: 'uint8array'): StreamLike }).internalStream('uint8array')
    const finish = (value: Uint8Array | undefined): void => {
      if (done) return
      done = true
      chunks.length = 0
      resolve(value)
    }
    helper.on('data', (chunk: Uint8Array) => {
      if (done) return
      size += chunk.length
      idx.used += chunk.length
      // The book-wide total is checked on every chunk: several entries inflate at once (images),
      // so a budget measured when this read started could be spent by the others meanwhile.
      const overBudget = idx.used > idx.totalBytes
      if (size > allowed || overBudget || ratioBad(size)) {
        if (overBudget || size > room) idx.exhausted = true
        helper.pause()
        finish(undefined)
        return
      }
      chunks.push(chunk)
    })
    helper.on('error', () => finish(undefined))
    helper.on('end', () => {
      if (done) return
      const out = new Uint8Array(size)
      let at = 0
      for (const c of chunks) {
        out.set(c, at)
        at += c.length
      }
      finish(out)
    })
    helper.resume()
  })
}

/** DRM check: anything but obfuscated fonts listed in encryption.xml means we can't read the book. */
async function assertReadable(idx: ZipIndex): Promise<void> {
  const entry = find(idx, 'META-INF/encryption.xml')
  if (!entry) return
  const bytes = await readBytes(idx, entry, 2_000_000)
  if (!bytes) throw invalid('This EPUB has an unreadable or oversized META-INF/encryption.xml.')
  const doc = parseXml(decodeText(bytes))
  if (!doc) return
  const encrypted: string[] = []
  for (const data of byLocal(doc, 'EncryptedData')) {
    const method = byLocal(data, 'EncryptionMethod')[0]?.getAttribute('Algorithm') ?? ''
    const uri = byLocal(data, 'CipherReference')[0]?.getAttribute('URI') ?? ''
    let path = uri
    try {
      path = decodeURIComponent(uri)
    } catch {
      /* keep raw */
    }
    const isFont =
      FONT_EXT.test(path) || (FONT_ALGORITHMS.has(method) && !/\.(?:x?html?|xml|css|png|jpe?g|gif|svg|webp|ncx|opf)$/i.test(path))
    if (!isFont) encrypted.push(uri || '(unknown)')
  }
  if (encrypted.length > 0) {
    throw new RenderError(
      'This EPUB is protected by DRM (its content is encrypted), so it cannot be displayed.',
      'EPUB_ENCRYPTED',
      'epub',
      { encrypted: encrypted.slice(0, 10) },
    )
  }
}

interface ManifestItem {
  id: string
  path: string
  mediaType: string
  properties: string
}

interface Chapter {
  path: string
}

interface Package {
  chapters: Chapter[]
  dropped: number
  mediaTypes: Map<string, string>
  /** Zip paths of the EPUB 3 navigation document and the EPUB 2 NCX, when the package declares them. */
  nav?: string
  ncx?: string
}

async function readPackage(idx: ZipIndex): Promise<Package> {
  const containerEntry = find(idx, 'META-INF/container.xml')
  if (!containerEntry) throw invalid('This EPUB has no META-INF/container.xml.')
  const containerBytes = await readBytes(idx, containerEntry, 1_000_000)
  const container = containerBytes ? parseXml(decodeText(containerBytes)) : undefined
  if (!container) throw invalid('This EPUB has a damaged META-INF/container.xml.')
  const roots = byLocal(container, 'rootfile')
  const root = roots.find((r) => /oebps-package/i.test(r.getAttribute('media-type') ?? '')) ?? roots[0]
  const opfPath = root ? resolveZipPath('', root.getAttribute('full-path') ?? '') : undefined
  const opfEntry = find(idx, opfPath)
  if (!opfPath || !opfEntry) throw invalid('This EPUB points to a package file that does not exist.')
  const opfBytes = await readBytes(idx, opfEntry, 8_000_000)
  const opf = opfBytes ? parseXml(decodeText(opfBytes)) : undefined
  if (!opf) throw invalid('This EPUB has a damaged package file.')

  const manifest = new Map<string, ManifestItem>()
  const mediaTypes = new Map<string, string>()
  for (const item of byLocal(opf, 'item')) {
    const id = item.getAttribute('id')
    const href = item.getAttribute('href')
    if (!id || !href) continue
    const path = resolveZipPath(opfPath, href)
    if (path === undefined) continue // remote or outside the zip
    const mediaType = (item.getAttribute('media-type') ?? '').toLowerCase()
    manifest.set(id, { id, path, mediaType, properties: (item.getAttribute('properties') ?? '').toLowerCase() })
    mediaTypes.set(path.toLowerCase(), mediaType)
  }

  const isDocument = (item: ManifestItem) =>
    /^(application\/xhtml\+xml|text\/html|application\/x-dtbook\+xml)$/.test(item.mediaType) || /\.(?:x?html?)$/i.test(item.path)
  const all: Chapter[] = []
  const linear: Chapter[] = []
  let dropped = 0
  for (const ref of byLocal(opf, 'itemref')) {
    const item = manifest.get(ref.getAttribute('idref') ?? '')
    if (!item || !isDocument(item) || !find(idx, item.path)) {
      dropped++
      continue
    }
    const chapter = { path: item.path }
    all.push(chapter)
    if ((ref.getAttribute('linear') ?? 'yes').toLowerCase() !== 'no') linear.push(chapter)
  }
  const chapters = (linear.length > 0 ? linear : all).slice(0, MAX_SPINE)
  const items = Array.from(manifest.values())
  const nav = items.find((i) => i.properties.split(/\s+/).includes('nav'))
  const spineToc = manifest.get(byLocal(opf, 'spine')[0]?.getAttribute('toc') ?? '')
  const ncx = spineToc ?? items.find((i) => i.mediaType === 'application/x-dtbncx+xml')
  return { chapters, dropped, mediaTypes, nav: nav?.path, ncx: ncx?.path }
}

/** Plain text of a parsed chapter (used when the sanitizer is unavailable): no markup is ever inserted. */
function plainText(root: Node): string {
  const parts: string[] = []
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      parts.push((node as Text).data)
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    const tag = el.localName.toLowerCase()
    if (tag === 'script' || tag === 'style' || tag === 'head' || tag === 'title') return
    const block = BLOCK_TAGS.has(tag)
    if (block) parts.push('\n')
    for (let c = el.firstChild; c; c = c.nextSibling) walk(c)
    if (block) parts.push('\n')
  }
  walk(root)
  return parts.join('').replace(/[ \t\r\f\v]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function parseChapter(text: string): Document | undefined {
  try {
    const xml = new DOMParser().parseFromString(text, 'application/xhtml+xml')
    if (xml.documentElement && xml.getElementsByTagName('parsererror').length === 0) return xml
  } catch {
    /* fall through to the forgiving HTML parser */
  }
  try {
    return new DOMParser().parseFromString(text, 'text/html')
  } catch {
    return undefined
  }
}

const bodyOf = (doc: Document): Element => doc.body ?? byLocal(doc, 'body')[0] ?? doc.documentElement

let bookCounter = 0

export const render: Renderer = async (input: RendererInput) => {
  const { container, bytes, options, signal, warn } = input
  const messages = resolveMessages(options.messages)
  const { default: JSZipCtor } = await import('jszip')
  let zip: JSZip
  try {
    zip = await JSZipCtor.loadAsync(bytes)
  } catch (err) {
    throw invalid('This file is not a valid EPUB (it is not a readable zip archive).', { cause: String(err) })
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const idx = indexZip(zip, options.limits)
  if (idx.exact.size > MAX_ENTRIES) throw invalid('This EPUB contains too many files.')

  await assertReadable(idx)
  const { chapters, dropped, mediaTypes, nav: navPath, ncx: ncxPath } = await readPackage(idx)
  if (dropped > 0) warn({ code: 'epub/missing-chapters', message: `${dropped} spine item(s) point at missing or unsupported files and were skipped.` })
  if (chapters.length === 0) throw invalid('This EPUB has no readable chapters.')

  let sanitizer: Awaited<ReturnType<typeof loadSanitizer>> | undefined
  try {
    sanitizer = await loadSanitizer()
  } catch {
    warn({ code: 'epub/unsanitized', message: 'The HTML sanitizer is unavailable, so the book is shown as plain text.' })
  }

  ensureStyles('odv-epub-styles', EPUB_CSS)
  const book = ++bookCounter
  const wrapper = document.createElement('div')
  wrapper.className = 'odv-epub'
  container.appendChild(wrapper)

  const pageByPath = new Map<string, number>()
  chapters.forEach((c, i) => {
    if (!pageByPath.has(c.path.toLowerCase())) pageByPath.set(c.path.toLowerCase(), i)
  })
  /** Id of the page element for chapter `i`; element ids inside it are `${pageId(i)}-${id}`. */
  const pageId = (i: number) => `odv-epub-${book}-${i}`

  // Images come from the zip only; one object URL per file.
  const objectUrls = new Map<string, Promise<string | undefined>>()
  const created: string[] = []
  function imageUrl(path: string | undefined): Promise<string | undefined> {
    if (path === undefined) return Promise.resolve(undefined)
    const key = path.toLowerCase()
    let pending = objectUrls.get(key)
    if (!pending) {
      // The promise itself is cached, so concurrent references to one image share a single object URL.
      pending = (async () => {
        const entry = find(idx, path)
        if (!entry) return undefined
        const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
        const declared = mediaTypes.get(key)
        const mime = declared && SAFE_IMAGE_MIME.has(declared) ? declared : IMAGE_MIME_BY_EXT[ext]
        const data = mime ? await readBytes(idx, entry, MAX_IMAGE_BYTES) : undefined
        if (!mime || !data) return undefined
        const url = URL.createObjectURL(new Blob([data.slice()], { type: mime }))
        created.push(url)
        return url
      })()
      objectUrls.set(key, pending)
    }
    return pending
  }

  const pages: HTMLElement[] = []

  async function buildChapter(chapter: Chapter, index: number, section: HTMLElement): Promise<void> {
    const entry = find(idx, chapter.path)
    const data = entry ? await readBytes(idx, entry, MAX_CHAPTER_BYTES) : undefined
    if (!data) {
      section.textContent = messages.epubSectionUnreadable
      warn({ code: 'epub/chapter-unreadable', message: `Chapter ${chapter.path} could not be read.`, details: { path: chapter.path } })
      return
    }
    const doc = parseChapter(decodeText(data))
    if (!doc) {
      section.textContent = messages.epubSectionUnparsable
      return
    }
    const body = bodyOf(doc)
    const asPlainText = (): void => {
      const pre = document.createElement('pre')
      pre.className = 'odv-epub-plain'
      pre.textContent = plainText(body)
      section.appendChild(pre)
    }
    if (!sanitizer) {
      asPlainText()
      return
    }
    let fragment: DocumentFragment | null
    try {
      fragment = sanitizer.sanitize(body, {
        RETURN_DOM_FRAGMENT: true,
        FORBID_TAGS,
        FORBID_ATTR: ['style', 'class', 'srcset', 'xmlns', 'xml:base', 'popover', 'popovertarget', 'popovertargetaction', 'interestfor', 'command', 'commandfor'],
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: true,
        USE_PROFILES: { html: true, svg: true },
      })
    } catch (err) {
      asPlainText()
      warn({ code: 'epub/sanitize-failed', message: `Chapter ${chapter.path} was shown as plain text.`, details: String(err) })
      return
    }
    if (!fragment) {
      asPlainText()
      return
    }
    await rewrite(fragment, chapter, index)
    section.appendChild(fragment)
  }

  /** Second pass over sanitized markup: namespacing, links, images, anything URL-shaped. */
  async function rewrite(fragment: DocumentFragment, chapter: Chapter, index: number): Promise<void> {
    const prefix = `${pageId(index)}-`
    const remove = new Set<Element>()
    const jobs: Array<Promise<void>> = []
    for (const el of Array.from(fragment.querySelectorAll('*'))) {
      const tag = el.localName.toLowerCase()
      if (FORBID_SET.has(tag)) {
        remove.add(el)
        continue
      }
      // Event handlers and styling never survive, whatever the sanitizer decided.
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase()
        if (name.startsWith('on') || name === 'style' || name === 'class') el.removeAttribute(attr.name)
      }
      // Ids are namespaced; `<a name>` anchors become ids.
      const legacyName = tag === 'a' ? el.getAttribute('name') : null
      const id = el.getAttribute('id') ?? legacyName
      el.removeAttribute('name') // no named access on the host document (DOM clobbering)
      if (id) el.setAttribute('id', prefix + id)
      else el.removeAttribute('id')
      for (const refAttr of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-flowto', 'headers']) {
        const v = el.getAttribute(refAttr)
        if (v) el.setAttribute(refAttr, v.split(/\s+/).filter(Boolean).map((t) => prefix + t).join(' '))
      }

      // Presentation attributes may carry url(...): only same-document references survive, namespaced.
      for (const attr of Array.from(el.attributes)) {
        if (!/url\s*\(/i.test(attr.value)) continue
        const stripped = attr.value.replace(/url\(\s*['"]?#[^)'"]*['"]?\s*\)/gi, '')
        if (/url\s*\(|@import|expression\s*\(/i.test(stripped)) el.removeAttribute(attr.name)
        else el.setAttribute(attr.name, attr.value.replace(/url\(\s*['"]?#([^)'"]*)['"]?\s*\)/gi, (_m, ref: string) => `url(#${prefix}${ref})`))
      }

      const href = el.getAttribute('href') ?? el.getAttribute('xlink:href')

      if (tag === 'img' || tag === 'image') {
        const attrName = tag === 'img' ? 'src' : 'href'
        const src = (tag === 'img' ? el.getAttribute('src') : href) ?? ''
        for (const name of ['srcset', 'xlink:href', 'href', 'src', 'crossorigin', 'referrerpolicy']) el.removeAttribute(name)
        if (/^data:image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,[a-z0-9+/=\s]*$/i.test(src.trim())) {
          el.setAttribute(attrName, src.trim())
        } else {
          jobs.push(
            imageUrl(resolveZipPath(chapter.path, src)).then((url) => {
              if (url) el.setAttribute(attrName, url)
              else remove.add(el)
            }),
          )
        }
        continue
      }

      for (const name of URL_ATTRS) el.removeAttribute(name)

      if (tag === 'a') {
        for (const name of ['xlink:href', 'target', 'rel', 'href']) el.removeAttribute(name)
        const value = (href ?? '').trim()
        if (!value) continue
        if (/^(?:https?:|mailto:)/i.test(value)) {
          el.setAttribute('href', value)
          el.setAttribute('target', '_blank')
          el.setAttribute('rel', 'noopener noreferrer')
        } else if (value.startsWith('#')) {
          el.setAttribute('href', '#' + prefix + value.slice(1))
          el.setAttribute('data-odv-epub', String(index))
        } else {
          const path = resolveZipPath(chapter.path, value)
          const target = path === undefined ? undefined : pageByPath.get(path.toLowerCase())
          if (target !== undefined) {
            const hash = value.indexOf('#')
            const frag = hash >= 0 ? value.slice(hash + 1) : ''
            el.setAttribute('href', `#${pageId(target)}${frag ? '-' + frag : ''}`)
            el.setAttribute('data-odv-epub', String(target))
          }
          // Anything else (other schemes, files that aren't chapters) loses its href but keeps its text.
        }
        continue
      }

      // href on other elements (svg gradients): same-document references only.
      if (href !== null) {
        el.removeAttribute('xlink:href')
        if (href.trim().startsWith('#')) el.setAttribute('href', '#' + prefix + href.trim().slice(1))
        else el.removeAttribute('href')
      }
    }
    await Promise.all(jobs)
    for (const el of remove) el.remove()
  }

  // Chapters are processed one after another so a large book never blocks the thread for long. They are
  // collected off-screen and attached once (attaching as we go would re-lay-out the growing book each time we yield).
  const sections = document.createDocumentFragment()
  for (let i = 0; i < chapters.length; i++) {
    if (signal?.aborted) {
      for (const u of created) URL.revokeObjectURL(u)
      wrapper.remove()
      throw new DOMException('Aborted', 'AbortError')
    }
    const section = document.createElement('section')
    section.className = 'odv-epub-page'
    section.setAttribute('role', 'region')
    section.setAttribute('aria-label', messages.sectionLabel(i + 1))
    section.id = pageId(i)
    section.dataset.odvPage = String(i + 1)
    sections.appendChild(section)
    pages.push(section)
    try {
      await buildChapter(chapters[i]!, i, section)
    } catch (err) {
      section.replaceChildren(document.createTextNode(messages.epubSectionFailed))
      warn({ code: 'epub/chapter-failed', message: `Chapter ${chapters[i]!.path} failed: ${String(err)}` })
    }
    if (i % 8 === 7) await new Promise<void>((r) => setTimeout(r, 0))
  }

  wrapper.appendChild(sections)

  // Outline: the book's own table of contents (nav document, then NCX), else the headings of the pages.
  async function readToc(path: string | undefined, parse: (text: string) => TocNode[]): Promise<TocNode[]> {
    const entry = find(idx, path)
    const data = entry ? await readBytes(idx, entry, MAX_TOC_BYTES) : undefined
    try {
      return data ? parse(decodeText(data)) : []
    } catch {
      return []
    }
  }
  const resolverFor = (base: string) => (href: string): TocTarget | undefined => {
    const value = href.trim()
    const path = value.startsWith('#') ? base : resolveZipPath(base, value)
    const page = path === undefined ? undefined : pageByPath.get(path.toLowerCase())
    if (page === undefined) return undefined
    const hash = value.indexOf('#')
    return { page, fragment: hash >= 0 ? value.slice(hash + 1) : '' }
  }
  let outline = navPath ? createEpubOutline(await readToc(navPath, parseNavDocument), resolverFor(navPath), pages) : undefined
  if (!outline && ncxPath) outline = createEpubOutline(await readToc(ncxPath, parseNcx), resolverFor(ncxPath), pages)
  outline ??= createDomOutline(
    pages.flatMap((page, i) =>
      Array.from(page.querySelectorAll('h1,h2')).map((h) => ({ title: cleanTitle(h.textContent), level: Number(h.localName.slice(1)), page: i + 1, element: h })),
    ),
  )
  if (idx.exhausted) warn({ code: 'epub/size-limit', message: 'This book inflates to more data than the viewer will read, so some content was left out.' })

  // Internal links: hand the page to the viewer, then bring the anchor into view.
  const onClick = (event: MouseEvent): void => {
    const a = (event.target as Element | null)?.closest?.('a[data-odv-epub]')
    if (!a || !wrapper.contains(a)) return
    event.preventDefault()
    const pageIndex = Number(a.getAttribute('data-odv-epub'))
    const anchorId = (a.getAttribute('href') ?? '').slice(1)
    const page = pages[pageIndex]
    if (!page) return
    const go = (): void => {
      const target = anchorId === page.id ? page : Array.from(page.querySelectorAll('[id]')).find((e) => e.id === anchorId)
      ;(target ?? page).scrollIntoView?.({ block: 'start' })
    }
    if (options.onNavigate) {
      options.onNavigate(pageIndex + 1)
      // The viewer may need a tick to reveal the page before the anchor can scroll.
      setTimeout(go, 0)
    } else go()
  }
  wrapper.addEventListener('click', onClick)

  return {
    type: 'epub',
    meta: { type: 'epub', pageCount: pages.length },
    pages,
    search: createDomSearchProvider({ root: wrapper, pages }),
    outline,
    destroy() {
      wrapper.removeEventListener('click', onClick)
      for (const u of created) URL.revokeObjectURL(u)
      created.length = 0
      container.replaceChildren()
    },
  }
}

const EPUB_CSS = `
.odv-epub{display:flex;flex-direction:column;align-items:safe center;gap:14px;padding:12px}
.odv-epub-page{box-sizing:border-box;width:100%;max-width:820px;flex:0 0 auto;padding:40px 48px;
  background:var(--odv-surface,#fff);color:var(--odv-fg,#1f2328);
  box-shadow:var(--odv-page-shadow,0 1px 4px rgba(0,0,0,.18));
  font:16px/1.7 Georgia,"Iowan Old Style","Times New Roman",serif;word-wrap:break-word;overflow-wrap:anywhere}
.odv-epub-page h1,.odv-epub-page h2,.odv-epub-page h3,.odv-epub-page h4,.odv-epub-page h5,.odv-epub-page h6{
  margin:1.4em 0 .6em;line-height:1.25;font-weight:650}
.odv-epub-page h1{font-size:1.8em}.odv-epub-page h2{font-size:1.5em}.odv-epub-page h3{font-size:1.25em}
.odv-epub-page p,.odv-epub-page ul,.odv-epub-page ol,.odv-epub-page blockquote,.odv-epub-page pre,.odv-epub-page table{margin:0 0 1em}
.odv-epub-page a{color:${ACCENT_TEXT};text-decoration:underline}
.odv-epub-page blockquote{padding:0 1em;color:var(--odv-fg-muted,#57606a);border-left:.25em solid var(--odv-border,#d0d7de)}
.odv-epub-page img,.odv-epub-page svg{max-width:100%;height:auto}
.odv-epub-page pre,.odv-epub-page code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em}
.odv-epub-page pre{background:var(--odv-surface-alt,#f6f8fa);border:1px solid var(--odv-border,#e2e5ea);border-radius:6px;padding:12px 14px;overflow:auto}
.odv-epub-page table{border-collapse:collapse;display:block;overflow:auto}
.odv-epub-page th,.odv-epub-page td{border:1px solid var(--odv-border,#d0d7de);padding:5px 10px}
.odv-epub-page hr{height:1px;border:0;background:var(--odv-border,#e2e5ea);margin:1.5em 0}
.odv-epub-plain{white-space:pre-wrap;font:inherit;background:none;border:0;padding:0;margin:0}
`
