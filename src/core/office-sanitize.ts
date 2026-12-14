/**
 * Clean-up pass for the DOM that `docx-preview` and `pptx-preview` build from
 * an untrusted Word / PowerPoint file.
 *
 * Both engines write markup straight into the host page, so what a document
 * says becomes what the page contains. This module walks the engine's output
 * (and, through {@link watchOfficeDom}, whatever the engine adds later) and
 * removes everything that could run code or touch the network:
 *
 *  - elements that execute, embed, submit or load: `script`, `iframe`,
 *    `object`, `embed`, `form` controls, `base`, `meta`, `link`, SVG `use`
 *    pointing outside the document, animation elements that can rewrite an
 *    `href`, and media whose source is not a `blob:` / `data:` URL;
 *  - every `on*` attribute, `srcdoc`, `srcset`, `ping`, `formaction`, …;
 *  - links that are not `http(s)`, `mailto` or a `#fragment` (so no
 *    `javascript:`, `vbscript:`, `data:`, `file:` …); kept links open in a new
 *    tab with `rel="noopener noreferrer"`, in-document anchors scroll inside
 *    the document instead of changing the page's URL;
 *  - image / media sources that are not `blob:` or `data:` (remote and
 *    unresolved ones);
 *  - CSS (`style` attributes and `<style>` text): `url()` to anything but an
 *    inline image / font, `@import`, `expression()`, `image-set()`, bindings,
 *    and rules a crafted value tried to smuggle past its declaration. Normal
 *    formatting is untouched.
 *
 * It never throws and is idempotent.
 */

/** What a pass removed. All zero for a harmless document. */
export interface OfficeSanitizeCounts {
  /** Elements removed (scripts, frames, forms, unsafe media, …). */
  elements: number
  /** Event-handler and other dangerous attributes removed. */
  attributes: number
  /** Links with a disallowed target (`javascript:`, `file:`, …) unlinked. */
  links: number
  /** Remote / unresolvable image and media sources removed. */
  resources: number
  /** CSS declarations, rules or at-rules removed. */
  styles: number
  /** External relationships dropped from the package before rendering (PPTX). */
  externalRelationships: number
}

export const emptyCounts = (): OfficeSanitizeCounts => ({
  elements: 0,
  attributes: 0,
  links: 0,
  resources: 0,
  styles: 0,
  externalRelationships: 0,
})

export const totalCount = (c: OfficeSanitizeCounts): number =>
  c.elements + c.attributes + c.links + c.resources + c.styles + c.externalRelationships

export interface OfficeSanitizeOptions {
  /**
   * Class the engine prefixes its generated `<style>` selectors with (docx:
   * `odv-docx-content`). When set, a style rule none of whose selectors
   * mention it is dropped, so a crafted value that closes its rule can't add
   * page-wide rules such as `body{…}`.
   */
  scopeClass?: string
  /**
   * Prefix for every `id` in the tree. A document chooses its own ids (Word
   * bookmark names), and an element with `id="location"` or `id="foo"` becomes
   * `window.location` / `window.foo` for the page. With a prefix each id is
   * rewritten (`name` attributes are dropped) and every reference to it
   * follows: `#anchor` links, `url(#id)` paints and clip paths, `aria-*`
   * references, `for` / `headers`.
   */
  idPrefix?: string
}

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------

const isNewline = (c: number) => c === 10 || c === 13 || c === 12

/** Index after the string that opens at `i` (a newline ends it, like a browser does). */
function skipString(css: string, i: number): number {
  const quote = css.charCodeAt(i)
  let j = i + 1
  while (j < css.length) {
    const c = css.charCodeAt(j)
    if (c === 92 /* \ */) j += 2
    else if (c === quote) return j + 1
    else if (isNewline(c)) return j // bad string: the newline is not part of it
    else j++
  }
  return css.length
}

/** Index after the comment that opens at `i`. */
function skipComment(css: string, i: number): number {
  const end = css.indexOf('*/', i + 2)
  return end < 0 ? css.length : end + 2
}

