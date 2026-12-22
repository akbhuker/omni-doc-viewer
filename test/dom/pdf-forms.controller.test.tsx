/**
 * PDF forms through the viewer controller and the React component, with a stand-in renderer that has the
 * form capabilities: the API and its fallbacks, which bytes download() and print() use, onFormChange,
 * and that typing in a field is not taken for a page shortcut.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRef } from 'react'
import { render, waitFor, fireEvent } from '@testing-library/react'
import { createFakeRenderDocument } from '../helpers/fake-render'
import type { PdfFormField, PdfFormValue, RenderOptions, RenderResult } from '../../src/core/types'

const printSpy = vi.hoisted(() => vi.fn())
vi.mock('../../src/core/viewer/print', () => ({ printDocument: printSpy }))

const fake = createFakeRenderDocument({ pages: 2, width: 800, height: 1000 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { createViewer } from '../../src/core/viewer/controller'
import { DocViewer, type ViewerHandle } from '../../src/react/DocViewer'
import type { ViewerController } from '../../src/core/viewer/types'

const original = new Uint8Array([0x25, 0x50, 0x44, 0x46])
const filled = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])
const FIELDS: PdfFormField[] = [{ name: 'a', type: 'text', value: 'x', readOnly: false, required: false, page: 1 }]

interface FormState {
  changed: boolean
  values: Record<string, PdfFormValue>
  save: ReturnType<typeof vi.fn>
  set: ReturnType<typeof vi.fn>
  options?: RenderOptions
}

/** Make the next render resolve a result that has the form capabilities. */
function withForm(extra: Partial<RenderResult> = {}): FormState {
  const state: FormState = {
    changed: false,
    values: { a: 'x' },
    save: vi.fn(async () => filled),
    set: vi.fn(async () => undefined),
  }
  const base = fake.impl.getMockImplementation()!
  fake.impl.mockImplementationOnce(async (options: RenderOptions): Promise<RenderResult> => {
    state.options = options
    const r = await base(options)
    return {
      ...r,
      getFormFields: async () => FIELDS,
      getFormValues: async () => state.values,
      setFormValues: state.set as any,
      getFilledBytes: state.save as any,
      hasFormChanges: () => state.changed,
      ...extra,
    }
  })
  return state
}

function mount() {
  const scroller = document.createElement('div')
  const host = document.createElement('div')
  scroller.appendChild(host)
  document.body.appendChild(scroller)
  return { host, scroller }
}

let viewer: ViewerController | undefined
const blobs: Blob[] = []
let clickSpy: ReturnType<typeof vi.spyOn>
let createUrl: typeof URL.createObjectURL

beforeEach(() => {
  fake.impl.mockClear()
  printSpy.mockClear()
  blobs.length = 0
  createUrl = URL.createObjectURL
  URL.createObjectURL = ((b: Blob) => (blobs.push(b), 'blob:fake')) as typeof URL.createObjectURL
  clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
})
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  URL.createObjectURL = createUrl
  clickSpy.mockRestore()
})

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())

describe('controller: the form API', () => {
  it('forwards fields, values and setFormValues to the renderer and reports the capability', async () => {
    const form = withForm()
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load(original, { type: 'pdf' })
    expect(viewer.getState().capabilities.forms).toBe(true)
    expect(await viewer.getFormFields()).toEqual(FIELDS)
    expect(await viewer.getFormValues()).toEqual({ a: 'x' })
    await viewer.setFormValues({ a: 'y' })
    expect(form.set).toHaveBeenCalledWith({ a: 'y' })
  })

  it('has safe fallbacks for a document without a form, and before anything is loaded', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    expect(await viewer.getFormFields()).toEqual([])
    expect(await viewer.getFormValues()).toEqual({})
    await expect(viewer.setFormValues({ a: 'y' })).resolves.toBeUndefined()
    await expect(viewer.getFilledBytes()).rejects.toThrow(/No document/)
    await viewer.load(original, { type: 'pdf' })
    expect(viewer.getState().capabilities.forms).toBe(false)
    expect(await viewer.getFormFields()).toEqual([])
    const bytes = await viewer.getFilledBytes()
    expect(bytes).toEqual(original)
    expect(bytes).not.toBe(original) // a copy: the caller cannot change what the viewer holds
  })

  it('passes onFormChange to the renderer, and stops once the document is replaced', async () => {
    const form = withForm()
    const { host, scroller } = mount()
    const onFormChange = vi.fn()
    viewer = createViewer({ host, scrollElement: scroller, onFormChange })
    await viewer.load(original, { type: 'pdf' })
    form.options!.onFormChange!({ a: 'z' })
    expect(onFormChange).toHaveBeenCalledWith({ a: 'z' })
    await viewer.load(original, { type: 'pdf' }) // a new document
    onFormChange.mockClear()
    form.options!.onFormChange!({ a: 'late' }) // the old one is still talking
    expect(onFormChange).not.toHaveBeenCalled()
  })
})

