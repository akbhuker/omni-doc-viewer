/**
 * The page stays responsive while a big TIFF page decodes. Timing, so it runs alone (see PERF_FILES in vitest.config.ts);
 * what the worker draws is compared pixel by pixel with the page-side decode in tiff-worker.test.ts.
 *
 * Every number is a ratio against a control measured in the same test: the same file decoded on the page. A slow or
 * busy machine makes the control longer, never the worker's numbers a verdict on their own.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'
import { makeTiff } from '../helpers/tiff-fixtures'
import bigUrl from '../fixtures/generated/big.tiff?url'

let scrollers: HTMLElement[] = []
let results: RenderResult[] = []
afterEach(() => {
  for (const r of results) r.destroy()
  for (const s of scrollers) s.remove()
  results = []
  scrollers = []
})

async function open(source: Uint8Array, worker: boolean) {
  const scroller = document.createElement('div')
  scroller.style.cssText = 'width:600px;height:700px;overflow-y:auto'
  const host = document.createElement('div')
  scroller.appendChild(host)
  document.body.appendChild(scroller)
  scrollers.push(scroller)
  const warnings: string[] = [] // shown in a failure message, so a CI run says why a page was not drawn
  const result = await renderDocument({
    container: host,
    source: new File([source.slice()], 'big.tiff'),
    tiff: { worker },
    onWarning: (w) => warnings.push(`${w.code}: ${w.message}`),
  })
  results.push(result)
  return { host, result, warnings }
}

describe('responsiveness while a 36-megapixel TIFF page decodes', () => {
  /**
   * Opens the big file and watches the page's main thread until the first page is on screen.
   *  - `longestTask`: Chromium only (Firefox and WebKit do not implement long tasks): the longest main-thread task.
   *  - `longestBeat`: the longest wait of a 5 ms timer, which a blocked main thread delays; the probe every engine is held to.
   *  - `secondBeat`: the second longest of those. On a busy machine WebKit stalled the page once, for 0.2 to 0.7 s, in the first draw into the big canvas
   *    right after the worker's buffer arrives (a single `putImageData` of a few rows, which takes 1 ms in isolation; it shrinks when
   *    the draw waits ~100 ms, so it looks like contention with the worker winding down, and no band size avoids it). A page blocked for real shows many long gaps, or one as long as
   *    the control's, so the worker is held to one such step and to nothing else (see the assertions).
   *  - `longestFrame`: the longest gap between animation frames; logged, and compared with the control only.
   */
  const measure = async (bytes: Uint8Array, worker: boolean) => {
    const warm = await open(makeTiff([{ width: 20, height: 20 }]), worker) // loads the renderer (and starts the worker script once) outside the measurement
    await vi.waitFor(() => expect(warm.host.querySelector('canvas')).not.toBeNull(), { timeout: 30_000, interval: 20 })
    warm.result.destroy()
    await new Promise((r) => setTimeout(r, 1000)) // let the garbage of the warm-up and of the previous run go first
    const longTasks: number[] = []
    const hasLongTasks = PerformanceObserver.supportedEntryTypes?.includes('longtask') ?? false
    const observer = new PerformanceObserver((list) => list.getEntries().forEach((e) => longTasks.push(e.duration)))
    if (hasLongTasks) observer.observe({ entryTypes: ['longtask'] })
    let probing = true
    let lastBeat = performance.now()
    let longestBeat = 0
    let secondBeat = 0
    const beat = (): void => {
      const now = performance.now()
      const gap = now - lastBeat
      if (gap > longestBeat) [secondBeat, longestBeat] = [longestBeat, gap]
      else secondBeat = Math.max(secondBeat, gap)
      lastBeat = now
      if (probing) setTimeout(beat, 5)
    }
    setTimeout(beat, 5)
    let lastFrame = performance.now()
    let longestFrame = 0
    const tick = (): void => {
      const now = performance.now()
      longestFrame = Math.max(longestFrame, now - lastFrame)
      lastFrame = now
      if (probing) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    const t0 = performance.now()
    const { host, result, warnings } = await open(bytes, worker)
    // Safety nets, not measurements: the page-side control decodes 36 megapixels on the main thread, which took close to a
    // minute in WebKit on a CI runner.
    await vi.waitFor(() => expect(host.querySelector('canvas'), `the page drawn (worker: ${worker}; the page shows: "${host.textContent?.trim().slice(0, 200)}"; warnings: ${JSON.stringify(warnings)})`).not.toBeNull(), {
      timeout: worker ? 60_000 : 180_000,
      interval: 20,
    })
    const shown = performance.now() - t0
    await new Promise((r) => setTimeout(r, 300))
    probing = false
    observer.disconnect()
    const longestTask = hasLongTasks ? Math.max(0, ...longTasks) : undefined
    console.log(
      `[perf] 6000 x 6000 TIFF, worker: ${worker}: first page shown in ${shown.toFixed(0)} ms, longest task ${longestTask === undefined ? 'n/a' : longestTask.toFixed(0)} ms, ` +
        `longest timer gap ${longestBeat.toFixed(0)} ms (then ${secondBeat.toFixed(0)}), longest frame gap ${longestFrame.toFixed(0)} ms`,
    )
    return { host, result, shown, longestTask, longestBeat, secondBeat, longestFrame }
  }

  it('in a worker the page keeps its timers and frames; decoding on the page blocks it (measured in the same run)', async () => {
    const bytes = new Uint8Array(await (await fetch(bigUrl)).arrayBuffer())
    const withWorker = await measure(bytes, true)
    expect(withWorker.host.querySelector('canvas')!.width).toBe(6000)
    withWorker.result.destroy() // one big page at a time: the control below must not compete with this one's memory
    // The control: the same file decoded on the page itself. It proves the probes can see a blocked page at all, and gives
    // this machine's own scale for "blocked".
    const onPage = await measure(bytes, false)
    expect(onPage.longestBeat, 'the heartbeat sees the page blocked while it decodes').toBeGreaterThan(250)
    if (onPage.longestTask !== undefined) expect(onPage.longestTask).toBeGreaterThan(250)

    // Chromium: the exact proof, against the control's own task.
    if (withWorker.longestTask !== undefined) expect(withWorker.longestTask, 'longest main-thread task with the worker, vs. the page-side decode').toBeLessThan(onPage.longestTask! / 3)
    // Frames are only compared with the control, never with a fixed time: a starved runner stops producing frames without
    // the page being blocked, and then the control starves just the same.
    // (Half, not a third: WebKit draws the whole 36-megapixel canvas in one frame, ~0.1 to 0.25 s, a cost the control pays as well.)
    expect(withWorker.longestFrame, 'frame gap with the worker, vs. the page-side decode').toBeLessThan(onPage.longestFrame / 2)
    // Timers: all but the one WebKit stall described at `secondBeat` stay within a third of the control, and that one stays below it.
    expect(withWorker.secondBeat, 'second longest timer gap with the worker, vs. the page-side decode').toBeLessThan(onPage.longestBeat / 3)
    expect(withWorker.longestBeat, 'timer gap with the worker, vs. the page-side decode').toBeLessThan(onPage.longestBeat)
  }, 300_000)
})
