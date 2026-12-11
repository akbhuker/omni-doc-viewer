import { describe, it, expect, vi } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { registerRenderer } from '../../src/core/registry'
import { RenderError } from '../../src/core/types'
import { buildOle } from '../unit/_ole-fixture'

describe('renderDocument result', () => {
  it('exposes the rendered bytes and the filename so callers can download/print without re-fetching', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const file = new File(['hello world'], 'notes.txt', { type: 'text/plain' })

    const result = await renderDocument({ container, source: file })

    expect(result.type).toBe('text')
    expect(result.filename).toBe('notes.txt')
    expect(new TextDecoder().decode(result.bytes)).toBe('hello world')
    result.destroy()
  })

  it('accepts an onWarning callback (used by renderers to report recoverable problems)', async () => {
    const container = document.createElement('div')
    const onWarning = vi.fn()
    const result = await renderDocument({
      container,
      source: new File(['x'], 'a.txt'),
      onWarning,
    })
    expect(result.type).toBe('text')
    expect(onWarning).not.toHaveBeenCalled()
  })
})

describe('renderDocument: password-protected Office files', () => {
  const encrypted = (dirSector = 0) =>
    buildOle({ streams: ['EncryptionInfo', 'EncryptedPackage'], dirSector })
  const mount = () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    return container
  }

  for (const filename of ['a.docx', 'a.xlsx', 'a.pptx']) {
    it(`rejects ${filename} with OFFICE_ENCRYPTED before loading the renderer`, async () => {
      const onError = vi.fn()
      const err = await renderDocument({
        container: mount(),
        source: new File([encrypted(40)], filename),
        onError,
      }).catch((e) => e)
      expect(err).toBeInstanceOf(RenderError)
      expect(err.code).toBe('OFFICE_ENCRYPTED')
      expect(err.format).toBe(filename.split('.')[1])
      expect(onError).toHaveBeenCalledWith(err)
    })
  }

  it('rejects when the format comes from the bytes alone', async () => {
    const err = await renderDocument({ container: mount(), source: new File([encrypted()], 'blob') }).catch(
      (e) => e,
    )
    expect(err).toBeInstanceOf(RenderError)
    expect(err.code).toBe('OFFICE_ENCRYPTED')
  })

  it('is not swallowed by the fallback option', async () => {
    const err = await renderDocument({
      container: mount(),
      source: new File([encrypted()], 'a.docx'),
      fallback: 'text',
    }).catch((e) => e)
    expect(err.code).toBe('OFFICE_ENCRYPTED')
    const err2 = await renderDocument({
      container: mount(),
      source: new File([encrypted()], 'blob'),
      fallback: 'text',
    }).catch((e) => e)
    expect(err2.code).toBe('OFFICE_ENCRYPTED')
  })

  it('lets a per-call renderer override handle encrypted files', async () => {
    const render = vi.fn(async () => ({ type: 'docx' as const, meta: { type: 'docx' as const }, destroy() {} }))
    const result = await renderDocument({
      container: mount(),
      source: new File([encrypted()], 'a.docx'),
      renderers: { docx: async () => ({ render }) },
    })
    expect(render).toHaveBeenCalled()
    expect(result.type).toBe('docx')
  })

  it('lets a globally registered renderer handle encrypted files', async () => {
    const render = vi.fn(async () => ({ type: 'xlsx' as const, meta: { type: 'xlsx' as const }, destroy() {} }))
    const unregister = registerRenderer('xlsx', async () => ({ render }))
    try {
      await renderDocument({ container: mount(), source: new File([encrypted()], 'a.xlsx') })
      expect(render).toHaveBeenCalled()
    } finally {
      unregister()
    }
  })

  it('does not affect non-Office types or unencrypted files', async () => {
    const result = await renderDocument({
      container: mount(),
      source: new File([encrypted()], 'a.txt'),
    })
    expect(result.type).toBe('text')
    result.destroy()
  })
})
