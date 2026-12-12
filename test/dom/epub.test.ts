import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { resolveZipPath } from '../../src/core/renderers/epub'
import type { RenderResult } from '../../src/core/types'
import { makeEpub } from '../helpers/epub-fixtures'

let container: HTMLDivElement
let result: RenderResult | undefined
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
})

const open = async (bytes: Uint8Array, extra: { onWarning?: (code: string) => void } = {}) =>
  renderDocument({ container, source: new File([bytes.slice()], 'book.epub'), onWarning: (w) => extra.onWarning?.(w.code) })
const reject = (bytes: Uint8Array) =>
  renderDocument({ container, source: new File([bytes.slice()], 'book.epub') }).then(
    () => 'ok',
    (e) => (e as { code?: string }).code ?? String(e),
  )

describe('resolveZipPath', () => {
  it('resolves relative to the referring file and decodes percent escapes', () => {
    expect(resolveZipPath('OEBPS/ch1.xhtml', 'img/a%20b.png')).toBe('OEBPS/img/a b.png')
    expect(resolveZipPath('OEBPS/text/ch1.xhtml', '../img/a.png#frag')).toBe('OEBPS/img/a.png')
    expect(resolveZipPath('OEBPS/ch1.xhtml', './x/./y.png?v=1')).toBe('OEBPS/x/y.png')
    expect(resolveZipPath('OEBPS/ch1.xhtml', '/root.png')).toBe('root.png')
    expect(resolveZipPath('', 'OEBPS/content.opf')).toBe('OEBPS/content.opf')
  })
  it('refuses anything that leaves the zip or is not a zip path', () => {
    for (const bad of ['../../etc/passwd', '../../x.png', '%2e%2e/%2e%2e/x.png', '..%2f..%2fx.png', 'a/../../../x', 'http://evil/x.png', 'javascript:alert(1)', '//evil/x.png', 'data:image/png;base64,AA==', '', '#frag', '%00x', '%zz']) {
      expect(resolveZipPath('OEBPS/ch1.xhtml', bad), bad).toBeUndefined()
    }
    expect(resolveZipPath('ch1.xhtml', '../x.png')).toBeUndefined()
    expect(resolveZipPath('OEBPS/ch1.xhtml', '..\\..\\x.png')).toBeUndefined()
  })
})

describe('epub renderer', () => {
  it('makes one page element per linear spine item and skips linear="no" items', async () => {
    const bytes = await makeEpub({
      chapters: [
        { path: 'OEBPS/c1.xhtml', xhtml: '<h1>One</h1><p>first chapter</p>' },
        { path: 'OEBPS/c2.xhtml', xhtml: '<p>second chapter</p>' },
        { path: 'OEBPS/notes.xhtml', xhtml: '<p>hidden notes</p>', linear: false },
      ],
    })
    result = await open(bytes)
    expect(result.type).toBe('epub')
    expect(result.meta.pageCount).toBe(2)
    expect(result.pages).toHaveLength(2)
    expect(result.pages![0]!.textContent).toContain('first chapter')
    expect(result.pages![1]!.textContent).toContain('second chapter')
    expect(container.textContent).not.toContain('hidden notes')
    expect(result.search).toBeDefined()
    const found = await result.search!.search('second')
    expect(found.total).toBe(1)
    expect(found.matches[0]!.page).toBe(2)
  })

  it('falls back to plain text, never unsanitized markup, when the sanitizer is unavailable', async () => {
    // happy-dom cannot run DOMPurify (see loadSanitizer), which is exactly that situation.
    const warnings: string[] = []
    const bytes = await makeEpub({
      chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>Hello <b>world</b></p><script>window.pwned=1</script><img src="https://evil.test/x.png" onerror="window.pwned=2"/>' }],
    })
    result = await open(bytes, { onWarning: (c) => warnings.push(c) })
    expect(warnings).toContain('epub/unsanitized')
    expect(container.querySelector('script, img, b')).toBeNull()
    expect(container.textContent).toContain('Hello world')
    expect(container.textContent).not.toContain('pwned')
    expect((window as any).pwned).toBeUndefined()
  })

  it('reports EPUB_ENCRYPTED for DRM but accepts obfuscated fonts', async () => {
    const enc = (uri: string, alg = 'http://www.w3.org/2001/04/xmlenc#aes128-cbc') =>
      `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="${alg}"/><enc:CipherData><enc:CipherReference URI="${uri}"/></enc:CipherData></enc:EncryptedData></encryption>`
    const chapters = [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>text</p>' }]
    expect(await reject(await makeEpub({ chapters, encryptionXml: enc('OEBPS/c1.xhtml') }))).toBe('EPUB_ENCRYPTED')
    expect(await reject(await makeEpub({ chapters, encryptionXml: enc('OEBPS/img/cover.jpg') }))).toBe('EPUB_ENCRYPTED')
    const fonts = await makeEpub({ chapters, encryptionXml: enc('OEBPS/fonts/a.otf', 'http://www.idpf.org/2008/embedding') })
    result = await open(fonts)
    expect(result.pages).toHaveLength(1)
  })

  it('reports EPUB_INVALID for broken containers', async () => {
    const chapters = [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>text</p>' }]
    expect(await reject(await makeEpub({ chapters, omitOpf: true }))).toBe('EPUB_INVALID')
    expect(await reject(await makeEpub({ chapters, containerXml: '<container><oops' }))).toBe('EPUB_INVALID')
    expect(await reject(await makeEpub({ chapters, containerXml: '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="../../outside.opf"/></rootfiles></container>' }))).toBe('EPUB_INVALID')
    expect(await reject(await makeEpub({ chapters: [] }))).toBe('EPUB_INVALID')
    expect(await reject(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 1, 2, 3]))).toBe('EPUB_INVALID')
    // Not a zip at all, but forced to be an EPUB.
    const forced = await renderDocument({ container, source: new File([new TextEncoder().encode('hello')], 'x.epub') }).then(() => 'ok', (e) => (e as { code?: string }).code)
    expect(forced).toBe('EPUB_INVALID')
  })

  it('detects an EPUB without a filename', async () => {
    const bytes = await makeEpub({ chapters: [{ path: 'OEBPS/c1.xhtml', xhtml: '<p>x</p>' }] })
    result = await renderDocument({ container, source: new Blob([bytes.slice()]) })
    expect(result.type).toBe('epub')
  })
})
