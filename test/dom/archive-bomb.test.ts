import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import JSZip from 'jszip'
import { renderDocument } from '../../src/core/render'
import type { RenderResult } from '../../src/core/types'
import { makeWorkbook } from '../helpers/xlsx-fixtures'
import { lieAboutSize, withZeroEntry } from '../helpers/zip-bomb'
import { craftZip, rawDeflate, stored } from '../helpers/zip-craft'

// The engines must never see a refused archive: record every call.
const renderAsync = vi.fn(async (_data: unknown, container: HTMLElement) => {
  const section = document.createElement('section')
  section.textContent = 'page 1'
  container.appendChild(section)
})
const pptxInit = vi.fn()
vi.mock('docx-preview', () => ({ renderAsync }))
vi.mock('pptx-preview', () => ({ init: pptxInit }))

let container: HTMLDivElement
let result: RenderResult | undefined
beforeEach(() => {
  renderAsync.mockClear()
  pptxInit.mockClear()
  container = document.createElement('div')
  document.body.appendChild(container)
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
})

const buffers = () => process.memoryUsage().arrayBuffers
const BOMB = 60_000_000

async function docx(): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
  zip.file('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>')
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
async function pptx(): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
  zip.file('ppt/presentation.xml', '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>')
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
const xlsx = async (): Promise<Uint8Array> => makeWorkbook([{ name: 'Sheet1', rows: [['a', 'b'], [1, 2]] }])

const cases = [
  { ext: 'docx', make: docx, part: 'word/media/bomb.bin' },
  { ext: 'pptx', make: pptx, part: 'ppt/media/bomb.bin' },
  { ext: 'xlsx', make: xlsx, part: 'xl/worksheets/bomb.xml' },
] as const

const open = (bytes: Uint8Array, ext: string, extra: Record<string, unknown> = {}) =>
  renderDocument({ container, source: new File([bytes.slice()], `file.${ext}`), ...extra })
const thrown = (p: Promise<unknown>) => p.then(() => undefined, (e: Error & { code?: string; format?: string; details?: Record<string, unknown> }) => e)

for (const { ext, make, part } of cases) {
  describe(`${ext}: zip bombs`, () => {
    it('refuses a bomb whose headers lie about its size, fast and in bounded memory', { timeout: 60_000 }, async () => {
      const honest = await withZeroEntry(await make(), part, BOMB)
      expect(honest.length).toBeLessThan(2_000_000) // really a bomb
      const bytes = lieAboutSize(honest, part, 1000)
      const before = buffers()
      const t0 = performance.now()
      const err = await thrown(open(bytes, ext))
      const elapsed = performance.now() - t0
      expect(err?.code).toBe('ARCHIVE_TOO_LARGE')
      expect(err?.format).toBe(ext)
      expect(err?.message).toMatch(new RegExp(`This ${ext.toUpperCase()} file`))
      expect(err?.details).toMatchObject({ limit: 200, reason: 'ratio', entry: part })
      expect(elapsed).toBeLessThan(2500)
      expect(buffers() - before).toBeLessThan(BOMB / 2)
      expect(renderAsync).not.toHaveBeenCalled()
      expect(pptxInit).not.toHaveBeenCalled()
    })

    it('refuses an honest oversized archive from its headers alone', { timeout: 60_000 }, async () => {
      const bytes = await withZeroEntry(await make(), part, BOMB)
      const t0 = performance.now()
      const err = await thrown(open(bytes, ext, { limits: { maxUncompressedBytes: 50_000_000 } }))
      expect(err?.code).toBe('ARCHIVE_TOO_LARGE')
      expect(err?.details).toMatchObject({ limit: 50_000_000 })
      expect(performance.now() - t0).toBeLessThan(2500)
    })

    it('honours limits.maxUncompressedBytes for the real inflated size', { timeout: 60_000 }, async () => {
      const noise = new Uint8Array(3_000_000)
      let x = 7
      for (let i = 0; i < noise.length; i++) {
        x = (x * 1103515245 + 12345) & 0x7fffffff
        noise[i] = 32 + ((x >> 16) % 90)
      }
      const honest = await withZeroEntry(await make(), part, 0, noise)
      const bytes = lieAboutSize(honest, part, 100)
      const err = await thrown(open(bytes, ext, { limits: { maxUncompressedBytes: 1_000_000 } }))
      expect(err?.code).toBe('ARCHIVE_TOO_LARGE')
      expect((err?.details as { inflated: number }).inflated).toBeGreaterThan(1_000_000)
      expect((err?.details as { inflated: number }).inflated).toBeLessThan(3_000_000)
    })

    it('lets a small ordinary archive through to the engine', async () => {
      const ok = await thrown(open(await make(), ext))
      // The tiny fixtures aren't real documents; whatever the engine says, it is not ours.
      expect(ok?.code).not.toBe('ARCHIVE_TOO_LARGE')
      expect(ok?.code).not.toBe('ARCHIVE_INVALID')
    })
  })
}

