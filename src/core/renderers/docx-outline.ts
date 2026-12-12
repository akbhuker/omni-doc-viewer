import { cleanTitle, createDomOutline, type OutlineEntry } from '../outline'
import type { OutlineProvider } from '../types'

/** docx-preview's class for a style id (`escapeClassName` in its source). */
const escapeClassName = (id: string): string => id.replace(/[ .]+/g, '-').replace(/&+/g, 'and').toLowerCase()

/** Match the `w:` attribute `name` in an attribute string, whatever the prefix. */
function attr(attrs: string, name: string): string | undefined {
  return new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${name}="([^"]*)"`).exec(attrs)?.[1]
}

/** The `w:val` of the first `<w:tag …/>` child element in a style body. */
function childVal(body: string, tag: string): string | undefined {
  const attrs = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b([^>]*)>`).exec(body)?.[1]
  return attrs === undefined ? undefined : attr(attrs, 'val')
}

/**
 * Heading level (1-9) of every paragraph style in a `word/styles.xml`, keyed
 * by the class suffix docx-preview emits. A style is a heading when it has an
 * outline level (own or inherited through `basedOn`) or is named "heading N".
 */
export function headingStyleLevels(stylesXml: string): Map<string, number> {
  interface Style {
    id: string
    name: string
    basedOn?: string
    outline?: number
  }
  const styles = new Map<string, Style>()
  const re = /<(?:[\w.-]+:)?style\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?style>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(stylesXml))) {
    const attrs = m[1] ?? ''
    const body = m[2] ?? ''
    const type = attr(attrs, 'type')
    const id = attr(attrs, 'styleId')
    if (!id || (type && type !== 'paragraph')) continue
    const lvl = Number(childVal(body, 'outlineLvl'))
    styles.set(id, {
      id,
      name: childVal(body, 'name') ?? '',
      basedOn: childVal(body, 'basedOn'),
      outline: childVal(body, 'outlineLvl') !== undefined && Number.isFinite(lvl) ? lvl : undefined,
    })
  }
  const result = new Map<string, number>()
  for (const style of styles.values()) {
    let level: number | undefined
    for (let s: Style | undefined = style, depth = 0; s && depth < 12; s = s.basedOn ? styles.get(s.basedOn) : undefined, depth++) {
      if (s.outline !== undefined) {
        level = s.outline >= 0 && s.outline <= 8 ? s.outline + 1 : undefined // 9 = body text
        break
      }
      const named = /^heading\s*([1-9])$/i.exec(s.name)
      if (named) {
        level = Number(named[1])
        break
      }
    }
    if (level) result.set(escapeClassName(style.id), level)
  }
  return result
}

/** Fallback when `styles.xml` can't be read: English built-in heading style ids. */
function builtinLevel(classSuffix: string): number | undefined {
  const m = /^heading[-_]?([1-9])$/.exec(classSuffix)
  return m ? Number(m[1]) : undefined
}

async function readStyleLevels(bytes: Uint8Array): Promise<Map<string, number>> {
  try {
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(bytes)
    const xml = await zip.file('word/styles.xml')?.async('string')
    return xml ? headingStyleLevels(xml) : new Map()
  } catch {
    return new Map()
  }
}

/**
 * Outline of a rendered DOCX: paragraphs docx-preview tagged with a heading
 * style (it marks styles with a `<className>_<styleId>` class and drops
 * outline levels set directly on a paragraph). `undefined` when none.
 */
export async function createDocxOutline(
  bytes: Uint8Array,
  wrapper: HTMLElement,
  pages: HTMLElement[],
  className: string,
): Promise<OutlineProvider | undefined> {
  const prefix = `${className}_`
  const candidates = Array.from(wrapper.querySelectorAll<HTMLElement>('p')).filter((p) =>
    Array.from(p.classList).some((c) => c.startsWith(prefix)),
  )
  if (candidates.length === 0) return undefined
  const levels = await readStyleLevels(bytes)
  const entries: OutlineEntry[] = []
  for (const p of candidates) {
    if (p.closest('header,footer,li')) continue
    let level: number | undefined
    for (const c of Array.from(p.classList)) {
      if (!c.startsWith(prefix)) continue
      const suffix = c.slice(prefix.length)
      level = levels.get(suffix) ?? builtinLevel(suffix)
      if (level) break
    }
    if (!level) continue
    const page = pages.findIndex((s) => s.contains(p))
    entries.push({ title: cleanTitle(p.textContent), level, page: page >= 0 ? page + 1 : 1, element: p })
  }
  return createDomOutline(entries)
}
