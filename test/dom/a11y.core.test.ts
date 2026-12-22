/**
 * Accessibility of the framework-agnostic parts: page names, keyboard shortcuts of the controller, the thumbnail
 * listbox, the outline's focus entry point, and the image alt text.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'
import { PNG_1X1 } from '../helpers/epub-fixtures'
import { DE } from '../helpers/messages'
import type { OutlineItem } from '../../src/core/types'

const outline: OutlineItem[] = [
  { title: 'One', level: 1, page: 1, children: [] },
  { title: 'Two', level: 1, page: 2, children: [] },
]
const fake = createFakeRenderDocument({ pages: 5, outline })
vi.mock('../../src/core/render', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/core/render')>()
  return {
    ...real,
    // The image tests below need the real renderer; everything else goes through the fake.
    renderDocument: (options: { type?: string }) =>
      options.type === 'image' ? real.renderDocument(options as never) : (fake.impl as any)(options),
  }
})

import { createViewer } from '../../src/core/viewer/controller'
import { createThumbnailStrip } from '../../src/core/viewer/thumbnails'
import { createOutlineTree } from '../../src/core/viewer/outline'
import { renderDocument } from '../../src/core/render'
import type { ViewerController } from '../../src/core/viewer/types'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
let viewer: ViewerController | undefined

function mount(options: Partial<Parameters<typeof createViewer>[0]> = {}) {
  const scroller = document.createElement('div')
  scroller.scrollTo = vi.fn() as never
  const host = document.createElement('div')
  scroller.appendChild(host)
  const aside = document.createElement('aside')
  document.body.append(scroller, aside)
  viewer = createViewer({ host, scrollElement: scroller, pagination: true, initialZoom: 1, ...options })
  return { scroller, host, aside, viewer }
}

const press = (v: ViewerController, init: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { cancelable: true, ...init })
  return { handled: v.handleKeyDown(e), prevented: e.defaultPrevented }
}

beforeEach(() => {
  fake.impl.mockClear()
})
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('page names', () => {
  it('names every page "Page N of M" as a group, not a landmark', async () => {
    const { host, viewer: v } = mount()
    await v.load(bytes, { type: 'pdf' })
    const pages = Array.from(host.querySelectorAll('.fake-page'))
    expect(pages.map((p) => p.getAttribute('aria-label'))).toEqual(['Page 1 of 5', 'Page 2 of 5', 'Page 3 of 5', 'Page 4 of 5', 'Page 5 of 5'])
    expect(pages.every((p) => p.getAttribute('role') === 'group')).toBe(true)
  })

  it('turns the "region" a renderer gave its page into a group', async () => {
    const { host, viewer: v } = mount()
    fake.impl.mockImplementationOnce(async (o) => {
      const r = await (createFakeRenderDocument({ pages: 2 }).impl as any)(o)
      r.pages.forEach((p: HTMLElement, i: number) => {
        p.setAttribute('role', 'region')
        p.setAttribute('aria-label', `Page ${i + 1}`)
      })
      return r
    })
    await v.load(bytes, { type: 'pdf' })
    expect(Array.from(host.querySelectorAll('.fake-page')).map((p) => p.getAttribute('role'))).toEqual(['group', 'group'])
  })

  it('uses the translated message, and says "Slide" for a presentation', async () => {
    const { host, viewer: v } = mount()
    await v.load(bytes, { type: 'pdf', messages: DE })
    expect(host.querySelector('.fake-page')!.getAttribute('aria-label')).toBe('[de] Page 1 of 5')
    fake.impl.mockImplementationOnce(async (o) => {
      const r = await (createFakeRenderDocument({ pages: 2, type: 'pptx' }).impl as any)(o)
      return r
    })
    await v.load(bytes, { type: 'pptx' })
    expect(Array.from(host.querySelectorAll('.fake-page')).map((p) => p.getAttribute('aria-label'))).toEqual(['Slide 1 of 2', 'Slide 2 of 2'])
  })

  it('keeps a name the renderer chose (an EPUB section) and never labels an image element', async () => {
    const { host, viewer: v } = mount()
    fake.impl.mockImplementationOnce(async (o) => {
      const r = await (createFakeRenderDocument({ pages: 2 }).impl as any)(o)
      r.pages[0].setAttribute('aria-label', 'Section 1')
      const img = document.createElement('img')
      r.pages[1].replaceWith(img)
      r.pages[1] = img
      return r
    })
    await v.load(bytes, { type: 'pdf' })
    expect(host.querySelectorAll('.fake-page')[0]!.getAttribute('aria-label')).toBe('Section 1')
    expect(host.querySelector('img')!.hasAttribute('role')).toBe(false)
    expect(host.querySelector('img')!.hasAttribute('aria-label')).toBe(false)
  })

  it('reports the file name in its state', async () => {
    const { viewer: v } = mount()
    await v.load('https://example.com/docs/report.pdf', { type: 'pdf' })
    expect(v.getState().filename).toBe('report.pdf')
  })
})

describe('keyboard shortcuts of the controller', () => {
  it('n / p move between pages, PageUp / PageDown and Home / End too', async () => {
    const { viewer: v } = mount()
    await v.load(bytes, { type: 'pdf' })
    expect(press(v, { key: 'n' })).toEqual({ handled: true, prevented: true })
    expect(v.getPage()).toBe(2)
    expect(press(v, { key: 'PageDown' }).handled).toBe(true)
    expect(v.getPage()).toBe(3)
    expect(press(v, { key: 'p' }).handled).toBe(true)
    expect(v.getPage()).toBe(2)
    press(v, { key: 'End' })
    expect(v.getPage()).toBe(5)
    press(v, { key: 'Home' })
    expect(v.getPage()).toBe(1)
    // Ctrl+N / Ctrl+P are the browser's, not ours.
    expect(press(v, { key: 'n', ctrlKey: true }).handled).toBe(false)
    expect(press(v, { key: 'p', metaKey: true }).handled).toBe(false)
    expect(v.getPage()).toBe(1)
  })

  it('+ - 0 zoom without a modifier', async () => {
    const { viewer: v } = mount()
    await v.load(bytes, { type: 'pdf' })
    expect(press(v, { key: '+', shiftKey: true }).handled).toBe(true)
    expect(v.getState().zoom).toBe(1.2)
    expect(press(v, { key: '=' }).handled).toBe(true)
    expect(v.getState().zoom).toBe(1.4)
    expect(press(v, { key: '-' }).handled).toBe(true)
    expect(v.getState().zoom).toBe(1.2)
    expect(press(v, { key: '0' }).handled).toBe(true)
    expect(v.getState().zoom).toBe(1)
  })

  it('never handles a bare key typed into a field, editable content or a text widget inside the container', async () => {
    const { host, scroller, viewer: v } = mount()
    await v.load(bytes, { type: 'pdf' })
    const seen: boolean[] = []
    scroller.addEventListener('keydown', (e) => seen.push(v.handleKeyDown(e)))
    const input = document.createElement('input')
    const area = document.createElement('textarea')
    const select = document.createElement('select')
    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    editable.append(document.createElement('span'))
    const widget = document.createElement('div')
    widget.setAttribute('role', 'combobox')
    const box = document.createElement('div')
    box.setAttribute('role', 'textbox')
    box.append(document.createElement('b'))
    host.append(input, area, select, editable, widget, box)
    for (const el of [input, area, select, editable, editable.firstChild as Element, widget, box, box.firstChild as Element]) {
      for (const key of ['n', 'p', '+', '=', '-', '0', 'ArrowRight', 'PageDown', 'End']) {
        const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        el.dispatchEvent(e)
        expect(e.defaultPrevented, `${(el as Element).tagName} ${key}`).toBe(false)
      }
    }
    expect(seen.every((h) => h === false)).toBe(true)
    expect(v.getPage()).toBe(1)
    expect(v.getState().zoom).toBe(1)
    // The same keys on the document itself are handled.
    const e = new KeyboardEvent('keydown', { key: 'n', bubbles: true, cancelable: true })
    host.firstElementChild!.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    expect(v.getPage()).toBe(2)
  })

  it('sees through a shadow root to the field that was really typed in', async () => {
    const { host, scroller, viewer: v } = mount()
    await v.load(bytes, { type: 'pdf' })
    scroller.addEventListener('keydown', (e) => v.handleKeyDown(e))
    const shadowHost = document.createElement('div')
    host.appendChild(shadowHost)
    const shadow = shadowHost.attachShadow({ mode: 'open' })
    const input = document.createElement('input')
    shadow.appendChild(input)
    const e = new KeyboardEvent('keydown', { key: 'n', bubbles: true, composed: true, cancelable: true })
    input.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
    expect(v.getPage()).toBe(1)
  })

  it('leaves the keys of an IME composition alone', async () => {
    const { viewer: v } = mount()
    await v.load(bytes, { type: 'pdf' })
    expect(press(v, { key: 'n', isComposing: true })).toEqual({ handled: false, prevented: false })
    expect(press(v, { key: 'End', keyCode: 229 })).toEqual({ handled: false, prevented: false })
    expect(v.getPage()).toBe(1)
  })

  it('does nothing, and consumes nothing, when shortcuts are switched off', async () => {
    const { viewer: v } = mount({ keyboardShortcuts: false })
    await v.load(bytes, { type: 'pdf' })
    for (const init of [{ key: 'n' }, { key: 'PageDown' }, { key: 'End' }, { key: '+' }, { key: '=', ctrlKey: true }]) {
      expect(press(v, init)).toEqual({ handled: false, prevented: false })
    }
    expect(v.getPage()).toBe(1)
    expect(v.getState().zoom).toBe(1)
  })

  it('jumps instead of gliding when the user prefers reduced motion', async () => {
    const { viewer: v, scroller } = mount({ initialViewMode: 'continuous' })
    await v.load(bytes, { type: 'pdf' })
    const behaviours = () => (scroller.scrollTo as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]?.behavior)
    v.goToPage(2)
    expect(behaviours().at(-1)).toBe('smooth')
    vi.spyOn(window, 'matchMedia').mockImplementation((q) => ({ matches: q.includes('reduce'), media: q }) as MediaQueryList)
    v.goToPage(3)
    expect(behaviours().at(-1)).toBe('auto')
  })
})

describe('onUserZoom', () => {
  it('fires for a zoom the user asked for, once, only when the zoom changed', async () => {
    const onUserZoom = vi.fn()
    const { viewer: v } = mount({ onUserZoom, initialZoom: 'fit-width' })
    await v.load(bytes, { type: 'pdf' })
    expect(onUserZoom).not.toHaveBeenCalled() // the automatic fit after a load is not the user's
    v.zoomIn()
    expect(onUserZoom).toHaveBeenCalledTimes(1)
    const zoom = v.getState().zoom
    expect(onUserZoom).toHaveBeenLastCalledWith(zoom)
    v.setZoom(zoom) // no change
    expect(onUserZoom).toHaveBeenCalledTimes(1)
    press(v, { key: '-' }) // back to 1
    expect(onUserZoom).toHaveBeenCalledTimes(2)
    press(v, { key: '0' }) // already 1: no change, nothing to say
    expect(onUserZoom).toHaveBeenCalledTimes(2)
  })
})

describe('thumbnail list', () => {
  async function setup() {
    const { aside, viewer: v } = mount()
    await v.load(bytes, { type: 'pdf' })
    const strip = createThumbnailStrip(v, { container: aside, width: 100 })
    const options = () => Array.from(aside.querySelectorAll<HTMLElement>('[role="option"]'))
    return { aside, v, strip, options }
  }
  const key = (el: Element, k: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
    el.dispatchEvent(e)
    return e
  }

  it('is a labelled listbox of options with a position, and the current page is the selected option (not also aria-current)', async () => {
    const { aside, options } = await setup()
    const list = aside.querySelector('[role="listbox"]')!
    expect(list.getAttribute('aria-label')).toBe('Page thumbnails')
    expect(options()).toHaveLength(5)
    expect(options()[2]!.getAttribute('aria-posinset')).toBe('3')
    expect(options()[2]!.getAttribute('aria-setsize')).toBe('5')
    expect(options()[0]!.getAttribute('aria-selected')).toBe('true')
    expect(options().some((o) => o.hasAttribute('aria-current'))).toBe(false)
    expect(options()[1]!.getAttribute('aria-selected')).toBe('false')
  })

  it('has one tab stop, which follows the current page', async () => {
    const { v, options } = await setup()
    const stops = () => options().filter((o) => o.tabIndex === 0).map((o) => o.dataset.odvPage)
    expect(stops()).toEqual(['1'])
    v.goToPage(4)
    expect(stops()).toEqual(['4'])
    expect(options()[3]!.getAttribute('aria-selected')).toBe('true')
    expect(options()[0]!.getAttribute('aria-selected')).toBe('false')
  })

  it('moves with arrows / Home / End, goes to a page with Enter, and keeps those keys to itself', async () => {
    const { v, options } = await setup()
    options()[0]!.focus()
    const bubbled = vi.fn()
    document.body.addEventListener('keydown', bubbled)
    expect(key(options()[0]!, 'ArrowDown').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(options()[1])
    expect(options()[1]!.tabIndex).toBe(0)
    expect(options()[0]!.tabIndex).toBe(-1)
    key(options()[1]!, 'ArrowDown')
    key(options()[2]!, 'ArrowUp')
    expect(document.activeElement).toBe(options()[1])
    key(options()[1]!, 'End')
    expect(document.activeElement).toBe(options()[4])
    key(options()[4]!, 'ArrowDown') // stops at the end
    expect(document.activeElement).toBe(options()[4])
    key(options()[4]!, 'Home')
    expect(document.activeElement).toBe(options()[0])
    expect(bubbled).not.toHaveBeenCalled()
    // Enter / Space are the button's own click.
    options()[2]!.focus()
    options()[2]!.click()
    expect(v.getPage()).toBe(3)
    document.body.removeEventListener('keydown', bubbled)
  })

  it('does not pull the tab stop away from the thumbnail being used when the page changes', async () => {
    const { v, options } = await setup()
    options()[0]!.focus()
    key(options()[0]!, 'ArrowDown')
    v.goToPage(5)
    expect(options()[1]!.tabIndex).toBe(0)
    expect(options()[4]!.getAttribute('aria-selected')).toBe('true')
  })

  it('focus() moves into the list at the current page', async () => {
    const { v, strip, options } = await setup()
    v.goToPage(3)
    strip.focus()
    expect(document.activeElement).toBe(options()[2])
  })

  it('names the list in the translated language', async () => {
    const { aside, v } = await setup()
    v.destroy()
    const second = mount({ messages: DE })
    await second.viewer.load(bytes, { type: 'pdf' })
    createThumbnailStrip(second.viewer, { container: second.aside })
    expect(second.aside.querySelector('[role="listbox"]')!.getAttribute('aria-label')).toBe('[de] Page thumbnails')
    expect(aside).toBeTruthy()
  })
})

describe('outline focus', () => {
  it('focus() puts focus on the current entry, and waits for entries that are still being read', async () => {
    const { aside, viewer: v } = mount()
    await v.load(bytes, { type: 'pdf' })
    v.goToPage(2)
    const tree = createOutlineTree(v, { container: aside })
    tree.focus() // before the entries exist
    await vi.waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('treeitem'))
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Two')
    ;(document.activeElement as HTMLElement).blur()
    tree.focus() // after
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Two')
  })
})

describe('image alt text', () => {
  let container: HTMLDivElement
  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })
  const png = () => PNG_1X1 as Uint8Array

  it('is the file name by default, the alt option when given, and the message without either', async () => {
    let r = await renderDocument({ container, source: new File([png().slice()], 'sunset.png', { type: 'image/png' }), type: 'image' })
    expect(container.querySelector('img')!.alt).toBe('sunset.png')
    r.destroy()
    r = await renderDocument({ container, source: new File([png().slice()], 'sunset.png'), type: 'image', alt: 'A sunset over the sea' })
    expect(container.querySelector('img')!.alt).toBe('A sunset over the sea')
    r.destroy()
    r = await renderDocument({ container, source: png(), type: 'image' })
    expect(container.querySelector('img')!.alt).toBe('Image document')
    r.destroy()
  })

  it('accepts an empty alt for a decorative image', async () => {
    const r = await renderDocument({ container, source: new File([png().slice()], 'rule.png'), type: 'image', alt: '' })
    expect(container.querySelector('img')!.getAttribute('alt')).toBe('')
    r.destroy()
  })

  it('is passed through the viewer (option and per-load override)', async () => {
    const { host, viewer: v } = mount({ alt: 'From the option' })
    await v.load(png(), { type: 'image' })
    expect(host.querySelector('img')!.alt).toBe('From the option')
    await v.load(png(), { type: 'image', alt: 'From the load' })
    expect(host.querySelector('img')!.alt).toBe('From the load')
  })
})
