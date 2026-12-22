/**
 * Real-browser checks for the chunked code view: speed, node count, copy,
 * horizontal scroll with the sticky gutter, search into content-visibility
 * chunks, zoom and print.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { commands } from 'vitest/browser'
import { copiedText } from '../helpers/copy'
import { createViewer, renderDocument, type ViewerController, type RenderResult } from '../../src/core'
import { getInjectedCss } from '../../src/core/styles'
import { DEFAULT_MAX_HIGHLIGHT } from '../../src/core/renderers/code-highlight'

function sample(lines: number): string {
  const out: string[] = []
  for (let i = 0; out.length < lines; i++) {
    out.push(`export function handler${i}(req, res) {`, `  const value = req.params.id + ${i} // comment ${i}`, `  return res.send({ ok: true, name: "item ${i}", n: ${i} })`, '}', '')
  }
  return out.slice(0, lines).join('\n') + '\n'
}

let stage: HTMLDivElement
let viewer: ViewerController | undefined
let result: RenderResult | undefined
function mount(): { stage: HTMLDivElement; host: HTMLDivElement } {
  stage = document.createElement('div')
  stage.style.cssText = 'width:360px;height:600px;overflow:auto;position:relative'
  const host = document.createElement('div')
  stage.appendChild(host)
  document.body.appendChild(stage)
  return { stage, host }
}
afterEach(() => {
  viewer?.destroy()
  result?.destroy()
  viewer = undefined
  result = undefined
  stage?.remove()
  getSelection()?.removeAllRanges()
})
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
const lines = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n')

/**
 * The upper limit for a timing check: `floor` ms on a quiet machine (a generous safety net), or `factor` times the
 * control, whichever is larger. The control is the same work on a fraction of the text, timed in the same test, so a
 * busy machine slows both and the limit moves with it; a slowdown that grows with the size of the text (the thing these
 * tests guard against) still fails, because it stays out of proportion to the control.
 */
const limit = (floor: number, control: { ms: number }, factor: number): number => Math.max(floor, control.ms * factor)

