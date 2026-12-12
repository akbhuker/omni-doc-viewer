/**
 * Cell fills from SheetJS CE.
 *
 * With `cellStyles`, CE attaches the cell's FILL to `cell.s`
 * (`{ patternType, fgColor: { rgb | theme + tint }, bgColor }`). It resolves
 * theme colours to `rgb` itself, except theme 0 (a falsy-check quirk), which
 * is resolved here from the workbook theme. Indexed foreground colours are not
 * parsed by CE and are ignored. Fonts (bold, italic, colour) and alignment
 * (wrapText) are NOT attached to cells; they live in `Styles.CellXf`, keyed by
 * a per-cell style index CE drops while parsing, so they are not available
 * without parsing the sheet XML a second time.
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

/** Black or white, whichever contrasts more with the background. */
export function readableTextColor(hex: string): string {
  // Contrast with white beats contrast with black below ~0.179 luminance.
  return luminance(toRgb(hex)) > 0.179 ? '#1d1d1f' : '#ffffff'
}

/** Excel's tint: lighten (> 0) or darken (< 0) a colour by scaling its HSL lightness. */
function applyTint(hex: string, tint: number): string {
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