/** If `(` at `i` opens an unquoted `url(`, the index after its `)`; otherwise -1. */
function skipBareUrl(css: string, i: number): number {
  if (!/url$/i.test(css.slice(Math.max(0, i - 3), i))) return -1
  let j = i + 1
  while (j < css.length && /\s/.test(css[j]!)) j++
  const q = css[j]
  if (q === '"' || q === "'") return -1
  while (j < css.length) {
    const c = css.charCodeAt(j)
    if (c === 92) j += 2
    else if (c === 41 /* ) */) return j + 1
    else j++
  }
  return css.length
}

/**
 * Index of the first character of `stops` at nesting depth 0 (strings,
 * comments, escapes, bare `url(...)` and `()[]{}` nesting are skipped), or the
 * end of the text. With `braces` false `{` `}` are ordinary characters.
 */
function scanTop(css: string, from: number, stops: string, braces = true): number {
  let depth = 0
  let i = from
  while (i < css.length) {
    const ch = css[i]!
    const c = css.charCodeAt(i)
    if (c === 92) {
      i += 2
      continue
    }
    if (ch === '"' || ch === "'") {
      i = skipString(css, i)
      continue
    }
    if (ch === '/' && css[i + 1] === '*') {
      i = skipComment(css, i)
      continue
    }
    if (ch === '(') {
      const after = skipBareUrl(css, i)
      if (after >= 0) {
        i = after
        continue
      }
      depth++
    } else if (ch === '[' || (braces && ch === '{' && !stops.includes('{'))) depth++
    else if (ch === ')' || ch === ']' || (braces && ch === '}' && depth > 0)) depth--
    else if (depth <= 0 && stops.includes(ch)) return i
    i++
  }
  return css.length
}

/** Index of the `}` closing the block whose body starts at `from`. */
function scanBlockEnd(css: string, from: number): number {
  let depth = 1
  let i = from
  while (i < css.length) {
    const ch = css[i]!
    if (css.charCodeAt(i) === 92) {
      i += 2
      continue
    }
    if (ch === '"' || ch === "'") {
      i = skipString(css, i)
      continue
    }
    if (ch === '/' && css[i + 1] === '*') {
      i = skipComment(css, i)
      continue
    }
    if (ch === '(') {
      const after = skipBareUrl(css, i)
      if (after >= 0) {
        i = after
        continue
      }
    } else if (ch === '{') depth++
    else if (ch === '}' && --depth === 0) return i
    i++
  }
  return css.length
}

/** The CSS as a browser tokenizes it, for pattern checks: no comments, escapes resolved. */
function normalizeCss(s: string): string {
  return s
    .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, '')
    .replace(/\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?/g, (_m, hex: string) => {
      const cp = parseInt(hex, 16)
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '�'
    })
    .replace(/\\([^\n])/g, '$1')
}