describe('code view: performance', () => {
  it('renders 100 000 lines fast with a few hundred nodes', async () => {
    const text = sample(100_000)
    const control = await timed(sample(5_000), 'control.js') // 1/20 of the text, plain too
    const { host } = mount()
    const t0 = performance.now()
    result = await renderDocument({ container: host, source: new File([text], 'big.js') })
    void host.offsetHeight // force layout
    await frame()
    const ms = performance.now() - t0
    const nodes = host.querySelectorAll('*').length
    console.log(`PERF 100k-line js (${text.length} chars, plain: over the highlight cap): ${ms.toFixed(0)} ms, ${nodes} elements`)
    expect(nodes).toBeLessThan(1500)
    // The element count is what keeps this fast; time only guards against a pathological regression
    // (about 100 ms idle). 20 times the text may cost 60 times the control (it is linear, plus layout), never more.
    expect(ms, `100k lines vs. 5k lines (${control.ms.toFixed(0)} ms)`).toBeLessThan(limit(10_000, control, 60))
    // Total height is exact: 100k lines of 21px plus the 32px padding.
    const pre = host.querySelector('.odv-code') as HTMLElement
    expect(Math.abs(pre.scrollHeight - (100_000 * 21 + 32))).toBeLessThanOrEqual(2)
  })

  // Measured in Chrome on an idle machine (highlight + render + first layout): JS ~0.9 us per character, pretty-printed
  // JSON ~1.2 us, so the 300 000 default cap costs ~0.35-0.45 s and was chosen to stay under ~0.7 s. The full browser
  // suite runs files in parallel (and CI machines vary), which slows single samples 2-4x, so the hard limits here are
  // generous: they catch an order-of-magnitude regression, not a few hundred ms. Best of three samples. On a busy
  // machine the limit grows with a control (a tenth of the text, timed in the same test): see `limit`.
  const BUDGET_MS = 8000 // best of three; idle numbers are in the comment above, this only catches a hang-level regression
  const json = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: i, name: `item ${i}`, tags: ['a', 'b'], ok: true, v: i * 1.5, nested: { x: i, y: 'text' } })))
  const prettyJson = (chars: number) => {
    let n = 100
    let t = JSON.stringify(JSON.parse(json(n)), null, 2)
    while (t.length < chars) {
      n = Math.ceil(n * Math.max(1.05, (chars / t.length) * 1.02))
      t = JSON.stringify(JSON.parse(json(n)), null, 2)
    }
    return json(n)
  }
  async function best(src: string, file: string, control: { ms: number }) {
    const budget = () => limit(BUDGET_MS, control, 30)
    let r = await timed(src, file)
    for (let i = 0; i < 2 && r.ms >= budget(); i++) {
      const again = await timed(src, file)
      if (again.ms < r.ms) r = again
    }
    return r
  }
  async function timed(src: string, file: string) {
    // Local to this call (not the file's `result` / `stage`): if the test ever timed out, this would still be running
    // while the next test uses those, and would tear down the next test's document.
    const { stage: box, host } = mount()
    const t0 = performance.now()
    const rendered = await renderDocument({ container: host, source: new File([src], file) })
    void host.offsetHeight
    await frame()
    const ms = performance.now() - t0
    const highlighted = host.querySelector('[class*="odv-tk-"]') !== null
    const text = [...host.querySelectorAll('.odv-code-text')].map((c) => c.textContent).join('\n')
    rendered.destroy()
    box.remove()
    return { ms, highlighted, text }
  }

  it('highlights a file at the default cap within budget (JS)', async () => {
    expect(DEFAULT_MAX_HIGHLIGHT).toBe(300_000)
    const src = sample(100_000).slice(0, DEFAULT_MAX_HIGHLIGHT)
    const control = await timed(src.slice(0, DEFAULT_MAX_HIGHLIGHT / 10), 'control.js') // a tenth of the text, highlighted too
    expect(control.highlighted).toBe(true)
    const r = await best(src, 'mid.js', control)
    console.log(`PERF highlighted js ${src.length} chars: ${r.ms.toFixed(0)} ms (a tenth: ${control.ms.toFixed(0)} ms)`)
    expect(r.highlighted).toBe(true)
    expect(r.ms, `${src.length} chars vs. a tenth of them (${control.ms.toFixed(0)} ms)`).toBeLessThan(limit(BUDGET_MS, control, 30))
  })

  it('highlights pretty-printed JSON at the default cap within budget', async () => {
    const raw = prettyJson(DEFAULT_MAX_HIGHLIGHT - 20_000)
    const pretty = JSON.stringify(JSON.parse(raw), null, 2)
    expect(pretty.length).toBeLessThanOrEqual(DEFAULT_MAX_HIGHLIGHT)
    expect(pretty.length).toBeGreaterThan(DEFAULT_MAX_HIGHLIGHT * 0.8)
    const control = await timed(prettyJson(DEFAULT_MAX_HIGHLIGHT / 10), 'control.json') // a tenth of the text, highlighted too
    expect(control.highlighted).toBe(true)
    const r = await best(raw, 'mid.json', control)
    console.log(`PERF highlighted json ${pretty.length} chars: ${r.ms.toFixed(0)} ms (a tenth: ${control.ms.toFixed(0)} ms)`)
    expect(r.highlighted).toBe(true)
    expect(r.text).toBe(pretty)
    expect(r.ms, `${pretty.length} chars vs. a tenth of them (${control.ms.toFixed(0)} ms)`).toBeLessThan(limit(BUDGET_MS, control, 30))
  })

  it('renders a file above the cap plain, and quickly', async () => {
    const src = sample(100_000).slice(0, DEFAULT_MAX_HIGHLIGHT + 1_000)
    const control = await timed(src.slice(0, 30_000), 'control.js') // a tenth of the text, plain too
    const r = await timed(src, 'over.js')
    console.log(`PERF plain js ${src.length} chars: ${r.ms.toFixed(0)} ms (a tenth: ${control.ms.toFixed(0)} ms)`)
    expect(r.highlighted).toBe(false)
    // ~25-40 ms idle; the point is that it skips highlighting (checked above)
    expect(r.ms, `${src.length} chars vs. a tenth of them (${control.ms.toFixed(0)} ms)`).toBeLessThan(limit(5_000, control, 30))
    expect(r.text).toBe(src)
  })
})

