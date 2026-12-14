/**
 * Font styles, text alignment and wrap text for zip workbooks (`.xlsx`, `.xlsm`,
 * `.xltx`, `.xltm`).
 *
 * SheetJS CE keeps only the cell FILL on a cell. Everything else lives in
 * `xl/styles.xml` (`<fonts>`, `<cellXfs>`), reached through the `s="12"` style
 * index on each `<c>` of the worksheet XML, which CE drops while parsing. So:
 *
 *  1. `parseStyleBook` reads styles.xml once into one small {@link XfStyle} per
 *     cell format (formats that look the same share an object; formats that show
 *     nothing special are `undefined`).
 *  2. `scanCellXfs` walks a worksheet's bytes ONCE, the first time its styles are
 *     needed, and keeps `(row, column) -> format` only for cells whose format
 *     shows something, in two flat typed arrays (about ten bytes a cell).
 *  3. `createPresenter` turns a format into the table's `CellInfo`, checking that an
 *     explicit font colour stays readable against what is behind it.
 */
import type { CellInfo } from '../../table/VirtualTable'
import { applyTint, legibleColor, type FillStyle } from './style'
import { attrs, textOf, workbookParts, type Part } from './frozen'

/** The visible parts of one cell format (`<xf>`); absent flags are the grid's defaults. */
export interface XfStyle {
  bold?: boolean
  italic?: boolean
  /** 1 = single, 2 = double. */
  underline?: 1 | 2
  strike?: boolean
  /** `#rrggbb`. Undefined for the automatic colour (and for pure black, which is the same thing on paper). */
  color?: string
  /** Font size as a percentage of the default font (85 to 130); undefined when about the same. */
  size?: number
  halign?: 'left' | 'center' | 'right'
  /** Only the explicit `top` / `bottom`; the grid centres vertically. */
  valign?: 'top' | 'bottom'
  wrap?: boolean
  /** Indent levels, 1 to 15. */
  indent?: number
}

export interface StyleBook {
  /** Indexed by the `s` attribute of a cell. */
  xfs: Array<XfStyle | undefined>
}

/** Excel's standard 64-colour palette (`<color indexed="n"/>`), lowercase `rrggbb`. */
export const INDEXED_COLORS: readonly string[] = (
  '000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff 000000 ffffff ff0000 00ff00 0000ff ffff00 ff00ff 00ffff ' +
  '800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff ' +
  '000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 ' +
  '3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'
).split(' ')

/** The Office theme, for workbooks that carry no theme part. In spreadsheet order: lt1, dk1, lt2, dk2, accent1-6, hlink, folHlink. */
const OFFICE_THEME = ['ffffff', '000000', 'eeece1', '1f497d', '4f81bd', 'c0504d', '9bbb59', '8064a2', '4bacc6', 'f79646', '0000ff', '800080']

const HEX6 = /^[0-9a-f]{6}$/i
const on = (v: string | undefined): boolean => v !== undefined && !/^(?:0|false)$/i.test(v)
/** A boolean child such as `<b/>` or `<b val="0"/>`. */
const flag = (a: Record<string, string>): boolean => a.val === undefined || on(a.val)

const tag = (name: string, flags = ''): RegExp => new RegExp(`<(?:[\\w.-]+:)?${name}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>)`, flags)
const inner = (xml: string, name: string): string => tag(name).exec(xml)?.[2] ?? ''

interface RawFont {
  bold: boolean
  italic: boolean
  underline: 0 | 1 | 2
  strike: boolean
  color?: string
  sz?: number
}

interface RawXf {
  fontId: number
  xfId?: number
  applyFont: boolean
  applyAlignment: boolean
  align?: Record<string, string>
}

type ThemeLike = { themeElements?: { clrScheme?: Array<{ rgb?: string } | undefined> } } | undefined

function readXfs(xml: string): RawXf[] {
  const out: RawXf[] = []
  for (const m of xml.matchAll(tag('xf', 'g'))) {
    const a = attrs(`<xf ${m[1]}>`)
    const alignment = m[2] ? tag('alignment').exec(m[2]) : null
    out.push({
      fontId: Number(a.fontId) || 0,
      xfId: a.xfId === undefined ? undefined : Number(a.xfId) || 0,
      applyFont: a.applyFont === undefined || on(a.applyFont),
      applyAlignment: a.applyAlignment === undefined || on(a.applyAlignment),
      align: alignment ? attrs(`<alignment ${alignment[1]}>`) : undefined,
    })
  }
  return out
}

