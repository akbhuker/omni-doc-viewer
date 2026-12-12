import { describe, it, expect } from 'vitest'
import { detect, detectFromBytes, detectFromExtension } from '../../src/core/detect'
import { DEFAULT_EXT, DEFAULT_MIME, docTypeFromMime } from '../../src/core/mime'
import { makeTiff } from '../helpers/tiff-fixtures'
import { makeEpub } from '../helpers/epub-fixtures'

const enc = (s: string) => new TextEncoder().encode(s)

describe('tiff / epub / rtf detection', () => {
  it('maps extensions', () => {
    expect(detectFromExtension('scan.tif')).toBe('tiff')
    expect(detectFromExtension('scan.TIFF')).toBe('tiff')
    expect(detectFromExtension('book.epub')).toBe('epub')
    expect(detectFromExtension('memo.rtf?download=1')).toBe('rtf')
  })

  it('maps MIME types, with tiff special-cased out of image/*', () => {
    expect(docTypeFromMime('image/tiff')).toBe('tiff')
    expect(docTypeFromMime('image/tiff; foo=bar')).toBe('tiff')
    expect(docTypeFromMime('image/x-tiff')).toBe('tiff')
    expect(docTypeFromMime('image/png')).toBe('image')
    expect(docTypeFromMime('application/epub+zip')).toBe('epub')
    expect(docTypeFromMime('application/rtf')).toBe('rtf')
    expect(docTypeFromMime('text/rtf')).toBe('rtf')
  })

  it('has default extensions and MIME types', () => {
    expect(DEFAULT_EXT.tiff).toBe('tiff')
    expect(DEFAULT_EXT.epub).toBe('epub')
    expect(DEFAULT_EXT.rtf).toBe('rtf')
    expect(DEFAULT_MIME.tiff).toBe('image/tiff')
    expect(DEFAULT_MIME.epub).toBe('application/epub+zip')
    expect(DEFAULT_MIME.rtf).toBe('application/rtf')
  })

  it('detects TIFF by both byte orders', () => {
    expect(detectFromBytes(Uint8Array.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]))).toBe('tiff')
    expect(detectFromBytes(Uint8Array.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8]))).toBe('tiff')
    expect(detectFromBytes(makeTiff([{ width: 2, height: 2 }]))).toBe('tiff')
    expect(detectFromBytes(makeTiff([{ width: 2, height: 2 }], { bigEndian: true }))).toBe('tiff')
  })

  it('detects RTF before the generic text and SVG sniffing', () => {
    expect(detectFromBytes(enc('{\\rtf1\\ansi Hello}'))).toBe('rtf')
    expect(detectFromBytes(enc('\r\n  {\\rtf1 Hello}'))).toBe('rtf')
    // An RTF that mentions "<svg" early must not be taken for an SVG image.
    expect(detectFromBytes(enc('{\\rtf1 <svg xmlns="http://www.w3.org/2000/svg"></svg>}'))).toBe('rtf')
    expect(detectFromBytes(enc('plain {\\rtf1 not at start'))).toBe('text')
  })

  it('detects EPUB zips (before the OOXML folder markers) and still detects docx', async () => {
    const epub = await makeEpub({ chapters: [{ path: 'OEBPS/ch1.xhtml', xhtml: '<p>Hi</p>' }] })
    expect(detectFromBytes(epub)).toBe('epub')
    // Even when the book keeps its content in a folder named like an OOXML one.
    const tricky = await makeEpub({ chapters: [{ path: 'word/ch1.xhtml', xhtml: '<p>Hi</p>' }], opfPath: 'word/content.opf' })
    expect(detectFromBytes(tricky)).toBe('epub')
    const docxLike = Uint8Array.from([0x50, 0x4b, 3, 4, ...enc('word/document.xml')])
    expect(detectFromBytes(docxLike)).toBe('docx')
  })

  it('detect() routes by filename, mime and bytes', () => {
    const tiff = makeTiff([{ width: 1, height: 1 }])
    expect(detect({ bytes: tiff })).toBe('tiff')
    expect(detect({ bytes: new Uint8Array(4), filename: 'x.tif' })).toBe('tiff')
    expect(detect({ bytes: new Uint8Array(4), mime: 'image/tiff' })).toBe('tiff')
    expect(detect({ bytes: enc('{\\rtf1 x}'), mime: 'application/octet-stream' })).toBe('rtf')
  })
})
