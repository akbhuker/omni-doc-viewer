import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'
import { PNG_1X1 } from '../helpers/epub-fixtures'

let result: RenderResult | undefined
let container: HTMLDivElement
beforeEach(() => {
  container = document.createElement('div')
  container.style.width = '800px'
  document.body.appendChild(container)
  delete (window as any).__pwn
})
afterEach(() => {
  result?.destroy()
  result = undefined
  container.remove()
})

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
const open = (rtf: string, extra: Record<string, unknown> = {}) =>
  renderDocument({ container, source: new File([new TextEncoder().encode(rtf)], 'doc.rtf'), ...extra })

describe('rtf in a real browser', () => {
  it('lays out a readable page and decodes embedded pictures', async () => {
    result = await open(
      `{\\rtf1\\ansi{\\fonttbl{\\f0\\froman Times New Roman;}}\\pard\\qr{\\b\\fs40 Heading}\\par Body text {\\pict\\pngblip\\picwgoal300\\pichgoal300 ${hex(PNG_1X1)}}\\par}`,
    )
    const page = container.querySelector<HTMLElement>('.odv-rtf-page')!
    expect(page.getBoundingClientRect().width).toBeGreaterThan(300)
    expect(page.getBoundingClientRect().width).toBeLessThanOrEqual(800)
    const img = container.querySelector('img')!
    await img.decode()
    expect(img.naturalWidth).toBe(1)
    expect(img.getBoundingClientRect().width).toBe(20) // 300 twips = 20 CSS px
    expect(getComputedStyle(container.querySelector('p')!).textAlign).toBe('right')
    const bold = Array.from(container.querySelectorAll<HTMLElement>('span')).find((s) => s.textContent === 'Heading')!
    expect(getComputedStyle(bold).fontWeight).toBe('700')
    expect(parseFloat(getComputedStyle(bold).fontSize)).toBeCloseTo(26.67, 1) // 20pt
  })

  it('keeps hostile text inert, never requests anything, and searches', async () => {
    result = await open(
      '{\\rtf1\\ansi <img src="https://evil.test/x.png" onerror="window.__pwn=1"> needle {\\field{\\*\\fldinst HYPERLINK "javascript:window.__pwn=2"}{\\fldrslt click}}\\par}',
    )
    await new Promise((r) => setTimeout(r, 300))
    expect(container.querySelector('img, script')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
    expect(performance.getEntriesByType('resource').some((e) => e.name.includes('evil.test'))).toBe(false)
    expect((window as any).__pwn).toBeUndefined()
    const found = await result.search!.search('needle')
    expect(found.total).toBe(1)
  })

  it('opens big and broken files without freezing', async () => {
    const t0 = performance.now()
    for (const rtf of ['{'.repeat(500_000) + 'x', '{\\rtf1 ' + '{\\b '.repeat(200_000), '{\\rtf1 {\\pict\\pngblip\\bin2147483647 abc}} done', '{\\rtf1 ' + 'word\\par '.repeat(50_000) + '}']) {
      const r = await open(rtf)
      expect(r.pages).toHaveLength(1)
      r.destroy()
    }
    expect(performance.now() - t0).toBeLessThan(15_000)
  })
})
