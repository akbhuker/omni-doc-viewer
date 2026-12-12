import { createRef } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { createFakeRenderDocument } from '../helpers/fake-render'
import type { OutlineItem } from '../../src/core/types'

const outline: OutlineItem[] = [
  { title: 'Intro', level: 1, page: 1, children: [] },
  { title: 'Details', level: 1, page: 3, children: [{ title: 'Deep', level: 2, page: 2, children: [] }] },
]
const withOutline = createFakeRenderDocument({ pages: 3, outline })
const plain = createFakeRenderDocument({ pages: 3 })
let active = withOutline
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (active.impl as any)(...args),
}))

import { DocViewer, type ViewerHandle } from '../../src/react/DocViewer'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])

beforeEach(() => {
  active = withOutline
  withOutline.impl.mockClear()
})

describe('<DocViewer outline>', () => {
  it('offers an outline toggle and shows the tree when enabled', async () => {
    render(<DocViewer source={bytes} type="pdf" pagination outline />)
    const toggle = await screen.findByLabelText('Outline')
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByRole('tree')).toBeNull()
    fireEvent.click(toggle)
    const tree = await screen.findByRole('tree')
    await waitFor(() => expect(screen.getAllByRole('treeitem')).toHaveLength(3))
    expect(tree.closest('aside')?.getAttribute('aria-label')).toBe('Outline')
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(toggle)
    await waitFor(() => expect(screen.queryByRole('tree')).toBeNull())
  })

  it('can start open and takes a width', async () => {
    render(<DocViewer source={bytes} type="pdf" pagination outline={{ defaultOpen: true, width: 300 }} />)
    const tree = await screen.findByRole('tree')
    expect((tree.closest('aside') as HTMLElement).style.width).toBe('300px')
  })

  it('has no toggle without the prop, for documents without an outline, or when hidden', async () => {
    const { unmount } = render(<DocViewer source={bytes} type="pdf" pagination />)
    await waitFor(() => expect(screen.getByRole('toolbar')).toBeTruthy())
    expect(screen.queryByLabelText('Outline')).toBeNull()
    unmount()

    active = plain
    const second = render(<DocViewer source={bytes} type="pdf" pagination outline />)
    await waitFor(() => expect(screen.getByRole('toolbar')).toBeTruthy())
    await waitFor(() => expect(plain.impl).toHaveBeenCalled())
    expect(screen.queryByLabelText('Outline')).toBeNull()
    second.unmount()

    active = withOutline
    render(<DocViewer source={bytes} type="pdf" pagination outline toolbarItems={{ outline: false }} />)
    await waitFor(() => expect(screen.getByRole('toolbar')).toBeTruthy())
    expect(screen.queryByLabelText('Outline')).toBeNull()
  })

  it('shows one sidebar at a time: outline and thumbnails replace each other', async () => {
    render(<DocViewer source={bytes} type="pdf" pagination outline thumbnails />)
    const outlineBtn = await screen.findByLabelText('Outline')
    const thumbsBtn = await screen.findByLabelText('Thumbnails')

    fireEvent.click(thumbsBtn)
    await screen.findByLabelText('Thumbnails', { selector: 'aside' })
    expect(screen.queryByRole('tree')).toBeNull()

    fireEvent.click(outlineBtn)
    await screen.findByRole('tree')
    expect(screen.queryByLabelText('Thumbnails', { selector: 'aside' })).toBeNull()
    expect(thumbsBtn.getAttribute('aria-pressed')).toBe('false')
    expect(outlineBtn.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(thumbsBtn)
    await screen.findByLabelText('Thumbnails', { selector: 'aside' })
    expect(screen.queryByRole('tree')).toBeNull()
    expect(outlineBtn.getAttribute('aria-pressed')).toBe('false')
  })

  it('opens only the thumbnails when both ask to start open', async () => {
    render(<DocViewer source={bytes} type="pdf" pagination outline={{ defaultOpen: true }} thumbnails={{ defaultOpen: true }} />)
    await screen.findByLabelText('Thumbnails', { selector: 'aside' })
    expect(screen.queryByRole('tree')).toBeNull()
  })

  it('clicking an entry goes to its page', async () => {
    const onPageChange = vi.fn()
    render(<DocViewer source={bytes} type="pdf" pagination outline={{ defaultOpen: true }} onPageChange={onPageChange} />)
    const deep = await screen.findByRole('treeitem', { name: 'Deep' })
    fireEvent.click(deep.querySelector('.odv-ol-row')!)
    await waitFor(() => expect(onPageChange).toHaveBeenLastCalledWith(2, 3))
    await waitFor(() => expect(deep.getAttribute('aria-current')).toBe('page'))
  })

  it('translates the label', async () => {
    render(<DocViewer source={bytes} type="pdf" pagination outline labels={{ outline: 'Inhalt' }} />)
    fireEvent.click(await screen.findByLabelText('Inhalt'))
    expect((await screen.findByRole('tree')).getAttribute('aria-label')).toBe('Inhalt')
  })

  it('exposes getOutline / goToOutlineItem on the ref handle', async () => {
    const ref = createRef<ViewerHandle>()
    const onPageChange = vi.fn()
    render(<DocViewer ref={ref} source={bytes} type="pdf" pagination outline onPageChange={onPageChange} />)
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    const items = await ref.current!.getOutline()
    expect(items).toBe(outline)
    await ref.current!.goToOutlineItem(items[1]!)
    expect(ref.current!.getPage()).toBe(3)
  })

  it('handle methods are safe before load', async () => {
    const ref = createRef<ViewerHandle>()
    render(<DocViewer ref={ref} source={bytes} type="pdf" pagination />)
    expect(await ref.current!.getOutline()).toEqual([])
    await expect(ref.current!.goToOutlineItem(outline[0]!)).resolves.toBeUndefined()
  })
})
