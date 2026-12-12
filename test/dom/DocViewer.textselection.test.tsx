import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createRef } from 'react'
import { render, waitFor, act } from '@testing-library/react'
import { createFakeRenderDocument } from '../helpers/fake-render'

const fake = createFakeRenderDocument({ pages: 2 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { DocViewer, type ViewerHandle } from '../../src/react/DocViewer'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
const layers = (root: ParentNode) => root.querySelectorAll('[data-odv-watermark]')

beforeEach(() => {
  fake.impl.mockClear()
})

describe('<DocViewer> text, selection and watermark', () => {
  it('exposes getText / getSelection on the handle, safe before load', async () => {
    const ref = createRef<ViewerHandle>()
    fake.impl.mockImplementationOnce(() => new Promise(() => {}))
    const { unmount } = render(<DocViewer ref={ref} source={bytes} type="pdf" />)
    expect(await ref.current!.getText()).toBe('')
    expect(ref.current!.getSelection()).toBeNull()
    unmount()

    const loaded = createRef<ViewerHandle>()
    fake.impl.mockImplementationOnce(async (o) => {
      o.container.replaceChildren()
      const el = document.createElement('div')
      el.textContent = 'hello page'
      o.container.appendChild(el)
      return { type: 'docx', meta: { type: 'docx' }, pages: [el], destroy: vi.fn() }
    })
    render(<DocViewer ref={loaded} source={bytes} type="docx" />)
    await waitFor(() => expect(loaded.current?.getState().status).toBe('loaded'))
    expect(await loaded.current!.getText()).toBe('hello page')
    expect(await loaded.current!.getText({ page: 1 })).toBe('hello page')
  })

  it('calls the latest onSelectionChange prop', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const ref = createRef<ViewerHandle>()
      fake.impl.mockImplementationOnce(async (o) => {
        o.container.replaceChildren()
        const el = document.createElement('div')
        el.textContent = 'select me please'
        o.container.appendChild(el)
        return { type: 'docx', meta: { type: 'docx' }, pages: [el], destroy: vi.fn() }
      })
      const first = vi.fn()
      const second = vi.fn()
      const { rerender } = render(<DocViewer ref={ref} source={bytes} type="docx" onSelectionChange={first} />)
      await vi.waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
      rerender(<DocViewer ref={ref} source={bytes} type="docx" onSelectionChange={second} />)
      const text = ref.current!.getController()!.getResult()!.pages![0]!.firstChild as Text
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, 6)
      document.getSelection()!.removeAllRanges()
      document.getSelection()!.addRange(range)
      act(() => {
        document.dispatchEvent(new Event('selectionchange'))
        vi.advanceTimersByTime(150)
      })
      expect(first).not.toHaveBeenCalled()
      expect(second).toHaveBeenCalledWith(expect.objectContaining({ text: 'select', page: 1 }))
      document.getSelection()!.removeAllRanges()
    } finally {
      vi.useRealTimers()
    }
  })

  it('applies the watermark prop and updates it without reloading', async () => {
    const ref = createRef<ViewerHandle>()
    const { container, rerender } = render(<DocViewer ref={ref} source={bytes} type="pdf" watermark="DRAFT" />)
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    expect(layers(container)).toHaveLength(2)
    expect(fake.impl).toHaveBeenCalledTimes(1)

    rerender(<DocViewer ref={ref} source={bytes} type="pdf" watermark={{ text: 'FINAL', opacity: 0.3 }} />)
    await waitFor(() =>
      expect(decodeURIComponent((layers(container)[0] as HTMLElement).style.backgroundImage)).toContain('>FINAL</text>'),
    )
    // A fresh object literal with the same value is not a change.
    rerender(<DocViewer ref={ref} source={bytes} type="pdf" watermark={{ text: 'FINAL', opacity: 0.3 }} />)

    rerender(<DocViewer ref={ref} source={bytes} type="pdf" />)
    await waitFor(() => expect(layers(container)).toHaveLength(0))
    expect(fake.impl).toHaveBeenCalledTimes(1)
  })
})
