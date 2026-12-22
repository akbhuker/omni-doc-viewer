import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'

const printSpy = vi.hoisted(() => vi.fn())
vi.mock('../../src/core/viewer/print', () => ({ printDocument: printSpy }))

const fake = createFakeRenderDocument({ pages: 3, width: 800, height: 1000 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { createViewer } from '../../src/core/viewer/controller'
import type { ViewerController, ViewerState } from '../../src/core/viewer/types'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])

function mount(pagination = true) {
  const scroller = document.createElement('div')
  Object.defineProperty(scroller, 'clientWidth', { value: 636, configurable: true })
  Object.defineProperty(scroller, 'clientHeight', { value: 500, configurable: true })
  scroller.scrollTo = vi.fn() as any
  const host = document.createElement('div')
  scroller.appendChild(host)
  document.body.appendChild(scroller)
  return { scroller, host, pagination }
}

let viewer: ViewerController | undefined
beforeEach(() => {
  fake.impl.mockClear()
  fake.destroy.mockClear()
  viewer?.destroy()
  viewer = undefined
})

describe('createViewer — loading', () => {
  it('loads a document, exposes pages/state and notifies subscribers + onLoad', async () => {
    const { host, scroller } = mount()
    const onLoad = vi.fn()
    const states: ViewerState[] = []
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, onLoad })
    viewer.subscribe((s) => states.push(s))

    expect(viewer.getState().status).toBe('idle')
    const result = await viewer.load(bytes, { type: 'pdf' })

    expect(result.pages).toHaveLength(3)
    expect(viewer.getState()).toMatchObject({ status: 'loaded', page: 1, pageCount: 3, type: 'pdf' })
    expect(onLoad).toHaveBeenCalledWith({ type: 'pdf', pageCount: 3 })
    expect(states.some((s) => s.status === 'loading')).toBe(true)
    expect(states.at(-1)?.status).toBe('loaded')
    // Each notification is a fresh object (React can compare by reference).
    expect(new Set(states).size).toBe(states.length)
  })

  it('reports errors through state and onError', async () => {
    const { host, scroller } = mount()
    const onError = vi.fn()
    fake.impl.mockRejectedValueOnce(new Error('boom'))
    viewer = createViewer({ host, scrollElement: scroller, onError })
    await expect(viewer.load(bytes)).rejects.toThrow('boom')
    expect(viewer.getState().status).toBe('error')
    expect(viewer.getState().error?.message).toBe('boom')
    expect(onError).toHaveBeenCalledOnce()
  })

  it('destroys the previous result when a new source is loaded, and everything on destroy()', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load(bytes)
    await viewer.load(new Uint8Array([1, 2, 3]), { type: 'text' })
    expect(fake.destroy).toHaveBeenCalledTimes(1)
    viewer.destroy()
    expect(fake.destroy).toHaveBeenCalledTimes(2)
    expect(viewer.getState().status).toBe('idle')
  })

  it('forwards download progress to state and onProgress', async () => {
    const { host, scroller } = mount()
    const onProgress = vi.fn()
    fake.impl.mockImplementationOnce(async (options) => {
      options.onProgress?.(10, 100)
      return { type: 'pdf', meta: { type: 'pdf', pageCount: 1 }, pages: [], destroy: () => {} }
    })
    viewer = createViewer({ host, scrollElement: scroller, onProgress })
    await viewer.load(bytes)
    expect(onProgress).toHaveBeenCalledWith(10, 100)
  })
})

