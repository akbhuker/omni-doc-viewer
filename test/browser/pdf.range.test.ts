/**
 * Range loading in real browsers: a 94 MB PDF (test/fixtures/generated/range-big.pdf, 40 pages of 2.4 MB noise images,
 * index at the end) is served by test/helpers/range-server.ts in several flavours, same-origin and cross-origin.
 * What matters: the first page needs a small part of the file, far pages are fetched when asked for, everything that
 * needs the whole file still works, a server that cannot do ranges still works, a server that misbehaves is an error
 * (never a hang or a wrong page), and cancelling stops the transfers.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { renderDocument, createViewer } from '../../src/core'
import type { RenderResult, RenderWarning } from '../../src/core'
import { breakLaterRanges, crossUrl, fixtureSize, rangeBegin, rangeUrl, served, until } from '../helpers/range-client'

const BIG = 'range-big.pdf'

let result: RenderResult | undefined
let container: HTMLDivElement
let size = 0

function mount(): HTMLDivElement {
  container = document.createElement('div')
  container.style.cssText = 'width:800px;height:600px;overflow:auto'
  document.body.appendChild(container)
  return container
}

afterEach(() => {
  result?.destroy()
  result = undefined
  container?.remove()
})

const pageCanvas = (n: number) => container.querySelector(`.odv-pdf-page[data-odv-page="${n}"] canvas`)

/** Open BIG over `url`, tracking how many bytes the page has fetched so far (the `onProgress` of the viewer). */
async function open(url: string, extra: Partial<Parameters<typeof renderDocument>[0]> = {}) {
  mount()
  size = await fixtureSize(BIG)
  const t = { loaded: 0, atFirstPage: 0, firstPageMs: 0 }
  const start = performance.now()
  result = await renderDocument({
    container,
    source: url,
    onProgress: (l) => (t.loaded = l),
    ...extra,
  })
  await until(() => pageCanvas(1) !== null, 20_000, 'page 1 to render')
  t.atFirstPage = t.loaded
  t.firstPageMs = performance.now() - start
  return t
}

describe('pdf range loading (same origin, server supports Range)', () => {
  it('renders page 1 after fetching a small part of the file', async () => {
    const url = rangeUrl('ranged', BIG)
    const t = await open(url)
    expect(result!.meta.pageCount).toBe(40)
    expect(result!.bytes).toBeUndefined() // not held in memory
    expect(typeof result!.getBytes).toBe('function')
    expect(result!.filename).toBe(BIG)
    // Page 1 and the pages around it (they are within the viewer's look-ahead), not the file.
    expect(t.atFirstPage).toBeGreaterThan(0)
    expect(t.atFirstPage).toBeLessThan(size * 0.15)

    await new Promise((r) => setTimeout(r, 300))
    const log = await served(url)
    expect(log.length).toBeGreaterThan(2)
    expect(log.every((e) => e.status === 206)).toBe(true)
    expect(log.every((e) => e.range?.startsWith('bytes='))).toBe(true)
    expect(log[0]!.range).toBe('bytes=0-262143') // ONE probing request, no separate HEAD
    expect(log.reduce((n, e) => n + e.sent, 0)).toBeLessThan(size * 0.15)
  })

  it('jumping to a far page fetches that part of the file and renders it', async () => {
    const url = rangeUrl('ranged', BIG)
    await open(url)
    const before = (await served(url)).reduce((n, e) => n + e.sent, 0)

    container.scrollTop = container.scrollHeight
    await until(() => pageCanvas(40) !== null, 20_000, 'page 40 to render')

    const log = await served(url)
    const after = log.reduce((n, e) => n + e.sent, 0)
    expect(after).toBeGreaterThan(before)
    expect(Math.max(...log.map(rangeBegin))).toBeGreaterThan(size * 0.8) // it read near the end of the file for it
    expect(after).toBeLessThan(size * 0.5)
    // ... and the pages in between were never fetched.
    expect(log.some((e) => rangeBegin(e) > size * 0.3 && rangeBegin(e) < size * 0.6)).toBe(false)
  })

  it('text, search and thumbnails of far pages work (they go through pdf.js, not through bytes)', async () => {
    const url = rangeUrl('ranged', BIG)
    await open(url)
    expect(await result!.getText!(37)).toContain('Range page 37 of 40')

    const found = await result!.search!.search('page 31 of')
    expect(found.total).toBe(1)
    expect(found.matches[0]!.page).toBe(31)

    const thumb = await result!.thumbnails!.render(24, { width: 120 })
    expect(thumb.querySelector('canvas')).not.toBeNull()
  })

  it('getBytes() fetches what is missing and returns the complete, intact file', async () => {
    const url = rangeUrl('ranged', BIG)
    await open(url)
    const bytes = await result!.getBytes!()
    expect(bytes.byteLength).toBe(size)
    expect(new TextDecoder().decode(bytes.slice(0, 8))).toBe('%PDF-1.7')
    expect(new TextDecoder().decode(bytes.slice(-6))).toContain('%%EOF')
    // Compare with a plain download of the same file.
    const plain = new Uint8Array(await (await fetch(rangeUrl('ranged', BIG))).arrayBuffer())
    let same = plain.byteLength === bytes.byteLength
    for (let i = 0; same && i < plain.byteLength; i += 997) if (plain[i] !== bytes[i]) same = false
    expect(same).toBe(true)
  }, 60_000)

  it('autoFetch keeps downloading in the background until every piece of the file is in', async () => {
    const url = rangeUrl('ranged', BIG)
    const t = await open(url, { pdf: { rangeLoading: { autoFetch: true } } })
    expect(t.atFirstPage).toBeLessThan(size * 0.5)
    await until(() => t.loaded >= size, 30_000, 'the whole file to arrive')
    expect(t.loaded).toBe(size)
  }, 60_000)

  it('sends the fetchOptions with every request, the probe and the pieces', async () => {
    const url = rangeUrl('ranged', BIG)
    await open(url, { fetchOptions: (u) => ({ headers: { 'X-Token': u.includes('ranged') ? 'secret' : 'wrong' } }) })
    container.scrollTop = container.scrollHeight
    await until(() => pageCanvas(40) !== null, 20_000, 'page 40 to render')
    const log = await served(url)
    expect(log.length).toBeGreaterThan(3)
    expect(log.every((e) => e.token === 'secret')).toBe(true)
  })

  it('tuning: a smaller first piece and chunk size is what is asked for', async () => {
    const url = rangeUrl('ranged', BIG)
    await open(url, { pdf: { rangeLoading: { chunkSize: 65536 } } })
    const log = await served(url)
    expect(log[0]!.range).toBe('bytes=0-65535')
    expect(log.every((e) => (e.range ?? '') === 'bytes=0-65535' || (rangeBegin(e) % 65536 === 0))).toBe(true)
  })
})