describe('ordinary files still render', () => {
  it('docx reaches the engine', async () => {
    result = await open(await docx(), 'docx')
    expect(renderAsync).toHaveBeenCalledTimes(1)
    expect(result.meta.pageCount).toBe(1)
  })

  it('xlsx renders its sheet', async () => {
    result = await open(await xlsx(), 'xlsx')
    expect(result.type).toBe('xlsx')
    expect(container.textContent).toContain('Sheet1')
  })

  it('non-zip spreadsheets (CSV text in a .xlsx name, OLE .xls) are not scanned or refused', async () => {
    const err = await thrown(open(new TextEncoder().encode('a,b\n1,2\n'), 'xlsx'))
    expect(err?.code).not.toBe('ARCHIVE_INVALID')
    expect(err?.code).not.toBe('ARCHIVE_TOO_LARGE')
  })
})

// Archives whose headers disagree: SheetJS takes the method and sizes from the local header and inflates to the end
// of the stream, JSZip trusts the central directory and finds the end record anywhere. Each is refused before
// any engine is started (see test/unit/zip-differential.test.ts for what the engines read from them).
describe('archives that headers read differently are refused before the engine runs', () => {
  const descriptor = (csize: number, usize: number): Uint8Array => {
    const d = new Uint8Array(16)
    const dv = new DataView(d.buffer)
    dv.setUint32(0, 0x08074b50, true)
    dv.setUint32(8, csize, true)
    dv.setUint32(12, usize, true)
    return d
  }
  const withDescriptor = (data: Uint8Array, csize: number, usize: number): Uint8Array => {
    const o = new Uint8Array(data.length + 16)
    o.set(data)
    o.set(descriptor(csize, usize), data.length)
    return o
  }
  const run = async (ext: string, bytes: Uint8Array) => {
    const before = buffers()
    const t0 = performance.now()
    const err = await thrown(open(bytes, ext))
    expect(performance.now() - t0).toBeLessThan(2500)
    expect(buffers() - before).toBeLessThan(BOMB / 2)
    expect(renderAsync).not.toHaveBeenCalled()
    expect(pptxInit).not.toHaveBeenCalled()
    return err
  }

  for (const ext of ['docx', 'pptx', 'xlsx']) {
    it(`${ext}: central says stored, local says deflate`, { timeout: 60_000 }, async () => {
      const bomb = await rawDeflate(BOMB)
      const bytes = craftZip([
        stored('a.txt', 'hi'),
        { name: 'bomb.xml', data: withDescriptor(bomb, bomb.length, bomb.length), size: bomb.length, csize: bomb.length, method: 0, flags: 8, local: { method: 8, usize: BOMB } },
      ])
      expect(await run(ext, bytes)).toMatchObject({ code: 'ARCHIVE_INVALID' })
    })

    it(`${ext}: central size shorter than the real stream`, { timeout: 60_000 }, async () => {
      const bomb = await rawDeflate(BOMB)
      const bytes = craftZip([{ name: 'bomb.xml', data: withDescriptor(bomb, 1000, 1000), size: 1000, csize: 1000, flags: 8, local: { usize: BOMB } }])
      expect(await run(ext, bytes)).toMatchObject({ code: 'ARCHIVE_INVALID' })
    })

    it(`${ext}: data after the end record`, { timeout: 60_000 }, async () => {
      const bomb = await rawDeflate(BOMB)
      const bytes = craftZip([{ name: 'bomb.xml', data: bomb, size: 1000 }], { trailing: new Uint8Array(70_000).fill(0x20) })
      expect(await run(ext, bytes)).toMatchObject({ code: 'ARCHIVE_INVALID' })
    })
  }

  for (const ext of ['docx', 'pptx']) {
    it(`${ext}: data in front of the archive`, { timeout: 60_000 }, async () => {
      const bomb = await rawDeflate(BOMB)
      const bytes = craftZip([{ name: 'bomb.xml', data: bomb, size: 1000 }], { prefix: new Uint8Array(100).fill(0x41) })
      expect(await run(ext, bytes)).toMatchObject({ code: 'ARCHIVE_INVALID' })
    })
  }
})