describe('createViewer — navigation', () => {
  it('goToPage clamps, toggles page visibility in paged mode and fires onPageChange', async () => {
    const { host, scroller } = mount()
    const onPageChange = vi.fn()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialViewMode: 'paged', onPageChange })
    const r = await viewer.load(bytes)
    expect(onPageChange).toHaveBeenLastCalledWith(1, 3)

    viewer.goToPage(2)
    expect(viewer.getPage()).toBe(2)
    expect(r.pages![0]!.style.display).toBe('none')
    expect(r.pages![1]!.style.display).toBe('')
    expect(onPageChange).toHaveBeenLastCalledWith(2, 3)

    viewer.goToPage(99)
    expect(viewer.getPage()).toBe(3)
    viewer.prevPage()
    expect(viewer.getPage()).toBe(2)
    viewer.nextPage()
    viewer.nextPage()
    expect(viewer.getPage()).toBe(3)
    expect(viewer.getPageCount()).toBe(3)
  })

  it('shows all pages in continuous mode', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialViewMode: 'continuous' })
    const r = await viewer.load(bytes)
    viewer.goToPage(2)
    expect(r.pages!.every((p) => p.style.display === '')).toBe(true)
    viewer.toggleViewMode()
    expect(viewer.getState().viewMode).toBe('paged')
    expect(r.pages![0]!.style.display).toBe('none')
  })

  it('handles keyboard navigation and reports whether it consumed the key', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes)
    const key = (k: string) => new KeyboardEvent('keydown', { key: k, cancelable: true })
    expect(viewer.handleKeyDown(key('ArrowRight'))).toBe(true)
    expect(viewer.getPage()).toBe(2)
    expect(viewer.handleKeyDown(key('End'))).toBe(true)
    expect(viewer.getPage()).toBe(3)
    expect(viewer.handleKeyDown(key('Home'))).toBe(true)
    expect(viewer.getPage()).toBe(1)
    expect(viewer.handleKeyDown(key('a'))).toBe(false)
  })

  it('ignores navigation keys while ctrl / meta / alt is held (browser Back, etc.)', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes)
    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      for (const k of ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', 'Home', 'End']) {
        const e = new KeyboardEvent('keydown', { key: k, cancelable: true, ...mod })
        expect(viewer.handleKeyDown(e), `${k} ${Object.keys(mod)}`).toBe(false)
        expect(e.defaultPrevented).toBe(false)
      }
    }
    expect(viewer.getPage()).toBe(1)
    // Shift still works (e.g. Shift+PageDown).
    expect(viewer.handleKeyDown(new KeyboardEvent('keydown', { key: 'PageDown', shiftKey: true, cancelable: true }))).toBe(true)
    expect(viewer.getPage()).toBe(2)
  })

  it('zooms with Ctrl/Cmd + + / = / - / 0 and swallows the browser default', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes)
    const press = (key: string, mod: 'ctrlKey' | 'metaKey' = 'ctrlKey') => {
      const e = new KeyboardEvent('keydown', { key, cancelable: true, [mod]: true })
      return { handled: viewer!.handleKeyDown(e), prevented: e.defaultPrevented }
    }
    expect(press('+')).toEqual({ handled: true, prevented: true })
    expect(viewer.getState().zoom).toBe(1.2)
    expect(press('=', 'metaKey')).toEqual({ handled: true, prevented: true })
    expect(viewer.getState().zoom).toBe(1.4)
    expect(press('-')).toEqual({ handled: true, prevented: true })
    expect(press('-', 'metaKey').handled).toBe(true)
    expect(viewer.getState().zoom).toBe(1)
    press('+')
    expect(press('0')).toEqual({ handled: true, prevented: true })
    expect(viewer.getState().zoom).toBe(1)
    // Without the modifier they zoom too (the viewer is focused; the caller skips fields): `+`, `-` and `0`.
    expect(viewer.handleKeyDown(new KeyboardEvent('keydown', { key: '+', shiftKey: true, cancelable: true }))).toBe(true)
    expect(viewer.getState().zoom).toBe(1.2)
    expect(viewer.handleKeyDown(new KeyboardEvent('keydown', { key: '0', cancelable: true }))).toBe(true)
    expect(viewer.getState().zoom).toBe(1)
  })

  it('leaves Ctrl +/-/0 to the browser when the document cannot zoom', async () => {
    const { host, scroller } = mount()
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, type: 'video', meta: { type: 'video', pageCount: 1 }, pages: undefined, search: undefined }
    })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'video' })
    const e = new KeyboardEvent('keydown', { key: '+', ctrlKey: true, cancelable: true })
    expect(viewer.handleKeyDown(e)).toBe(false)
    expect(e.defaultPrevented).toBe(false)
  })
})

describe('createViewer — zoom & rotation', () => {
  it('zooms in steps within the limits and applies CSS zoom to the host', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes)
    viewer.zoomIn()
    expect(viewer.getState().zoom).toBe(1.2)
    expect(host.style.getPropertyValue('zoom')).toBe('1.2')
    viewer.setZoom(10)
    expect(viewer.getState().zoom).toBe(4)
    viewer.setZoom(0)
    expect(viewer.getState().zoom).toBe(0.25)
    viewer.resetZoom()
    expect(viewer.getState().zoom).toBe(1)
  })

  it('fitWidth uses the canvas pixel width so the page fills the scroller', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes)
    viewer.fitWidth() // (636 - 36) / 800
    expect(viewer.getState().zoom).toBe(0.75)
  })

  it('rotate is a no-op without native support and calls result.rotate when available', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes)
    expect(viewer.getState().capabilities.rotate).toBe(false)
    viewer.rotate()
    expect(viewer.getState().rotation).toBe(0)

    const rotate = vi.fn(async () => {})
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, rotate }
    })
    await viewer.load(new Uint8Array([9]), { type: 'pdf' })
    expect(viewer.getState().capabilities.rotate).toBe(true)
    viewer.rotate()
    expect(viewer.getState().rotation).toBe(90)
    viewer.rotate(-90)
    viewer.rotate(-90)
    expect(viewer.getState().rotation).toBe(270)
    expect(rotate).toHaveBeenLastCalledWith(270)
  })
})

describe('createViewer — actions', () => {
  it('download builds a same-origin blob from the rendered bytes', async () => {
    const { host, scroller } = mount()
    const clicks: string[] = []
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(`${this.getAttribute('download')}|${this.href}`)
    })
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load('https://cdn.example.com/a/report.pdf?x=1')
    viewer.download()
    expect(clicks[0]).toMatch(/^report\.pdf\|blob:/)
    viewer.download('renamed.pdf')
    expect(clicks[1]).toMatch(/^renamed\.pdf\|blob:/)
    spy.mockRestore()
  })
})

