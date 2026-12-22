import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import UTIF from 'utif2'
import { renderDocument } from '../../src/core/render'
import type { RenderResult } from '../../src/core/types'
import { makeWorkbook } from '../helpers/xlsx-fixtures'
import { makeEpub, PNG_1X1 } from '../helpers/epub-fixtures'
import { makeTiff } from '../helpers/tiff-fixtures'
import { withZeroEntry } from '../helpers/zip-bomb'
import { intersectionObservers } from '../setup.dom'
import { DE } from '../helpers/messages'

let container: HTMLDivElement
let result: RenderResult | undefined
beforeEach(() => {
  container = document.createElement('div')
  Object.defineProperty(container, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(container)
  intersectionObservers.length = 0
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
  vi.restoreAllMocks()
})

const bytes = (s: string) => new TextEncoder().encode(s)
const file = (b: Uint8Array, name: string) => new File([b.slice()], name)
const csv = (rows: number) => bytes(['a,b', ...Array.from({ length: rows }, (_, i) => `${i},x`)].join('\n'))

describe('renderer messages', () => {
  it('translates the CSV table name and row-cap notice (also in the print HTML), formatting numbers with the locale', async () => {
    result = await renderDocument({
      container,
      source: csv(2500),
      type: 'csv',
      csv: { maxRows: 1500 },
      messages: { csvData: DE.csvData, rowsShown: DE.rowsShown, locale: 'de' },
    })
    expect(container.querySelector('.odv-csv table')!.getAttribute('aria-label')).toBe('[de] CSV data')
    expect(container.querySelector('.odv-table-notice')!.textContent).toBe('[de] 1.500 von 2.500 Zeilen')
    expect(result.getPrintHtml!()).toContain('[de] 1.500 von 2.500 Zeilen')
  })

  it('keeps the English CSV defaults without messages', async () => {
    result = await renderDocument({ container, source: csv(500), type: 'csv', csv: { maxRows: 100 } })
    expect(container.querySelector('.odv-csv table')!.getAttribute('aria-label')).toBe('CSV data')
    expect(container.querySelector('.odv-table-notice')!.textContent).toBe(`Showing first ${(100).toLocaleString()} of ${(500).toLocaleString()} rows`)
  })

  it('translates the spreadsheet row-cap notice and the hidden-sheet tab title', async () => {
    const book = makeWorkbook([
      { name: 'Data', rows: [['h'], ...Array.from({ length: 300 }, (_, i) => [i])] },
      { name: 'Secret', rows: [['x']], hidden: 1 },
    ])
    result = await renderDocument({
      container,
      source: book,
      type: 'xlsx',
      xlsx: { maxRows: 100, showHiddenSheets: true },
      messages: { rowsShown: DE.rowsShown, hiddenSheet: DE.hiddenSheet },
    })
    expect(container.querySelector('.odv-table-notice')!.textContent).toMatch(/^\[de\] 100 von 3\d\d Zeilen$/)
    expect(result.getPrintHtml!()).toContain('[de] 100 von')
    const tabs = Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]'))
    expect(tabs.map((t) => t.title)).toEqual(['', '[de] Hidden sheet'])
  })

  it('keeps the English hidden-sheet title without messages', async () => {
    const book = makeWorkbook([{ name: 'A', rows: [['x']] }, { name: 'B', rows: [['x']], hidden: 1 }])
    result = await renderDocument({ container, source: book, type: 'xlsx', xlsx: { showHiddenSheets: true } })
    expect(Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]')).map((t) => t.title)).toEqual(['', 'Hidden sheet'])
  })

  it('translates the image alt text', async () => {
    result = await renderDocument({ container, source: PNG_1X1, type: 'image', messages: { imageAlt: DE.imageAlt } })
    expect(container.querySelector('img')!.alt).toBe('[de] Image document')
  })

  it('translates the media label only when there is no file name', async () => {
    const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32])
    URL.createObjectURL ??= () => 'blob:x'
    result = await renderDocument({ container, source: mp4, type: 'video', messages: { videoLabel: DE.videoLabel } })
    expect(container.querySelector('video')!.getAttribute('aria-label')).toBe('[de] Video')
    result.destroy()
    result = await renderDocument({ container, source: mp4, type: 'audio', messages: { audioLabel: DE.audioLabel } })
    expect(container.querySelector('audio')!.getAttribute('aria-label')).toBe('[de] Audio')
    result.destroy()
    result = await renderDocument({ container, source: file(mp4, 'clip.mp4'), type: 'video', messages: { videoLabel: DE.videoLabel } })
    expect(container.querySelector('video')!.getAttribute('aria-label')).toBe('clip.mp4')
  })

  it('translates the HTML iframe title', async () => {
    result = await renderDocument({ container, source: bytes('<p>hi</p>'), type: 'html', messages: { htmlTitle: DE.htmlTitle } })
    expect(container.querySelector('iframe')!.title).toBe('[de] HTML document')
  })

  it('translates the RTF empty-document text', async () => {
    result = await renderDocument({ container, source: bytes('{\\rtf1\\ansi }'), type: 'rtf', messages: { rtfEmpty: DE.rtfEmpty } })
    expect(container.querySelector('.odv-rtf-empty')!.textContent).toBe('[de] This document has no readable text.')
  })

  it('translates EPUB section names and the unreadable-section text', async () => {
    const book = await makeEpub({ chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>first</p>' }, { path: 'OEBPS/c2.xhtml', xhtml: '<p>second</p>' }] })
    result = await renderDocument({ container, source: file(book, 'b.epub'), messages: { sectionLabel: DE.sectionLabel } })
    expect(result.pages!.map((p) => p.getAttribute('aria-label'))).toEqual(['[de] Section 1', '[de] Section 2'])
    result.destroy()

    const bomb = await withZeroEntry(book, 'OEBPS/c1.xhtml', 6_000_000)
    result = await renderDocument({ container, source: file(bomb, 'b.epub'), messages: { epubSectionUnreadable: DE.epubSectionUnreadable } })
    expect(result.pages![0]!.textContent).toBe('[de] This section is too large or could not be read.')
    expect(result.pages![1]!.textContent).toContain('second')
  })

  it('translates the EPUB unparsable and failed section texts', async () => {
    const book = await makeEpub({ chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>POISON</p>' }] })
    const parse = DOMParser.prototype.parseFromString
    vi.spyOn(DOMParser.prototype, 'parseFromString').mockImplementation(function (this: DOMParser, text: string, type: DOMParserSupportedType) {
      if (text.includes('POISON')) throw new Error('boom')
      return parse.call(this, text, type)
    })
    result = await renderDocument({ container, source: file(book, 'b.epub'), messages: { epubSectionUnparsable: DE.epubSectionUnparsable } })
    expect(result.pages![0]!.textContent).toBe('[de] This section could not be parsed.')
    result.destroy()

    vi.restoreAllMocks()
    const append = Node.prototype.appendChild
    let thrown = false // the failure text itself is appended through the same method
    vi.spyOn(Node.prototype, 'appendChild').mockImplementation(function <T extends Node>(this: Node, node: T): T {
      if ((this as Element).localName === 'section' && !thrown) {
        thrown = true
        throw new Error('boom')
      }
      return append.call(this, node) as T
    })
    result = await renderDocument({ container, source: file(book, 'b.epub'), messages: { epubSectionFailed: DE.epubSectionFailed } })
    expect(result.pages![0]!.textContent).toBe('[de] This section could not be displayed.')
  })

  it('translates TIFF page names, the image name, and the failure text of a page that cannot be shown', async () => {
    const tiff = makeTiff([{ width: 20, height: 20 }, { width: 20, height: 20, extra: [[259, 3, 1, 34712]] }])
    const warnings: string[] = []
    result = await renderDocument({
      container,
      source: file(tiff, 's.tif'),
      messages: { pageLabel: DE.pageLabel, tiffPageImage: DE.tiffPageImage, tiffUnsupportedCompression: DE.tiffUnsupportedCompression },
      tiff: { worker: false }, // no Worker in this project; the dom-worker project runs it through the worker too
      onWarning: (w) => warnings.push(w.message),
    })
    expect(result.pages!.map((p) => p.getAttribute('aria-label'))).toEqual(['[de] Page 1', '[de] Page 2'])
    const io = intersectionObservers.at(-1)!
    io.trigger(result.pages![0]!, true)
    io.trigger(result.pages![1]!, true)
    await vi.waitFor(() => expect(container.querySelector('.odv-tiff-error')).not.toBeNull())
    expect(result.pages![0]!.querySelector('canvas')!.getAttribute('aria-label')).toBe('[de] TIFF page 1')
    expect(container.querySelector('.odv-tiff-error')!.textContent).toBe('[de] Unsupported TIFF compression (34712).')
    // The developer-facing warning stays English.
    expect(warnings).toEqual(['Unsupported TIFF compression (34712).'])
  })

  it('translates the TIFF print output', async () => {
    vi.spyOn(UTIF as any, 'decodeImage')
    const tiff = makeTiff([{ width: 20, height: 20 }, { width: 20, height: 20, extra: [[259, 3, 1, 34712]] }])
    result = await renderDocument({
      container,
      source: file(tiff, 's.tif'),
      messages: { pageLabel: DE.pageLabel, tiffPrintFailed: DE.tiffPrintFailed },
    })
    await result.preparePrint!()
    const html = result.getPrintHtml!()
    expect(html).toContain('alt="[de] Page 1"')
    expect(html).toContain('<p>[de] Page 2 could not be decoded.</p>')
  })
})
