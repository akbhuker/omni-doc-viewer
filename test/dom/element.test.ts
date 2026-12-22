import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'

const fake = createFakeRenderDocument({ pages: 3 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { defineDocViewerElement, type DocViewerElement, type DocViewerEvent } from '../../src/element'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]) // %PDF

const flush = () => new Promise<void>((r) => queueMicrotask(r))

let tagCount = 0
/** A fresh tag per test: a custom element name can be defined once per page. */
function setup(): { tag: string; create: () => DocViewerElement } {
  const tag = `omni-doc-viewer-t${++tagCount}`
  defineDocViewerElement(tag)
  return { tag, create: () => document.createElement(tag) as DocViewerElement }
}

describe('<omni-doc-viewer>', () => {
  beforeEach(() => {
    fake.impl.mockClear()
    fake.destroy.mockClear()
    document.body.replaceChildren()
  })

  it('defines the element once per tag and returns the same class', () => {
    const { tag } = setup()
    const first = customElements.get(tag)
    expect(defineDocViewerElement(tag)).toBe(first)
    expect(customElements.get('omni-doc-viewer')).toBeUndefined()
  })

  it('renders the src attribute, with the type, theme and pagination attributes', async () => {
    const { create } = setup()
    const el = create()
    el.setAttribute('src', 'https://example.com/report.pdf')
    el.setAttribute('type', 'pdf')
    el.setAttribute('theme', 'dark')
    el.setAttribute('pagination', '')
    document.body.appendChild(el)
    await vi.waitFor(() => expect(el.querySelectorAll('.fake-page')).toHaveLength(3))
    const options = fake.impl.mock.calls[0]![0]
    expect(options.source).toBe('https://example.com/report.pdf')
    expect(options.type).toBe('pdf')
    expect(options.theme).toBe('dark')
    expect(el.querySelector('.odv-pg-stage')).not.toBeNull()
    expect(el.src).toBe('https://example.com/report.pdf')
  })

  it('takes the keyboard, label, alt and annotation options as attributes and properties', async () => {
    const { create } = setup()
    const el = create()
    el.setAttribute('keyboard-shortcuts', 'false')
    el.setAttribute('alt', 'A lighthouse')
    el.annotate = { enabled: true }
    el.ariaLabel = 'Q3 report'
    el.source = bytes
    el.pagination = true
    document.body.appendChild(el)
    await vi.waitFor(() => expect(el.querySelectorAll('.fake-page')).toHaveLength(3))
    const options = fake.impl.mock.calls[0]![0]
    expect(options.alt).toBe('A lighthouse')
    expect(options.annotate).toEqual({ enabled: true })
    expect(el.keyboardShortcuts).toBe(false)
    expect(el.querySelector('[role="region"]')!.getAttribute('aria-label')).toBe('Q3 report')
    const stage = el.querySelector('.odv-pg-stage')!
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }))
    expect(el.getPage()).toBe(1) // shortcuts are off
  })

  it('reads boolean, number and size attributes', async () => {
    const { create } = setup()
    const el = create()
    el.setAttribute('pagination', 'false')
    el.setAttribute('initial-zoom', '1.5')
    el.setAttribute('height', '400')
    el.setAttribute('gestures', 'false')
    el.source = bytes
    document.body.appendChild(el)
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    expect(el.pagination).toBe(false)
    expect(el.initialZoom).toBe(1.5)
    expect(el.height).toBe(400)
    expect(el.gestures).toBe(false)
    expect(el.querySelector('.odv-pg-stage')).toBeNull()
  })

  it('takes File, Blob and bytes through the source property, plus objects such as fetchOptions', async () => {
    const { create } = setup()
    const el = create()
    document.body.appendChild(el)
    const file = new File([bytes], 'a.pdf', { type: 'application/pdf' })
    el.fetchOptions = { headers: { Authorization: 'Bearer x' } }
    el.pdf = { scale: 2 }
    el.source = file
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    const options = fake.impl.mock.calls[0]![0]
    expect(options.source).toBe(file)
    expect(options.fetchOptions).toEqual({ headers: { Authorization: 'Bearer x' } })
    expect(options.pdf).toMatchObject({ scale: 2 })
    expect(el.src).toBeNull()

    el.source = bytes
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    expect(fake.impl.mock.calls[1]![0].source).toBe(bytes)
  })

  it('batches several property writes in one task into one load', async () => {
    const { create } = setup()
    const el = create()
    document.body.appendChild(el)
    el.type = 'pdf'
    el.theme = 'light'
    el.source = bytes
    el.pdf = { scale: 1 }
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    await flush()
    expect(fake.impl).toHaveBeenCalledTimes(1)
  })

  it('uses properties set before the element was defined', async () => {
    const tag = `omni-doc-viewer-t${++tagCount}`
    const el = document.createElement(tag) as DocViewerElement
    ;(el as any).source = bytes
    ;(el as any).pdf = { scale: 3 }
    document.body.appendChild(el)
    defineDocViewerElement(tag)
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    expect(fake.impl.mock.calls[0]![0].source).toBe(bytes)
    expect(fake.impl.mock.calls[0]![0].pdf).toMatchObject({ scale: 3 })
  })

  it('applies every accessor set before the element was defined, attribute-backed ones included', async () => {
    const tag = `omni-doc-viewer-t${++tagCount}`
    const el = document.createElement(tag) as DocViewerElement
    ;(el as any).src = 'https://example.com/early.pdf'
    ;(el as any).theme = 'dark'
    ;(el as any).pagination = true
    ;(el as any).initialZoom = 1.25
    ;(el as any).height = 321
    ;(el as any).statusOverlay = false
    ;(el as any).gestures = false
    ;(el as any).styleNonce = 'abc'
    document.body.appendChild(el)
    defineDocViewerElement(tag)
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    expect(fake.impl.mock.calls[0]![0].source).toBe('https://example.com/early.pdf')
    expect(fake.impl.mock.calls[0]![0].theme).toBe('dark')
    expect(el.querySelector('.odv-pg-stage')).not.toBeNull()
    expect(el.querySelector<HTMLElement>('.odv-pg-body')!.style.height).toBe('321px')
    expect(el.initialZoom).toBe(1.25)
    expect(el.gestures).toBe(false)
    expect(el.src).toBe('https://example.com/early.pdf')
    // The accessors are live again (no own property is left shadowing them).
    expect(Object.prototype.hasOwnProperty.call(el, 'theme')).toBe(false)
  })

  it('treats an empty or non-positive initial-zoom (and an empty height) as not set', async () => {
    const { create } = setup()
    const el = create()
    el.setAttribute('initial-zoom', '')
    el.setAttribute('height', '')
    expect(el.initialZoom).toBeUndefined()
    expect(el.height).toBeUndefined()
    el.setAttribute('initial-zoom', '0')
    expect(el.initialZoom).toBeUndefined()
    el.setAttribute('initial-zoom', '-2')
    expect(el.initialZoom).toBeUndefined()
    el.setAttribute('initial-zoom', 'fit-width')
    expect(el.initialZoom).toBe('fit-width')
    // A property set to 0 is ignored the same way: the viewer starts at 'auto', not at zoom 0.
    el.initialZoom = 0
    el.source = bytes
    document.body.appendChild(el)
    await vi.waitFor(() => expect(el.getState().status).toBe('loaded'))
    expect(el.getState().zoom).toBeGreaterThan(0)
  })

  it('reloads when src changes and when a tuning value changes', async () => {
    const { create } = setup()
    const el = create()
    el.setAttribute('src', 'https://example.com/a.pdf')
    document.body.appendChild(el)
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    el.setAttribute('src', 'https://example.com/b.pdf')
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    el.pdf = { textLayer: false }
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(3))
    el.pdf = { textLayer: false }
    await flush()
    await flush()
    expect(fake.impl).toHaveBeenCalledTimes(3)
  })

  it('shows nothing once the src attribute is removed', async () => {
    const { create } = setup()
    const el = create()
    el.setAttribute('src', 'https://example.com/a.pdf')
    document.body.appendChild(el)
    await vi.waitFor(() => expect(el.querySelectorAll('.fake-page')).toHaveLength(3))
    el.removeAttribute('src')
    await vi.waitFor(() => expect(el.querySelectorAll('.fake-page')).toHaveLength(0))
    expect(fake.destroy).toHaveBeenCalled()
  })

  it('fires load, pagechange, progress-less statechange as CustomEvents', async () => {
    const { create } = setup()
    const el = create()
    el.pagination = true
    const loads: DocViewerEvent<'load'>[] = []
    const pages: DocViewerEvent<'pagechange'>[] = []
    const states: DocViewerEvent<'statechange'>[] = []
    el.addEventListener('load', (e) => loads.push(e))
    el.addEventListener('pagechange', (e) => pages.push(e))
    el.addEventListener('statechange', (e) => states.push(e))
    el.source = bytes
    document.body.appendChild(el)
    await vi.waitFor(() => expect(loads).toHaveLength(1))
    expect(loads[0]).toBeInstanceOf(CustomEvent)
    expect(loads[0]!.detail).toEqual({ type: 'pdf', pageCount: 3 })
    expect(states.length).toBeGreaterThan(0)
    el.nextPage()
    expect(pages.at(-1)!.detail).toEqual({ page: 2, total: 3 })
  })

  it('fires error with the Error as detail', async () => {
    const failing = createFakeRenderDocument({ error: new Error('boom') })
    fake.impl.mockImplementationOnce(failing.impl as any)
    const { create } = setup()
    const el = create()
    const errors: DocViewerEvent<'error'>[] = []
    el.addEventListener('error', (e) => errors.push(e))
    el.source = bytes
    document.body.appendChild(el)
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    expect(errors[0]!.detail.message).toBe('boom')
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('boom')
  })

  it('proxies the controller methods and answers them before anything is loaded', async () => {
    const { create } = setup()
    const el = create()
    expect(el.getPage()).toBe(1)
    expect(el.getState().status).toBe('idle')
    expect(() => el.nextPage()).not.toThrow()
    expect(await el.getText()).toBe('')
    expect(el.getController()).toBeNull()

    el.pagination = true
    el.source = bytes
    document.body.appendChild(el)
    await vi.waitFor(() => expect(el.getState().status).toBe('loaded'))
    el.goToPage(3)
    expect(el.getPage()).toBe(3)
    expect(el.getPageCount()).toBe(3)
    el.prevPage()
    expect(el.getController()!.getPage()).toBe(2)
    expect(el.getElement()).toBe(el.querySelector('.odv-pg-root'))
  })

  it('destroys the viewer when removed from the page', async () => {
    const { create } = setup()
    const el = create()
    el.source = bytes
    document.body.appendChild(el)
    await vi.waitFor(() => expect(el.querySelectorAll('.fake-page')).toHaveLength(3))
    el.remove()
    await flush()
    expect(fake.destroy).toHaveBeenCalled()
    expect(el.childElementCount).toBe(0)
    expect(el.getController()).toBeNull()
  })

  it('loads again when put back on the page, and keeps the viewer when only moved', async () => {
    const { create } = setup()
    const el = create()
    el.source = bytes
    document.body.appendChild(el)
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))

    // Moved in one task: not a removal.
    const other = document.createElement('div')
    document.body.appendChild(other)
    other.appendChild(el)
    await flush()
    await flush()
    expect(fake.destroy).not.toHaveBeenCalled()
    expect(fake.impl).toHaveBeenCalledTimes(1)

    el.remove()
    await flush()
    expect(fake.destroy).toHaveBeenCalledTimes(1)
    document.body.appendChild(el)
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(el.querySelectorAll('.fake-page')).toHaveLength(3))
  })

  it('ignores property writes while detached, then applies them on connect', async () => {
    const { create } = setup()
    const el = create()
    el.source = bytes
    el.type = 'pdf'
    await flush()
    expect(fake.impl).not.toHaveBeenCalled()
    document.body.appendChild(el)
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    expect(fake.impl.mock.calls[0]![0].type).toBe('pdf')
  })

  it('renders in the light DOM (no shadow root)', () => {
    const { create } = setup()
    const el = create()
    expect(el.shadowRoot).toBeNull()
  })
})
