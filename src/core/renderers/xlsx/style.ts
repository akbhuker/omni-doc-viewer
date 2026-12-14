/**
 * Cell fills from SheetJS CE.
 *
 * With `cellStyles`, CE attaches the cell's FILL to `cell.s`
 * (`{ patternType, fgColor: { rgb | theme + tint }, bgColor }`). It resolves
 * theme colours to `rgb` itself, except theme 0 (a falsy-check quirk), which
 * is resolved here from the workbook theme. Indexed foreground colours are not
 * parsed by CE and are ignored. Fonts (bold, italic, colour) and alignment
 * (wrapText) are NOT attached to cells; they live in `Styles.CellXf`, keyed by
 * a per-cell style index CE drops while parsing. `cellstyle.ts` recovers them
 * for zip workbooks by reading `xl/styles.xml` and the cells' `s` attributes.
 */

export interface FillStyle {
  /** `#rrggbb` */
  bg: string
  /** A readable text colour for `bg`. */
  color: string
}

const HEX6 = /^[0-9a-f]{6}$/i

function toRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)]
}

/** WCAG relative luminance (0 = black, 1 = white). */
function luminance([r, g, b]: [number, number, number]): number {
  const lin = (v: number): number => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG contrast ratio (1 to 21) between two colours given as `#rrggbb` or `rrggbb`. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(toRgb(a.replace(/^#/, '')))
  const lb = luminance(toRgb(b.replace(/^#/, '')))
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

const hex2 = (n: number): string => Math.round(Math.min(1, Math.max(0, n)) * 255).toString(16).padStart(2, '0')

/** HSL (h in 0..6, s and l in 0..1) of a colour. */
function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = toRgb(hex).map((v) => v / 255) as [number, number, number]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h, s, l]
}

function fromHsl(h: number, s: number, l: number): string {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  const ch = (t: number): number => {
    t = (t + 6) % 6
    return t < 1 ? p + (q - p) * t : t < 3 ? q : t < 4 ? p + (q - p) * (4 - t) : p
  }
  return `#${hex2(ch(h + 2))}${hex2(ch(h))}${hex2(ch(h - 2))}`
}

/** Below this colourfulness (max - min channel, 0..1) a colour has no hue worth keeping. */
const MIN_CHROMA = 0.08

/**
 * A readable version of the font colour `fg` on `bg` (both `#rrggbb`). A colour with 3:1
 * contrast is returned as it is. Otherwise its lightness is changed, keeping hue and
 * saturation, as little as possible (so dark red stays red): towards the side that has
 * the most contrast with `bg` (lighter on dark backgrounds, darker on light ones) until
 * it reaches 4.5:1, then the other side, and failing that 3:1. Undefined when nothing
 * reaches 3:1, and for greys and white, which have no hue to keep (the caller then uses
 * the automatic colour).
 */
export function legibleColor(fg: string, bg: string): string | undefined {
  if (contrastRatio(fg, bg) >= 3) return fg
  const raw = toRgb(fg.replace(/^#/, ''))
  if (Math.max(...raw) - Math.min(...raw) < MIN_CHROMA * 255) return undefined
  const [h, s, l] = toHsl(fg.replace(/^#/, ''))
  const lighterFirst = contrastRatio('#ffffff', bg) >= contrastRatio('#000000', bg)
  for (const target of [4.5, 3]) {
    for (const toward of lighterFirst ? [1, 0] : [0, 1]) {
      if (contrastRatio(fromHsl(h, s, toward), bg) < target) continue
      // Contrast only grows towards the extreme, so bisect for the smallest change that reaches it.
      let near = l
      let far = toward
      for (let i = 0; i < 14; i++) {
        const mid = (near + far) / 2
        if (contrastRatio(fromHsl(h, s, mid), bg) >= target) far = mid
        else near = mid
      }
      return fromHsl(h, s, far)
    }
  }
  return undefined
}

/** Black or white, whichever contrasts more with the background. */
export function readableTextColor(hex: string): string {
  // Contrast with white beats contrast with black below ~0.179 luminance.
  return luminance(toRgb(hex)) > 0.179 ? '#1d1d1f' : '#ffffff'
}

/** Excel's tint: lighten (> 0) or darken (< 0) a colour by scaling its HSL lightness. */
export function applyTint(hex: string, tint: number): string {
  if (!tint) return hex
  const [r, g, b] = toRgb(hex).map((v) => v / 255) as [number, number, number]
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let l = (max + min) / 2
  let h = 0
  let s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h /= 6
  }
  l = tint < 0 ? l * (1 + tint) : 1 - (1 - l) * (1 - tint)
  const hue = (p: number, q: number, t: number): number => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  let out: [number, number, number]
  if (s === 0) out = [l, l, l]
  else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s
    const p = 2 * l - q
    out = [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)]
  }
  return out.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')
}

interface ThemeLike {
  themeElements?: { clrScheme?: Array<{ rgb?: string } | undefined> }
}

/**
 * The visible background of a CE fill, or undefined when the cell has none
 * (no pattern, or a colour CE could not resolve). Cached per fill object:
 * CE shares one object between all cells with the same fill.
 */
export function createFillResolver(themes: ThemeLike | undefined): (fill: unknown) => FillStyle | undefined {
  const cache = new WeakMap<object, FillStyle | null>()
  const scheme = themes?.themeElements?.clrScheme

  return (fill) => {
    if (!fill || typeof fill !== 'object') return undefined
    const hit = cache.get(fill)
    if (hit !== undefined) return hit ?? undefined
    let out: FillStyle | null = null
    const f = fill as { patternType?: string; fgColor?: { rgb?: string; theme?: number; tint?: number } }
    if (f.patternType === 'solid' && f.fgColor) {
      let rgb = f.fgColor.rgb
      if (!rgb && typeof f.fgColor.theme === 'number') {
        const base = scheme?.[f.fgColor.theme]?.rgb
        if (base && HEX6.test(base)) rgb = applyTint(base, f.fgColor.tint ?? 0)
      }
      if (rgb && HEX6.test(rgb)) out = { bg: `#${rgb.toLowerCase()}`, color: readableTextColor(rgb) }
    }
    cache.set(fill, out)
    return out ?? undefined
  }
}