const SAFE_CSS_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|x-icon|svg\+xml)[;,]/i
const SAFE_BLOB = /^blob:/i
const BAD_CSS_VALUE =
  /expression\s*\(|(?:java|vb|live)script\s*:|-moz-binding|behavior\s*:|@import|(?:^|[^\w-])(?:-webkit-)?(?:image-set|cross-fade|element|paint|src)\s*\(|[{}<]/i

function cssUrlAllowed(arg: string, font: boolean): boolean {
  const u = arg.replace(URL_NOISE, '')
  if (u.startsWith('#')) return true
  if (SAFE_BLOB.test(u)) return true
  if (SAFE_CSS_IMAGE.test(u)) return true
  return font && /^data:/i.test(u)
}

/** True when every `url(...)` in the (normalized) value points at inline data. */
function urlsAreInline(value: string, font: boolean): boolean {
  const all = value.match(/url\s*\(/gi)?.length ?? 0
  if (all === 0) return true
  let ok = 0
  const re = /url\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/gi
  for (let m = re.exec(value); m; m = re.exec(value)) {
    if (!cssUrlAllowed(m[1] ?? m[2] ?? m[3] ?? '', font)) return false
    ok++
  }
  return ok === all
}

const PROP = /^(?:--[\w-]+|-?[a-z][a-z0-9-]*)$/i

/** Safe declarations of a `style` attribute / rule body; `removed` counts the dropped ones. */
export function cleanDeclarations(text: string, opts: { font?: boolean } = {}): { css: string; removed: number } {
  const out: string[] = []
  let removed = 0
  let i = 0
  while (i < text.length) {
    const end = scanTop(text, i, ';')
    const decl = text.slice(i, end).trim()
    i = end + 1
    if (!decl) continue
    const colon = scanTop(decl, 0, ':', false)
    const prop = decl.slice(0, colon).trim()
    const value = decl.slice(colon + 1)
    const normalized = normalizeCss(value)
    if (
      colon >= decl.length ||
      !PROP.test(prop) ||
      /^-?(?:ms-)?behavior$|^-moz-binding$/i.test(prop) ||
      BAD_CSS_VALUE.test(normalized) ||
      !urlsAreInline(normalized, opts.font === true && /^src$/i.test(prop))
    ) {
      removed++
      continue
    }
    out.push(`${prop}:${value.trim()}`)
  }
  return { css: out.join(';'), removed }
}

// No `layer`: a document must not be able to open its own cascade layers (an important rule in an earlier layer
// beats every unlayered one, whatever its specificity), and nothing the engines generate uses them.
const NESTED_AT = new Set(['media', 'supports', 'container', 'document'])
const KEYFRAMES = /^-?(?:webkit-|moz-)?keyframes$/

function cleanRules(css: string, scope: string | undefined, counts: { n: number }): string {
  const out: string[] = []
  let i = 0
  while (i < css.length) {
    // skip whitespace, comments and stray HTML comment markers
    while (i < css.length) {
      if (/\s/.test(css[i]!)) i++
      else if (css[i] === '/' && css[i + 1] === '*') i = skipComment(css, i)
      else if (css.startsWith('<!--', i)) i += 4
      else if (css.startsWith('-->', i)) i += 3
      else break
    }
    if (i >= css.length) break
    const stop = scanTop(css, i, '{;', false)
    const prelude = css.slice(i, stop).trim()
    if (stop >= css.length || css[stop] === ';') {
      // statement at-rule (@import, @charset, @namespace) or junk: drop
      if (prelude) counts.n++
      i = stop + 1
      continue
    }
    const bodyEnd = scanBlockEnd(css, stop + 1)
    const body = css.slice(stop + 1, bodyEnd)
    i = bodyEnd + 1
    if (/[<]/.test(prelude)) {
      counts.n++
      continue
    }
    if (prelude.startsWith('@')) {
      const name = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase() ?? ''
      if (name === 'font-face') {
        const d = cleanDeclarations(body, { font: true })
        counts.n += d.removed
        if (d.css && /(?:^|;)src:/i.test(d.css)) out.push(`${prelude}{${d.css}}`)
        else counts.n++
      } else if (name === 'page') {
        const d = cleanDeclarations(body)
        counts.n += d.removed
        out.push(`${prelude}{${d.css}}`)
      } else if (NESTED_AT.has(name)) {
        out.push(`${prelude}{${cleanRules(body, scope, counts)}}`)
      } else if (KEYFRAMES.test(name)) {
        out.push(`${prelude}{${cleanRules(body, undefined, counts)}}`)
      } else counts.n++
      continue
    }
    // A document has no business naming the viewer's own overlay (the watermark). Not a defence on its own: the
    // overlay is styled inline `!important`, which no rule can beat; this just drops the rules that try.
    if (/odv-watermark/i.test(prelude)) {
      counts.n++
      continue
    }
    if (scope) {
      const selectors = splitSelectors(prelude)
      if (selectors.length === 0 || !selectors.every((s) => selectorInScope(s, scope.slice(1)))) {
        counts.n++
        continue
      }
    }
    const d = cleanDeclarations(body)
    counts.n += d.removed
    if (d.css) out.push(`${prelude}{${d.css}}`)
    else if (!body.trim()) out.push(`${prelude}{}`)
  }
  return out.join('\n')
}

/** Selector pseudo-classes that can match, or reach out to, elements the leading compound doesn't name. */
const UNSCOPING_PSEUDO =
  /:(?:not|has|is|where|matches|any|-webkit-any|-moz-any|host|host-context|root|scope|global|local)(?![\w-])|::?slotted|:nth-[\w-]+\([^)]*\sof\s/i

/** Same length, with the inside of `(...)`, `[...]` and strings filled in, so structure can be read off the rest. */
function blankNested(sel: string): string {
  let out = ''
  let depth = 0
  let quote = ''
  for (const ch of sel) {
    if (quote) {
      if (ch === quote) quote = ''
      out += 'x'
    } else if (ch === '"' || ch === "'") {
      quote = ch
      out += 'x'
    } else if (ch === '(' || ch === '[') {
      depth++
      out += depth === 1 ? ch : 'x'
    } else if ((ch === ')' || ch === ']') && depth > 0) {
      depth--
      out += depth === 0 ? ch : 'x'
    } else out += depth > 0 ? 'x' : ch
  }
  return out
}

/**
 * Whether a style rule's selector only reaches inside the document: its FIRST
 * compound selector must carry the engine's class (exact, or one of the
 * engine's own derived classes: `-wrapper`, `-comment-ref`, `-num-1-0`,
 * `_stylename`; `.odv-docx-contentX` is not), the rest may only narrow it
 * (descendant, child or sibling steps), and nothing may use a selector-taking
 * pseudo-class (`:not`, `:has`, `:is`, `:where`, `:root`, `:host` …), an
 * attribute selector naming the scope, a CSS escape, a comment, nesting, or a
 * leading combinator.
 */
function selectorInScope(selector: string, scopeClass: string): boolean {
  if (/[\\&]|\/\*/.test(selector) || UNSCOPING_PSEUDO.test(selector)) return false
  for (const attr of selector.match(/\[[^\]]*\]/g) ?? []) if (attr.includes(scopeClass)) return false
  const first = /^\s*([^\s>+~]+)/.exec(blankNested(selector))
  if (!first) return false
  const compound = selector.trimStart().slice(0, first[1]!.length)
  const escaped = scopeClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`\\.${escaped}(?:[-_]|(?![\\w-]))`).test(compound.replace(/\([^)]*\)|\[[^\]]*\]/g, ''))
}

