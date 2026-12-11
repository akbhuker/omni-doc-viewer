import { decodeText } from '../../encoding'
import { RenderError } from '../../types'

/**
 * Most extra cells an OpenDocument file may create through repeat attributes
 * (SheetJS needs roughly 2 s and 150 MB per million cells).
 */
export const MAX_ODS_REPEATED_CELLS = 2_000_000

const isZip = (b: Uint8Array): boolean => b[0] === 0x50 && b[1] === 0x4b
const isOleFile = (b: Uint8Array): boolean => b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0

/** Zip entry names are stored uncompressed, so a byte scan tells whether a part exists. */
function mentionsContentXml(bytes: Uint8Array): boolean {
  const name = 'content.xml'
  for (let i = 0; i <= bytes.length - name.length; i++) {
    if ((bytes[i]! | 0x20) !== 0x63) continue // c / C
    let j = 1
    while (j < name.length && String.fromCharCode(bytes[i + j]!).toLowerCase() === name[j]) j++
    if (j === name.length) return true
  }
  return false
}

// Tag scanning mirrors SheetJS's ODS parser (xlsx.mjs `xlmlregex`, `parsexmltag`,
// `parse_content_xml`) so the guard sees exactly the tags the parser acts on:
// same tag pattern, element names cut at `_`, the UOF aliases `行` / `数据`,
// attribute names without their namespace prefix, case-insensitive.
const TAG = /<([/]?)([^\s?><!/:"]*:|)([^\s?<>:/"]+)(?:\s+[^<>=?"'\s]+="[^"]*?")*\s*[/]?>/gm
const ATTR = /\s([^"\s?>/]+)\s*=\s*((?:")([^"]*)(?:")|(?:')([^']*)(?:')|([^'">\s]+))/g
const ROW_TAGS = new Set(['table-row', '行'])
const CELL_TAGS = new Set(['table-cell', '数据'])

/**
 * A tag's attributes keyed the way SheetJS's `parsexmltag` keys them: local
 * name (namespace prefix dropped; an unprefixed name is cut at `_`), plus a
 * lower-case copy. Later attributes win, except a repeat from a prefix ending
 * in `ext` (e.g. `loext:`) never overrides an earlier one.
 */
function attributes(tag: string): Map<string, string> {
  const z = new Map<string, string>()
  for (const m of tag.matchAll(ATTR)) {
    const cc = m[0].slice(1)
    let c = cc.indexOf('=')
    if (c < 0) continue
    let q = cc.slice(0, c).trim()
    while (cc.charCodeAt(c + 1) === 32) c++
    const quote = cc.charCodeAt(c + 1) === 34 || cc.charCodeAt(c + 1) === 39 ? 1 : 0
    const v = cc.slice(c + 1 + quote, cc.length - quote)
    const colon = q.indexOf(':')
    let k: string
    if (colon < 0) {
      if (q.indexOf('_') > 0) q = q.slice(0, q.indexOf('_'))
      k = q
    } else {
      k = (colon === 5 && q.slice(0, 5) === 'xmlns' ? 'xmlns' : '') + q.slice(colon + 1)
      if (z.has(k) && q.slice(colon - 3, colon) === 'ext') continue
    }
    z.set(k, v)
    z.set(k.toLowerCase(), v)
  }
  return z
}

/** SheetJS `str_remove_ng(str, '<!--', '-->')`: drops comments (and, like it, everything after an unclosed one). */
function removeComments(str: string): string {
  const out: string[] = []
  let last = 0
  let si = str.indexOf('<!--')
  if (si === -1) return str
  while (si > -1) {
    out.push(str.slice(last, si))
    const ei = str.indexOf('-->', si + 4)
    if (ei === -1) break
    if ((si = str.indexOf('<!--', (last = ei + 3))) === -1) out.push(str.slice(last))
  }
  return out.join('')
}

/** SheetJS `remove_doctype`. */
function removeDoctype(str: string): string {
  const si = str.slice(0, 1024).indexOf('<!DOCTYPE')
  if (si === -1) return str
  const m = str.match(/<[\w]/)
  return m ? str.slice(0, si) + str.slice(m.index) : str
}

/**
 * How many cells the parser would create for OpenDocument XML beyond the ones
 * written out in the file (a cell repeated 1000 times adds 999). Only the
 * amplification is counted: a big file with real data costs no more than the
 * same data as .xlsx. Self-closing cells are never copied by the parser,
 * however often they repeat, so they're free. Comments and the DOCTYPE are
 * removed first, exactly as the parser does. Repeat counts are read like
 * SheetJS reads them (`+value` for rows, `parseInt` for columns).
 */
export function countRepeatedOdsCells(xml: string, limit = Infinity): number {
  // The parser scans the text after these two steps, so the guard does too.
  xml = removeDoctype(removeComments(xml))
  TAG.lastIndex = 0
  let rows = 1
  let total = 0
  for (let m = TAG.exec(xml); m && total <= limit; m = TAG.exec(xml)) {
    if (m[1] === '/') continue
    const name = m[3]!.replace(/_[\s\S]*$/, '')
    const tag = m[0]
    if (!ROW_TAGS.has(name) && !CELL_TAGS.has(name)) continue
    const z = attributes(tag)
    if (ROW_TAGS.has(name)) {
      rows = Math.max(1, +(z.get('number-rows-repeated') ?? '') || 1)
    } else if (CELL_TAGS.has(name)) {
      // A self-closing cell is never copied: the parser writes at most one cell and skips ahead.
      if (tag.charAt(tag.length - 2) === '/') continue
      const cols = Math.max(1, parseInt(z.get('number-columns-repeated') ?? '1', 10) || 1)
      total += rows * cols - 1
    }
  }
  return total
}

/**
 * OpenDocument files can repeat one cell across millions of rows and columns,
 * and SheetJS materializes every copy (ignoring `sheetRows`): a 600-byte file
 * can hang the tab. Refuse those before parsing. The zip is opened with
 * SheetJS's own reader so that both see the same content.
 *
 * @throws {RenderError} `XLSX_TOO_LARGE`
 */
export function assertOdsSize(XLSX: any, bytes: Uint8Array, limit = MAX_ODS_REPEATED_CELLS): void {
  const documents: string[] = []
  if (isZip(bytes)) {
    if (!mentionsContentXml(bytes)) return // xlsx, xlsm, xlsb
    const zip = XLSX.CFB.read(bytes, { type: 'buffer' })
    ;(zip.FullPaths as string[]).forEach((path, i) => {
      const content = zip.FileIndex[i]?.content
      if (/(^|[\\/])content\.xml$/i.test(path) && content) documents.push(new TextDecoder().decode(Uint8Array.from(content)))
    })
  } else if (!isOleFile(bytes)) {
    documents.push(decodeText(bytes)) // flat ODS (other text formats have no such tags)
  }
  for (const xml of documents) {
    if (countRepeatedOdsCells(xml, limit) <= limit) continue
    throw new RenderError(
      `This spreadsheet repeats cells more than ${limit.toLocaleString('en-US')} times and is too large to open in the browser.`,
      'XLSX_TOO_LARGE',
      'xlsx',
      { maxCells: limit },
    )
  }
}
