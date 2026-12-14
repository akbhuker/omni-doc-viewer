import JSZip from 'jszip'

export interface EpubChapterSpec {
  /** Zip path, e.g. `OEBPS/ch1.xhtml`. */
  path: string
  /** Full XHTML document, or just body markup (wrapped automatically). */
  xhtml: string
  /** `false` marks the spine item `linear="no"`. */
  linear?: boolean
  /** Manifest media type. Default `application/xhtml+xml`. */
  mediaType?: string
}

export interface EpubSpec {
  chapters: EpubChapterSpec[]
  /** Extra zip entries (images, css...) and manifest items for them are added automatically by extension. */
  files?: Record<string, string | Uint8Array>
  /** Raw META-INF/encryption.xml. */
  encryptionXml?: string
  /** Override META-INF/container.xml entirely. */
  containerXml?: string
  /** Skip writing the OPF (broken container tests). */
  omitOpf?: boolean
  title?: string
  /** Content directory of the OPF, default `OEBPS`. */
  opfPath?: string
  /** Full EPUB 3 navigation document, stored in the manifest with `properties="nav"` (not in the spine). */
  navXml?: string
  /** Zip path of the navigation document, default `<opf dir>nav.xhtml`. */
  navPath?: string
  /** Full EPUB 2 NCX, stored in the manifest and referenced by `<spine toc>`. */
  ncxXml?: string
  /** Zip path of the NCX, default `<opf dir>toc.ncx`. */
  ncxPath?: string
}

/** An EPUB 3 navigation document around `inner` (default: one `<nav epub:type="toc">`). */
export const navDocument = (inner: string, type = 'toc'): string =>
  `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="${type}">${inner}</nav></body></html>`

/** An NCX document whose navMap is `points` (`<navPoint>` markup). */
export const ncxDocument = (points: string): string =>
  `<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>Book</text></docTitle><navMap>${points}</navMap></ncx>`

const wrap = (body: string, title = 'Chapter') =>
  body.trimStart().startsWith('<?xml') || body.trimStart().toLowerCase().startsWith('<html')
    ? body
    : `<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  css: 'text/css',
}

/** 1x1 transparent PNG. */
export const PNG_1X1 = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
)

/** Build an .epub in memory (`mimetype` stored first, as the spec requires). */
export async function makeEpub(spec: EpubSpec): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })
  const opfPath = spec.opfPath ?? 'OEBPS/content.opf'
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''
  zip.file(
    'META-INF/container.xml',
    spec.containerXml ??
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${opfPath}" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  )
  if (spec.encryptionXml) zip.file('META-INF/encryption.xml', spec.encryptionXml)

  const rel = (p: string) => (p.startsWith(dir) ? p.slice(dir.length) : p)
  const items: string[] = []
  const itemrefs: string[] = []
  spec.chapters.forEach((c, i) => {
    zip.file(c.path, wrap(c.xhtml, `Chapter ${i + 1}`))
    items.push(`<item id="c${i}" href="${rel(c.path)}" media-type="${c.mediaType ?? 'application/xhtml+xml'}"/>`)
    itemrefs.push(`<itemref idref="c${i}"${c.linear === false ? ' linear="no"' : ''}/>`)
  })
  let n = 0
  for (const [path, data] of Object.entries(spec.files ?? {})) {
    zip.file(path, data)
    const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
    items.push(`<item id="f${n++}" href="${rel(path)}" media-type="${IMAGE_TYPES[ext] ?? 'application/octet-stream'}"/>`)
  }
  if (spec.navXml !== undefined) {
    const path = spec.navPath ?? `${dir}nav.xhtml`
    zip.file(path, spec.navXml)
    items.push(`<item id="nav" href="${rel(path)}" media-type="application/xhtml+xml" properties="nav"/>`)
  }
  if (spec.ncxXml !== undefined) {
    const path = spec.ncxPath ?? `${dir}toc.ncx`
    zip.file(path, spec.ncxXml)
    items.push(`<item id="ncx" href="${rel(path)}" media-type="application/x-dtbncx+xml"/>`)
  }
  if (!spec.omitOpf) {
    zip.file(
      opfPath,
      `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${spec.title ?? 'Test Book'}</dc:title><dc:identifier id="id">urn:uuid:1</dc:identifier><dc:language>en</dc:language></metadata><manifest>${items.join('')}</manifest><spine${spec.ncxXml !== undefined ? ' toc="ncx"' : ''}>${itemrefs.join('')}</spine></package>`,
    )
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