/** Read `xl/styles.xml`: the visible font and alignment settings of every cell format. */
export function parseStyleBook(xml: string, themes: ThemeLike): StyleBook {
  const scheme = themes?.themeElements?.clrScheme
  const palette = INDEXED_COLORS.slice()
  const custom = [...inner(xml, 'indexedColors').matchAll(/<(?:[\w.-]+:)?rgbColor\b([^>]*)>/g)]
  custom.forEach((m, i) => {
    const rgb = attrs(`<c ${m[1]}>`).rgb?.slice(-6)
    if (rgb && HEX6.test(rgb) && i < palette.length) palette[i] = rgb.toLowerCase()
  })

  /** `rrggbb`, or undefined for the automatic colour and for colours that cannot be resolved. */
  const colour = (a: Record<string, string>): string | undefined => {
    let rgb: string | undefined
    if (on(a.auto)) return undefined
    if (a.rgb !== undefined) rgb = a.rgb.slice(-6)
    else if (a.theme !== undefined) {
      const n = Number(a.theme)
      const base = scheme?.[n]?.rgb && HEX6.test(scheme[n]!.rgb!) ? scheme[n]!.rgb! : OFFICE_THEME[n]
      const tint = Math.max(-1, Math.min(1, parseFloat(a.tint ?? '0') || 0))
      if (base && HEX6.test(base)) rgb = applyTint(base, tint)
    } else if (a.indexed !== undefined) rgb = palette[Number(a.indexed)] // 64 and 65 (system colours) are not in the table: automatic
    if (!rgb || !HEX6.test(rgb)) return undefined
    rgb = rgb.toLowerCase()
    return rgb === '000000' ? undefined : rgb // black is what "automatic" looks like on paper
  }

  const fonts: RawFont[] = []
  for (const m of inner(xml, 'fonts').matchAll(tag('font', 'g'))) {
    const font: RawFont = { bold: false, italic: false, underline: 0, strike: false }
    for (const c of (m[2] ?? '').matchAll(/<(?:[\w.-]+:)?(\w+)\b([^>]*?)\/?>/g)) {
      const a = attrs(`<${c[1]} ${c[2]}>`)
      switch (c[1]) {
        case 'b':
          font.bold = flag(a)
          break
        case 'i':
          font.italic = flag(a)
          break
        case 'strike':
          font.strike = flag(a)
          break
        case 'u':
          font.underline = a.val === undefined || a.val === 'single' || a.val === 'singleAccounting' ? 1 : a.val === 'double' || a.val === 'doubleAccounting' ? 2 : 0
          break
        case 'sz':
          font.sz = parseFloat(a.val ?? '') || undefined
          break
        case 'color':
          font.color = colour(a)
          break
      }
    }
    fonts.push(font)
  }
  const baseSize = fonts[0]?.sz ?? 11

  const styleXfs = readXfs(inner(xml, 'cellStyleXfs'))
  const interned = new Map<string, XfStyle>()
  const xfs = readXfs(inner(xml, 'cellXfs')).map((raw): XfStyle | undefined => {
    // "Apply" flags set to 0 hand the setting to the cell style the format is based on.
    const parent = raw.xfId === undefined ? undefined : styleXfs[raw.xfId]
    const fontId = !raw.applyFont && parent ? parent.fontId : raw.fontId
    const align = !raw.applyAlignment && parent ? parent.align : raw.align
    const font = fonts[fontId]
    const st: XfStyle = {}
    if (font?.bold) st.bold = true
    if (font?.italic) st.italic = true
    if (font?.underline) st.underline = font.underline
    if (font?.strike) st.strike = true
    if (font?.color) st.color = `#${font.color}`
    if (font?.sz) {
      const pct = Math.max(85, Math.min(130, Math.round((font.sz / baseSize) * 20) * 5))
      if (Math.abs(pct - 100) >= 5) st.size = pct
    }
    if (align) {
      const h = align.horizontal
      if (h === 'center' || h === 'centerContinuous') st.halign = 'center'
      else if (h === 'right') st.halign = 'right'
      else if (h === 'left' || h === 'justify' || h === 'fill' || h === 'distributed') st.halign = 'left'
      if (align.vertical === 'top' || align.vertical === 'bottom') st.valign = align.vertical
      if (on(align.wrapText)) st.wrap = true
      const indent = Math.min(15, Math.floor(Number(align.indent) || 0))
      if (indent > 0) {
        st.indent = indent
        st.halign ??= 'left' // an indent on "general" alignment means left, as in Excel
      }
    }
    const key = JSON.stringify(st)
    if (key === '{}') return undefined
    let shared = interned.get(key)
    if (!shared) interned.set(key, (shared = st))
    return shared
  })
  return { xfs }
}

