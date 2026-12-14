import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { EPUB_LIMITS } from '../../src/core/renderers/epub'
import type { RenderResult } from '../../src/core/types'
import { makeEpub } from '../helpers/epub-fixtures'
import { lieAboutSize, withZeroEntry } from '../helpers/zip-bomb'

let container: HTMLDivElement
let result: RenderResult | undefined
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
})

const open = (bytes: Uint8Array, warnings: string[] = []) =>
  renderDocument({ container, source: new File([bytes.slice()], 'book.epub'), onWarning: (w) => warnings.push(w.code) })
const code = (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e as { code?: string }).code ?? String(e))
const buffers = () => process.memoryUsage().arrayBuffers

const BOMB = 150_000_000
const SMALL_BOMB = 30_000_000
const base = () => makeEpub({ chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>first</p>' }, { path: 'OEBPS/c2.xhtml', xhtml: '<p>second</p>' }] })

describe('epub decompression bombs', () => {
  it('stops inflating a chapter whose header lies about its size, in bounded memory and time', { timeout: 60_000 }, async () => {
    const honest = await withZeroEntry(await base(), 'OEBPS/c1.xhtml', BOMB)
    expect(honest.length).toBeLessThan(2_000_000) // really is a bomb
    const bytes = lieAboutSize(honest, 'OEBPS/c1.xhtml', 1000)
    const before = buffers()
    const t0 = performance.now()
    result = await open(bytes)
    const elapsed = performance.now() - t0
    expect(elapsed).toBeLessThan(2500)
    expect(buffers() - before).toBeLessThan(BOMB / 2)
    // The poisoned chapter is a placeholder; the rest of the book is fine.
    expect(result.pages).toHaveLength(2)
    expect(result.pages![0]!.textContent).toMatch(/too large|could not be read/i)
    expect(result.pages![1]!.textContent).toContain('second')
  })

  it('refuses an honest oversized entry from the header alone', { timeout: 60_000 }, async () => {
    const bytes = await withZeroEntry(await base(), 'OEBPS/c1.xhtml', BOMB)
    const t0 = performance.now()
    result = await open(bytes)
    expect(performance.now() - t0).toBeLessThan(2500)
    expect(result.pages![0]!.textContent).toMatch(/too large|could not be read/i)
  })

  it('stops at the size limit even when the data is not suspiciously compressible', async () => {
    const noise = new Uint8Array(40_000_000)
    let x = 12345
    for (let i = 0; i < noise.length; i++) {
      x = (x * 1103515245 + 12345) & 0x7fffffff
      noise[i] = 32 + ((x >> 16) % 90)
    }
    const honest = await withZeroEntry(await base(), 'OEBPS/c1.xhtml', 0, noise)
    const bytes = lieAboutSize(honest, 'OEBPS/c1.xhtml', 1000)
    const before = buffers()
    result = await open(bytes)
    expect(buffers() - before).toBeLessThan(80_000_000)
    expect(result.pages![0]!.textContent).toMatch(/too large|could not be read/i)
    expect(result.pages![1]!.textContent).toContain('second')
  }, 60_000)

  it('refuses absurd compression ratios even under the size limit', async () => {
    const bytes = await withZeroEntry(await base(), 'OEBPS/c1.xhtml', 6_000_000) // 6 MB < 8 MB cap, ratio ~230:1
    result = await open(bytes)
    expect(result.pages![0]!.textContent).toMatch(/too large|could not be read/i)
  })

  it('applies to container.xml, the package file and encryption.xml', { timeout: 60_000 }, async () => {
    for (const path of ['META-INF/container.xml', 'OEBPS/content.opf', 'META-INF/encryption.xml']) {
      const src = await makeEpub({ chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>x</p>' }], encryptionXml: '<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"/>' })
      const lying = lieAboutSize(await withZeroEntry(src, path, SMALL_BOMB), path, 10)
      const t0 = performance.now()
      expect(await code(open(lying)), path).toBe('EPUB_INVALID')
      expect(performance.now() - t0).toBeLessThan(2500)
    }
  })

  it('caps the total inflated bytes across the whole book', async () => {
    const saved = EPUB_LIMITS.totalBytes
    EPUB_LIMITS.totalBytes = 20_000
    try {
      const chapters = Array.from({ length: 6 }, (_, i) => ({ path: `OEBPS/c${i}.xhtml`, xhtml: `<p>${'word '.repeat(1000)}${i}</p>` }))
      const warnings: string[] = []
      result = await open(await makeEpub({ chapters }), warnings)
      const readable = result.pages!.filter((p) => p.textContent!.includes('word'))
      expect(readable.length).toBeGreaterThan(0)
      expect(readable.length).toBeLessThan(6)
      expect(warnings).toContain('epub/size-limit')
    } finally {
      EPUB_LIMITS.totalBytes = saved
    }
  })

  it('honours RenderOptions.limits for the book-wide budget and ratio', async () => {
    const chapters = Array.from({ length: 6 }, (_, i) => ({ path: `OEBPS/c${i}.xhtml`, xhtml: `<p>${'word '.repeat(1000)}${i}</p>` }))
    const warnings: string[] = []
    result = await renderDocument({
      container,
      source: new File([(await makeEpub({ chapters })).slice()], 'book.epub'),
      limits: { maxUncompressedBytes: 20_000 },
      onWarning: (w) => warnings.push(w.code),
    })
    expect(result.pages!.filter((p) => p.textContent!.includes('word')).length).toBeLessThan(6)
    expect(warnings).toContain('epub/size-limit')
    result.destroy()
    const bytes = await withZeroEntry(await base(), 'OEBPS/c1.xhtml', 3_000_000) // 3 MB at ~1000:1
    result = await renderDocument({ container, source: new File([bytes.slice()], 'book.epub') })
    expect(result.pages![0]!.textContent).toMatch(/too large|could not be read/i) // ratio ~1000 > default 150
    result.destroy()
    result = await renderDocument({ container, source: new File([bytes.slice()], 'book.epub'), limits: { maxCompressionRatio: 5_000_000 } })
    expect(result.pages![0]!.textContent).not.toMatch(/too large|could not be read/i) // the caller allowed it
    expect(result.pages![1]!.textContent).toContain('second')
  })

  it('still reads ordinary books', async () => {
    result = await open(await base())
    expect(result.pages![0]!.textContent).toContain('first')
  })
})
