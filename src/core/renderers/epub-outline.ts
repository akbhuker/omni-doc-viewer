import { cleanTitle } from '../outline'
import type { OutlineItem, OutlineProvider } from '../types'

/**
 * The outline of an EPUB: the book's own table of contents (the EPUB 3 navigation document, else the EPUB 2 NCX).
 *
 * SECURITY: both documents are untrusted. They are parsed inertly with DOMParser and only their text and `href`/`src`
 * strings are read; nothing from them is ever inserted into the page, and every target is resolved by the caller to a
 * chapter of this book (so nothing external or outside the zip is reachable).
 */

/** Deepest nesting kept; entries below it are dropped. */
export const MAX_OUTLINE_DEPTH = 10
/** Entries read from one table of contents. */
export const MAX_OUTLINE_ENTRIES = 5000

const OPS_NS = 'http://www.idpf.org/2007/ops'

/** One table-of-contents entry as written in the book (nothing resolved yet). */
export interface TocNode {
  title: string
  /** The raw `href` / `src`, when the entry links somewhere. */
  href?: string
  children: TocNode[]
}

/** Where a table-of-contents link lands. */
export interface TocTarget {
  /** 0-based chapter (page) index. */
  page: number
  /** The `#fragment` as written (without the `#`), possibly empty. */
  fragment: string
}

const local = (el: Element): string => el.localName.toLowerCase()
const childrenNamed = (el: Element, name: string): Element[] => Array.from(el.children).filter((c) => local(c) === name)
const descendantsNamed = (el: Element | Document, name: string): Element[] =>
  Array.from(el.getElementsByTagName('*')).filter((c) => local(c) === name)

function parseMarkup(text: string): Document | undefined {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  for (const type of ['application/xhtml+xml', 'text/html'] as const) {
    try {
      const doc = new DOMParser().parseFromString(source, type)
      if (doc.documentElement && doc.getElementsByTagName('parsererror').length === 0) return doc
    } catch {
      /* try the forgiving parser */
    }
  }
  return undefined
}

function parseXmlDocument(text: string): Document | undefined {
  try {
    const doc = new DOMParser().parseFromString(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, 'application/xml')
    if (!doc.documentElement || doc.getElementsByTagName('parsererror').length > 0) return undefined
    return doc
  } catch {
    return undefined
  }
}

const hasType = (nav: Element): boolean => {
  const type = nav.getAttribute('epub:type') ?? nav.getAttributeNS(OPS_NS, 'type') ?? ''
  return type.split(/\s+/).includes('toc') || (nav.getAttribute('role') ?? '').split(/\s+/).includes('doc-toc')
}

/** `<nav epub:type="toc">`, else the first `<nav>` that holds a list. */
function findTocNav(doc: Document): Element | undefined {
  const navs = descendantsNamed(doc, 'nav')
  return navs.find(hasType) ?? navs.find((n) => descendantsNamed(n, 'ol').length > 0)
}

function walkList(list: Element, depth: number, budget: { left: number }): TocNode[] {
  const out: TocNode[] = []
  for (const li of childrenNamed(list, 'li')) {
    if (budget.left <= 0) break
    budget.left--
    const text: string[] = []
    const lists: Element[] = []
    let link: Element | undefined
    for (const child of Array.from(li.childNodes)) {
      if (child.nodeType === 1 && local(child as Element) === 'ol') {
        lists.push(child as Element)
        continue
      }
      text.push(child.textContent ?? '')
      if (child.nodeType !== 1 || link) continue
      const el = child as Element
      const anchor = local(el) === 'a' ? el : descendantsNamed(el, 'a')[0]
      if (anchor?.hasAttribute('href')) link = anchor
    }
    const children = depth + 1 < MAX_OUTLINE_DEPTH ? lists.flatMap((l) => walkList(l, depth + 1, budget)) : []
    const title = cleanTitle(text.join(' '))
    // An entry without a title (just a wrapper around a list) hands its children to its parent.
    if (title === '') out.push(...children)
    else out.push({ title, href: link?.getAttribute('href') ?? undefined, children })
  }
  return out
}

/** The EPUB 3 navigation document's table of contents. */
export function parseNavDocument(text: string): TocNode[] {
  const doc = parseMarkup(text)
  const nav = doc ? findTocNav(doc) : undefined
  const list = nav ? descendantsNamed(nav, 'ol')[0] : undefined
  return list ? walkList(list, 0, { left: MAX_OUTLINE_ENTRIES }) : []
}

function walkPoints(parent: Element, depth: number, budget: { left: number }): TocNode[] {
  const out: TocNode[] = []
  for (const point of childrenNamed(parent, 'navpoint')) {
    if (budget.left <= 0) break
    budget.left--
    const label = childrenNamed(point, 'navlabel')[0]
    const title = cleanTitle((label ? (childrenNamed(label, 'text')[0] ?? label) : undefined)?.textContent)
    const src = childrenNamed(point, 'content')[0]?.getAttribute('src') ?? undefined
    const children = depth + 1 < MAX_OUTLINE_DEPTH ? walkPoints(point, depth + 1, budget) : []
    if (title === '') out.push(...children)
    else out.push({ title, href: src, children })
  }
  return out
}

/** The EPUB 2 NCX's `navMap`. */
export function parseNcx(text: string): TocNode[] {
  const doc = parseXmlDocument(text)
  const map = doc ? descendantsNamed(doc, 'navmap')[0] : undefined
  return map ? walkPoints(map, 0, { left: MAX_OUTLINE_ENTRIES }) : []
}

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/**
 * Turn a parsed table of contents into an outline provider. `resolve` maps a link to a chapter (undefined for
 * external links, missing or non-linear chapters, anything outside the zip: those entries stay as plain labels).
 * Resolves `undefined` when no entry leads anywhere, so the caller can try the next source.
 */
export function createEpubOutline(
  nodes: TocNode[],
  resolve: (href: string) => TocTarget | undefined,
  pages: HTMLElement[],
): OutlineProvider | undefined {
  const targets = new WeakMap<OutlineItem, TocTarget>()
  let reachable = 0
  const convert = (node: TocNode, level: number): OutlineItem => {
    const target = node.href === undefined ? undefined : resolve(node.href)
    const page = target && pages[target.page] ? target.page + 1 : undefined
    const item: OutlineItem = { title: node.title, level, children: node.children.map((c) => convert(c, level + 1)) }
    if (page !== undefined) {
      item.page = page
      targets.set(item, target!)
      reachable++
    }
    return item
  }
  const roots = nodes.map((n) => convert(n, 1))
  if (reachable === 0) return undefined
  return {
    items: () => Promise.resolve(roots),
    goTo(item) {
      const target = targets.get(item)
      const page = target ? pages[target.page] : undefined
      if (!target || !page) return Promise.reject(new Error('This outline entry has no destination.'))
      let element: Element = page
      if (target.fragment) {
        // Ids inside a chapter are namespaced with the page id (see the EPUB renderer's rewrite pass).
        const wanted = new Set([`${page.id}-${target.fragment}`, `${page.id}-${decode(target.fragment)}`])
        element = Array.from(page.querySelectorAll('[id]')).find((e) => wanted.has(e.id)) ?? page
      }
      return Promise.resolve({ page: target.page + 1, element })
    },
  }
}
