import type { OutlineItem, OutlineProvider } from '../../types'
import { resolveDestination } from './links'

/** An outline node as returned by pdf.js `getOutline()`. */
interface PdfOutlineNode {
  title?: string
  dest?: unknown
  url?: string | null
  items?: PdfOutlineNode[]
}

interface Target {
  page: number
  /** y of the destination as a 0–1 fraction down the page, when simple. */
  fraction?: number
}

export interface PdfOutlineOptions {
  pdf: any
  nodes: PdfOutlineNode[]
  /** The rendered page boxes (1-based page = index + 1). */
  pages: HTMLElement[]
  /** Current rotation; y positions are only used for upright pages. */
  rotation: () => number
}

/** Resolve at most this many destinations at once (each is a worker round-trip). */
const CONCURRENCY = 24

/**
 * Outline provider for a PDF. The tree is built once on first use, resolving
 * every destination (explicit or named) to a page through the same logic as
 * link annotations. Entries whose destination cannot be resolved stay as
 * plain labels; entries with a URL carry it in `url`.
 */
export function createPdfOutlineProvider(opts: PdfOutlineOptions): OutlineProvider {
  const { pdf, pages } = opts
  const targets = new WeakMap<OutlineItem, Target>()
  let built: Promise<OutlineItem[]> | undefined
  let anchor: HTMLElement | undefined

  async function build(): Promise<OutlineItem[]> {
    const jobs: Array<() => Promise<void>> = []
    const convert = (nodes: PdfOutlineNode[], level: number): OutlineItem[] =>
      nodes.map((node) => {
        const item: OutlineItem = { title: String(node.title ?? '').trim(), level, children: [] }
        const url = typeof node.url === 'string' && node.url ? node.url : undefined
        if (url) item.url = url
        else if (node.dest != null) {
          jobs.push(async () => {
            const dest = await resolveDestination(pdf, node.dest)
            if (!dest || dest.page < 1 || dest.page > pages.length) return
            item.page = dest.page
            const target: Target = { page: dest.page }
            if (dest.y !== undefined) target.fraction = await fractionDown(dest.page, dest.y)
            targets.set(item, target)
          })
        }
        item.children = convert(node.items ?? [], level + 1)
        return item
      })
    const items = convert(opts.nodes, 1)

    let next = 0
    const worker = async (): Promise<void> => {
      while (next < jobs.length) {
        const job = jobs[next++]!
        try {
          await job()
        } catch {
          /* An unresolvable destination leaves a label. */
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker))
    return items
  }

  /** How far down the page (0 = top) PDF-space `y` lies, from the page's own box. */
  async function fractionDown(pageNumber: number, y: number): Promise<number | undefined> {
    try {
      const page = await pdf.getPage(pageNumber)
      const view: number[] = page.view
      page.cleanup()
      const height = (view[3] ?? 0) - (view[1] ?? 0)
      if (!(height > 0)) return undefined
      return Math.min(1, Math.max(0, ((view[3] ?? 0) - y) / height))
    } catch {
      return undefined
    }
  }

  return {
    items: () => (built ??= build()),
    async goTo(item) {
      anchor?.remove()
      anchor = undefined
      const target = targets.get(item) ?? (item.page ? { page: item.page } : undefined)
      if (!target) throw new Error('This outline entry has no destination.')
      const pageEl = pages[target.page - 1]
      if (!pageEl) return { page: target.page }
      // A zero-size marker at the destination's height: scrolling it into view
      // lands on the heading rather than the top of the page.
      if (target.fraction !== undefined && target.fraction > 0.005 && opts.rotation() === 0) {
        anchor = document.createElement('span')
        anchor.setAttribute('aria-hidden', 'true')
        anchor.dataset.odvOutlineAnchor = ''
        anchor.style.cssText = `position:absolute;left:0;width:1px;height:1px;pointer-events:none;top:calc(${(
          target.fraction * 100
        ).toFixed(3)}% - 8px)`
        pageEl.appendChild(anchor)
        return { page: target.page, element: anchor }
      }
      return { page: target.page, element: pageEl }
    },
  }
}
