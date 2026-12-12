import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import * as XLSX from '@e965/xlsx'
import JSZip from 'jszip'
import { renderDocument } from '../../src/core/render'

const sample = new Uint8Array(readFileSync('demo/public/samples/sample.xlsx'))

describe('xlsx renderer (SheetJS via @e965/xlsx)', () => {
  it('renders every sheet as a tab and the first sheet as a table', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    const result = await renderDocument({ container, source: sample, type: 'xlsx' })

    const tabs = container.querySelectorAll('[role="tab"]')
    expect(result.meta.pageCount).toBe(tabs.length)
    expect(tabs.length).toBeGreaterThan(0)
    expect(container.querySelector('table')).not.toBeNull()
    expect(container.querySelectorAll('td, th').length).toBeGreaterThan(0)
    result.destroy()
    expect(container.childElementCount).toBe(0)
  })
})

describe('spreadsheet variants render with the xlsx renderer', () => {
  /** Write a one-sheet workbook as `bookType`, as real bytes. */
  const write = (bookType: XLSX.BookType): Uint8Array => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Name', 'Qty'], ['Widget', 7]]), 'Stock')
    return new Uint8Array(XLSX.write(wb, { type: 'array', bookType, compression: true }) as ArrayBuffer)
  }

  const cases: Array<[file: string, bytes: () => Uint8Array]> = [
    ['stock.ods', () => write('ods')],
    ['stock.fods', () => write('fods')],
    ['stock.xlsm', () => write('xlsm')],
    ['stock.xlsb', () => write('xlsb')],
    // Templates share the workbook XML of xlsx / xlsm.
    ['stock.xltx', () => write('xlsx')],
    ['stock.xltm', () => write('xlsm')],
  ]

  it.each(cases)('%s', async (file, bytes) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const result = await renderDocument({ container, source: new File([bytes() as BlobPart], file) })
    expect(result.type).toBe('xlsx')
    expect(container.querySelector('[role="tab"]')?.textContent).toContain('Stock')
    const cells = [...container.querySelectorAll('td, th')].map((c) => c.textContent)
    expect(cells).toContain('Widget')
    expect(cells).toContain('7')
    result.destroy()
  })

  it('opens an .ods with no filename, by its bytes alone', async () => {
    // Lay the archive out like LibreOffice does: the `mimetype` entry first and stored.
    const src = await JSZip.loadAsync(write('ods'))
    const zip = new JSZip()
    zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet', { compression: 'STORE' })
    for (const [name, entry] of Object.entries(src.files)) {
      if (!entry.dir && name !== 'mimetype') zip.file(name, await entry.async('uint8array'))
    }
    const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const result = await renderDocument({ container, source: bytes })
    expect(result.type).toBe('xlsx')
    expect([...container.querySelectorAll('td, th')].map((c) => c.textContent)).toContain('Widget')
    result.destroy()
  })
})