function splitSelectors(prelude: string): string[] {
  const parts: string[] = []
  let i = 0
  while (i <= prelude.length) {
    const end = scanTop(prelude, i, ',', false)
    const s = prelude.slice(i, end).trim()
    if (s) parts.push(s)
    i = end + 1
  }
  return parts
}

/**
 * Clean the text of a `<style>` element. Returns the original text when
 * nothing had to go, so well-formed documents are not reformatted.
 */
export function cleanCssText(css: string, opts: OfficeSanitizeOptions = {}): { css: string; removed: number } {
  const counts = { n: 0 }
  const cleaned = cleanRules(css, opts.scopeClass ? `.${opts.scopeClass}` : undefined, counts)
  return counts.n === 0 ? { css, removed: 0 } : { css: cleaned, removed: counts.n }
}

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

/** Characters a browser ignores inside a URL scheme, or that hide one (controls, spaces, zero-width). */
const charClass = (ranges: Array<[number, number]>, flags = 'g') =>
  new RegExp('[' + ranges.map(([a, b]) => `\\u${a.toString(16).padStart(4, '0')}-\\u${b.toString(16).padStart(4, '0')}`).join('') + ']', flags)
const URL_NOISE = charClass([[0x00, 0x20], [0x7f, 0x9f], [0xad, 0xad], [0x200b, 0x200f], [0x2028, 0x2029], [0xfeff, 0xfeff]])

/** What a browser would take as the scheme of `value` (lowercase, no colon), '' if relative. */
function schemeOf(value: string): string {
  const v = value.replace(URL_NOISE, '')
  return /^([a-z][a-z0-9+.-]*):/i.exec(v)?.[1]?.toLowerCase() ?? ''
}

export type LinkKind = 'external' | 'internal' | 'unsafe' | 'empty'