describe('pdf range loading: falling back to a normal download', () => {
  it('a server that ignores Range: one request, the whole file, bytes kept, progress as before', async () => {
    const url = rangeUrl('no-range', BIG)
    const t = await open(url)
    expect(result!.bytes?.byteLength).toBe(size)
    expect(result!.getBytes).toBeUndefined()
    const log = await served(url)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ status: 200, range: 'bytes=0-262143', sent: size })
    expect(t.loaded).toBe(size)
  })

  it('rangeLoading: false sends no Range header at all', async () => {
    const url = rangeUrl('ranged', BIG)
    await open(url, { pdf: { rangeLoading: false } })
    const log = await served(url)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ status: 200, range: null, sent: size })
    expect(result!.bytes?.byteLength).toBe(size)
  })

  it('a small PDF is one request and a normal document', async () => {
    mount()
    const url = rangeUrl('ranged', 'many-pages.pdf')
    result = await renderDocument({ container, source: url })
    expect(result.bytes!.byteLength).toBeGreaterThan(0)
    expect(result.meta.pageCount).toBe(200)
    expect(await served(url)).toHaveLength(1)
  })

  it('a URL with no extension that is not a PDF: probed once, then fetched plainly', async () => {
    mount()
    const url = rangeUrl('ranged', 'large.docx', '', '/download')
    const docxSize = await fixtureSize('large.docx')
    expect(docxSize).toBeGreaterThan(262144) // bigger than the first piece, or this tests nothing
    result = await renderDocument({ container, source: url })
    expect(result.type).toBe('docx')
    expect(result.bytes!.byteLength).toBe(docxSize)
    const log = await served(url)
    // The probe, then the plain fetch. (Chrome may repeat the probe itself while revalidating its partial cache entry.)
    expect(log[0]!.range).toBe('bytes=0-262143')
    expect(log.at(-1)).toMatchObject({ range: null, status: 200, sent: docxSize })
    expect(log.length).toBeLessThanOrEqual(3)
  })

  it('a URL that says docx is fetched with no Range header and no probe', async () => {
    mount()
    const url = rangeUrl('ranged', 'large.docx')
    result = await renderDocument({ container, source: url })
    expect(result.type).toBe('docx')
    expect((await served(url)).map((e) => e.range)).toEqual([null])
  })
})

