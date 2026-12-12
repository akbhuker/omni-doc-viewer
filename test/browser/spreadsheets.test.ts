/**
 * Spreadsheet variants (.ods, .fods, .xlsm, .xlsb, .xltx, .xltm) render through the
 * xlsx renderer with the real SheetJS build: write each one, then open it.
 */
import { describe, it, expect, afterEach } from 'vitest'
import * as XLSX from '@e965/xlsx'
import JSZip from 'jszip'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'

let result: RenderResult | undefined
let container: HTMLDivElement
afterEach(() => {
  result?.destroy()
  result = undefined
  container?.remove()
})

const write = (bookType: XLSX.BookType): Uint8Array => {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Name', 'Qty'], ['Widget', 7]]), 'Stock')
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType, compression: true }) as ArrayBuffer)
}

async function open(source: File | Uint8Array): Promise<void> {
  container = document.createElement('div')
  document.body.appendChild(container)
  result = await renderDocument({ container, source })
  expect(result.type).toBe('xlsx')
  expect(container.querySelector('[role="tab"]')?.textContent).toContain('Stock')
  const cells = [...container.querySelectorAll('td, th')].map((c) => c.textContent)
  expect(cells).toContain('Widget')
  expect(cells).toContain('7')
}

describe('spreadsheet variants', () => {
  const cases: Array<[file: string, bookType: XLSX.BookType]> = [
    ['stock.ods', 'ods'],
    ['stock.fods', 'fods'],
    ['stock.xlsm', 'xlsm'],
    ['stock.xlsb', 'xlsb'],
    ['stock.xltx', 'xlsx'], // templates share the xlsx / xlsm workbook XML
    ['stock.xltm', 'xlsm'],
  ]
  it.each(cases)('renders %s', async (file, bookType) => {
    await open(new File([write(bookType) as BlobPart], file))
  })

  it('opens an .ods from its bytes alone (LibreOffice layout: `mimetype` first, stored)', async () => {
    const src = await JSZip.loadAsync(write('ods'))
    const zip = new JSZip()
    zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet', { compression: 'STORE' })
    for (const [name, entry] of Object.entries(src.files)) {
      if (!entry.dir && name !== 'mimetype') zip.file(name, await entry.async('uint8array'))
    }
    await open(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }))
  })
})