describe('controller: a PDF read in pieces (no bytes in memory) with a form', () => {
  const whole = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x32])

  it('getFilledBytes falls back to getBytes() when the renderer has no form saving and no bytes', async () => {
    const getBytes = vi.fn(async () => whole)
    const base = fake.impl.getMockImplementation()!
    fake.impl.mockImplementationOnce(async (options: RenderOptions): Promise<RenderResult> => ({
      ...(await base(options)),
      bytes: undefined,
      getBytes,
    }))
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load('https://app.example.com/x.pdf', { type: 'pdf' })
    const bytes = await viewer.getFilledBytes()
    expect(bytes).toEqual(whole)
    expect(bytes).not.toBe(whole)
  })

  it('download and print use the filled bytes once a field changed, not a link to the source or getBytes()', async () => {
    const getBytes = vi.fn(async () => whole)
    const form = withForm({ bytes: undefined, getBytes })
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load('https://cdn.example.com/x.pdf', { type: 'pdf' })
    form.changed = true
    viewer.download('f.pdf')
    await waitFor(() => expect(blobs).toHaveLength(1))
    expect(await bytesOf(blobs[0]!)).toEqual(filled)
    viewer.print()
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1))
    expect(printSpy.mock.calls[0]![0].bytes).toBe(filled)
    expect(getBytes).not.toHaveBeenCalled()
  })
})

describe('controller: download and print use the filled form', () => {
  it('download saves the original bytes (synchronously) while nothing was changed', async () => {
    const form = withForm()
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load(original, { type: 'pdf' })
    viewer.download('a.pdf')
    expect(blobs).toHaveLength(1)
    expect(await bytesOf(blobs[0]!)).toEqual(original)
    expect(form.save).not.toHaveBeenCalled()
  })

  it('download saves getFilledBytes() once a field was changed', async () => {
    const form = withForm()
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load(original, { type: 'pdf' })
    form.changed = true
    viewer.download('filled.pdf')
    await waitFor(() => expect(blobs).toHaveLength(1))
    expect(await bytesOf(blobs[0]!)).toEqual(filled)
    expect(blobs[0]!.type).toBe('application/pdf')
    expect(clickSpy).toHaveBeenCalledTimes(1)
  })

  it('download saves nothing, and warns, when the filled PDF cannot be made (never the unfilled file)', async () => {
    const form = withForm()
    form.save.mockRejectedValueOnce(new Error('broken xref'))
    const { host, scroller } = mount()
    const onWarning = vi.fn()
    viewer = createViewer({ host, scrollElement: scroller, onWarning })
    await viewer.load(original, { type: 'pdf' })
    form.changed = true
    viewer.download()
    await waitFor(() => expect(onWarning).toHaveBeenCalled())
    expect(onWarning.mock.calls[0]![0]).toMatchObject({ code: 'pdf/forms-save-failed', format: 'pdf' })
    expect(onWarning.mock.calls[0]![0].message).toContain('broken xref')
    expect(blobs).toHaveLength(0)
  })

  it('print prints the original bytes at once while nothing was changed, the filled bytes after', async () => {
    const form = withForm()
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load(original, { type: 'pdf' })
    viewer.print()
    expect(printSpy).toHaveBeenCalledTimes(1)
    expect(printSpy.mock.calls[0]![0].bytes).toEqual(original)

    form.changed = true
    viewer.print()
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(2))
    expect(printSpy.mock.calls[1]![0].bytes).toBe(filled)
  })

  it('print with a watermark prints page images (which show the entered values), not saved bytes', async () => {
    const form = withForm()
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller, watermark: 'DRAFT' })
    await viewer.load(original, { type: 'pdf' })
    form.changed = true
    viewer.print()
    expect(printSpy).toHaveBeenCalledTimes(1)
    expect(form.save).not.toHaveBeenCalled()
    expect(printSpy.mock.calls[0]![0].watermark).toMatchObject({ text: 'DRAFT' })
  })

  it('getFilledBytes returns what the renderer saves', async () => {
    withForm()
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load(original, { type: 'pdf' })
    expect(await viewer.getFilledBytes()).toBe(filled)
  })
})

