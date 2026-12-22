import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRef } from 'react'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { createFakeRenderDocument } from '../helpers/fake-render'

const fake = createFakeRenderDocument({ pages: 3 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { DocViewer, type ViewerHandle } from '../../src/react/DocViewer'
import { Toolbar } from '../../src/react/Toolbar'
import { TOOLBAR_CSS } from '../../src/react/styles'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])

/** Drive a loaded paginated viewer; resolves once the toolbar is enabled. */
async function renderLoaded(props: Partial<Parameters<typeof DocViewer>[0]> = {}) {
  const ref = createRef<ViewerHandle>()
  const view = render(<DocViewer ref={ref} source={bytes} type="pdf" pagination {...props} />)
  await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
  // The controller reports `loaded` a moment before React renders it (the toolbar's Search, Fullscreen and so on
  // appear in that render): let React finish it, so a test never races the toolbar.
  await act(async () => {})
  const stage = view.container.querySelector('.odv-pg-stage') as HTMLElement
  return { ref, stage, ...view }
}

/** A key event on `target`; returns true when the viewer consumed it (preventDefault). */
const press = (target: Element, init: KeyboardEventInit): boolean =>
  !fireEvent.keyDown(target, { cancelable: true, bubbles: true, ...init })

beforeEach(() => {
  fake.impl.mockClear()
})

describe('fit page button', () => {
  it('sits next to fit width and calls controller.fitPage()', async () => {
    const { ref } = await renderLoaded()
    const spy = vi.spyOn(ref.current!.getController()!, 'fitPage')
    const fitPage = screen.getByLabelText('Fit page')
    expect(fitPage.previousElementSibling).toBe(screen.getByLabelText('Fit width'))
    fireEvent.click(fitPage)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('is hidden with the other zoom controls and via toolbarItems', async () => {
    const { unmount } = await renderLoaded({ toolbarItems: { fitPage: false } })
    expect(screen.getByLabelText('Fit width')).toBeTruthy()
    expect(screen.queryByLabelText('Fit page')).toBeNull()
    unmount()

    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, type: 'video', meta: { type: 'video', pageCount: 1 }, pages: undefined }
    })
    render(<DocViewer source={bytes} type="video" pagination />)
    await waitFor(() => expect((screen.getByLabelText('Download') as HTMLButtonElement).disabled).toBe(false))
    expect(screen.queryByLabelText('Fit width')).toBeNull()
    expect(screen.queryByLabelText('Fit page')).toBeNull()
  })

  it('uses a translated label', async () => {
    await renderLoaded({ labels: { fitPage: 'Seite einpassen' } })
    expect(screen.getByLabelText('Seite einpassen')).toBeTruthy()
  })

  it('<Toolbar> only renders it when onFitPage is passed (new props are optional)', () => {
    const noop = () => {}
    const props = {
      current: 1, total: 2, zoom: 1, viewMode: 'paged' as const, disabled: false,
      onPrev: noop, onNext: noop, onJump: noop, onZoomIn: noop, onZoomOut: noop, onZoomReset: noop,
      onFitWidth: noop, onDownload: noop, onPrint: noop, onToggleMode: noop,
    }
    const { rerender } = render(<Toolbar {...props} />)
    expect(screen.queryByLabelText('Fit page')).toBeNull()
    expect(screen.queryByLabelText('Fullscreen')).toBeNull()
    const onFitPage = vi.fn()
    rerender(<Toolbar {...props} onFitPage={onFitPage} />)
    fireEvent.click(screen.getByLabelText('Fit page'))
    expect(onFitPage).toHaveBeenCalledTimes(1)
  })
})