describe('createViewer — crisp zoom via result.setScale', () => {
  it('re-rasterizes at base × zoom after a short debounce and resets CSS zoom to 1', async () => {
    vi.useFakeTimers()
    try {
      const { host, scroller } = mount()
      const setScale = vi.fn(async () => {})
      fake.impl.mockImplementationOnce(async (options) => {
        const r = await fake.impl.getMockImplementation()!(options)
        return { ...r, setScale }
      })
      viewer = createViewer({ host, scrollElement: scroller, pagination: true, pdf: { scale: 1.5 } })
      await viewer.load(bytes, { type: 'pdf' })
      expect(viewer.getState().capabilities.rescale).toBe(true)

      viewer.setZoom(2)
      // Immediately: CSS zoom gives instant feedback.
      expect(host.style.getPropertyValue('zoom')).toBe('2')
      expect(setScale).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(200)
      expect(setScale).toHaveBeenCalledWith(3) // 1.5 × 2
      // After the re-raster the layout is natively 2× so CSS zoom returns to 1.
      expect(host.style.getPropertyValue('zoom')).toBe('1')
      expect(viewer.getState().zoom).toBe(2)

      // fitWidth stays zoom-independent: the canvas is now 2× wider natively.
      const canvas = host.querySelector('canvas')!
      canvas.width = 1600
      viewer.fitWidth() // (636-36) / (1600 / 2) = 0.75
      await vi.advanceTimersByTimeAsync(200)
      expect(viewer.getState().zoom).toBe(0.75)
      expect(setScale).toHaveBeenLastCalledWith(1.13) // 1.5 × 0.75, 2 decimals
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('createViewer — zoom changing while a re-raster is in flight', () => {
  /** A renderer whose `setScale` finishes only when the test says so. */
  function slowRescale() {
    const calls: { scale: number; finish: () => void }[] = []
    const setScale = vi.fn(
      (scale: number) =>
        new Promise<void>((resolve) => {
          calls.push({ scale, finish: resolve })
        }),
    )
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, setScale }
    })
    return { calls, setScale }
  }

  it('returning to the zoom the pages came from still ends at that zoom (not stuck at the in-between raster)', async () => {
    vi.useFakeTimers()
    try {
      const { host, scroller } = mount()
      const { calls, setScale } = slowRescale()
      viewer = createViewer({ host, scrollElement: scroller, pagination: true, pdf: { scale: 1.5 } })
      await viewer.load(bytes, { type: 'pdf' })

      viewer.setZoom(0.6)
      await vi.advanceTimersByTimeAsync(200)
      expect(calls.map((c) => c.scale)).toEqual([0.9]) // the shrink raster starts and stays in flight
      // The zoom comes back to where the pages were natively rasterized: its own timer finds nothing to do.
      viewer.setZoom(1)
      await vi.advanceTimersByTimeAsync(200)
      expect(setScale).toHaveBeenCalledTimes(1)

      calls[0]!.finish()
      await vi.advanceTimersByTimeAsync(200)
      // The shrink raster is not what the zoom asks for any more: another one at 100% follows.
      expect(calls.map((c) => c.scale)).toEqual([0.9, 1.5])
      calls[1]!.finish()
      await vi.advanceTimersByTimeAsync(200)
      expect(viewer.getState().zoom).toBe(1)
      expect(host.style.getPropertyValue('zoom')).toBe('1')
      expect(setScale).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('overlapping rasters: only the newest one is recorded, whichever finishes last', async () => {
    vi.useFakeTimers()
    try {
      const { host, scroller } = mount()
      const { calls } = slowRescale()
      viewer = createViewer({ host, scrollElement: scroller, pagination: true, pdf: { scale: 1.5 } })
      await viewer.load(bytes, { type: 'pdf' })

      viewer.setZoom(0.6)
      await vi.advanceTimersByTimeAsync(200)
      viewer.setZoom(2)
      await vi.advanceTimersByTimeAsync(200)
      expect(calls.map((c) => c.scale)).toEqual([0.9, 3])

      // The newer raster lands first, the older one afterwards: it must not move the bookkeeping back to 0.6.
      calls[1]!.finish()
      await vi.advanceTimersByTimeAsync(0)
      expect(host.style.getPropertyValue('zoom')).toBe('1')
      calls[0]!.finish()
      await vi.advanceTimersByTimeAsync(500)
      expect(host.style.getPropertyValue('zoom')).toBe('1')
      expect(calls).toHaveLength(2) // nothing re-asked: the pages are where the zoom is
      expect(viewer.getState().zoom).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a raster finishing after another document replaced the page is ignored', async () => {
    vi.useFakeTimers()
    try {
      const { host, scroller } = mount()
      const { calls } = slowRescale()
      viewer = createViewer({ host, scrollElement: scroller, pagination: true, pdf: { scale: 1.5 } })
      await viewer.load(bytes, { type: 'pdf' })
      viewer.setZoom(0.6)
      await vi.advanceTimersByTimeAsync(200)
      expect(calls).toHaveLength(1)

      viewer.setZoom(1)
      await viewer.load(bytes, { type: 'pdf' }) // a document with no setScale of its own
      calls[0]!.finish()
      await vi.advanceTimersByTimeAsync(500)
      expect(calls).toHaveLength(1)
      expect(host.style.getPropertyValue('zoom')).toBe('1')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('createViewer — search', () => {
  it('drives the renderer search provider and navigates to the active match', async () => {
    const { host, scroller } = mount()
    const el1 = document.createElement('span')
    const el2 = document.createElement('span')
    const provider = {
      search: vi.fn(async (q: string) => ({
        query: q,
        total: 2,
        matches: [
          { page: 1, locator: 0 },
          { page: 3, locator: 1 },
        ],
      })),
      select: vi.fn(async (i: number) => ({ page: i === 0 ? 1 : 3, element: i === 0 ? el1 : el2 })),
      clear: vi.fn(),
    }
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      r.pages![0]!.appendChild(el1)
      r.pages![2]!.appendChild(el2)
      return { ...r, search: provider }
    })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialViewMode: 'paged' })
    await viewer.load(bytes, { type: 'pdf' })
    expect(viewer.getState().capabilities.search).toBe(true)

    const total = await viewer.search('fox')
    expect(total).toBe(2)
    expect(viewer.getState().search).toMatchObject({ query: 'fox', status: 'done', total: 2, current: 1 })
    expect(provider.select).toHaveBeenLastCalledWith(0)
    expect(viewer.getPage()).toBe(1)

    await viewer.findNext()
    expect(viewer.getState().search.current).toBe(2)
    expect(viewer.getPage()).toBe(3) // paged mode: jumped to the match's page
    await viewer.findNext() // wraps around
    expect(viewer.getState().search.current).toBe(1)
    await viewer.findPrev()
    expect(viewer.getState().search.current).toBe(2)

    viewer.clearSearch()
    expect(provider.clear).toHaveBeenCalled()
    expect(viewer.getState().search).toMatchObject({ query: '', total: 0, current: 0, status: 'idle' })
  })

  describe('options', () => {
    const makeProvider = () => ({
      search: vi.fn(async (q: string) => ({ query: q, total: 1, matches: [{ page: 1, locator: 0 }] })),
      select: vi.fn(async () => ({ page: 1 })),
      clear: vi.fn(),
    })
    /** The next `loads` renders carry this search provider. */
    const withProvider = (provider: ReturnType<typeof makeProvider>, loads = 1) => {
      const base = fake.impl.getMockImplementation()!
      for (let i = 0; i < loads; i++) {
        fake.impl.mockImplementationOnce(async (options) => {
          const r = await base(options)
          return { ...r, search: provider }
        })
      }
    }

    it('passes caseSensitive / wholeWord to the provider and keeps them in state', async () => {
      const { host, scroller } = mount()
      const provider = makeProvider()
      withProvider(provider)
      viewer = createViewer({ host, scrollElement: scroller, pagination: true })
      await viewer.load(bytes, { type: 'pdf' })
      expect(viewer.getState().search).toMatchObject({ caseSensitive: false, wholeWord: false })

      await viewer.search('fox')
      expect(provider.search).toHaveBeenLastCalledWith('fox', { caseSensitive: false, wholeWord: false })

      await viewer.search('fox', { caseSensitive: true })
      expect(provider.search).toHaveBeenLastCalledWith('fox', { caseSensitive: true, wholeWord: false })
      expect(viewer.getState().search).toMatchObject({ query: 'fox', caseSensitive: true, wholeWord: false })

      // Omitted options keep the current ones.
      await viewer.search('dog')
      expect(provider.search).toHaveBeenLastCalledWith('dog', { caseSensitive: true, wholeWord: false })

      await viewer.search('dog', { wholeWord: true })
      expect(provider.search).toHaveBeenLastCalledWith('dog', { caseSensitive: true, wholeWord: true })
      await viewer.search('dog', { caseSensitive: false, wholeWord: false })
      expect(viewer.getState().search).toMatchObject({ caseSensitive: false, wholeWord: false })
    })

    it('clearSearch and a new load keep the toggles but drop the query', async () => {
      const { host, scroller } = mount()
      const provider = makeProvider()
      withProvider(provider, 2)
      viewer = createViewer({ host, scrollElement: scroller, pagination: true })
      await viewer.load(bytes, { type: 'pdf' })
      await viewer.search('fox', { caseSensitive: true, wholeWord: true })
      viewer.clearSearch()
      expect(viewer.getState().search).toEqual({
        query: '', status: 'idle', total: 0, current: 0, caseSensitive: true, wholeWord: true,
      })
      await viewer.search('fox')
      await viewer.load(bytes, { type: 'pdf' })
      expect(viewer.getState().search).toEqual({
        query: '', status: 'idle', total: 0, current: 0, caseSensitive: true, wholeWord: true,
      })
    })

    it('remembers the toggles even when the document has no search provider', async () => {
      const { host, scroller } = mount()
      viewer = createViewer({ host, scrollElement: scroller })
      await viewer.load(bytes)
      await viewer.search('x', { wholeWord: true })
      expect(viewer.getState().search).toMatchObject({ query: 'x', wholeWord: true, caseSensitive: false })
    })
  })

  it('resolves 0 and marks the capability false when the renderer has no search', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load(bytes)
    expect(viewer.getState().capabilities.search).toBe(false)
    expect(await viewer.search('x')).toBe(0)
  })
})

describe('createViewer — touch & trackpad gestures', () => {
  function pointer(type: string, id: number, x: number, y: number): PointerEvent {
    return new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: 'touch' })
  }

  it('zooms with ctrl/cmd + wheel (trackpad pinch) and keeps the browser from zooming the page', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, gestures: true })
    await viewer.load(bytes)
    // happy-dom ignores ctrlKey in WheelEventInit; set it explicitly.
    const ctrlWheel = (deltaY: number) => {
      const ev = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'ctrlKey', { value: true })
      return ev
    }
    const e = ctrlWheel(-100)
    scroller.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    expect(viewer.getState().zoom).toBeGreaterThan(1)
    const before = viewer.getState().zoom
    scroller.dispatchEvent(ctrlWheel(100))
    expect(viewer.getState().zoom).toBeLessThan(before)
    // Plain wheel scrolls; it must not zoom.
    const plain = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
    const z = viewer.getState().zoom
    scroller.dispatchEvent(plain)
    expect(plain.defaultPrevented).toBe(false)
    expect(viewer.getState().zoom).toBe(z)
  })

  it('pinch-zooms with two pointers', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, gestures: true })
    await viewer.load(bytes)
    scroller.dispatchEvent(pointer('pointerdown', 1, 100, 100))
    scroller.dispatchEvent(pointer('pointerdown', 2, 200, 100)) // distance 100
    scroller.dispatchEvent(pointer('pointermove', 2, 300, 100)) // distance 200 → ×2
    expect(viewer.getState().zoom).toBe(2)
    scroller.dispatchEvent(pointer('pointerup', 2, 300, 100))
    scroller.dispatchEvent(pointer('pointerup', 1, 100, 100))
    expect(scroller.style.touchAction).toBe('pan-x pan-y')
  })

  it('swipes between pages in paged mode', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialViewMode: 'paged', gestures: true })
    await viewer.load(bytes)
    scroller.dispatchEvent(pointer('pointerdown', 1, 300, 200))
    scroller.dispatchEvent(pointer('pointermove', 1, 200, 205))
    scroller.dispatchEvent(pointer('pointerup', 1, 180, 205)) // left swipe → next page
    expect(viewer.getPage()).toBe(2)
    scroller.dispatchEvent(pointer('pointerdown', 1, 100, 200))
    scroller.dispatchEvent(pointer('pointerup', 1, 260, 200)) // right swipe → previous page
    expect(viewer.getPage()).toBe(1)
    // Mostly-vertical drags are scrolling, not swipes.
    scroller.dispatchEvent(pointer('pointerdown', 1, 100, 100))
    scroller.dispatchEvent(pointer('pointerup', 1, 130, 300))
    expect(viewer.getPage()).toBe(1)
  })

  it('does not attach gestures unless enabled, and removes them on destroy', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes)
    const ev = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'ctrlKey', { value: true })
    scroller.dispatchEvent(ev)
    expect(viewer.getState().zoom).toBe(1)
  })
})