// --- Cell -> format map ---------------------------------------------------------------------------

export interface CellStyleMap {
  /** The format index of a cell (0-based sheet coordinates), or 0 when it shows nothing special. */
  get(row: number, col: number): number
  /** Cells held. */
  count: number
  /** Bytes held by the two typed arrays. */
  bytes: number
}

const COLS = 16384 // columns in a worksheet: row * COLS + col is a unique key

const SPACE = 32
const LT = 60
const GT = 62
const SLASH = 47
const EQ = 61

/**
 * Walk a worksheet part once and keep the format of every cell that has one worth
 * keeping. A small tokenizer over the bytes (no string of the whole sheet is made):
 * it looks at tag names, and at the `r` and `s` attributes of `<row>` and `<c>`.
 * Stops at the end of `<sheetData>` or at the first row from `endRow` on (0-based,
 * exclusive), so the `maxRows` cap bounds the work.
 */
export function scanCellXfs(bytes: Uint8Array, opts: { xfCount: number; endRow: number; keep(xf: number): boolean }): CellStyleMap {
  const { xfCount, endRow, keep } = opts
  let keys = new Float64Array(1024)
  let vals = new Uint16Array(1024)
  let n = 0
  let sorted = true
  let lastKey = -1
  let row = -1
  let col = -1
  const len = bytes.length
  let i = 0
  for (;;) {
    i = bytes.indexOf(LT, i)
    if (i < 0 || i + 1 >= len) break
    const closing = bytes[i + 1] === SLASH
    const nameStart = closing ? i + 2 : i + 1
    let j = nameStart
    while (j < len && bytes[j]! > SPACE && bytes[j] !== GT && bytes[j] !== SLASH) j++
    const last = bytes[j - 1]
    const size = j - nameStart
    i = j
    if (closing) {
      // </sheetData> (or </x:sheetData>): nothing after it is a cell.
      if (last === 97 && size >= 9 && bytes[j - 9] === 115 && bytes[j - 4] === 68) break
      continue
    }
    const isCell = last === 99 && (size === 1 || bytes[j - 2] === 58)
    const isRow = last === 119 && bytes[j - 2] === 111 && bytes[j - 3] === 114 && (size === 3 || bytes[j - 4] === 58)
    if (!isCell && !isRow) continue

    // Attributes up to the closing '>'.
    let refRow = -1
    let refCol = -1
    let s = 0
    let p = j
    let ended = false
    while (p < len) {
      const b = bytes[p]!
      if (b === GT) {
        ended = true
        break
      }
      if (b <= SPACE || b === SLASH) {
        p++
        continue
      }
      const ns = p
      while (p < len && bytes[p]! > SPACE && bytes[p] !== EQ && bytes[p] !== GT && bytes[p] !== SLASH) p++
      const nameLen = p - ns
      while (p < len && bytes[p]! <= SPACE) p++
      if (bytes[p] !== EQ) {
        if (nameLen === 0) p++
        continue
      }
      p++
      while (p < len && bytes[p]! <= SPACE) p++
      const quote = bytes[p]
      p++
      const vs = p
      while (p < len && bytes[p] !== quote) p++
      if (p >= len) break // unterminated value: the tag is cut off
      const ve = p
      p++
      if (nameLen !== 1) continue
      const a = bytes[ns]
      if (a === 114) {
        // r="B7" (a cell) or r="7" (a row)
        let c = 0
        let rr = 0
        let q = vs
        for (; q < ve; q++) {
          const ch = bytes[q]!
          if (ch >= 65 && ch <= 90) c = c * 26 + (ch - 64)
          else if (ch >= 97 && ch <= 122) c = c * 26 + (ch - 96)
          else break
        }
        for (; q < ve; q++) {
          const ch = bytes[q]!
          if (ch < 48 || ch > 57) break
          rr = rr * 10 + (ch - 48)
        }
        refRow = rr - 1
        refCol = c - 1
      } else if (a === 115 && isCell) {
        let v = 0
        for (let q = vs; q < ve; q++) {
          const ch = bytes[q]!
          if (ch < 48 || ch > 57) {
            v = 0
            break
          }
          v = v * 10 + (ch - 48)
        }
        s = v
      }
    }
    if (!ended) break
    i = p + 1

    if (isRow) {
      row = refRow >= 0 ? refRow : row + 1
      col = -1
      if (row >= endRow) break // rows come in order: the rest is beyond the cap
      continue
    }
    if (refRow >= 0) row = refRow
    else if (row < 0) row = 0
    col = refCol >= 0 ? refCol : col + 1
    if (row >= endRow || col >= COLS) continue
    if (s === 0 || s >= xfCount || !keep(s)) continue
    const key = row * COLS + col
    if (key <= lastKey) sorted = false
    lastKey = key
    if (n === keys.length) {
      const k2 = new Float64Array(n * 2)
      k2.set(keys)
      keys = k2
      const v2 = new Uint16Array(n * 2)
      v2.set(vals)
      vals = v2
    }
    keys[n] = key
    vals[n] = s
    n++
  }

  let k = keys.slice(0, n)
  let v = vals.slice(0, n)
  if (!sorted) {
    const order = Uint32Array.from({ length: n }, (_, x) => x).sort((a, b) => k[a]! - k[b]!)
    const k2 = new Float64Array(n)
    const v2 = new Uint16Array(n)
    order.forEach((from, to) => {
      k2[to] = k[from]!
      v2[to] = v[from]!
    })
    k = k2
    v = v2
  }
  const keyArr = k
  const valArr = v
  return {
    count: n,
    bytes: keyArr.byteLength + valArr.byteLength,
    get(r, c) {
      const key = r * COLS + c
      let lo = 0
      let hi = n - 1
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1
        const at = keyArr[mid]!
        if (at < key) lo = mid + 1
        else if (at > key) hi = mid - 1
        else return valArr[mid]!
      }
      return 0
    },
  }
}