describe('pdf range loading: a server that misbehaves is an error, not a hang or a wrong page', () => {
  /**
   * The load fails with a message matching `message`: either `renderDocument` rejects (a piece the first page needs
   * was wrong), or it opens and the piece that was wrong (a page further on) closes the document with a
   * `pdf/range-failed` warning. Never a page drawn from wrong bytes, never a wait without end.
   */
  async function misbehaves(mode: string, message: RegExp, extra: Partial<Parameters<typeof renderDocument>[0]> = {}, file = BIG) {
    mount()
    const url = rangeUrl(mode, file)
    const warnings: RenderWarning[] = []
    const outcome = await renderDocument({ container, source: url, onWarning: (w) => warnings.push(w), ...extra }).then(
      (r) => {
        result = r
        return r
      },
      (e: Error) => e,
    )
    let text: string
    if (outcome instanceof Error) text = outcome.message
    else {
      container.scrollTop = container.scrollHeight
      await until(() => warnings.some((w) => w.code === 'pdf/range-failed'), 20_000, `${mode}: the range-failed warning`)
      text = warnings.find((w) => w.code === 'pdf/range-failed')!.message
    }
    expect(text, mode).toMatch(message)
    return { url, opened: !(outcome instanceof Error), warnings }
  }

  it('later ranges answered with the whole file (a 200)', async () => {
    await misbehaves('later-200', /stopped honouring Range/)
  })
  it('later ranges that fail with a 500: tried once more, then an error', async () => {
    const { url } = await misbehaves('later-500', /500/)
    const failed = (await served(url)).filter((e) => e.status === 500)
    expect(failed.length).toBeGreaterThanOrEqual(2)
    expect(new Set(failed.map((e) => e.range)).size).toBeLessThan(failed.length) // the same piece twice, no more
  })
  it('a Content-Range for other bytes than asked for', async () => {
    await misbehaves('wrong-range', /Content-Range/)
  })
  it('a body one byte too short', async () => {
    await misbehaves('wrong-body', /bytes where/)
  })
  it('a body one byte too long', async () => {
    await misbehaves('long-body', /more than the|bytes where/)
  })
  it('a file that changes while it is read (another ETag; cache: no-store so the browser cache does not hide it)', async () => {
    await misbehaves('changing', /changed/, { fetchOptions: { cache: 'no-store' } })
  })
  it('a total bigger than the real size', async () => {
    await misbehaves('total-big', /416|Content-Range|bytes/)
  })
  it('a total smaller than the real size (the index is cut off): no document, and no hang', async () => {
    mount()
    const url = rangeUrl('total-small', 'range-medium.pdf')
    const outcome = await renderDocument({ container, source: url }).then(
      (r) => {
        result = r
        return 'opened' as const
      },
      (e: Error) => e,
    )
    expect(outcome).toBeInstanceOf(Error)
  })

  it('a piece that fails after the document is open: a pdf/range-failed warning, and nothing waits forever', async () => {
    const url = rangeUrl('ranged', BIG)
    const warnings: RenderWarning[] = []
    await open(url, { onWarning: (w) => warnings.push(w) })
    await breakLaterRanges(url)
    container.scrollTop = container.scrollHeight
    // Other warnings may come first (pdf/fake-worker when pdf.js's worker is slow to start on a busy machine).
    const failed = () => warnings.filter((w) => w.code === 'pdf/range-failed')
    await until(() => failed().length > 0, 20_000, 'the range-failed warning')
    expect(failed()).toHaveLength(1)
    expect(failed()[0]).toMatchObject({ code: 'pdf/range-failed', format: 'pdf' })
    // The document is closed: asking for text rejects instead of hanging.
    const outcome = await Promise.race([
      result!.getText!(38).then(
        () => 'text',
        () => 'rejected',
      ),
      new Promise((r) => setTimeout(() => r('hung'), 10_000)),
    ])
    expect(outcome).toBe('rejected')
  }, 60_000)
})

