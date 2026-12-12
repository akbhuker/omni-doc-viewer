import { describe, it, expect, afterEach } from 'vitest'
import { renderDocument } from '../../src/core/render'
import { decodeText } from '../../src/core/renderers/text'
import { getInjectedCss } from '../../src/core/styles'
import type { RenderResult } from '../../src/core'

let result: RenderResult | undefined
afterEach(() => {
  result?.destroy()
  result = undefined
  document.body.replaceChildren()
})
async function show(src: string) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  result = await renderDocument({ container, source: new File([src], 'a.txt') })
  return container
}
const chunks = (c: Element) => [...c.querySelectorAll('pre.odv-text-chunk')]
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n')

describe('text renderer', () => {
  it('keeps decodeText exported from text.ts', () => {
    expect(decodeText(new TextEncoder().encode('héllo'))).toBe('héllo')
  })

  it('renders a short file as one <pre> with the exact text', async () => {
    const c = await show('hello\nworld\n')
    expect(chunks(c)).toHaveLength(1)
    expect(chunks(c)[0]!.textContent).toBe('hello\nworld')
  })

  it('splits a long file into chunks that join back to the original lines', async () => {
    const src = lines(2500)
    const c = await show(src + '\n')
    expect(chunks(c).length).toBeGreaterThan(1)
    expect(chunks(c).map((p) => p.textContent).join('\n')).toBe(src)
  })

  it('never ends a chunk on a blank line (a trailing newline would not render)', async () => {
    const src = Array.from({ length: 3000 }, (_, i) => (i % 1000 === 999 && i < 2999 ? '' : `l${i}`)).join('\n')
    const c = await show(src)
    for (const p of chunks(c).slice(0, -1)) expect(p.textContent!.endsWith('\n')).toBe(false)
    expect(chunks(c).map((p) => p.textContent).join('\n')).toBe(src)
  })

  it('normalizes CRLF and wraps, with content-visibility lifted for print', async () => {
    const c = await show('a\r\nb\r\n')
    expect(chunks(c)[0]!.textContent).toBe('a\nb')
    const css = getInjectedCss()
    expect(css).toMatch(/\.odv-text-chunk\{[^}]*white-space:pre-wrap/)
    expect(css).toMatch(/@media print\{[^}]*\.odv-text-chunk\{content-visibility:visible/)
  })

  it('searches across chunks', async () => {
    const c = await show(lines(2500).replace('line 2000', 'needle 2000'))
    expect(c.querySelectorAll('pre')).not.toHaveLength(1)
    expect((await result!.search!.search('needle')).total).toBe(1)
  })
})