/** Classify a link target: http(s)/mailto are external, `#x` internal, anything else unsafe. */
export function classifyLink(href: string): LinkKind {
  const v = href.replace(URL_NOISE, '')
  if (!v) return 'empty'
  if (v.startsWith('#')) return 'internal'
  const scheme = schemeOf(v)
  return scheme === 'http' || scheme === 'https' || scheme === 'mailto' ? 'external' : 'unsafe'
}

const IMAGE_DATA = /^data:image\/(?:png|jpe?g|gif|webp|bmp|avif|x-icon|svg\+xml)[;,]/i
const MEDIA_DATA = /^data:(?:audio|video)\//i

/** `blob:` or inline `data:` source for the element's kind. */
function sourceAllowed(tag: string, value: string): boolean {
  const v = value.replace(URL_NOISE, '')
  if (SAFE_BLOB.test(v)) return true
  if (tag === 'video' || tag === 'audio' || tag === 'source' || tag === 'track') return MEDIA_DATA.test(v)
  return IMAGE_DATA.test(v)
}

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------

const FORBIDDEN_TAGS = new Set([
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'form', 'input', 'button', 'select',
  'textarea', 'option', 'optgroup', 'datalist', 'output', 'keygen', 'link', 'base', 'meta', 'noscript', 'template',
  'portal', 'slot', 'dialog', 'animate', 'set', 'animatemotion', 'animatetransform', 'discard', 'feimage', 'param',
  'handler', 'listener', 'xml', 'bgsound', 'isindex'
])

/** Attributes that always go (they load, navigate or inject markup). */
const DROP_ATTRS = new Set([
  'srcdoc', 'srcset', 'imagesrcset', 'ping', 'formaction', 'action', 'background', 'poster', 'data', 'codebase',
  'archive', 'manifest', 'lowsrc', 'dynsrc', 'longdesc', 'usemap', 'profile', 'cite', 'icon',
  // A popover is shown in the browser's top layer, which no containment reaches; these make one and open it.
  'popover', 'popovertarget', 'popovertargetaction', 'interestfor', 'command', 'commandfor',
])

/** SVG presentation attributes that can carry a `url(...)` reference. */
const PAINT_ATTRS = new Set([
  'fill', 'stroke', 'filter', 'clip-path', 'mask', 'marker-start', 'marker-mid', 'marker-end', 'cursor',
])

/** Attributes holding whitespace-separated ids of other elements. */
const ID_REF_ATTRS = new Set([
  'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-flowto', 'aria-details',
  'aria-errormessage', 'aria-activedescendant', 'for', 'headers', 'list',
])

/** Elements whose ids were already namespaced (a second pass must not prefix again). */
const namespaced = new WeakSet<Element>()

