import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'
import type { OutlineItem } from '../../src/core/types'

const outline: OutlineItem[] = [
  { title: 'One', level: 1, page: 1, children: [{ title: 'Two', level: 2, page: 3, children: [] }] },
  { title: 'Site', level: 1, url: 'https://example.com/', children: [] },
  { title: 'Bad', level: 1, url: 'javascript:alert(1)', children: [] },
  { title: 'Label', level: 1, children: [] },
]
const fake = createFakeRenderDocument({ pages: 3, outline })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { createViewer } from '../../src/core/viewer/controller'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])

function mount() {
  const scroller = document.createElement('div')
  scroller.scrollTo = vi.fn() as any
  const host = document.createElement('div')
  scroller.appendChild(host)
  document.body.appendChild(scroller)
  return createViewer({ host, scrollElement: scroller, pagination: true })
}

beforeEach(() => {
  fake.impl.mockClear()
})

describe('controller outline', () => {
  it('reports the capability and lists the outline', async () => {
    const v = mount()
    expect(v.getState().capabilities.outline).toBe(false)
    expect(await v.getOutline()).toEqual([])
    await v.load(bytes, { type: 'pdf' })
    expect(v.getState().capabilities.outline).toBe(true)
    expect(await v.getOutline()).toBe(outline)
    v.destroy()
    expect(await v.getOutline()).toEqual([])
  })

  it('has no capability for a document without an outline', async () => {
    const plain = createFakeRenderDocument({ pages: 3 })
    fake.impl.mockImplementationOnce((o) => plain.impl(o))
    const v = mount()
    await v.load(bytes, { type: 'pdf' })
    expect(v.getState().capabilities.outline).toBe(false)
    expect(await v.getOutline()).toEqual([])
    await expect(v.goToOutlineItem(outline[0]!)).resolves.toBeUndefined()
  })

  it('goes to the page and scrolls the target element into view', async () => {
    const v = mount()
    const r = await v.load(bytes, { type: 'pdf' })
    const target = r.pages![2]!
    const scroll = vi.fn()
    target.scrollIntoView = scroll
    await v.goToOutlineItem(outline[0]!.children[0]!)
    expect(v.getPage()).toBe(3)
    expect(scroll).toHaveBeenCalledWith({ block: 'start', inline: 'nearest' })
  })

  it('opens web URLs in a new tab without opener or referrer, and ignores other schemes', async () => {
    const v = mount()
    await v.load(bytes, { type: 'pdf' })
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    await v.goToOutlineItem(outline[1]!)
    expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer')
    open.mockClear()
    await v.goToOutlineItem(outline[2]!)
    expect(open).not.toHaveBeenCalled()
    expect(v.getPage()).toBe(1)
    await v.goToOutlineItem(outline[3]!) // a label: nothing happens
    expect(open).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it('ignores a navigation that resolves after the document changed', async () => {
    let resolveGoTo!: (v: { page: number }) => void
    const base = createFakeRenderDocument({ pages: 3 })
    fake.impl.mockImplementationOnce(async (o) => ({
      ...(await base.impl(o)),
      outline: { items: async () => outline, goTo: () => new Promise((res) => (resolveGoTo = res)) },
    }))
    const v = mount()
    await v.load(bytes, { type: 'pdf' })
    const pending = v.goToOutlineItem(outline[0]!.children[0]!)
    await v.load(bytes, { type: 'pdf' }) // a different document replaces it
    resolveGoTo({ page: 3 })
    await pending
    expect(v.getPage()).toBe(1)
  })
})
