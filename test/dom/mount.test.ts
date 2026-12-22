import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'

const fake = createFakeRenderDocument({ pages: 3 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { mountViewer, type Annotation } from '../../src/core'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
const baseImpl = fake.impl.getMockImplementation()!

function host(): HTMLDivElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  return el
}

describe('mountViewer (the shell shared by Vue, Svelte and the element)', () => {
  beforeEach(() => {
    fake.impl.mockReset()
    fake.impl.mockImplementation(baseImpl)
    fake.impl.mockClear()
    fake.destroy.mockClear()
    document.body.replaceChildren()
  })

  it('marks its state on the root and shows a loading message until loaded', async () => {
    let release!: () => void
    fake.impl.mockImplementationOnce(
      (options) => new Promise((resolve) => (release = () => resolve(createFakeRenderDocument({ pages: 1 }).impl(options)))) as any,
    )
    const el = host()
    const m = mountViewer(el, { source: bytes })
    const root = m.api.getElement()!
    expect(root.dataset.state).toBe('loading')
    expect(root.querySelector('[role="status"]')!.textContent).toBe('Loading document…')
    release()
    await vi.waitFor(() => expect(root.dataset.state).toBe('loaded'))
    expect(root.querySelector('[role="status"]')).toBeNull()
    m.destroy()
  })

  it('translates its own strings and can hide the overlay', async () => {
    const failing = createFakeRenderDocument({ error: new Error('boom') })
    fake.impl.mockImplementation(failing.impl as any)
    const el = host()
    const m = mountViewer(el, { source: bytes, labels: { error: (msg) => `Fehler: ${msg}` } })
    await vi.waitFor(() => expect(el.querySelector('[role="alert"]')!.textContent).toBe('Fehler: boom'))
    m.update({ source: bytes, labels: { error: (msg) => `Fehler: ${msg}` }, statusOverlay: false })
    expect(el.querySelector('[role="alert"]')).toBeNull()
    m.destroy()
  })

  it('asks for the password of an encrypted PDF through an inline form', async () => {
    const seen: Array<string | null> = []
    fake.impl.mockImplementationOnce(async (options: any) => {
      seen.push(await options.pdf.password('need'))
      return createFakeRenderDocument({ pages: 1 }).impl(options)
    })
    const el = host()
    const m = mountViewer(el, { source: bytes })
    await vi.waitFor(() => expect(el.querySelector('.odv-pw')).not.toBeNull())
    el.querySelector<HTMLInputElement>('.odv-pw-input')!.value = 'secret'
    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await vi.waitFor(() => expect(seen).toEqual(['secret']))
    expect(el.querySelector('.odv-pw')).toBeNull()
    m.destroy()
  })

  it('cancels a waiting password prompt on destroy', async () => {
    let answer: Promise<unknown> | undefined
    fake.impl.mockImplementationOnce((async (options: any) => {
      answer = options.pdf.password('need')
      return new Promise(() => {})
    }) as any)
    const m = mountViewer(host(), { source: bytes })
    await vi.waitFor(() => expect(answer).toBeDefined())
    m.destroy()
    await expect(answer).resolves.toBeNull()
  })

  it('keeps a pdf.password the app supplies', async () => {
    const el = host()
    const m = mountViewer(el, { source: bytes, pdf: { password: 'given' } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalled())
    expect(fake.impl.mock.calls[0]![0].pdf?.password).toBe('given')
    m.destroy()
  })

  it('installs no password prompt when the overlay is off, so an encrypted PDF cannot hang', async () => {
    const m = mountViewer(host(), { source: bytes, statusOverlay: false })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    expect(fake.impl.mock.calls[0]![0].pdf?.password).toBeUndefined()
    m.destroy()

    // The app's own provider still wins, with or without the overlay.
    const own = async () => 'x'
    const m2 = mountViewer(host(), { source: bytes, statusOverlay: false, pdf: { password: own } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    expect(fake.impl.mock.calls[1]![0].pdf?.password).toBe(own)
    m2.destroy()
  })

  it('an encrypted PDF ends in the error state when the overlay is off', async () => {
    fake.impl.mockImplementationOnce((async (options: any) => {
      if (!options.pdf?.password) throw new Error('password required')
      return createFakeRenderDocument({ pages: 1 }).impl(options)
    }) as any)
    const errors: Error[] = []
    const m = mountViewer(host(), { source: bytes, statusOverlay: false, onError: (e) => errors.push(e) })
    await vi.waitFor(() => expect(m.api.getState().status).toBe('error'))
    expect(errors[0]!.message).toBe('password required')
    m.destroy()
  })

  it('reports the idle state when the source is cleared', async () => {
    const states: string[] = []
    const m = mountViewer(host(), { source: bytes, onStateChange: (s) => states.push(s.status) })
    await vi.waitFor(() => expect(m.api.getState().status).toBe('loaded'))
    states.length = 0
    m.update({ onStateChange: (s) => states.push(s.status) })
    expect(states).toEqual(['idle'])
    expect(m.api.getState().status).toBe('idle')
    expect(m.api.getController()).toBeNull()
    m.destroy()
  })

  it('treats a non-positive initialZoom as not set', async () => {
    const m = mountViewer(host(), { source: bytes, pagination: true, initialZoom: 0 })
    await vi.waitFor(() => expect(m.api.getState().status).toBe('loaded'))
    expect(m.api.getState().zoom).toBeGreaterThan(0)
    m.destroy()
  })

  it('passes the labels to the renderers and reloads only when their text changes', async () => {
    const el = host()
    const m = mountViewer(el, { source: bytes, labels: { imageAlt: 'one' } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    expect((fake.impl.mock.calls[0]![0] as any).messages.imageAlt).toBe('one')
    m.update({ source: bytes, labels: { imageAlt: 'one' } })
    expect(fake.impl).toHaveBeenCalledTimes(1)
    m.update({ source: bytes, labels: { imageAlt: 'two' } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    m.destroy()
  })

  it('sets the theme on the root and sizes the paginated body', async () => {
    const el = host()
    const m = mountViewer(el, { source: bytes, pagination: true, theme: 'dark', height: 300 })
    const root = m.api.getElement()!
    expect(root.dataset.odvTheme).toBe('dark')
    expect(root.querySelector<HTMLElement>('.odv-pg-body')!.style.height).toBe('300px')
    m.update({ source: bytes, pagination: true, height: '50vh' })
    expect(root.querySelector<HTMLElement>('.odv-pg-body')!.style.height).toBe('50vh')
    expect(root.dataset.odvTheme).toBeUndefined()
    m.destroy()
  })

  it('handles keys on the stage and leaves typing alone', async () => {
    const el = host()
    const m = mountViewer(el, { source: bytes, pagination: true })
    await vi.waitFor(() => expect(m.api.getState().status).toBe('loaded'))
    const stage = el.querySelector<HTMLElement>('.odv-pg-stage')!
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }))
    expect(m.api.getPage()).toBe(2)
    const input = document.createElement('input')
    stage.appendChild(input)
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }))
    expect(m.api.getPage()).toBe(2)
    m.destroy()
  })

  it('follows the viewer\'s keyboard rules: role textbox, IME composition, Ctrl+zoom in a field, keyboardShortcuts: false', async () => {
    const el = host()
    const m = mountViewer(el, { source: bytes, pagination: true })
    await vi.waitFor(() => expect(m.api.getState().status).toBe('loaded'))
    const stage = el.querySelector<HTMLElement>('.odv-pg-stage')!
    const key = (target: Element, init: KeyboardEventInit) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
    // A custom text widget (role="textbox") is typing, like a real input.
    const widget = document.createElement('div')
    widget.setAttribute('role', 'textbox')
    stage.appendChild(widget)
    key(widget, { key: 'PageDown' })
    expect(m.api.getPage()).toBe(1)
    // An IME composition owns its keys.
    key(stage, { key: 'PageDown', isComposing: true })
    expect(m.api.getPage()).toBe(1)
    // Plain keys are ignored in a field, Ctrl/Cmd + zoom still works there (as in the React component).
    const input = document.createElement('input')
    stage.appendChild(input)
    const before = m.api.getState().zoom
    key(input, { key: '+' })
    expect(m.api.getState().zoom).toBe(before)
    expect(key(input, { key: '+', ctrlKey: true })).toBe(false) // consumed
    expect(m.api.getState().zoom).toBeGreaterThan(before)
    // keyboardShortcuts: false takes no key at all.
    m.update({ source: bytes, pagination: true, keyboardShortcuts: false })
    await vi.waitFor(() => expect(m.api.getState().status).toBe('loaded'))
    key(stage, { key: 'PageDown' })
    expect(m.api.getPage()).toBe(1)
    m.destroy()
  })

  it('is one labelled region: ariaLabel, else the file name, else "Document"', async () => {
    const el = host()
    const m = mountViewer(el, { source: bytes })
    const root = m.api.getElement()!
    expect(root.getAttribute('role')).toBe('region')
    expect(root.getAttribute('aria-label')).toBe('Document')
    await vi.waitFor(() => expect(m.api.getState().status).toBe('loaded'))
    expect(root.getAttribute('aria-busy')).toBe('false')
    m.update({ source: bytes, ariaLabel: 'Q3 report' })
    expect(root.getAttribute('aria-label')).toBe('Q3 report')
    m.destroy()
  })

  it('passes annotate / alt on to the load, hands `annotations` over once per source and applies a changed list in place', async () => {
    const note: Annotation = { id: 'a', type: 'highlight', page: 1, rects: [{ x: 1, y: 1, w: 5, h: 5 }], color: '#4ade80', createdAt: 1, updatedAt: 1 }
    const m = mountViewer(host(), { source: bytes, annotate: { enabled: true }, annotations: [note], alt: 'A lighthouse' })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    const first = fake.impl.mock.calls[0]![0] as any
    expect(first.annotate).toEqual({ enabled: true })
    expect(first.alt).toBe('A lighthouse')
    expect(first.annotations.map((x: { id: string }) => x.id)).toEqual(['a'])
    // An equal list written inline does not reload and does not undo anything.
    m.update({ source: bytes, annotate: { enabled: true }, annotations: [{ ...note }], alt: 'A lighthouse' })
    expect(fake.impl).toHaveBeenCalledTimes(1)
    // A changed annotate option reloads the document.
    m.update({ source: bytes, annotate: { enabled: true, readOnly: true }, annotations: [note], alt: 'A lighthouse' })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    expect((fake.impl.mock.calls[1]![0] as any).annotate).toEqual({ enabled: true, readOnly: true })
    m.destroy()
  })

  it('passes the tiff tuning on to the load and loads again when its values change', async () => {
    const m = mountViewer(host(), { source: bytes, tiff: { worker: false } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    expect((fake.impl.mock.calls[0]![0] as any).tiff).toEqual({ worker: false })
    m.update({ source: bytes, tiff: { worker: false } }) // a new object with the same values
    expect(fake.impl).toHaveBeenCalledTimes(1)
    m.update({ source: bytes, tiff: { worker: true } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    m.destroy()
  })

  it('reports the controller through onController and with null at the end', async () => {
    const seen: unknown[] = []
    const m = mountViewer(host(), { source: bytes, onController: (c) => seen.push(c) })
    expect(seen).toHaveLength(1)
    expect(seen[0]).not.toBeNull()
    m.destroy()
    expect(seen.at(-1)).toBeNull()
  })

  it('leaves other children of the container alone', () => {
    const el = host()
    const mine = document.createElement('span')
    el.appendChild(mine)
    const m = mountViewer(el, { source: bytes })
    expect(el.contains(mine)).toBe(true)
    m.destroy()
    expect(Array.from(el.children)).toEqual([mine])
  })
})