describe('createViewer — mobile defaults', () => {
  it("initialZoom: 'fit-width' fits the first page once loaded", async () => {
    const { host, scroller } = mount() // clientWidth 636 → (636-36)/800
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'fit-width' })
    await viewer.load(bytes)
    expect(viewer.getState().zoom).toBe(0.75)
  })

  it("initialZoom: 'auto' fits only when the page is wider than the available width", async () => {
    // Page is 800 wide; available width is clientWidth - 36.
    const cases: Array<[number, number]> = [
      [400, 0.46], // (400-36)/800 = 0.455
      [700, 0.83], // wide enough for the old 600px threshold, still overflows
      [836, 1], // fits exactly
      [1200, 1], // never enlarged
    ]
    for (const [width, zoom] of cases) {
      const m = mount()
      Object.defineProperty(m.scroller, 'clientWidth', { value: width, configurable: true })
      viewer = createViewer({ host: m.host, scrollElement: m.scroller, pagination: true, initialZoom: 'auto' })
      await viewer.load(bytes)
      expect(viewer.getState().zoom, `clientWidth ${width}`).toBe(zoom)
      viewer.destroy()
    }
  })

  it('an explicit numeric initialZoom is honoured literally', async () => {
    const m = mount()
    Object.defineProperty(m.scroller, 'clientWidth', { value: 300, configurable: true })
    viewer = createViewer({ host: m.host, scrollElement: m.scroller, pagination: true, initialZoom: 2 })
    await viewer.load(bytes)
    expect(viewer.getState().zoom).toBe(2)
  })
})

