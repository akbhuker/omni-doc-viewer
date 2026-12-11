import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('dompurify')
  vi.resetModules()
})

async function withPurify(stub: unknown) {
  vi.resetModules()
  vi.doMock('dompurify', () => ({ default: stub }))
  return (await import('../../src/core/sanitize')).loadSanitizer()
}

describe('loadSanitizer', () => {
  it('rejects a DOMPurify that reports support but returns the markup untouched', async () => {
    await expect(withPurify({ isSupported: true, sanitize: (s: string) => s })).rejects.toThrow(/does not work/)
  })

  it('rejects an unsupported DOMPurify', async () => {
    await expect(withPurify({ isSupported: false, sanitize: (s: string) => s })).rejects.toThrow(/does not work/)
  })

  it('returns a DOMPurify that removes scripts and event handlers', async () => {
    const stub = { isSupported: true, sanitize: () => '<b>ok</b><img src="x">' }
    expect(await withPurify(stub)).toBe(stub)
  })
})
