import { describe, it, expect, vi } from 'vitest'
import type { RenderError } from '../../src/core/types'

// Encrypted OLE containers are normally caught earlier by detection; this covers
// what reaches SheetJS anyway (e.g. an encrypted .xls), where read() throws a plain Error.
describe('xlsx renderer: encrypted workbooks', () => {
  async function renderWith(message: string): Promise<unknown> {
    vi.resetModules()
    vi.doMock('@e965/xlsx', () => ({
      read: () => {
        throw new Error(message)
      },
    }))
    const { render } = await import('../../src/core/renderers/xlsx')
    const container = document.createElement('div')
    return render({ container, bytes: new Uint8Array(4), options: {}, warn: () => {} } as any).catch((e: unknown) => e)
  }

  it.each(['File is password-protected', 'Unsupported encryption scheme'])('maps "%s" to OFFICE_ENCRYPTED', async (msg) => {
    const err = (await renderWith(msg)) as RenderError
    expect(err.name).toBe('RenderError')
    expect(err.code).toBe('OFFICE_ENCRYPTED')
    expect(err.format).toBe('xlsx')
    expect(err.message).toBe('This workbook is password-protected and cannot be opened in the browser.')
    expect((err.details as { cause: Error }).cause.message).toBe(msg)
  })

  it('rethrows unrelated read errors untouched', async () => {
    const err = (await renderWith('bad zip')) as Error
    expect(err.message).toBe('bad zip')
    expect((err as RenderError).code).toBeUndefined()
  })
})
