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
  /** The destination's point in PDF user space, when it has one. */
  x?: number
  y?: number
}

export interface PdfOutlineOptions {
  pdf: any
  nodes: PdfOutlineNode[]
  /** The rendered page boxes (1-based page = index + 1). */
  pages: HTMLElement[]
  /** The rotation the user applied on top of each page's own `/Rotate`. */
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
            targets.set(item, { page: dest.page, x: dest.x, y: dest.y })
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

  /**
   * How far down the displayed page (0 = top) the destination lies, from the page's own box,
   * its own `/Rotate` and the user's rotation. A page turned a quarter way shows PDF x as the
   * vertical axis, so those need the destination's x too.
   */
  async function fractionDown(target: Target): Promise<number | undefined> {
    if (target.x === undefined && target.y === undefined) return undefined
    try {
      const page = await pdf.getPage(target.page)
      const view: number[] = page.view
      const own = Number(page.rotate) || 0
      page.cleanup()
      const left = view[0] ?? 0
      const bottom = view[1] ?? 0
      const width = (view[2] ?? 0) - left
      const height = (view[3] ?? 0) - bottom
      if (!(width > 0) || !(height > 0)) return undefined
      const turn = (((own + opts.rotation()) % 360) + 360) % 360
      const fromBottom = target.y === undefined ? undefined : (target.y - bottom) / height
      const fromLeft = target.x === undefined ? undefined : (target.x - left) / width
      const down =
        turn === 0
          ? fromBottom === undefined ? undefined : 1 - fromBottom
          : turn === 180
            ? fromBottom
            : turn === 90
              ? fromLeft
              : fromLeft === undefined ? undefined : 1 - fromLeft
      return down === undefined ? undefined : Math.min(1, Math.max(0, down))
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
      const fraction = await fractionDown(target)
      // A zero-size marker at the destination's height: scrolling it into view
      // lands on the heading rather than the top of the page.
      if (fraction !== undefined && fraction > 0.005) {
        anchor = document.createElement('span')
        anchor.setAttribute('aria-hidden', 'true')
        anchor.dataset.odvOutlineAnchor = ''
        anchor.style.cssText = `position:absolute;left:0;width:1px;height:1px;pointer-events:none;top:calc(${(
          fraction * 100
        ).toFixed(3)}% - 8px)`
        pageEl.appendChild(anchor)
        return { page: target.page, element: anchor }
      }
      return { page: target.page, element: pageEl }
    },
  }
}