describe('fullscreen', () => {
  let fullscreenElement: Element | null
  let requestFullscreen: ReturnType<typeof vi.fn>
  let exitFullscreen: ReturnType<typeof vi.fn>
  const setFullscreen = (el: Element | null) => {
    fullscreenElement = el
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'))
    })
  }

  beforeEach(() => {
    fullscreenElement = null
    const enter = async (el: Element) => {
      fullscreenElement = el
      document.dispatchEvent(new Event('fullscreenchange'))
    }
    requestFullscreen = vi.fn(function (this: Element) {
      return enter(this)
    })
    exitFullscreen = vi.fn(async () => {
      fullscreenElement = null
      document.dispatchEvent(new Event('fullscreenchange'))
    })
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true })
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement })
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, writable: true, value: exitFullscreen })
    Object.defineProperty(Element.prototype, 'requestFullscreen', {
      configurable: true,
      writable: true,
      value: requestFullscreen,
    })
  })
  afterEach(() => {
    delete (document as any).fullscreenEnabled
    delete (document as any).fullscreenElement
    delete (document as any).exitFullscreen
    delete (Element.prototype as any).requestFullscreen
  })

  it('hides the button when the browser cannot do fullscreen', async () => {
    Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => false })
    await renderLoaded()
    expect(screen.queryByLabelText('Fullscreen')).toBeNull()
  })

  it('toggles the root element via the button and tracks fullscreenchange', async () => {
    const { container } = await renderLoaded()
    const root = container.querySelector('.odv-pg-root')!
    fireEvent.click(screen.getByLabelText('Fullscreen'))
    await waitFor(() => expect(screen.getByLabelText('Exit fullscreen')).toBeTruthy())
    expect(requestFullscreen.mock.contexts[0]).toBe(root)

    fireEvent.click(screen.getByLabelText('Exit fullscreen'))
    await waitFor(() => expect(screen.getByLabelText('Fullscreen')).toBeTruthy())
    expect(exitFullscreen).toHaveBeenCalledTimes(1)
  })

  it('follows fullscreen changes it did not cause (Esc / browser UI)', async () => {
    const { container } = await renderLoaded()
    setFullscreen(container.querySelector('.odv-pg-root'))
    expect(screen.getByLabelText('Exit fullscreen')).toBeTruthy()
    setFullscreen(null)
    expect(screen.getByLabelText('Fullscreen')).toBeTruthy()
    // Another element going fullscreen is not us.
    setFullscreen(document.body)
    expect(screen.getByLabelText('Fullscreen')).toBeTruthy()
  })

  it('exposes toggleFullscreen() on the handle and swallows rejected requests', async () => {
    const { ref } = await renderLoaded()
    requestFullscreen.mockRejectedValueOnce(new TypeError('Permissions check failed'))
    await expect(ref.current!.toggleFullscreen()).resolves.toBeUndefined()
    await act(async () => {
      await ref.current!.toggleFullscreen()
    })
    expect(requestFullscreen).toHaveBeenCalledTimes(2)
    await act(async () => {
      await ref.current!.toggleFullscreen()
    })
    expect(exitFullscreen).toHaveBeenCalledTimes(1)
    exitFullscreen.mockRejectedValueOnce(new TypeError('nope'))
    setFullscreen(ref.current!.getElement())
    await expect(ref.current!.toggleFullscreen()).resolves.toBeUndefined()
  })

  it('is a no-op outside pagination mode and when unsupported', async () => {
    const ref = createRef<ViewerHandle>()
    render(<DocViewer ref={ref} source={bytes} type="pdf" />)
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    await ref.current!.toggleFullscreen()
    expect(requestFullscreen).not.toHaveBeenCalled()
  })

  it('can be switched off with toolbarItems', async () => {
    await renderLoaded({ toolbarItems: { fullscreen: false } })
    expect(screen.queryByLabelText('Fullscreen')).toBeNull()
  })

  it('ships CSS that lets the document area fill the screen', () => {
    const css = TOOLBAR_CSS
    // `.odv-pg-body` has an inline height and the root an inline border radius: !important wins over both.
    expect(css).toMatch(/\.odv-pg-root:fullscreen\s*\{[^}]*border-radius:0!important/)
    expect(css).toMatch(/\.odv-pg-root:fullscreen>\.odv-pg-body\s*\{[^}]*height:auto!important/)
  })
})

