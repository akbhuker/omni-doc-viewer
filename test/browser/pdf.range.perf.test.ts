/**
 * Range loading against a full download of the same 94 MB PDF, from a server that sends 80 MB/s (about a fast home
 * connection; local loopback alone would hide the cost of the bytes). Timing, so it is in the `browser-perf` project and
 * compares ratios between two runs in the same test, never absolute times: the page has to show page 1 in under half the
 * time and with under a seventh of the bytes.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'
import { fixtureSize, rangeUrl, until } from '../helpers/range-client'

const BIG = 'range-big.pdf'
let result: RenderResult | undefined
let container: HTMLDivElement | undefined

afterEach(() => {
  result?.destroy()
  result = undefined
  container?.remove()
})

/** Time from the call until page 1 is drawn, and what had been fetched by then. */
async function firstPage(rangeLoading: boolean): Promise<{ ms: number; fetched: number }> {
  container = document.createElement('div')
  container.style.cssText = 'width:800px;height:600px;overflow:auto'
  document.body.appendChild(container)
  let fetched = 0
  const start = performance.now()
  result = await renderDocument({
    container,
    source: rangeUrl('ranged', BIG, 'bps=80000000'),
    pdf: { rangeLoading },
    onProgress: (loaded) => (fetched = loaded),
  })
  await until(() => container!.querySelector('.odv-pdf-page[data-odv-page="1"] canvas') !== null, 30_000, 'page 1')
  const ms = performance.now() - start
  result.destroy()
  result = undefined
  container.remove()
  return { ms, fetched }
}

describe('pdf range loading: speed', () => {
  it('shows page 1 in under half the time and with under a seventh of the bytes of a full download', async () => {
    const size = await fixtureSize(BIG)
    // Two of each, alternating; the faster run of each side is the one that was not disturbed by a busy machine.
    const runs = { range: [] as Array<{ ms: number; fetched: number }>, full: [] as Array<{ ms: number; fetched: number }> }
    for (let i = 0; i < 2; i++) {
      runs.range.push(await firstPage(true))
      runs.full.push(await firstPage(false))
    }
    const best = (rs: typeof runs.range) => rs.reduce((a, b) => (b.ms < a.ms ? b : a))
    const range = best(runs.range)
    const full = best(runs.full)
    console.log(
      `[perf] ${(size / 1e6).toFixed(0)} MB PDF at 80 MB/s: first page after ${range.ms.toFixed(0)} ms / ${(range.fetched / 1e6).toFixed(1)} MB with range loading, ` +
        `${full.ms.toFixed(0)} ms / ${(full.fetched / 1e6).toFixed(1)} MB downloading it whole (${(full.ms / range.ms).toFixed(1)}x sooner, ${(full.fetched / range.fetched).toFixed(0)}x fewer bytes)`,
    )
    expect(full.fetched).toBe(size)
    expect(range.fetched * 7).toBeLessThan(full.fetched)
    expect(range.ms * 2).toBeLessThan(full.ms)
  }, 120_000)
})
