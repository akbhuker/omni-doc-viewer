import { describe, it, expect } from 'vitest'
import { decodeText } from '../../src/core/encoding'
import { decodeText as reexported } from '../../src/core/renderers/text'

const utf16le = (s: string, bom = false): Uint8Array => {
  const out: number[] = bom ? [0xff, 0xfe] : []
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff, s.charCodeAt(i) >> 8)
  return Uint8Array.from(out)
}
const utf16be = (s: string, bom = false): Uint8Array => {
  const out: number[] = bom ? [0xfe, 0xff] : []
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) >> 8, s.charCodeAt(i) & 0xff)
  return Uint8Array.from(out)
}
const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s)
const concat = (...p: Uint8Array[]): Uint8Array => Uint8Array.from(p.flatMap((a) => [...a]))

describe('decodeText', () => {
  it('is re-exported from renderers/text', () => {
    expect(reexported).toBe(decodeText)
  })

  it('decodes UTF-8 and strips the BOM', () => {
    expect(decodeText(utf8('héllo — ✓'))).toBe('héllo — ✓')
    expect(decodeText(concat(Uint8Array.from([0xef, 0xbb, 0xbf]), utf8('hi')))).toBe('hi')
  })

  it('handles empty input', () => {
    expect(decodeText(new Uint8Array(0))).toBe('')
  })

  it('decodes UTF-16LE / UTF-16BE by BOM and strips it', () => {
    expect(decodeText(utf16le('a,b\n1,é\n', true))).toBe('a,b\n1,é\n')
    expect(decodeText(utf16be('a,b\n1,é\n', true))).toBe('a,b\n1,é\n')
  })

  it('detects BOM-less ASCII UTF-16 (valid UTF-8 full of NULs)', () => {
    expect(decodeText(utf16le('name,age\nada,36\n'))).toBe('name,age\nada,36\n')
    expect(decodeText(utf16be('name,age\nada,36\n'))).toBe('name,age\nada,36\n')
  })

  it('detects BOM-less non-Latin UTF-16 with spaces/newlines', () => {
    const s = 'Привет мир\nпривет мир\nещё строка\n'
    expect(decodeText(utf16le(s))).toBe(s)
  })

  it('falls back to windows-1252 for Latin-1 style bytes', () => {
    // "café – “x”" : é=E9, en dash=96, curly quotes=93/94 in windows-1252
    const bytes = Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x96, 0x20, 0x93, 0x78, 0x94])
    expect(decodeText(bytes)).toBe('café – “x”')
  })

  it('keeps a mostly-valid UTF-8 file with a few corrupt bytes as UTF-8', () => {
    const good = utf8('Zażółć gęślą jaźń — ünïcödé '.repeat(20))
    const bytes = concat(good, Uint8Array.from([0xff]), good)
    const text = decodeText(bytes)
    expect(text).toContain('Zażółć gęślą jaźń')
    expect(text).toContain('�')
    expect(text).not.toContain('Å')
  })

  it('does not treat a UTF-8 file with a few stray NULs as UTF-16', () => {
    const bytes = concat(utf8('line one\n'.repeat(50)), Uint8Array.from([0]), utf8('tail\n'))
    expect(decodeText(bytes)).toContain('line one')
  })

  it('stays fast on large input', () => {
    const big = new Uint8Array(50 * 1024 * 1024).fill(0x61)
    const t0 = performance.now()
    expect(decodeText(big).length).toBe(big.length)
    big[big.length - 1] = 0xe9 // force the fallback path
    expect(decodeText(big).length).toBe(big.length)
    expect(performance.now() - t0).toBeLessThan(5000)
  })
})
