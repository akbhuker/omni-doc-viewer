import { describe, expect, it } from 'vitest'
import * as XLSX from '@e965/xlsx'
import JSZip from 'jszip'
import { renderDocument } from '../../src/core'
import { assertOdsSize, countRepeatedOdsCells } from '../../src/core/renderers/xlsx/ods'

const cell = (attrs: string) => `<table:table-cell ${attrs} office:value-type="string"><text:p>x</text:p></table:table-cell>`
const doc = (rows: string, body: string, pre = '') =>
  `<?xml version="1.0"?>${pre}<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:mimetype="application/vnd.oasis.opendocument.spreadsheet"><office:body><office:spreadsheet><table:table table:name="A"><table:table-row ${rows}>${body}</table:table-row></table:table></office:spreadsheet></office:body></office:document>`
const bomb = doc('table:number-rows-repeated="1048576"', cell('table:number-columns-repeated="1000"'))
const enc = (s: string) => new TextEncoder().encode(s)
const tooLarge = expect.objectContaining({ name: 'RenderError', code: 'XLSX_TOO_LARGE' })
const thrown = (bytes: Uint8Array) => {
  try {
    assertOdsSize(XLSX, bytes)
  } catch (e) {
    return e
  }
  return undefined
}

describe('OpenDocument repeat counts', () => {
  it('multiplies row and column repeats, ignoring empty cells', () => {
    // 10 rows x (3 + 1) cells = 40 created, from 2 cells in the file: 38 extra.
    expect(countRepeatedOdsCells(doc('table:number-rows-repeated="10"', cell('table:number-columns-repeated="3"') + cell('')))).toBe(38)
    expect(countRepeatedOdsCells(doc('', '<table:table-cell table:number-columns-repeated="9" />'))).toBe(0)
    expect(countRepeatedOdsCells(doc('table:number-rows-repeated="1048576"', '<table:table-cell table:number-columns-repeated="16384"/>'))).toBe(0)
  })

  it('refuses a tiny file that expands to a billion cells, flat or zipped', async () => {
    expect(thrown(enc(bomb))).toEqual(tooLarge)
    for (const compression of ['STORE', 'DEFLATE'] as const) {
      const zip = new JSZip().file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet').file('content.xml', bomb)
      expect(thrown(await zip.generateAsync({ type: 'uint8array', compression }))).toEqual(tooLarge)
    }
  })

  it('is not fooled by padding, odd numbers or quotes', async () => {
    expect(thrown(enc(doc('table:number-rows-repeated="1048576"', cell('table:number-columns-repeated="1000"'), `<!--${'-x'.repeat(9000)}-->`)))).toEqual(tooLarge)
    expect(thrown(enc(doc('table:number-rows-repeated="0x100000"', cell('table:number-columns-repeated="1000"'))))).toEqual(tooLarge)
    expect(thrown(enc(doc('a=">" table:number-rows-repeated="1048576"', cell('table:number-columns-repeated="1000"'))))).toEqual(tooLarge)
    expect(thrown(await new JSZip().file('CONTENT.XML', bomb).generateAsync({ type: 'uint8array' }))).toEqual(tooLarge)
  })

  it('surfaces the error from renderDocument', async () => {
    const container = document.createElement('div')
    await expect(renderDocument({ container, source: new File([enc(bomb)], 'a.fods') })).rejects.toEqual(tooLarge)
  })

  it('accepts ordinary workbooks', () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a', 1], ['b', 2]]), 'S')
    for (const bookType of ['ods', 'fods', 'xlsx', 'xls', 'csv'] as const) {
      const out = XLSX.write(wb, { type: 'array', bookType })
      expect(thrown(new Uint8Array(out))).toBeUndefined()
    }
  })
})

describe('OpenDocument size limit with real data', () => {
  it('does not count cells written out in full, however many', () => {
    const many = Array.from({ length: 3000 }, () => cell('')).join('')
    expect(countRepeatedOdsCells(doc('table:number-rows-repeated="1"', many))).toBe(0)
  })
})

