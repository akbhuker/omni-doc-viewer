/** Hyperlink targets: which ones become links, and what internal ones point at. */

/** The target if it is a web or mail link (the only schemes that are linked), otherwise undefined. */
export function externalHref(target: string): string | undefined {
  const t = target.trim()
  return /^(?:https?:\/\/|mailto:)/i.test(t) ? t : undefined
}

/** A workbook-internal reference: a sheet, a cell (0-based) or both. Ranges point at their first cell. */
export interface InternalRef {
  sheet?: string
  row?: number
  col?: number
}

const CELL = String.raw`\$?([A-Za-z]{1,3})\$?(\d{1,7})(?::\$?[A-Za-z]{1,3}\$?\d{1,7})?`
const SHEET = String.raw`(?:'((?:[^']|'')+)'|([^'!]+))`
const SHEET_CELL = new RegExp(`^${SHEET}!${CELL}$`)
const BARE_CELL = new RegExp(`^${CELL}$`)
const BARE_SHEET = new RegExp(`^${SHEET}$`)

function colIndex(letters: string): number {
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/**
 * `#Sheet2!B3`, `Sheet2!B3`, `#'My Sheet'!B3:C4`, `#B3` or `#Sheet2`. Without a
 * leading `#` only the `Sheet!Cell` form counts: anything else is a file name.
 * A bare `#Name` is only a sheet if the caller finds one by that name.
 */
export function parseInternalRef(target: string): InternalRef | undefined {
  const t = target.trim()
  const hashed = t.startsWith('#')
  const ref = hashed ? t.slice(1) : t
  let m = SHEET_CELL.exec(ref)
  if (m) return { sheet: (m[1] ?? m[2])!.replace(/''/g, "'"), col: colIndex(m[3]!), row: Number(m[4]) - 1 }
  if (!hashed) return undefined
  m = BARE_CELL.exec(ref)
  if (m) return { col: colIndex(m[1]!), row: Number(m[2]) - 1 }
  m = BARE_SHEET.exec(ref)
  if (m) return { sheet: (m[1] ?? m[2])!.replace(/''/g, "'") }
  return undefined
}