describe('createViewer — page width cap', () => {
  it('lifts the page max-width cap on the host while paginating, and removes it on destroy', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    expect(host.style.getPropertyValue('--odv-page-max-width')).toBe('none')
    viewer.destroy()
    expect(host.style.getPropertyValue('--odv-page-max-width')).toBe('')
  })

  it('leaves the cap alone in plain (non-pagination) mode', () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: false })
    expect(host.style.getPropertyValue('--odv-page-max-width')).toBe('')
  })
})

describe('createViewer — natural size', () => {
  it("measures the page element, not a picture inside it", async () => {
    const { host, scroller } = mount()
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      const page = r.pages![0]!
      // A DOCX-like page holding a small embedded picture.
      const img = document.createElement('img')
      Object.defineProperty(img, 'naturalWidth', { value: 100 })
      Object.defineProperty(img, 'naturalHeight', { value: 50 })
      page.replaceChildren(img)
      page.getBoundingClientRect = () => ({ width: 1200, height: 1600, top: 0, left: 0, right: 1200, bottom: 1600, x: 0, y: 0, toJSON() {} }) as DOMRect
      return r
    })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'docx' })
    viewer.fitWidth() // (636-36) / 1200
    expect(viewer.getState().zoom).toBe(0.5)
  })

  it('divides the measured rect by the current zoom', async () => {
    const { host, scroller } = mount()
    let rectWidth = 1200
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      r.pages![0]!.getBoundingClientRect = () => ({ width: rectWidth, height: 1000, top: 0, left: 0, right: rectWidth, bottom: 1000, x: 0, y: 0, toJSON() {} }) as DOMRect
      return r
    })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'docx' })
    viewer.setZoom(2)
    rectWidth = 2400 // layout reflects the CSS zoom
    viewer.fitWidth() // natural 1200 -> 0.5
    expect(viewer.getState().zoom).toBe(0.5)
  })
})