describe('OpenDocument size limit matches what SheetJS parses', () => {
  const tooMany = (rowTag: string, cellTag: string, rowAttr = 'table:number-rows-repeated', colAttr = 'table:number-columns-repeated') =>
    `<office:document><table:table table:name="A"><${rowTag} ${rowAttr}="1048576"><${cellTag} ${colAttr}="1000" office:value-type="string"><text:p>x</text:p></${cellTag}></${rowTag}></table:table></office:document>`

  it.each([
    ['canonical names', tooMany('table:table-row', 'table:table-cell')],
    ['a _suffix on element names', tooMany('table:table-row_x', 'table:table-cell_y')],
    ['the UOF aliases', tooMany('table:行', 'table:数据')],
    ['upper-case attribute names', tooMany('table:table-row', 'table:table-cell', 'table:NUMBER-ROWS-REPEATED', 'table:Number-Columns-Repeated')],
    ['unprefixed attributes with a _suffix', tooMany('table:table-row', 'table:table-cell', 'number-rows-repeated_a', 'number-columns-repeated_b')],
  ])('counts repeats written with %s', (_label, xml) => {
    expect(countRepeatedOdsCells(xml)).toBeGreaterThan(1e9)
  })

  it('reads repeat counts like the parser (hex rows, trailing junk on columns)', () => {
    expect(countRepeatedOdsCells(tooMany('table:table-row', 'table:table-cell').replace('"1048576"', '"0x100000"'))).toBeGreaterThan(1e9)
    expect(countRepeatedOdsCells(tooMany('table:table-row', 'table:table-cell').replace('"1000"', '"1000abc"'))).toBeGreaterThan(1e9)
  })

  it('stays fast on hostile markup', () => {
    const hostile = [
      '<table:table-row '.repeat(200_000),
      '<a x="' + '<b'.repeat(200_000),
      '<table:table-cell a="x" '.repeat(100_000),
    ]
    for (const xml of hostile) {
      const t = performance.now()
      countRepeatedOdsCells(xml)
      expect(performance.now() - t).toBeLessThan(1000)
    }
  })
})

describe('OpenDocument duplicate repeat attributes', () => {
  const row = (attrs: string) =>
    `<table:table-row ${attrs}><table:table-cell table:number-columns-repeated="1000" office:value-type="string"><text:p>x</text:p></table:table-cell></table:table-row>`
  it('keeps the first value when an ext-namespaced copy follows, like the parser', () => {
    expect(countRepeatedOdsCells(row('table:number-rows-repeated="1048576" loext:number-rows-repeated="1"'))).toBeGreaterThan(1e9)
  })
  it('lets a later plain copy override an earlier one, like the parser', () => {
    expect(countRepeatedOdsCells(row('table:number-rows-repeated="1" table:number-rows-repeated="1048576"'))).toBeGreaterThan(1e9)
  })
})

describe('OpenDocument size limit sees the text the parser sees', () => {
  const cellRow = (rowAttrs: string) =>
    `<office:document><table:table table:name="A"><table:table-row ${rowAttrs}><table:table-cell table:number-columns-repeated="1000" office:value-type="string"><text:p>x</text:p></table:table-cell></table:table-row></table:table></office:document>`

  it('removes comments first, so a comment inside a tag cannot hide it', () => {
    const xml = cellRow('<!-- hide -->table:number-rows-repeated="1048576"')
    expect(countRepeatedOdsCells(xml)).toBeGreaterThan(1e9)
  })

  it('treats self-closing cells as free whatever their attributes (the parser never copies them)', () => {
    const xml = `<table:table-row table:number-rows-repeated="1048576"><table:table-cell table:number-columns-repeated="16384" table:数据类型="string" office:value-type="string" office:value="1"/></table:table-row>`
    expect(countRepeatedOdsCells(xml)).toBe(0)
  })
})
