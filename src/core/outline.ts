import type { OutlineItem, OutlineProvider } from './types'

/** One flat, document-ordered outline entry backed by a DOM element. */
export interface OutlineEntry {
  title: string
  /** Heading rank (1 = top). Only the relative order matters: entries nest under the nearest earlier, shallower one. */
  level: number
  /** 1-based page the element is on. */
  page: number
  element: Element
}

/** Collapse whitespace; the visible text of a heading. */
export function cleanTitle(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * Build an outline provider from flat heading-like entries (DOCX headings,
 * Markdown `h1`–`h6`, PPTX slide titles), nesting by level. Resolves to
 * `undefined` when there is nothing to show, so callers can attach the
 * capability only for documents that have an outline.
 */
export function createDomOutline(entries: OutlineEntry[]): OutlineProvider | undefined {
  const usable = entries.filter((e) => e.title !== '')
  if (usable.length === 0) return undefined
  const roots: OutlineItem[] = []
  const stack: Array<{ level: number; item: OutlineItem }> = []
  const targets = new WeakMap<OutlineItem, { page: number; element: Element }>()
  for (const e of usable) {
    while (stack.length > 0 && stack[stack.length - 1]!.level >= e.level) stack.pop()
    const parent = stack[stack.length - 1]?.item
    const item: OutlineItem = { title: e.title, level: (parent?.level ?? 0) + 1, page: e.page, children: [] }
    targets.set(item, { page: e.page, element: e.element })
    ;(parent ? parent.children : roots).push(item)
    stack.push({ level: e.level, item })
  }
  return {
    items: () => Promise.resolve(roots),
    goTo(item) {
      const target = targets.get(item)
      if (target) return Promise.resolve(target)
      if (item.page) return Promise.resolve({ page: item.page })
      return Promise.reject(new Error('This outline entry has no destination.'))
    },
  }
}