describe('createViewer — per-format capabilities', () => {
  it('marks single-page media as not paged/zoomable/printable so the toolbar can hide those controls', async () => {
    const { host, scroller } = mount()
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, type: 'video', meta: { type: 'video', pageCount: 1 }, pages: undefined, search: undefined }
    })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, gestures: true })
    await viewer.load(bytes, { type: 'video' })
    const caps = viewer.getState().capabilities
    expect(caps).toMatchObject({ paged: false, zoom: false, print: false, thumbnails: false, search: false, rotate: false })
    viewer.zoomIn() // no-op when zoom is unsupported
    expect(viewer.getState().zoom).toBe(1)
  })

  it('keeps paged/zoom/print for multi-page documents', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'pdf' })
    expect(viewer.getState().capabilities).toMatchObject({ paged: true, zoom: true, print: true })
  })

  it('treats a single-page image as zoomable but not paged', async () => {
    const { host, scroller } = mount()
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, type: 'image', meta: { type: 'image', pageCount: 1 }, pages: r.pages!.slice(0, 1) }
    })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'image' })
    expect(viewer.getState().capabilities).toMatchObject({ paged: false, zoom: true, print: true, rotate: true })
  })
})

describe('createViewer — formats paged by the renderer (spreadsheets)', () => {
  function sheets(extra: Record<string, unknown> = {}) {
    const goToPage = vi.fn()
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, type: 'xlsx', meta: { type: 'xlsx', pageCount: 3 }, pages: undefined, goToPage, ...extra }
    })
    return goToPage
  }

  it('uses meta.pageCount when the renderer exposes no page elements', async () => {
    const { host, scroller } = mount()
    const goToPage = sheets()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'xlsx' })
    expect(viewer.getState()).toMatchObject({ pageCount: 3, page: 1 })
    expect(viewer.getState().capabilities.paged).toBe(true)
    viewer.goToPage(2)
    expect(viewer.getPage()).toBe(2)
    expect(goToPage).toHaveBeenCalledWith(2)
    viewer.goToPage(9)
    expect(viewer.getPage()).toBe(3)
  })

  it('treats the renderer onNavigate as a page change', async () => {
    const { host, scroller } = mount()
    sheets()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'xlsx' })
    const onNavigate = fake.impl.mock.calls.at(-1)![0].onNavigate!
    onNavigate(3)
    expect(viewer.getPage()).toBe(3)
  })

  it('falls back to a single page when there is neither pages nor meta.pageCount', async () => {
    const { host, scroller } = mount()
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, type: 'text', meta: { type: 'text' }, pages: undefined }
    })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'text' })
    expect(viewer.getState().pageCount).toBe(1)
  })

  it('re-runs a page-scoped search when the page changes, without looping', async () => {
    const { host, scroller } = mount()
    let active = 1
    const provider = {
      scope: 'page' as const,
      search: vi.fn(async (q: string) => ({ query: q, total: 2, matches: [] })),
      select: vi.fn(async () => ({ page: active, element: undefined as unknown as Element })),
      clear: vi.fn(),
    }
    const goToPage = vi.fn((n: number) => {
      active = n
    })
    sheets({ search: provider, goToPage })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'xlsx' })
    await viewer.search('fox')
    expect(provider.search).toHaveBeenCalledTimes(1)

    viewer.goToPage(2)
    await vi.waitFor(() => expect(provider.search).toHaveBeenCalledTimes(2))
    // The re-run keeps the find bar's options.
    expect(provider.search).toHaveBeenLastCalledWith('fox', { caseSensitive: false, wholeWord: false })
    await new Promise((r) => setTimeout(r, 20))
    expect(provider.search).toHaveBeenCalledTimes(2) // no recursion
    expect(viewer.getState().search).toMatchObject({ query: 'fox', total: 2, current: 1 })

    viewer.goToPage(2) // same page: nothing to refresh
    await new Promise((r) => setTimeout(r, 20))
    expect(provider.search).toHaveBeenCalledTimes(2)
  })

  it('keeps a document-scoped search (the default) when the page changes', async () => {
    const { host, scroller } = mount()
    for (const scope of [undefined, 'document'] as const) {
      const provider = {
        ...(scope ? { scope } : {}),
        search: vi.fn(async (q: string) => ({ query: q, total: 3, matches: [{ page: 1, locator: 0 }] })),
        select: vi.fn(async () => ({ page: 1 })),
        clear: vi.fn(),
      }
      sheets({ search: provider })
      viewer = createViewer({ host, scrollElement: scroller, pagination: true })
      await viewer.load(bytes, { type: 'xlsx' })
      await viewer.search('fox')
      expect(provider.search).toHaveBeenCalledTimes(1)
      viewer.goToPage(2)
      await new Promise((r) => setTimeout(r, 20))
      expect(provider.search).toHaveBeenCalledTimes(1) // not repeated; the total survives
      expect(viewer.getState().search).toMatchObject({ query: 'fox', total: 3, current: 1 })
      viewer.destroy()
    }
  })

  it('does not search on page change when no query is active', async () => {
    const { host, scroller } = mount()
    const provider = { scope: 'page' as const, search: vi.fn(async (q: string) => ({ query: q, total: 0, matches: [] })), select: vi.fn(), clear: vi.fn() }
    sheets({ search: provider })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'xlsx' })
    viewer.goToPage(2)
    await new Promise((r) => setTimeout(r, 20))
    expect(provider.search).not.toHaveBeenCalled()
  })
})

