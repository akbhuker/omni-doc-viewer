import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import { createFakeRenderDocument } from '../helpers/fake-render'

const fake = createFakeRenderDocument({ pages: 3 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { DocViewer, type DocViewerInstance } from '../../src/vue'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]) // %PDF

function mountViewer(props: Record<string, unknown>) {
  return mount(DocViewer, { props: { source: bytes, type: 'pdf', ...props }, attachTo: document.body })
}

describe('Vue <DocViewer>', () => {
  beforeEach(() => {
    fake.impl.mockClear()
    fake.destroy.mockClear()
  })

  it('renders the document into its element on mount', async () => {
    const wrapper = mountViewer({})
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(wrapper.element.querySelectorAll('.fake-page')).toHaveLength(3))
    wrapper.unmount()
  })

  it('passes the props to renderDocument as options', async () => {
    const fetchOptions = { headers: { Authorization: 'Bearer x' } }
    const wrapper = mountViewer({ pdf: { scale: 2 }, docx: { breakPages: false }, fetchOptions, theme: 'dark' })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    const options = fake.impl.mock.calls[0]![0]
    expect(options.source).toBe(bytes)
    expect(options.type).toBe('pdf')
    expect(options.pdf).toMatchObject({ scale: 2 })
    expect(options.docx).toEqual({ breakPages: false })
    expect(options.fetchOptions).toEqual(fetchOptions)
    expect(options.theme).toBe('dark')
    wrapper.unmount()
  })

  it('passes keyboardShortcuts, ariaLabel, alt and the annotation props, and emits formChange / annotationsChange', async () => {
    const wrapper = mountViewer({ pagination: true, keyboardShortcuts: false, ariaLabel: 'Q3 report', alt: 'A lighthouse', annotate: { enabled: true } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    const options = fake.impl.mock.calls[0]![0]
    expect(options.alt).toBe('A lighthouse')
    expect(options.annotate).toEqual({ enabled: true })
    expect(wrapper.element.querySelector('[role="region"]')!.getAttribute('aria-label')).toBe('Q3 report')
    options.onFormChange?.({ name: 'Ada' })
    options.onAnnotationsChange?.([], { type: 'add', source: 'api' } as never)
    expect(wrapper.emitted('formChange')![0]).toEqual([{ name: 'Ada' }])
    expect(wrapper.emitted('annotationsChange')![0]![0]).toEqual([])
    wrapper.unmount()
  })

  it('reloads when the source changes', async () => {
    const wrapper = mountViewer({})
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    const other = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])
    await wrapper.setProps({ source: other })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    expect(fake.impl.mock.calls[1]![0].source).toBe(other)
    wrapper.unmount()
  })

  it('reloads when a tuning value changes, not when only its identity does', async () => {
    const wrapper = mountViewer({ pdf: { textLayer: true } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    await wrapper.setProps({ pdf: { textLayer: true } })
    await nextTick()
    expect(fake.impl).toHaveBeenCalledTimes(1)
    await wrapper.setProps({ pdf: { textLayer: false } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    wrapper.unmount()
  })

  it('reloads when a value inside a reactive tuning object is edited', async () => {
    const pdf = reactive({ textLayer: true })
    const wrapper = mountViewer({ pdf })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    pdf.textLayer = false
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))
    wrapper.unmount()
  })

  it('picks up an in-place edit of any labels key, repainting without a reload', async () => {
    let release!: () => void
    fake.impl.mockImplementationOnce(
      (options) => new Promise((resolve) => (release = () => resolve(createFakeRenderDocument({ pages: 1 }).impl(options)))) as any,
    )
    const labels = reactive({ loading: 'Loading...' })
    const wrapper = mountViewer({ labels })
    await vi.waitFor(() => expect(wrapper.find('[role="status"]').text()).toBe('Loading...'))
    labels.loading = 'Laden...'
    await vi.waitFor(() => expect(wrapper.find('[role="status"]').text()).toBe('Laden...'))
    expect(fake.impl).toHaveBeenCalledTimes(1)
    release()
    wrapper.unmount()
  })

  it('repaints a watermark change in place without reloading', async () => {
    const wrapper = mountViewer({ watermark: 'DRAFT' })
    await vi.waitFor(() => expect(wrapper.element.querySelector('[data-odv-watermark]')).not.toBeNull())
    await wrapper.setProps({ watermark: 'FINAL' })
    await nextTick()
    expect(fake.impl).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('emits load with the render meta', async () => {
    const wrapper = mountViewer({})
    await vi.waitFor(() => expect(wrapper.emitted('load')).toBeTruthy())
    expect(wrapper.emitted('load')![0]).toEqual([{ type: 'pdf', pageCount: 3 }])
    wrapper.unmount()
  })

  it('emits error when rendering fails and shows the message', async () => {
    const failing = createFakeRenderDocument({ error: new Error('boom') })
    fake.impl.mockImplementationOnce(failing.impl as any)
    const wrapper = mountViewer({})
    await vi.waitFor(() => expect(wrapper.emitted('error')).toBeTruthy())
    expect((wrapper.emitted('error')![0]![0] as Error).message).toBe('boom')
    await vi.waitFor(() => expect(wrapper.find('[role="alert"]').text()).toContain('boom'))
    wrapper.unmount()
  })

  it('emits pageChange, stateChange and exposes the controller methods', async () => {
    const wrapper = mountViewer({ pagination: true })
    await vi.waitFor(() => expect(wrapper.emitted('load')).toBeTruthy())
    const viewer = wrapper.vm as unknown as DocViewerInstance
    viewer.nextPage()
    expect(viewer.getPage()).toBe(2)
    expect(wrapper.emitted('pageChange')!.at(-1)).toEqual([2, 3])
    expect(wrapper.emitted('stateChange')).toBeTruthy()
    expect(viewer.getPageCount()).toBe(3)
    expect(viewer.getController()).not.toBeNull()
    viewer.goToPage(3)
    expect(viewer.getState().page).toBe(3)
    wrapper.unmount()
  })

  it('answers the exposed methods before a document has loaded', () => {
    const wrapper = mount(DocViewer, { props: { source: undefined } })
    const viewer = wrapper.vm as unknown as DocViewerInstance
    expect(viewer.getPage()).toBe(1)
    expect(viewer.getState().status).toBe('idle')
    expect(() => viewer.nextPage()).not.toThrow()
    wrapper.unmount()
  })

  it('renders nothing until a source is given, then loads it', async () => {
    const wrapper = mountViewer({ source: undefined })
    await nextTick()
    expect(fake.impl).not.toHaveBeenCalled()
    await wrapper.setProps({ source: bytes })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    wrapper.unmount()
  })

  it('switches between the plain and the paginated layout when pagination flips', async () => {
    const wrapper = mountViewer({})
    await vi.waitFor(() => expect(wrapper.emitted('load')).toBeTruthy())
    expect(wrapper.element.querySelector('.odv-pg-stage')).toBeNull()
    await wrapper.setProps({ pagination: true })
    await vi.waitFor(() => expect(wrapper.element.querySelector('.odv-pg-stage')).not.toBeNull())
    await vi.waitFor(() => expect(wrapper.element.querySelectorAll('.fake-page')).toHaveLength(3))
    wrapper.unmount()
  })

  it('destroys the viewer on unmount and removes its DOM', async () => {
    const wrapper = mountViewer({})
    await vi.waitFor(() => expect(wrapper.emitted('load')).toBeTruthy())
    const el = wrapper.element
    wrapper.unmount()
    expect(fake.destroy).toHaveBeenCalled()
    expect(el.querySelector('.fake-page')).toBeNull()
  })

  it('does not load a document that was unmounted before the first tick', async () => {
    const wrapper = mountViewer({})
    wrapper.unmount()
    await nextTick()
    expect(() => (wrapper.vm as unknown as DocViewerInstance).nextPage()).not.toThrow()
  })
})