/** `url(#id)` references inside CSS or a paint attribute, pointed at the prefixed id. */
function prefixUrlRefs(css: string, prefix: string): string {
  return css.replace(/url\(\s*(["']?)#([^)"'\s]*)\1\s*\)/gi, (_m, q: string, id: string) => `url(${q}#${prefix}${id}${q})`)
}

/** Namespace one element's ids and the references that live on it (once per element). */
function namespaceElement(el: Element, prefix: string): void {
  if (namespaced.has(el)) return
  namespaced.add(el)
  const id = el.getAttribute('id')
  if (id) el.setAttribute('id', prefix + id)
  el.removeAttribute('name')
  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase()
    if (ID_REF_ATTRS.has(name)) {
      el.setAttribute(attr.name, attr.value.split(/\s+/).filter(Boolean).map((t) => prefix + t).join(' '))
    } else if (name === 'style' || PAINT_ATTRS.has(name)) {
      const next = prefixUrlRefs(attr.value, prefix)
      if (next !== attr.value) el.setAttribute(attr.name, next)
    }
  }
}

/** Sanitize `root` (an element or fragment) in place. */
export function sanitizeOfficeDom(
  root: ParentNode,
  opts: OfficeSanitizeOptions = {},
  counts: OfficeSanitizeCounts = emptyCounts(),
): OfficeSanitizeCounts {
  try {
    const all = Array.from(root.querySelectorAll('*'))
    if ((root as Element).nodeType === 1) all.unshift(root as Element)
    for (const el of all) sanitizeElement(el, opts, counts)
  } catch {
    /* A clean-up that throws must not take rendering down with it. */
  }
  return counts
}

function sanitizeElement(el: Element, opts: OfficeSanitizeOptions, counts: OfficeSanitizeCounts): void {
  const tag = el.localName.toLowerCase()
  if (FORBIDDEN_TAGS.has(tag)) {
    el.remove()
    counts.elements++
    return
  }
  if (tag === 'style') {
    const text = el.textContent ?? ''
    const { css, removed } = cleanCssText(text, opts)
    counts.styles += removed
    let next = css
    if (opts.idPrefix && !namespaced.has(el)) {
      namespaced.add(el)
      next = prefixUrlRefs(css, opts.idPrefix)
    }
    if (next !== text) el.textContent = next
    return
  }
  if ((tag === 'video' || tag === 'audio' || tag === 'source' || tag === 'track') && !mediaSourceOk(el, tag)) {
    el.remove()
    counts.elements++
    counts.resources++
    return
  }

  for (const attr of Array.from(el.attributes)) {
    const name = attr.name.toLowerCase()
    const value = attr.value
    if (name.startsWith('on') || DROP_ATTRS.has(name)) {
      el.removeAttribute(attr.name)
      if (value.trim()) counts.attributes++
    } else if (name === 'href' || name.endsWith(':href')) {
      cleanHref(el, tag, attr, counts, opts)
    } else if (name === 'src') {
      if (!sourceAllowed(tag, value)) {
        el.removeAttribute(attr.name)
        // `null` / `undefined` are what the engines print for a missing part.
        if (value.trim() && !/^(?:null|undefined)$/i.test(value.trim())) counts.resources++
      }
    } else if (name === 'style') {
      const { css, removed } = cleanDeclarations(value)
      if (removed > 0) {
        if (css) el.setAttribute('style', css)
        else el.removeAttribute('style')
        counts.styles += removed
      }
    } else if (PAINT_ATTRS.has(name)) {
      const v = normalizeCss(value)
      if (BAD_CSS_VALUE.test(v) || !urlsAreInline(v, false)) {
        el.removeAttribute(attr.name)
        counts.styles++
      }
    }
  }

  if (opts.idPrefix) namespaceElement(el, opts.idPrefix)

  if (tag === 'a' && el.hasAttribute('href')) {
    if (classifyLink(el.getAttribute('href')!) === 'external') {
      el.setAttribute('target', '_blank')
      el.setAttribute('rel', 'noopener noreferrer')
    } else {
      el.removeAttribute('target')
      el.removeAttribute('rel')
    }
  }
}

function mediaSourceOk(el: Element, tag: string): boolean {
  const src = el.getAttribute('src')
  if (src != null) return sourceAllowed(tag, src)
  // A <video>/<audio> may carry <source> children instead of src.
  return tag === 'video' || tag === 'audio'
}

function cleanHref(el: Element, tag: string, attr: Attr, counts: OfficeSanitizeCounts, opts: OfficeSanitizeOptions): void {
  const value = attr.value
  const kind = classifyLink(value)
  if (tag === 'image' || tag === 'feimage') {
    if (!sourceAllowed('img', value)) {
      el.removeAttribute(attr.name)
      if (kind !== 'empty' && !/^(?:null|undefined)$/i.test(value.trim())) counts.resources++
    }
    return
  }
  if (tag === 'use') {
    if (kind !== 'internal') {
      el.remove()
      counts.elements++
      return
    }
  } else if (kind === 'unsafe' || kind === 'empty') {
    el.removeAttribute(attr.name)
    if (kind === 'unsafe') counts.links++
    return
  }
  if (kind === 'internal') {
    const fragment = value.replace(URL_NOISE, '').slice(1)
    if (opts.idPrefix && !fragment.startsWith(opts.idPrefix)) el.setAttribute(attr.name, `#${opts.idPrefix}${fragment}`)
  }
}

/**
 * An engine sets `img.src` (or an SVG `image`'s `href`) on an element that is
 * not in the page yet, and the browser starts loading it right then: a clean-up
 * afterwards is too late. Wrap the elements the engine builds so that a source
 * which is not `blob:` / inline `data:` image data is never assigned.
 * (docx-preview hands the unresolved parts of a document over as `null`.)
 */
export function guardImageSources<T extends Node>(node: T): T {
  if (node.nodeType !== 1) return node
  const el = node as unknown as Element
  const tag = el.localName
  if (tag === 'img' && typeof HTMLImageElement !== 'undefined') {
    const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
    if (desc?.get && desc.set) {
      const { get, set } = desc
      Object.defineProperty(el, 'src', {
        configurable: true,
        get() {
          return get.call(this)
        },
        set(value: unknown) {
          if (sourceAllowed('img', String(value))) set.call(this, value)
        },
      })
    }
  } else if (tag === 'image' || tag === 'feimage') {
    const original = el.setAttribute
    el.setAttribute = function (name: string, value: string) {
      if (/^(?:xlink:)?href$/i.test(name) && !sourceAllowed('img', String(value))) return
      original.call(this, name, value)
    }
  }
  return node
}

// ---------------------------------------------------------------------------
// Later additions and in-document anchors
// ---------------------------------------------------------------------------

/**
 * Keep `root` clean after the first pass: whatever an engine adds later
 * (charts, lazily built pages, async images) is sanitized as it appears.
 * `onFinding` runs the first time such a late pass had to remove something.
 * Returns a function that stops watching.
 */
export function watchOfficeDom(
  root: Element,
  opts: OfficeSanitizeOptions,
  counts: OfficeSanitizeCounts,
  onFinding?: (counts: OfficeSanitizeCounts) => void,
): () => void {
  if (typeof MutationObserver === 'undefined') return () => {}
  let reported = false
  const observer = new MutationObserver((records) => {
    const before = totalCount(counts)
    for (const rec of records) {
      if (rec.type === 'childList') {
        rec.addedNodes.forEach((n) => {
          if (n.nodeType === 1 && (n as Element).isConnected) sanitizeOfficeDom(n as Element, opts, counts)
        })
      } else if (rec.type === 'attributes' && rec.target.nodeType === 1 && (rec.target as Element).isConnected) {
        sanitizeElement(rec.target as Element, opts, counts)
      }
    }
    if (!reported && totalCount(counts) > before) {
      reported = true
      onFinding?.(counts)
    }
  })
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src', 'href', 'xlink:href', 'srcdoc'],
  })
  return () => observer.disconnect()
}

/**
 * In-document links (`#bookmark`) scroll to the target inside `root` instead
 * of letting the browser change the page's URL (which would also trip hash
 * routers of the host application).
 */
export function installAnchorNavigation(root: HTMLElement): void {
  root.addEventListener('click', (event) => {
    const a = (event.target as Element | null)?.closest?.('a')
    const href = a?.getAttribute('href')
    if (!a || !href || !href.startsWith('#') || !root.contains(a)) return
    event.preventDefault()
    const raw = href.slice(1)
    let decoded = raw
    try {
      decoded = decodeURIComponent(raw)
    } catch {
      /* keep the raw fragment */
    }
    const target = Array.from(root.querySelectorAll('[id]')).find((e) => e.id === raw || e.id === decoded)
    target?.scrollIntoView?.({ block: 'start' })
  })
}

/** One-line summary for the warning message, e.g. `2 links, 1 element`. */
export function describeCounts(c: OfficeSanitizeCounts): string {
  const parts: string[] = []
  const add = (n: number, one: string, many = one + 's') => n > 0 && parts.push(`${n} ${n === 1 ? one : many}`)
  add(c.elements, 'element')
  add(c.attributes, 'attribute')
  add(c.links, 'unsafe link')
  add(c.resources, 'remote or unresolved resource')
  add(c.styles, 'style rule')
  add(c.externalRelationships, 'external relationship')
  return parts.join(', ')
}
