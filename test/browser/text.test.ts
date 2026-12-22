/** Real-browser checks for the chunked plain-text view: open time, copy, search scroll, print. */
import { describe, it, expect, afterEach } from 'vitest'
import { copiedText } from '../helpers/copy'
import { createViewer, renderDocument, type ViewerController, type RenderResult } from '../../src/core'

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
const log = (n: number, f: (i: number) => string = (i) => `2026-01-01 00:00:00 INFO w${i % 8} id=${i} status=200`) =>
  Array.from({ length: n }, (_, i) => f(i)).join('\n')

let stage: HTMLDivElement
let viewer: ViewerController | undefined
let result: RenderResult | undefined
function mount() {
  stage = document.createElement('div')
  stage.style.cssText = 'width:600px;height:500px;overflow:auto;position:relative'
  const host = document.createElement('div')
  stage.appendChild(host)
  document.body.appendChild(stage)
  return { stage, host }
}
afterEach(() => {
  viewer?.destroy()
  result?.destroy()
  viewer = result = undefined
  stage?.remove()
  getSelection()?.removeAllRanges()
})

describe('text view: large files', () => {
  it('opens a ~10 MB, 200 000-line log without laying out every line', async () => {
    const src = log(200_000)
    expect(src.length).toBeGreaterThan(8_000_000)
    const { host } = mount()
    const t0 = performance.now()
    result = await renderDocument({ container: host, source: new File([src], 'big.log') })
    void host.offsetHeight
    await frame()
    const ms = performance.now() - t0
    // Baseline in the same run: the same text as one <pre> (the old layout). Comparing
    // against it, not a fixed number of ms, keeps the check honest on a busy machine.
    const old = document.createElement('pre')
    old.style.cssText = 'white-space:pre-wrap;font:13px/1.6 monospace;margin:0'
    const b0 = performance.now()
    old.textContent = src
    stage.appendChild(old)
    void old.offsetHeight
    await frame()
    const baseline = performance.now() - b0
    old.remove()
    console.log(`PERF text ${src.length} chars, 200k lines: ${ms.toFixed(0)} ms (one <pre>: ${baseline.toFixed(0)} ms)`)
    expect(ms).toBeLessThan(baseline * 0.6)
    expect(ms).toBeLessThan(60_000) // a safety net only: the comparison above is what a busy machine cannot fool
    const pre = host.querySelectorAll('pre')
    expect(pre.length).toBeGreaterThan(50)
    // Estimated total height is close to the real one for unwrapped lines (20.8px each).
    expect(Math.abs(stage.scrollHeight - 200_000 * 20.8)).toBeLessThan(200_000 * 20.8 * 0.02 + 64)
  })

  it('keeps wrapping, and select-all copies the exact text', async () => {
    const src = log(3000, (i) => (i === 1500 ? 'wrap '.repeat(200) : `line ${i}`))
    const { host } = mount()
    result = await renderDocument({ container: host, source: new File([src], 'a.txt') })
    const long = [...host.querySelectorAll('pre')].find((p) => p.textContent!.includes('wrap wrap'))!
    expect(long.scrollWidth).toBeLessThanOrEqual(long.clientWidth + 1)
    expect(long.getBoundingClientRect().height).toBeGreaterThan(21 * 20)
    const sel = getSelection()!
    sel.selectAllChildren(host)
    // Firefox leaves chunks the browser is skipping out of Selection.toString(); the copy handler restores them.
    expect(copiedText()).toBe(src)
  })

  it('brings a far search match into the viewport (and on a wrapped line)', async () => {
    const src = log(60_000, (i) => (i === 45_000 ? `${'pad '.repeat(150)}unique-needle-token tail` : `line ${i} some text`))
    const { stage, host } = mount()
    viewer = createViewer({ host, scrollElement: stage, pagination: false })
    await viewer.load(new File([src], 'far.log'))
    expect(await viewer.search('unique-needle-token')).toBe(1)
    await frame()
    await frame()
    const r = ([...(CSS as any).highlights.get('odv-search-active')][0] as Range).getBoundingClientRect()
    const s = stage.getBoundingClientRect()
    expect(r.height).toBeGreaterThan(5)
    expect(r.top).toBeGreaterThanOrEqual(s.top)
    expect(r.bottom).toBeLessThanOrEqual(s.bottom)
    expect(stage.scrollTop).toBeGreaterThan(700_000)
  })

  it('reports every match of a very common term without overflowing the stack', async () => {
    const src = log(150_000, (i) => `ok ${i}`)
    const { host } = mount()
    result = await renderDocument({ container: host, source: new File([src], 'm.log') })
    expect((await result.search!.search('ok')).total).toBe(150_000)
  })
})