describe('controller: typing in a field is not a page shortcut', () => {
  it('leaves plain keys alone inside inputs, selects and textareas, still handles them elsewhere', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load(original, { type: 'pdf' })
    const press = (target: Element, key: string) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      target.dispatchEvent(e)
      return { handled: viewer!.handleKeyDown(e), prevented: e.defaultPrevented }
    }
    for (const tag of ['input', 'textarea', 'select']) {
      const el = document.createElement(tag)
      host.appendChild(el)
      expect(press(el, 'ArrowRight')).toEqual({ handled: false, prevented: false })
      expect(press(el, 'End')).toEqual({ handled: false, prevented: false })
    }
    expect(viewer.getPage()).toBe(1)
    expect(press(host, 'ArrowRight')).toEqual({ handled: true, prevented: true })
    expect(viewer.getPage()).toBe(2)
  })
})

describe('<DocViewer> forms', () => {
  it('passes onFormChange to the renderer and exposes the form methods on the ref', async () => {
    const form = withForm()
    const ref = createRef<ViewerHandle>()
    const onFormChange = vi.fn()
    render(<DocViewer ref={ref} source={original} type="pdf" pagination onFormChange={onFormChange} />)
    await waitFor(() => expect(ref.current!.getState().status).toBe('loaded'))
    form.options!.onFormChange!({ a: 'typed' })
    expect(onFormChange).toHaveBeenCalledWith({ a: 'typed' })
    expect(await ref.current!.getFormFields()).toEqual(FIELDS)
    expect(await ref.current!.getFormValues()).toEqual({ a: 'x' })
    await ref.current!.setFormValues({ a: 'q' })
    expect(form.set).toHaveBeenCalledWith({ a: 'q' })
    expect(await ref.current!.getFilledBytes()).toBe(filled)
  })

  it('the form methods are safe before a document has loaded', async () => {
    const ref = createRef<ViewerHandle>()
    fake.impl.mockImplementationOnce(() => new Promise(() => {}))
    render(<DocViewer ref={ref} source={original} type="pdf" pagination />)
    expect(await ref.current!.getFormFields()).toEqual([])
    expect(await ref.current!.getFormValues()).toEqual({})
    await expect(ref.current!.setFormValues({ a: 'q' })).resolves.toBeUndefined()
  })

  it('Ctrl+P and Ctrl+zoom work inside a field, plain keys do not', async () => {
    const ref = createRef<ViewerHandle>()
    const { container } = render(<DocViewer ref={ref} source={original} type="pdf" pagination />)
    await waitFor(() => expect(ref.current!.getState().status).toBe('loaded'))
    const input = document.createElement('input')
    container.querySelector('.odv-pg-stage')!.appendChild(input)
    input.focus()

    const print = fireEvent.keyDown(input, { key: 'p', ctrlKey: true })
    expect(printSpy).toHaveBeenCalledTimes(1) // the document is printed ...
    expect(print).toBe(false) // ... not the host page (default prevented)

    fireEvent.keyDown(input, { key: '=', ctrlKey: true })
    expect(ref.current!.getState().zoom).toBeGreaterThan(1)

    const page = ref.current!.getPage()
    fireEvent.keyDown(input, { key: 'ArrowRight' })
    fireEvent.keyDown(input, { key: 'End' })
    fireEvent.keyDown(input, { key: 'f' })
    expect(ref.current!.getPage()).toBe(page)
    expect(printSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps a stable renderer call when pdf.forms changes by value only', async () => {
    const ref = createRef<ViewerHandle>()
    const { rerender } = render(<DocViewer ref={ref} source={original} type="pdf" pdf={{ forms: false }} />)
    await waitFor(() => expect(ref.current!.getState().status).toBe('loaded'))
    expect(fake.impl.mock.calls.at(-1)![0].pdf).toMatchObject({ forms: false })
    const calls = fake.impl.mock.calls.length
    rerender(<DocViewer ref={ref} source={original} type="pdf" pdf={{ forms: false }} />)
    expect(fake.impl.mock.calls.length).toBe(calls)
  })
})