describe('pdf range loading: cancelling', () => {
  it('destroy() closes the transfers that are still running', async () => {
    const url = rangeUrl('ranged', BIG, 'laterDelay=0&bps=3000000')
    await open(url)
    container.scrollTop = container.scrollHeight // asks for far pages, which arrive slowly (3 MB/s)
    await until(async () => (await served(url)).some((e) => rangeBegin(e) > size * 0.5 && !e.closed), 15_000, 'a far piece to start arriving')
    result!.destroy()
    result = undefined
    await until(async () => (await served(url)).some((e) => e.aborted), 10_000, 'the server to see a closed connection')
    await new Promise((r) => setTimeout(r, 300))
    const afterClose = (await served(url)).length
    await new Promise((r) => setTimeout(r, 700))
    expect((await served(url)).length).toBe(afterClose) // and nothing new is asked for
  }, 60_000)

  /** Wait until the server has a request for the index (a range that does not start at 0) in flight for `url`. */
  const indexRequested = (url: string) =>
    until(async () => (await served(url)).some((e) => rangeBegin(e) > 0), 15_000, 'pdf.js to ask for the index')

  it('aborting the signal while pdf.js waits for the index rejects with AbortError and closes the transfer', async () => {
    mount()
    const url = rangeUrl('ranged', BIG, 'laterDelay=3000')
    const ac = new AbortController()
    const p = renderDocument({ container, source: url, signal: ac.signal })
    p.catch(() => {})
    await indexRequested(url) // the probe is quick; the index then takes 3 s to arrive
    const start = performance.now()
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(performance.now() - start).toBeLessThan(2000)
    await until(async () => (await served(url)).some((e) => e.aborted), 10_000, 'the server to see a closed connection')
  })

  it('loading another document in the viewer cancels the first one\'s transfers', async () => {
    const host = document.createElement('div')
    host.style.cssText = 'width:800px;height:600px;overflow:auto'
    document.body.appendChild(host)
    const viewer = createViewer({ host, scrollElement: host })
    try {
      const slow = rangeUrl('ranged', BIG, 'laterDelay=3000')
      const first = viewer.load(slow).catch((e: Error) => e)
      await indexRequested(slow)
      await viewer.load(rangeUrl('ranged', 'many-pages.pdf'))
      expect(await first).toMatchObject({ name: 'AbortError' })
      await until(async () => (await served(slow)).some((e) => e.aborted), 10_000, 'the first transfer to close')
      expect(viewer.getState().status).toBe('loaded')
    } finally {
      viewer.destroy()
      host.remove()
    }
  })
})

describe('pdf range loading: through the viewer', () => {
  it('download of a same-origin URL links to it; a cross-origin one fetches the whole file and offers a Blob', async () => {
    const host = document.createElement('div')
    host.style.cssText = 'width:800px;height:600px;overflow:auto'
    document.body.appendChild(host)
    const downloads: string[] = []
    const realClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      downloads.push(`${this.getAttribute('download')}|${this.href}`)
    }
    const viewer = createViewer({ host, scrollElement: host, pagination: true })
    try {
      const url = rangeUrl('ranged', BIG)
      await viewer.load(url)
      await until(() => host.querySelector('canvas') !== null, 20_000, 'page 1')
      viewer.download()
      expect(downloads).toHaveLength(1)
      expect(downloads[0]).toBe(`${BIG}|${new URL(url, location.href).href}`) // no Blob: nothing was read into the page
      // Nothing but the pieces for the first page has been fetched.
      expect((await served(url)).reduce((n, e) => n + e.sent, 0)).toBeLessThan((await fixtureSize(BIG)) * 0.2)

      // Another origin: a link would navigate away, so the file is fetched (whatever is missing) and downloaded as a Blob.
      downloads.length = 0
      await viewer.load(await crossUrl('expose', BIG))
      await until(() => host.querySelector('canvas') !== null, 20_000, 'page 1 of the cross-origin document')
      viewer.download('copy.pdf')
      await until(() => downloads.length === 1, 30_000, 'the Blob download')
      expect(downloads[0]).toMatch(/^copy\.pdf\|blob:/)
    } finally {
      HTMLAnchorElement.prototype.click = realClick
      viewer.destroy()
      host.remove()
    }
  }, 60_000)
})

describe('pdf range loading: another origin (CORS)', () => {
  it('works when the server exposes Content-Range', async () => {
    const url = await crossUrl('expose', BIG)
    const t = await open(url)
    expect(result!.bytes).toBeUndefined()
    expect(t.atFirstPage).toBeLessThan(size * 0.15)
    await new Promise((r) => setTimeout(r, 300))
    const log = await served(url)
    expect(log.every((e) => e.origin === 'cross' && e.status === 206)).toBe(true)
    expect(log.reduce((n, e) => n + e.sent, 0)).toBeLessThan(size * 0.15)
  })

  it('without exposed headers the browser hides Content-Range: it falls back to one plain download of the whole file', async () => {
    const url = await crossUrl('hidden', BIG)
    const t = await open(url)
    expect(result!.bytes?.byteLength).toBe(size)
    expect(t.loaded).toBe(size)
  })

  it('a custom header (fetchOptions) on another origin passes the preflight and reaches every piece', async () => {
    const url = await crossUrl('expose', BIG)
    await open(url, { fetchOptions: { headers: { 'X-Token': 'secret' } } })
    container.scrollTop = container.scrollHeight
    await until(() => pageCanvas(40) !== null, 20_000, 'page 40 to render')
    const key = /t=([\d-]+)/.exec(url)![1]!
    const log = ((await (await fetch('/__range/log')).json()) as Array<{ url: string; token: string | null; status: number }>).filter((e) =>
      e.url.includes(key),
    )
    expect(log.length).toBeGreaterThan(3)
    expect(log.every((e) => e.token === 'secret')).toBe(true)
  })
})

