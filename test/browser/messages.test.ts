/**
 * Translated renderer messages in real pdf.js / TIFF / EPUB renders (the DOM tests cover the other formats).
 */
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'
import { makeEpub } from '../helpers/epub-fixtures'
import { makeTiff } from '../helpers/tiff-fixtures'
import { DE } from '../helpers/messages'
import sampleUrl from '../../demo/public/samples/sample.pdf?url'

let result: RenderResult | undefined
let scroller: HTMLDivElement
let host: HTMLDivElement

beforeEach(() => {
  scroller = document.createElement('div')
  scroller.style.cssText = 'width:600px;height:500px;overflow-y:auto'
  host = document.createElement('div')
  scroller.appendChild(host)
  document.body.appendChild(scroller)
})
afterEach(() => {
  result?.destroy()
  result = undefined
  scroller.remove()
})

async function until(cond: () => boolean, timeout = 60_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('Timed out')
    await new Promise((r) => setTimeout(r, 30))
  }
}

describe('renderer messages in a real browser', () => {
  it('translates the pdf page names', async () => {
    result = await renderDocument({ container: host, source: sampleUrl, messages: { pageLabel: DE.pageLabel }, pdf: { scale: 1 } })
    const labels = result.pages!.map((p) => p.getAttribute('aria-label'))
    expect(labels.length).toBeGreaterThan(0)
    labels.forEach((l, i) => expect(l).toBe(`[de] Page ${i + 1}`))
  })

  it('keeps the English pdf page names by default', async () => {
    result = await renderDocument({ container: host, source: sampleUrl, pdf: { scale: 1 } })
    expect(result.pages![0]!.getAttribute('aria-label')).toBe('Page 1')
  })

  it('translates tiff page names, the decoded image name and the failure text', async () => {
    const tiff = makeTiff([{ width: 32, height: 24 }, { width: 32, height: 24, extra: [[284, 3, 1, 2]] }])
    result = await renderDocument({
      container: host,
      source: new File([tiff.slice()], 'scan.tiff'),
      messages: { pageLabel: DE.pageLabel, tiffPageImage: DE.tiffPageImage, tiffPlanar: DE.tiffPlanar },
    })
    expect(result.pages!.map((p) => p.getAttribute('aria-label'))).toEqual(['[de] Page 1', '[de] Page 2'])
    await until(() => host.querySelector('canvas') !== null && host.querySelector('.odv-tiff-error') !== null)
    expect(host.querySelector('canvas')!.getAttribute('aria-label')).toBe('[de] TIFF page 1')
    expect(host.querySelector('.odv-tiff-error')!.textContent).toBe('[de] Planar (separate-plane) TIFF is not supported.')
  })

  it('translates epub section names', async () => {
    const book = await makeEpub({ chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>one</p>' }, { path: 'OEBPS/c2.xhtml', xhtml: '<p>two</p>' }] })
    result = await renderDocument({ container: host, source: new File([book.slice()], 'b.epub'), messages: { sectionLabel: DE.sectionLabel } })
    expect(result.pages!.map((p) => p.getAttribute('aria-label'))).toEqual(['[de] Section 1', '[de] Section 2'])
  })
})