describe('code view: selection and copy', () => {
  for (const [name, file] of [['plain', 'a.unknown'], ['highlighted', 'a.js']] as const) {
    it(`copies code without line numbers and with exact newlines across chunks (${name})`, async () => {
      const src = lines(620, (i) => (i % 7 === 0 ? '' : i % 5 === 0 ? `  const v${i} = ${i} // c` : `function f${i}() { return ${i} }`))
      const { host } = mount()
      const warnings: unknown[] = []
      result = await renderDocument({ container: host, source: new File([src], file), type: 'code', onWarning: (w) => warnings.push(w) })
      const pre = host.querySelector('.odv-code') as HTMLElement
      expect(!!pre.querySelector('.odv-tk-keyword'), JSON.stringify(warnings)).toBe(name === 'highlighted')
      const sel = getSelection()!
      sel.selectAllChildren(pre)
      // Firefox leaves chunks the browser is skipping out of Selection.toString(); the copy handler restores them.
      expect(copiedText()).toBe(src)

      // A selection that starts mid-line in chunk 1 and ends mid-line in chunk 2.
      const codes = [...pre.querySelectorAll('.odv-code-text')]
      const firstText = (el: Element) => document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!
      const r = document.createRange()
      r.setStart(firstText(codes[0]!), 3)
      r.setEnd(firstText(codes[1]!), 5) // line 251 starts with "function"
      sel.removeAllRanges()
      sel.addRange(r)
      const upTo251 = src.split('\n').slice(0, 250).join('\n').length + 1 + 5
      expect(copiedText()).toBe(src.slice(3, upTo251))
    })
  }
})

describe('code view: horizontal scroll and sticky gutter', () => {
  it('scrolls as one unit; every chunk spans the full width; the gutter stays at the left', async () => {
    const src = lines(700, (i) => (i === 300 ? `// ${'long '.repeat(120)}` : `short ${i}`))
    const { host } = mount()
    result = await renderDocument({ container: host, source: new File([src], 'w.js') })
    const pre = host.querySelector('.odv-code') as HTMLElement
    expect(pre.scrollWidth).toBeGreaterThan(pre.clientWidth + 200)
    const widths = new Set([...pre.querySelectorAll('.odv-code-chunk')].map((c) => Math.round(c.getBoundingClientRect().width)))
    expect(widths.size).toBe(1)
    expect([...widths][0]).toBeGreaterThanOrEqual(pre.scrollWidth - 1)

    pre.scrollLeft = 400
    await frame()
    const ln = pre.querySelector('.odv-code-ln') as HTMLElement
    expect(Math.abs(ln.getBoundingClientRect().left - pre.getBoundingClientRect().left)).toBeLessThan(2)
    // The gutter lines up with its code column (same height, same top).
    const code = ln.nextElementSibling as HTMLElement
    expect(Math.abs(ln.getBoundingClientRect().height - code.getBoundingClientRect().height)).toBeLessThan(1)
  })

  it('keeps line numbers aligned with their lines', async () => {
    const { host } = mount()
    result = await renderDocument({ container: host, source: new File([lines(40, (i) => `const a${i} = ${i}`)], 'a.js') })
    await frame()
    const pre = host.querySelector('.odv-code') as HTMLElement
    const ln = pre.querySelector('.odv-code-ln') as HTMLElement
    const code = pre.querySelector('.odv-code-text') as HTMLElement
    const r = document.createRange()
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
    let n = walker.nextNode()!
    // Find the text containing "a20 ".
    while (n && !n.textContent!.includes('a20 ')) n = walker.nextNode()!
    const idx = n.textContent!.indexOf('a20 ')
    r.setStart(n, idx)
    r.setEnd(n, idx + 3)
    const lnRect = document.createRange()
    lnRect.selectNodeContents(ln.firstChild!)
    const lineTop = r.getBoundingClientRect().top
    const expectedTop = ln.getBoundingClientRect().top + 19 * 21
    expect(Math.abs(lineTop - expectedTop)).toBeLessThan(6)
  })
})

