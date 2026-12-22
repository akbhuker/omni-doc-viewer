import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'

const fake = createFakeRenderDocument({ pages: 3 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { docViewer, type DocViewerEvent } from '../../src/svelte'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]) // %PDF

function node(): HTMLDivElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  return el
}

describe('Svelte action docViewer', () => {
  beforeEach(() => {
    fake.impl.mockClear()
    fake.destroy.mockClear()
    document.body.replaceChildren()
  })

  it('renders into a plain node', async () => {
    const el = node()
    const action = docViewer(el, { source: bytes, type: 'pdf' })
    await vi.waitFor(() => expect(el.querySelectorAll('.fake-page')).toHaveLength(3))
    expect(fake.impl.mock.calls[0]![0].type).toBe('pdf')
    action.destroy()
  })

  it('does nothing without a source', async () => {
    const el = node()
    const action = docViewer(el, {})
    expect(fake.impl).not.toHaveBeenCalled()
    action.update({ source: bytes })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))
    action.destroy()
  })

  it('fires typed CustomEvents on the node and calls the callbacks', async () => {
    const el = node()
    const onLoad = vi.fn()
    const loads: DocViewerEvent<'load'>[] = []
    el.addEventListener('load', (e) => loads.push(e as DocViewerEvent<'load'>))
    const pages: DocViewerEvent<'pagechange'>[] = []
    el.addEventListener('pagechange', (e) => pages.push(e as DocViewerEvent<'pagechange'>))
    let controller: any = null
    const action = docViewer(el, {
      source: bytes,
      pagination: true,
      onLoad,
      onController: (c) => (controller = c),
    })
    await vi.waitFor(() => expect(loads).toHaveLength(1))
    expect(loads[0]!.detail).toEqual({ type: 'pdf', pageCount: 3 })
    expect(onLoad).toHaveBeenCalledWith({ type: 'pdf', pageCount: 3 })
    controller.nextPage()
    expect(pages.at(-1)!.detail).toEqual({ page: 2, total: 3 })
    action.destroy()
    expect(controller).toBeNull()
  })

  it('fires an error event when rendering fails', async () => {
    const failing = createFakeRenderDocument({ error: new Error('boom') })
    fake.impl.mockImplementationOnce(failing.impl as any)
    const el = node()
    const errors: DocViewerEvent<'error'>[] = []
    el.addEventListener('error', (e) => errors.push(e as unknown as DocViewerEvent<'error'>))
    const action = docViewer(el, { source: bytes })
    await vi.waitFor(() => expect(errors).toHaveLength(1))
    expect(errors[0]!.detail.message).toBe('boom')
    action.destroy()
  })

  it('update reloads on a new source and on a changed tuning value, and not otherwise', async () => {
    const el = node()
    const action = docViewer(el, { source: bytes, pdf: { textLayer: true } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(1))

    action.update({ source: bytes, pdf: { textLayer: true }, onLoad: () => {} })
    expect(fake.impl).toHaveBeenCalledTimes(1)

    action.update({ source: bytes, pdf: { textLayer: false } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(2))

    const other = new Uint8Array([1, 2, 3])
    action.update({ source: other, pdf: { textLayer: false } })
    await vi.waitFor(() => expect(fake.impl).toHaveBeenCalledTimes(3))
    expect(fake.impl.mock.calls[2]![0].source).toBe(other)
    action.destroy()
  })

  it('destroy releases the viewer and removes what it added, keeping the node', async () => {
    const el = node()
    el.className = 'mine'
    const action = docViewer(el, { source: bytes })
    await vi.waitFor(() => expect(el.querySelectorAll('.fake-page')).toHaveLength(3))
    action.destroy()
    expect(fake.destroy).toHaveBeenCalled()
    expect(el.childElementCount).toBe(0)
    expect(el.isConnected).toBe(true)
    expect(el.className).toBe('mine')
    // A second destroy and a late update are harmless.
    expect(() => action.destroy()).not.toThrow()
    expect(() => action.update({ source: bytes })).not.toThrow()
  })
})