// --- Per-workbook host ----------------------------------------------------------------------------

export interface SheetStyles {
  /** The format of a cell (0-based sheet coordinates); scans the sheet on the first call. */
  at(row: number, col: number): XfStyle | undefined
}

export interface CellStyles {
  /** Styles of sheet `index` (in `sheetNames` order); only rows before `endRow` (0-based, exclusive) are read. */
  forSheet(index: number, endRow: number): SheetStyles | undefined
  /** Let go of the worksheet XML still waiting to be scanned. */
  release(): void
}

function toBytes(part: Part): Uint8Array | undefined {
  const c = part?.content
  if (c instanceof Uint8Array) return c
  if (typeof c === 'string') return new TextEncoder().encode(c)
  if (Array.isArray(c)) return Uint8Array.from(c as number[])
  return undefined
}

/**
 * Styles for a zip workbook, from SheetJS's `bookFiles` entries. Undefined when the
 * workbook has no `xl/styles.xml` or none of its formats shows a font style, alignment
 * or wrap (nothing is kept then). Otherwise it holds on to the worksheet parts until
 * each sheet is scanned, which happens on the first style lookup of that sheet.
 */
export function createCellStyles(files: Record<string, Part> | undefined, sheetNames: string[], themes: ThemeLike): CellStyles | undefined {
  try {
    const parts = workbookParts(files, sheetNames)
    const styles = textOf(files?.[parts.styles ?? 'xl/styles.xml'])
    if (!styles) return undefined
    const book = parseStyleBook(styles, themes)
    if (!book.xfs.some(Boolean)) return undefined
    const held = parts.sheets.map((path) => (path ? toBytes(files?.[path]) : undefined))
    const made = new Map<number, SheetStyles | undefined>()
    return {
      release() {
        held.fill(undefined)
      },
      forSheet(index, endRow) {
        if (made.has(index)) return made.get(index)
        let map: CellStyleMap | undefined
        const out: SheetStyles | undefined = held[index]
          ? {
              at(row, col) {
                if (!map) {
                  const bytes = held[index]
                  map = bytes ? scanCellXfs(bytes, { xfCount: book.xfs.length, endRow, keep: (xf) => book.xfs[xf] !== undefined }) : { get: () => 0, count: 0, bytes: 0 }
                  held[index] = undefined // the sheet is scanned: let go of its XML
                }
                const xf = map.get(row, col)
                return xf ? book.xfs[xf] : undefined
              },
            }
          : undefined
        made.set(index, out)
        return out
      },
    }
  } catch {
    return undefined
  }
}

