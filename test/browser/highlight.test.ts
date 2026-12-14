/**
 * The highlighter with very many matches. `Highlight.add` is quadratic in WebKit, so the painter must not
 * call it per range (150 000 matches took ~15 s there); slices are built with the constructor instead.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createHighlighter } from '../../src/core'

const registry = (CSS as unknown as { highlights?: Map<string, { size: number }> }).highlights
let pre: HTMLPreElement | undefined
afterEach(() => pre?.remove())

/** `n` two-character ranges ("ok") inside one text node. */
function ranges(n: number): Range[] {
  pre = document.createElement('pre')
  pre.textContent = 'ok\n'.repeat(n)
  document.body.appendChild(pre)
  const node = pre.firstChild!
  return Array.from({ length: n }, (_, i) => {
    const r = document.createRange()
    r.setStart(node, i * 3)
    r.setEnd(node, i * 3 + 2)
    return r
  })
}
const painted = (): number => [...(registry?.entries() ?? [])].filter(([k]) => k.startsWith('odv-test')).reduce((n, [, h]) => n + h.size, 0)

describe('highlighter with many matches', () => {
  it.skipIf(!registry || typeof (globalThis as { Highlight?: unknown }).Highlight !== 'function')(
    'paints 150 000 ranges quickly, in slices, and clear() removes every slice',
    () => {
      const all = ranges(150_000)
      const h = createHighlighter('odv-test')
      expect(h.mode).toBe('css-highlight')
      const t0 = performance.now()
      h.set(all.map((range, i) => ({ range, active: i === 7 })))
      const ms = performance.now() - t0
      expect(ms).toBeLessThan(3000) // WebKit with `add` in a loop: ~15 s
      expect(registry!.get('odv-test')!.size).toBe(20_000)
      expect(registry!.get('odv-test-active')!.size).toBe(1)
      expect(painted()).toBe(150_000 + 1)
      // A second set replaces the first completely, including slices it no longer needs.
      h.set(all.slice(0, 5).map((range) => ({ range })))
      expect(painted()).toBe(5)
      h.clear()
      expect(painted()).toBe(0)
    },
  )

  it.skipIf(!!registry && typeof (globalThis as { Highlight?: unknown }).Highlight === 'function')('falls back to <mark> elements without the Custom Highlight API', () => {
    const all = ranges(50)
    const h = createHighlighter('odv-test')
    expect(h.mode).toBe('mark')
    h.set(all.map((range) => ({ range })))
    expect(pre!.querySelectorAll('mark.odv-hl')).toHaveLength(50)
    h.clear()
    expect(pre!.querySelectorAll('mark')).toHaveLength(0)
  })
})