describe('code view: search', () => {
  async function load(src: string, file: string, zoom = 1) {
    const { stage, host } = mount()
    viewer = createViewer({ host, scrollElement: stage, pagination: false })
    await viewer.load(new File([src], file), { type: 'code' })
    if (zoom !== 1) {
      viewer.setZoom(zoom)
      await frame()
    }
    return { stage, host }
  }
  const activeRect = (): DOMRect => {
    const hl = (CSS as any).highlights.get('odv-search-active')
    return ([...hl][0] as Range).getBoundingClientRect()
  }

  for (const zoom of [1, 1.5]) {
    it(`brings a match far down a 100k-line file into view despite content-visibility (zoom ${zoom})`, async () => {
      const src = lines(100_000, (i) => (i === 90_123 ? 'const needle = 1 // unique-needle-token' : `const value${i} = ${i}`))
      const { stage } = await load(src, 'far.js', zoom)
      expect(await viewer!.search('unique-needle-token')).toBe(1)
      await frame()
      await frame()
      const s = stage.getBoundingClientRect()
      const r = activeRect()
      expect(r.height).toBeGreaterThan(5)
      expect(r.top).toBeGreaterThanOrEqual(s.top)
      expect(r.bottom).toBeLessThanOrEqual(s.bottom)
      expect(stage.scrollTop).toBeGreaterThan(1_000_000 * zoom * 0.9 * 0.5)
    })
  }

  it('finds matches spanning highlighted tokens and scrolls to a far-right column', async () => {
    const src = lines(600, (i) => (i === 400 ? `const x = "${'pad '.repeat(150)}" // tail-marker` : `let y${i} = ${i}`))
    const { stage } = await load(src, 'w.js')
    expect(await viewer!.search('const x = "pad')).toBe(1)
    await frame()
    const pre = stage.querySelector('.odv-code') as HTMLElement
    expect(pre.querySelector('.odv-tk-keyword')).not.toBeNull()
    expect(await viewer!.search('tail-marker')).toBe(1)
    await frame()
    await frame()
    const r = activeRect()
    const p = pre.getBoundingClientRect()
    expect(r.left).toBeGreaterThanOrEqual(p.left)
    expect(r.right).toBeLessThanOrEqual(p.right + 1)
    expect(pre.scrollLeft).toBeGreaterThan(0)
    // Not hidden under the sticky gutter.
    const ln = pre.querySelector('.odv-code-ln') as HTMLElement
    expect(r.left).toBeGreaterThanOrEqual(ln.getBoundingClientRect().right - 1)
  })
})

describe('code view: print', () => {
  it('prints every chunk (content-visibility is lifted for print) and ships the token styles', async () => {
    const { host } = mount()
    result = await renderDocument({ container: host, source: new File([sample(3000)], 'p.js') })
    const css = getInjectedCss()
    expect(css).toMatch(/@media print\{[^}]*content-visibility:visible/)
    expect(css).toContain('.odv-tk-keyword')

    // Reproduce what print() does: the host's markup + injected styles in a document.
    const iframe = document.createElement('iframe')
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:300px;height:200px;border:0'
    document.body.appendChild(iframe)
    const d = iframe.contentDocument!
    d.open()
    d.write(`<!doctype html><html><head><style>${css}</style></head><body><div class="odv-print">${host.innerHTML}</div></body></html>`)
    d.close()
    await commands.emulateMedia('print')
    try {
      await frame()
      const chunks = [...d.querySelectorAll<HTMLElement>('.odv-code-chunk')]
      expect(chunks.length).toBe(12)
      const far = chunks[chunks.length - 1]!
      expect(iframe.contentWindow!.getComputedStyle(far).contentVisibility).toBe('visible')
      expect(far.checkVisibility({ contentVisibilityAuto: true })).toBe(true)
      expect(far.querySelector('.odv-code-text')!.textContent).toContain('handler')
      expect(d.body.innerText.length).toBeGreaterThan(100_000)
    } finally {
      await commands.emulateMedia(null)
      iframe.remove()
    }
  })
})