// --- Presentation ---------------------------------------------------------------------------------

/** What a cell's text needs outside the live grid (clipboard, print), where the page is white. */
export interface CellTextStyle {
  bold?: boolean
  italic?: boolean
  underline?: 'single' | 'double'
  strike?: boolean
  /** `#rrggbb`, readable on white. */
  color?: string
  align?: 'left' | 'center' | 'right'
}

export interface Presenter {
  /** The grid's `CellInfo` for a format, the cell's default alignment, its fill (if any) and the current surface colour. */
  info(st: XfStyle | undefined, typeAlign: 'right' | 'center' | undefined, fill: FillStyle | undefined): CellInfo | undefined
  /** Clipboard / print styling of a format. */
  text(st: XfStyle | undefined): CellTextStyle | undefined
}

/**
 * Builds (and caches) the presentation of cell formats. `surface()` is the
 * `#rrggbb` colour behind unfilled cells in the current theme: an explicit font colour is
 * used as it is when it has 3:1 contrast with the cell's fill (or with that surface);
 * otherwise its lightness is adjusted to keep the hue readable (`legibleColor`), and
 * only greys that cannot be fixed get the automatic colour (the readable colour for the
 * fill, or the theme's own text colour).
 */
export function createPresenter(surface: () => string): Presenter {
  const ids = new WeakMap<XfStyle, number>()
  let nextId = 1
  const memo = new Map<string, CellInfo | null>()
  const texts = new WeakMap<XfStyle, CellTextStyle | null>()

  function build(st: XfStyle | undefined, typeAlign: 'right' | 'center' | undefined, fill: FillStyle | undefined, behind: string): CellInfo | null {
    const info: CellInfo = {}
    let any = false
    if (fill) {
      info.bg = fill.bg
      info.color = fill.color
      any = true
    }
    const legible = st?.color ? legibleColor(st.color, behind) : undefined
    if (legible) {
      info.color = legible
      any = true
    }
    const align = st?.halign ?? typeAlign
    if (align) {
      info.align = align
      any = true
    }
    if (st) {
      if (st.bold) info.bold = true
      if (st.italic) info.italic = true
      if (st.underline) info.underline = st.underline === 2 ? 'double' : 'single'
      if (st.strike) info.strike = true
      // Wrapped text is clipped to the row height, so it is never enlarged.
      const size = st.wrap && st.size && st.size > 100 ? undefined : st.size
      if (size) info.size = size
      if (st.wrap) info.wrap = true
      if (st.valign) info.valign = st.valign
      if (st.indent) info.indent = st.indent
      any = true
    }
    return any ? info : null
  }

  return {
    info(st, typeAlign, fill) {
      if (!st && !fill && !typeAlign) return undefined
      // Only an explicit font colour depends on what is behind the cell.
      const behind = !st?.color ? '' : fill ? fill.bg : surface()
      let id = 0
      if (st) {
        id = ids.get(st) ?? 0
        if (!id) ids.set(st, (id = nextId++))
      }
      const key = `${id}|${typeAlign ?? ''}|${fill?.bg ?? ''}|${fill?.color ?? ''}|${behind}`
      let hit = memo.get(key)
      if (hit === undefined) {
        if (memo.size > 20_000) memo.clear()
        memo.set(key, (hit = build(st, typeAlign, fill, behind)))
      }
      return hit ?? undefined
    },
    text(st) {
      if (!st) return undefined
      let hit = texts.get(st)
      if (hit === undefined) {
        const t: CellTextStyle = {}
        if (st.bold) t.bold = true
        if (st.italic) t.italic = true
        if (st.underline) t.underline = st.underline === 2 ? 'double' : 'single'
        if (st.strike) t.strike = true
        const legible = st.color ? legibleColor(st.color, '#ffffff') : undefined
        if (legible) t.color = legible
        if (st.halign) t.align = st.halign
        hit = Object.keys(t).length ? t : null
        texts.set(st, hit)
      }
      return hit ?? undefined
    },
  }
}
