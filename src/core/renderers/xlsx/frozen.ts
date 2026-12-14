/**
 * Frozen panes. SheetJS CE does not expose them, but they are one tag in the
 * worksheet XML head: `<sheetView><pane xSplit ySplit topLeftCell state="frozen"/>`.
 * `sheetViews` comes before `sheetData`, so only the first bytes of each part
 * are decoded. The parts come from the entries SheetJS already inflated
 * (`bookFiles`), so the archive is not parsed a second time.
 */

export interface FrozenPane {
  /** Leading rows kept in view (absolute, counted from sheet row 1). */
  rows: number
  /** Leading columns kept in view (absolute, counted from column A). */
  cols: number
}

export type Part = { content?: unknown } | undefined

/** Bytes of a part to decode: the head always ends well before `<sheetData`. */
const HEAD_BYTES = 16 * 1024

const unescapeXml = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_m, e: string) => {
    switch (e.toLowerCase()) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default:
        return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    }
  })

export function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]!] = m[2] ?? m[3] ?? ''
  return out
}

export function textOf(part: Part, max = Infinity): string | undefined {
  const c = part?.content
  if (typeof c === 'string') return c.slice(0, max)
  if (c instanceof Uint8Array || Array.isArray(c)) {
    const bytes = c instanceof Uint8Array ? c.subarray(0, max) : Uint8Array.from((c as number[]).slice(0, max))
    return new TextDecoder().decode(bytes)
  }
  return undefined
}

/** Part path as zip entries are keyed (no leading slash, forward slashes). */
function resolveTarget(target: string, base: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/')
  parts.pop()
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

/** The pane of one worksheet part's head, if frozen. */
export function parseFrozenPane(xml: string): FrozenPane | undefined {
  const end = xml.indexOf('<sheetData')
  const head = end >= 0 ? xml.slice(0, end) : xml
  const tag = /<(?:[\w.-]+:)?pane\b[^>]*>/.exec(head)?.[0]
  if (!tag) return undefined
  const a = attrs(tag)
  if (a.state !== 'frozen' && a.state !== 'frozenSplit') return undefined
  const rows = Math.max(0, Math.floor(Number(a.ySplit) || 0))
  const cols = Math.max(0, Math.floor(Number(a.xSplit) || 0))
  return rows || cols ? { rows, cols } : undefined
}

/**
 * The zip entry of every worksheet, in `sheetNames` order, and of the styles part.
 * Only zip workbooks have `xl/workbook.xml`; anything else yields no parts.
 */
export function workbookParts(
  files: Record<string, Part> | undefined,
  sheetNames: string[],
): { sheets: Array<string | undefined>; styles?: string } {
  const none = { sheets: sheetNames.map(() => undefined) }
  try {
    const workbook = textOf(files?.['xl/workbook.xml'])
    const rels = textOf(files?.['xl/_rels/workbook.xml.rels'])
    if (!workbook || !rels) return none
    const targets = new Map<string, string>()
    let styles: string | undefined
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const a = attrs(m[0])
      if (!a.Id || !a.Target) continue
      const target = resolveTarget(a.Target, 'xl/workbook.xml')
      targets.set(a.Id, target)
      if (a.Type?.endsWith('/styles')) styles = target
    }
    const partByName = new Map<string, string>()
    for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
      const a = attrs(m[0])
      const target = targets.get(a['r:id'] ?? '')
      if (a.name && target) partByName.set(unescapeXml(a.name), target)
    }
    return { sheets: sheetNames.map((name) => partByName.get(name)), styles }
  } catch {
    return none
  }
}

/**
 * Frozen panes per sheet, in `sheetNames` order. `files` are SheetJS's
 * `bookFiles` entries (only zip workbooks have `xl/workbook.xml`; anything else
 * yields no panes).
 */
export function readFrozenPanes(files: Record<string, Part> | undefined, sheetNames: string[]): Array<FrozenPane | undefined> {
  const { sheets } = workbookParts(files, sheetNames)
  return sheets.map((part) => {
    try {
      const xml = part ? textOf(files?.[part], HEAD_BYTES) : undefined
      return xml ? parseFrozenPane(xml) : undefined
    } catch {
      return undefined
    }
  })
}
