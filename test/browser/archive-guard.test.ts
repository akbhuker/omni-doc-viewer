import { describe, it, expect, afterEach } from 'vitest'
import JSZip from 'jszip'
import * as XLSX from '@e965/xlsx'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'
import { assertArchiveSafe, nativeIsStrict } from '../../src/core/zip-guard'
import { lieAboutSize, withZeroEntry } from '../helpers/zip-bomb'
import { craftZip, rawDeflate, stored } from '../helpers/zip-craft'
import docxUrl from '../fixtures/generated/headings.docx?url'
import pptxUrl from '../fixtures/generated/image.pptx?url'

let result: RenderResult | undefined
let container: HTMLDivElement
afterEach(() => {
  result?.destroy()
  result = undefined
  container?.remove()
})

const mount = () => {
  container = document.createElement('div')
  container.style.width = '800px'
  document.body.appendChild(container)
}
const thrown = (p: Promise<unknown>) => p.then(() => undefined, (e: Error & { code?: string; details?: Record<string, unknown> }) => e)

function workbook(): Uint8Array {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Name', 'Qty'], ['Widget', 7]]), 'Stock')
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)
}

describe('archive guard in Chrome', () => {
  it('has the native inflater, which the guard uses', () => {
    expect(() => new DecompressionStream('deflate-raw')).not.toThrow()
  })

  it('lets the ordinary sample files through to the real engines', async () => {
    mount()
    result = await renderDocument({ container, source: docxUrl })
    expect(result.type).toBe('docx')
    result.destroy()
    result = await renderDocument({ container, source: pptxUrl })
    expect(result.type).toBe('pptx')
    result.destroy()
    result = await renderDocument({ container, source: workbook() })
    expect(result.type).toBe('xlsx')
    expect(container.textContent).toContain('Stock')
  })

  it('refuses lying-header bombs for every format, quickly', { timeout: 120_000 }, async () => {
    mount()
    const samples: Array<[ext: string, bytes: Uint8Array, part: string]> = [
      ['docx', new Uint8Array(await (await fetch(docxUrl)).arrayBuffer()), 'word/media/bomb.bin'],
      ['pptx', new Uint8Array(await (await fetch(pptxUrl)).arrayBuffer()), 'ppt/media/bomb.bin'],
      ['xlsx', workbook(), 'xl/worksheets/bomb.xml'],
    ]
    for (const [ext, base, part] of samples) {
      const bomb = lieAboutSize(await withZeroEntry(base, part, 60_000_000), part, 1000)
      expect(bomb.length).toBeLessThan(2_000_000)
      const t0 = performance.now()
      const err = await thrown(renderDocument({ container, source: new File([bomb.slice()], `bomb.${ext}`) }))
      const ms = performance.now() - t0
      console.log(`${ext} bomb (${(bomb.length / 1e6).toFixed(2)} MB claiming 1 KB, really 60 MB) refused in ${ms.toFixed(0)} ms`)
      expect(err?.code, ext).toBe('ARCHIVE_TOO_LARGE')
      expect(ms, ext).toBeLessThan(1500)
    }
  })

  it('counts the real size of a large archive in well under a second', { timeout: 120_000 }, async () => {
    // A worksheet of ~40 MB made of repeated 1 MB blocks of varied cell data (about 7:1, like real exports).
    let x = 1
    const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) >> 8)
    const rows: string[] = []
    for (let r = 1; r <= 4000; r++) {
      rows.push(`<row r="${r}">${Array.from({ length: 12 }, (_, c) => `<c r="${String.fromCharCode(65 + c)}${r}"><v>${rnd() % (c % 3 ? 10 : 100)}</v></c>`).join('')}</row>`)
    }
    const block = new TextEncoder().encode(rows.join(''))
    const copies = 36
    const sheet = new Uint8Array(block.length * copies)
    for (let i = 0; i < copies; i++) sheet.set(block, i * block.length)
    const zip = new JSZip()
    zip.file('xl/worksheets/sheet1.xml', sheet, { compression: 'DEFLATE', compressionOptions: { level: 6 } })
    zip.file('[Content_Types].xml', '<Types/>')
    const bytes = await zip.generateAsync({ type: 'uint8array' })

    const t0 = performance.now()
    const native = await assertArchiveSafe(bytes, 'xlsx')
    const nativeMs = performance.now() - t0
    const t1 = performance.now()
    const js = await assertArchiveSafe(bytes, 'xlsx', undefined, { inflater: 'js' })
    const jsMs = performance.now() - t1
    console.log(`${(bytes.length / 1e6).toFixed(1)} MB -> ${(sheet.length / 1e6).toFixed(0)} MB: native guard ${nativeMs.toFixed(0)} ms, JS fallback ${jsMs.toFixed(0)} ms`)
    expect(native?.inflated).toBe(sheet.length + '<Types/>'.length)
    expect(js).toEqual(native)
    expect(nativeMs).toBeLessThan(1500)
  })

  it('refuses archives whose headers disagree, with whichever inflater the browser allows', { timeout: 60_000 }, async () => {
    console.log(`Chrome's DecompressionStream is strict about stream ends: ${await nativeIsStrict()}`)
    const bomb = await rawDeflate(60_000_000)
    const code = async (bytes: Uint8Array, format: 'docx' | 'xlsx') => (await thrown(assertArchiveSafe(bytes, format)))?.code
    // central: stored; local: deflate (SheetJS reads the local header)
    expect(await code(craftZip([stored('a', 'x'), { name: 'b.xml', data: bomb, size: bomb.length, method: 0, local: { method: 8, usize: 60_000_000 } }]), 'xlsx')).toBe('ARCHIVE_INVALID')
    // central size cut short of the real stream (SheetJS inflates to the end of the stream)
    expect(await code(craftZip([{ name: 'b.xml', data: bomb, size: 1000, csize: 1000, local: { csize: 1000 } }]), 'xlsx')).toBe('ARCHIVE_INVALID')
    // bytes after the end of an entry's deflate stream
    const small = await rawDeflate(new Uint8Array(5000).fill(97))
    const padded = new Uint8Array(small.length + 4)
    padded.set(small)
    expect(await code(craftZip([{ name: 'b.xml', data: padded, size: 5000 }]), 'docx')).toBe('ARCHIVE_INVALID')
    expect(await code(craftZip([{ name: 'b.xml', data: small, size: 5000 }]), 'docx')).toBeUndefined()
    // end record far from the end of the file, and data in front of the archive
    // Anything after the end record is refused outright, so engines and guard can't pick different records.
    expect(await code(craftZip([{ name: 'b.xml', data: bomb, size: 1000 }], { trailing: new Uint8Array(70_000) }), 'docx')).toBe('ARCHIVE_INVALID')
    expect(await code(craftZip([stored('a', 'x')], { prefix: new Uint8Array(10) }), 'docx')).toBe('ARCHIVE_INVALID')
  })

  it('does not scan non-zip input', async () => {
    const csv = new Uint8Array(100_000_000).fill(0x2c)
    const t0 = performance.now()
    expect(await assertArchiveSafe(csv, 'xlsx')).toBeUndefined()
    expect(performance.now() - t0).toBeLessThan(50)
  })
})