describe('createViewer — print', () => {
  it("passes the renderer's printable HTML through", async () => {
    const { host, scroller } = mount()
    printSpy.mockClear()
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, getPrintHtml: () => '<table></table>' }
    })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'xlsx' })
    viewer.print()
    expect(printSpy).toHaveBeenCalledWith(expect.objectContaining({ printHtml: '<table></table>' }))
  })

  it('passes undefined when the renderer has none', async () => {
    const { host, scroller } = mount()
    printSpy.mockClear()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes)
    viewer.print()
    expect(printSpy.mock.calls[0]![0].printHtml).toBeUndefined()
  })
})

describe('createViewer — keeping a fitted zoom fitted', () => {
  class FakeResizeObserver {
    static instances: FakeResizeObserver[] = []
    disconnected = false
    observed: Element[] = []
    constructor(private cb: () => void) {
      FakeResizeObserver.instances.push(this)
    }
    observe(el: Element) {
      this.observed.push(el)
    }
    unobserve() {}
    disconnect() {
      this.disconnected = true
    }
    fire() {
      this.cb()
    }
  }
  const live = () => FakeResizeObserver.instances.filter((o) => !o.disconnected && o.observed.length)
  const fireResize = () => live().forEach((o) => o.fire())
  function resizeTo(scroller: HTMLElement, w: number, o: { offset?: boolean } = {}) {
    Object.defineProperty(scroller, 'clientWidth', { value: w, configurable: true })
    if (o.offset !== false) Object.defineProperty(scroller, 'offsetWidth', { value: w, configurable: true })
  }
  /** Mount with a given width (offsetWidth tracks clientWidth). */
  function mountAt(w: number) {
    const m = mount()
    resizeTo(m.scroller, w)
    return m
  }

  beforeEach(() => {
    FakeResizeObserver.instances = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** Next load renders `n` pages of the given width (canvas is the fallback size source). */
  function nextDoc(width: number, extra: Record<string, unknown> = {}) {
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      r.pages!.forEach((p) => (p.querySelector('canvas')!.width = width))
      return { ...r, ...extra }
    })
  }

  it("'auto' re-fits when the scroller width changes (shrinks, then returns to 100%)", async () => {
    const { host, scroller } = mountAt(1200)
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'auto' })
    await viewer.load(bytes)
    expect(viewer.getState().zoom).toBe(1)
    resizeTo(scroller, 436)
    fireResize()
    expect(viewer.getState().zoom).toBe(0.5) // 400 / 800
    resizeTo(scroller, 1200)
    fireResize()
    expect(viewer.getState().zoom).toBe(1) // never enlarged past 1
  })

  it("'fit-width' re-fits on resize and may enlarge", async () => {
    const { host, scroller } = mountAt(636)
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'fit-width' })
    await viewer.load(bytes)
    expect(viewer.getState().zoom).toBe(0.75)
    resizeTo(scroller, 1636)
    fireResize()
    expect(viewer.getState().zoom).toBe(2) // 1600 / 800
  })

  it('ignores resizes that only change clientWidth (scrollbar appearing)', async () => {
    const { host, scroller } = mountAt(436)
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'auto' })
    await viewer.load(bytes)
    expect(viewer.getState().zoom).toBe(0.5)
    resizeTo(scroller, 421, { offset: false }) // 15px scrollbar: offsetWidth stays 436
    fireResize()
    expect(viewer.getState().zoom).toBe(0.5)
  })

  it('a manual zoom stops re-fitting (setZoom, zoomIn, zoomOut, resetZoom, fitPage)', async () => {
    const actions: Array<[string, (v: ViewerController) => void]> = [
      ['setZoom', (v) => v.setZoom(1.5)],
      ['zoomIn', (v) => v.zoomIn()],
      ['zoomOut', (v) => v.zoomOut()],
      ['resetZoom', (v) => v.resetZoom()],
      ['fitPage', (v) => v.fitPage()],
    ]
    for (const [name, act] of actions) {
      const { host, scroller } = mountAt(436)
      viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'auto' })
      await viewer.load(bytes)
      act(viewer)
      const before = viewer.getState().zoom
      resizeTo(scroller, 1636)
      fireResize()
      expect(viewer.getState().zoom, name).toBe(before)
      viewer.destroy()
    }
  })

  it('an explicit fitWidth() turns fit mode on again', async () => {
    const { host, scroller } = mountAt(1200)
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'auto' })
    await viewer.load(bytes)
    viewer.setZoom(1.5)
    viewer.fitWidth() // (1200-36)/800 = 1.455 → 1.46
    expect(viewer.getState().zoom).toBe(1.46)
    resizeTo(scroller, 636)
    fireResize()
    expect(viewer.getState().zoom).toBe(0.75)
  })

  it('does not re-fit when initialZoom is numeric or unset', async () => {
    for (const initialZoom of [undefined, 1] as const) {
      const { host, scroller } = mountAt(436)
      viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom })
      await viewer.load(bytes)
      resizeTo(scroller, 1636)
      fireResize()
      expect(viewer.getState().zoom).toBe(1)
      expect(live()).toHaveLength(0)
      viewer.destroy()
    }
  })

  it('re-fits after a rotation changes the page box', async () => {
    const { host, scroller } = mountAt(836) // 800-wide page fits at 1
    const rotate = vi.fn(async () => {
      // Landscape now: the page is 1000 wide.
      host.querySelectorAll('canvas').forEach((c) => (c.width = 1000))
    })
    nextDoc(800, { rotate })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'auto' })
    await viewer.load(bytes)
    expect(viewer.getState().zoom).toBe(1)
    viewer.rotate(90)
    await vi.waitFor(() => expect(viewer!.getState().zoom).toBe(0.8)) // 800 / 1000
  })

  it('disconnects the observer on destroy and when a new document loads', async () => {
    const { host, scroller } = mountAt(1200)
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'auto' })
    await viewer.load(bytes)
    const first = live().at(-1)!
    expect(first.observed).toContain(scroller)
    await viewer.load(bytes)
    expect(first.disconnected).toBe(true)
    const second = live().at(-1)!
    viewer.destroy()
    expect(second.disconnected).toBe(true)
  })

  describe('zoom between loads', () => {
    it("'auto' computes afresh for every document: wide, then narrow", async () => {
      const { host, scroller } = mountAt(436)
      viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'auto' })
      await viewer.load(bytes)
      expect(viewer.getState().zoom).toBe(0.5)
      nextDoc(300)
      await viewer.load(bytes)
      expect(viewer.getState().zoom).toBe(1)
      expect(host.style.getPropertyValue('zoom')).toBe('1')
    })

    it("'auto' ignores a manual zoom made on the previous document", async () => {
      const { host, scroller } = mountAt(436)
      viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'auto' })
      await viewer.load(bytes)
      viewer.setZoom(2.5)
      await viewer.load(bytes)
      expect(viewer.getState().zoom).toBe(0.5)
      nextDoc(300)
      viewer.setZoom(3)
      await viewer.load(bytes)
      expect(viewer.getState().zoom).toBe(1)
    })

    it("'auto' returns to 1 for formats without pages after an automatic fit", async () => {
      const { host, scroller } = mountAt(436)
      viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 'auto' })
      await viewer.load(bytes)
      expect(viewer.getState().zoom).toBe(0.5)
      fake.impl.mockImplementationOnce(async (options) => {
        const r = await fake.impl.getMockImplementation()!(options)
        return { ...r, type: 'text', meta: { type: 'text' }, pages: undefined }
      })
      await viewer.load(bytes, { type: 'text' })
      expect(viewer.getState().zoom).toBe(1)
    })

    it('a numeric initialZoom keeps carrying the zoom over, as before', async () => {
      const { host, scroller } = mountAt(436)
      viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 1 })
      await viewer.load(bytes)
      viewer.setZoom(2)
      await viewer.load(bytes)
      expect(viewer.getState().zoom).toBe(2)
    })
  })
})
