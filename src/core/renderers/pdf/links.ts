/**
 * The small subset of pdf.js's `PDFLinkService` that `AnnotationLayer` calls
 * for link annotations. Implemented locally so we don't ship
 * `pdfjs-dist/web/pdf_viewer.mjs` (the whole viewer) just for links.
 */
export interface LinkServiceOptions {
  pdf: any
  pageCount: number
  getPage: () => number
  navigate: (page: number) => void
  externalLinkTarget: '_blank' | '_self'
}

const noop = () => {}

/** Where a PDF destination points: the 1-based page and, when simple, the x/y offsets (PDF user space, from the page's bottom-left). */
export interface ResolvedDestination {
  page: number
  x?: number
  y?: number
}

/** The "left" coordinate of an explicit destination, when its fit type has one. */
function destinationLeft(explicit: unknown[]): number | undefined {
  const kind = (explicit[1] as { name?: string } | null | undefined)?.name
  const left = kind === 'XYZ' || kind === 'FitR' ? explicit[2] : undefined
  return typeof left === 'number' && Number.isFinite(left) ? left : undefined
}

/** The "top" coordinate of an explicit destination, when its fit type has one. */
function destinationTop(explicit: unknown[]): number | undefined {
  const kind = (explicit[1] as { name?: string } | null | undefined)?.name
  const at = kind === 'XYZ' ? 3 : kind === 'FitH' || kind === 'FitBH' ? 2 : kind === 'FitR' ? 5 : -1
  const top = at > 0 ? explicit[at] : undefined
  return typeof top === 'number' && Number.isFinite(top) ? top : undefined
}

/**
 * Resolve a PDF destination (an explicit array or a named destination) to a
 * page and y offset. Shared by link annotations and the document outline.
 * Resolves `undefined` when the destination does not point at a page.
 */
export async function resolveDestination(pdf: any, dest: unknown): Promise<ResolvedDestination | undefined> {
  let explicit: any = dest
  if (typeof dest === 'string') {
    try {
      explicit = await pdf.getDestination(dest)
    } catch {
      return undefined
    }
  }
  if (!Array.isArray(explicit) || explicit.length === 0) return undefined
  const ref = explicit[0]
  let page: number
  if (typeof ref === 'number') page = ref + 1
  else if (ref && typeof ref === 'object') {
    try {
      page = (await pdf.getPageIndex(ref)) + 1
    } catch {
      return undefined
    }
  } else return undefined
  return { page, x: destinationLeft(explicit), y: destinationTop(explicit) }
}

export function createLinkService(opts: LinkServiceOptions) {
  const { pdf } = opts

  async function pageNumberFor(dest: unknown): Promise<number | undefined> {
    return (await resolveDestination(pdf, dest))?.page
  }

  return {
    eventBus: { dispatch: noop, on: noop, off: noop, _on: noop, _off: noop },
    externalLinkEnabled: true,
    externalLinkRel: 'noopener noreferrer nofollow',
    isInPresentationMode: false,
    get pagesCount() {
      return opts.pageCount
    },
    get page() {
      return opts.getPage()
    },
    set page(_n: number) {},
    rotation: 0,

    getDestinationHash(dest: unknown): string {
      if (typeof dest === 'string') return `#${encodeURIComponent(dest)}`
      return `#${encodeURIComponent(JSON.stringify(dest ?? ''))}`
    },
    getAnchorUrl(hash: string): string {
      return hash || '#'
    },
    addLinkAttributes(link: HTMLAnchorElement, url: string, newWindow?: boolean): void {
      link.href = url
      link.target = newWindow || opts.externalLinkTarget === '_blank' ? '_blank' : '_self'
      link.rel = 'noopener noreferrer nofollow'
    },
    async goToDestination(dest: unknown): Promise<void> {
      const page = await pageNumberFor(dest)
      if (page) opts.navigate(page)
    },
    goToPage(n: number | string): void {
      const page = Number(n)
      if (Number.isFinite(page)) opts.navigate(page)
    },
    executeNamedAction(action: string): void {
      const current = opts.getPage()
      switch (action) {
        case 'NextPage':
          opts.navigate(Math.min(current + 1, opts.pageCount))
          break
        case 'PrevPage':
          opts.navigate(Math.max(current - 1, 1))
          break
        case 'FirstPage':
          opts.navigate(1)
          break
        case 'LastPage':
          opts.navigate(opts.pageCount)
          break
        default:
          break
      }
    },
    executeSetOCGState: noop,
    setHash: noop,
  }
}