describe('keyboard shortcuts on the stage', () => {
  it('Ctrl/Cmd + + / - / 0 zoom the document', async () => {
    const { ref, stage } = await renderLoaded()
    expect(press(stage, { key: '+', ctrlKey: true })).toBe(true)
    expect(ref.current!.getState().zoom).toBe(1.2)
    expect(press(stage, { key: '=', metaKey: true })).toBe(true)
    expect(ref.current!.getState().zoom).toBe(1.4)
    expect(press(stage, { key: '-', ctrlKey: true })).toBe(true)
    expect(ref.current!.getState().zoom).toBe(1.2)
    expect(press(stage, { key: '0', ctrlKey: true })).toBe(true)
    expect(ref.current!.getState().zoom).toBe(1)
  })

  it('leaves zoom keys to the browser when the toolbar zoom is switched off', async () => {
    const { ref, stage } = await renderLoaded({ toolbarItems: { zoom: false } })
    expect(press(stage, { key: '+', ctrlKey: true })).toBe(false)
    expect(ref.current!.getState().zoom).toBe(1)
  })

  it('does not turn pages on Cmd+Left / Alt+Left (browser Back)', async () => {
    const { ref, stage } = await renderLoaded()
    expect(press(stage, { key: 'ArrowRight', metaKey: true })).toBe(false)
    expect(press(stage, { key: 'ArrowRight', altKey: true })).toBe(false)
    expect(ref.current!.getPage()).toBe(1)
    expect(press(stage, { key: 'ArrowRight' })).toBe(true)
    expect(ref.current!.getPage()).toBe(2)
  })

  it('Ctrl/Cmd+P prints the document instead of the whole page', async () => {
    const { ref, stage } = await renderLoaded()
    const print = vi.spyOn(ref.current!.getController()!, 'print').mockImplementation(() => {})
    expect(press(stage, { key: 'p', ctrlKey: true })).toBe(true)
    expect(press(stage, { key: 'P', metaKey: true })).toBe(true)
    expect(print).toHaveBeenCalledTimes(2)
  })

  it('leaves Ctrl+P to the browser when print is hidden or unsupported', async () => {
    const hidden = await renderLoaded({ toolbarItems: { print: false } })
    const spy = vi.spyOn(hidden.ref.current!.getController()!, 'print').mockImplementation(() => {})
    expect(press(hidden.stage, { key: 'p', ctrlKey: true })).toBe(false)
    expect(spy).not.toHaveBeenCalled()
    hidden.unmount()

    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, type: 'video', meta: { type: 'video', pageCount: 1 }, pages: undefined }
    })
    const ref = createRef<ViewerHandle>()
    const { container } = render(<DocViewer ref={ref} source={bytes} type="video" pagination />)
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    expect(press(container.querySelector('.odv-pg-stage')!, { key: 'p', ctrlKey: true })).toBe(false)
  })

  describe('F toggles fullscreen', () => {
    let requestFullscreen: ReturnType<typeof vi.fn>
    beforeEach(() => {
      requestFullscreen = vi.fn(async () => {})
      Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true })
      Object.defineProperty(Element.prototype, 'requestFullscreen', {
        configurable: true,
        writable: true,
        value: requestFullscreen,
      })
    })
    afterEach(() => {
      delete (document as any).fullscreenEnabled
      delete (Element.prototype as any).requestFullscreen
    })

    it('on a plain `f` only', async () => {
      const { stage } = await renderLoaded()
      expect(press(stage, { key: 'f' })).toBe(true)
      await waitFor(() => expect(requestFullscreen).toHaveBeenCalledTimes(1))
      expect(press(stage, { key: 'f', altKey: true })).toBe(false)
      expect(press(stage, { key: 'f', shiftKey: true })).toBe(false)
      expect(press(stage, { key: 'f', ctrlKey: true })).toBe(false) // Ctrl+F is search (no provider here)
      expect(requestFullscreen).toHaveBeenCalledTimes(1)
    })

    it('not when fullscreen is switched off', async () => {
      const { stage } = await renderLoaded({ toolbarItems: { fullscreen: false } })
      expect(press(stage, { key: 'f' })).toBe(false)
      expect(requestFullscreen).not.toHaveBeenCalled()
    })

    it('not when the browser cannot do fullscreen', async () => {
      Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => false })
      const { stage } = await renderLoaded()
      expect(press(stage, { key: 'f' })).toBe(false)
      expect(requestFullscreen).not.toHaveBeenCalled()
    })

    it('not while typing in an input / textarea / select / contenteditable inside the stage', async () => {
      const { ref, stage } = await renderLoaded()
      const targets = [
        document.createElement('input'),
        document.createElement('textarea'),
        document.createElement('select'),
        Object.assign(document.createElement('div'), { contentEditable: 'true' }),
      ]
      for (const el of targets) {
        stage.appendChild(el)
        expect(press(el, { key: 'f' }), el.tagName).toBe(false)
        expect(press(el, { key: 'ArrowRight' }), el.tagName).toBe(false)
      }
      expect(requestFullscreen).not.toHaveBeenCalled()
      expect(ref.current!.getState().zoom).toBe(1)
      expect(ref.current!.getPage()).toBe(1)
    })

    it('but Ctrl/Cmd + zoom still zooms the document while typing (as the controller does, and as Ctrl+P prints it)', async () => {
      const { ref, stage } = await renderLoaded()
      const input = stage.appendChild(document.createElement('input'))
      expect(press(input, { key: '+', ctrlKey: true })).toBe(true)
      expect(ref.current!.getState().zoom).toBeGreaterThan(1)
    })
  })
})

describe('search toggles in <DocViewer>', () => {
  it('re-run the query with caseSensitive / wholeWord', async () => {
    const provider = {
      search: vi.fn(async (q: string) => ({ query: q, total: 1, matches: [{ page: 1, locator: 0 }] })),
      select: vi.fn(async () => ({ page: 1 })),
      clear: vi.fn(),
    }
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, search: provider }
    })
    const { ref } = await renderLoaded()
    fireEvent.click(await screen.findByLabelText('Search'))
    const input = (await screen.findByRole('searchbox')) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Fox' } })
    await waitFor(() => expect(provider.search).toHaveBeenCalledWith('Fox', { caseSensitive: false, wholeWord: false }))

    fireEvent.click(screen.getByLabelText('Match case'))
    await waitFor(() => expect(provider.search).toHaveBeenLastCalledWith('Fox', { caseSensitive: true, wholeWord: false }))
    await waitFor(() => expect(screen.getByLabelText('Match case').getAttribute('aria-pressed')).toBe('true'))
    fireEvent.click(screen.getByLabelText('Whole word'))
    await waitFor(() => expect(provider.search).toHaveBeenLastCalledWith('Fox', { caseSensitive: true, wholeWord: true }))
    expect(ref.current!.getState().search).toMatchObject({ caseSensitive: true, wholeWord: true })

    // The handle's search() takes the same options.
    await act(async () => {
      await ref.current!.search('dog', { caseSensitive: false })
    })
    expect(provider.search).toHaveBeenLastCalledWith('dog', { caseSensitive: false, wholeWord: true })
  })
})
