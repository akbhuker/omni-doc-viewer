import { attr, zipText } from './inspect'
import type JSZip from 'jszip'

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decodeXml(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, dec: string, hex: string, name: string) => {
    if (dec || hex) {
      const code = dec ? Number(dec) : parseInt(hex, 16)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return XML_ENTITIES[name] ?? whole
  })
}

/**
 * The title of a slide: the text of its `title` / `ctrTitle` placeholder
 * (paragraphs joined by a space, line breaks as spaces). `undefined` when the
 * slide has none or it is empty. Pure string scanning, like `inspectPptx`.
 */
export function slideTitle(slideXml: string): string | undefined {
  const shapes = /<(?:[\w.-]+:)?sp\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?sp>/g
  let m: RegExpExecArray | null
  while ((m = shapes.exec(slideXml))) {
    const sp = m[0]
    const ph = /<(?:[\w.-]+:)?ph\b([^>]*)>/.exec(sp)?.[1]
    const type = ph === undefined ? undefined : attr(ph, 'type')
    if (type !== 'title' && type !== 'ctrTitle') continue
    const paragraphs = sp.match(/<(?:[\w.-]+:)?p\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?p>/g) ?? []
    const text = paragraphs
      .map((p) => {
        const runs: string[] = []
        const re = /<(?:[\w.-]+:)?t\b[^>/]*>([\s\S]*?)<\/(?:[\w.-]+:)?t>|<(?:[\w.-]+:)?br\b/g
        let r: RegExpExecArray | null
        while ((r = re.exec(p))) runs.push(r[1] === undefined ? ' ' : decodeXml(r[1]))
        return runs.join('')
      })
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (text) return text
  }
  return undefined
}

/** Titles by slide part path (`ppt/slides/slide1.xml`), for the slides that have one. */
export async function extractSlideTitles(zip: JSZip, parts: string[]): Promise<Map<string, string>> {
  const titles = new Map<string, string>()
  for (const part of parts) {
    const xml = await zipText(zip, part)
    const title = xml ? slideTitle(xml) : undefined
    if (title) titles.set(part, title)
  }
  return titles
}
