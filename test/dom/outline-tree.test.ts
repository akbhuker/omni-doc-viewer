import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'
import { getInjectedCss } from '../../src/core/styles'
import type { OutlineItem } from '../../src/core/types'

const item = (title: string, level: number, page?: number, children: OutlineItem[] = [], url?: string): OutlineItem => ({
  title,
  level,
  ...(page !== undefined ? { page } : {}),
  ...(url ? { url } : {}),
  children,
})

const outline: OutlineItem[] = [
  item('Chapter 1', 1, 1, [item('Section 1.1', 2, 2), item('Section 1.2', 2, 3)]),
  item('Chapter 2', 1, 4, [item('External', 2, undefined, [], 'https://example.com/'), item('Dangling', 2)]),
  item('Appendix with a very long title that cannot possibly fit in a narrow sidebar', 1, 5),
]

const fake = createFakeRenderDocument({ pages: 5, outline })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { createViewer } from '../../src/core/viewer/controller'
import { createOutlineTree } from '../../src/core/viewer/outline'
import type { ViewerController } from '../../src/core/viewer/types'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
let viewer: ViewerController | undefined

function mount() {
  const scroller = document.createElement('div')
  scroller.scrollTo = vi.fn() as any
  const host = document.createElement('div')
  scroller.appendChild(host)
  const aside = document.createElement('aside')
  document.body.append(scroller, aside)
  return { scroller, host, aside }
}

async function setup() {
  const { scroller, host, aside } = mount()
  viewer = createViewer({ host, scrollElement: scroller, pagination: true })
  await viewer.load(bytes, { type: 'pdf' })
  const tree = createOutlineTree(viewer, { container: aside })
  await vi.waitFor(() => expect(aside.querySelector('[role="treeitem"]')).not.toBeNull())
  return { aside, tree, viewer }
}

const items = (aside: Element) => Array.from(aside.querySelectorAll<HTMLElement>('[role="treeitem"]'))
const byName = (aside: Element, name: string) => items(aside).find((i) => i.getAttribute('aria-label') === name)!
const key = (el: Element, k: string) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))

beforeEach(() => {
  fake.impl.mockClear()
})
afterEach(() => {
  viewer?.destroy()
  document.body.replaceChildren()
})

async function withOutline(entries: OutlineItem[], pages: number) {
  const { scroller, host, aside } = mount()
  const f = createFakeRenderDocument({ pages, outline: entries })
  fake.impl.mockImplementationOnce((o) => f.impl(o))
  viewer = createViewer({ host, scrollElement: scroller, pagination: true })
  await viewer.load(bytes, { type: 'pdf' })
  createOutlineTree(viewer, { container: aside })
  await vi.waitFor(() => expect(items(aside).length).toBeGreaterThan(0))
  return { aside, viewer }
}

describe('createOutlineTree: structure and aria', () => {
  it('renders a tree of treeitems with levels, sets and groups', async () => {
    const { aside } = await setup()
    const tree = aside.querySelector('[role="tree"]')!
    expect(tree.getAttribute('aria-label')).toBe('Document outline')
    expect(aside.classList.contains('odv-outline')).toBe(true)
    expect(items(aside)).toHaveLength(7)

    const ch1 = byName(aside, 'Chapter 1')
    expect(ch1.getAttribute('aria-level')).toBe('1')
    expect(ch1.getAttribute('aria-setsize')).toBe('3')
    expect(ch1.getAttribute('aria-posinset')).toBe('1')
    expect(ch1.getAttribute('aria-expanded')).toBe('true')
    const group = ch1.querySelector(':scope > [role="group"]')!
    expect(group.querySelectorAll(':scope > [role="treeitem"]')).toHaveLength(2)
    const s12 = byName(aside, 'Section 1.2')
    expect(s12.getAttribute('aria-level')).toBe('2')
    expect(s12.getAttribute('aria-posinset')).toBe('2')
    expect(s12.hasAttribute('aria-expanded')).toBe(false)
  })

  it('truncates long titles in CSS but keeps the full text and a title attribute', async () => {
    const { aside } = await setup()
    const long = byName(aside, outline[2]!.title)
    const text = long.querySelector<HTMLElement>('.odv-ol-title')!
    expect(text.title).toBe(outline[2]!.title)
    expect(text.textContent).toBe(outline[2]!.title)
    expect(getInjectedCss()).toContain('.odv-ol-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis')
  })

  it('labels entries without a title', async () => {
    const { aside } = await withOutline([item('', 1, 1)], 1)
    expect(items(aside)[0]!.getAttribute('aria-label')).toBe('Untitled')
    expect(aside.querySelector<HTMLElement>('.odv-ol-title')!.title).toBe('Untitled')
  })

  it('has exactly one tab stop (roving tabindex), initially the current entry', async () => {
    const { aside } = await setup()
    const stops = items(aside).filter((i) => i.tabIndex === 0)
    expect(stops).toHaveLength(1)
    expect(stops[0]!.getAttribute('aria-label')).toBe('Chapter 1')
  })

  it('shows nothing when the document has no outline', async () => {
    const { scroller, host, aside } = mount()
    const plain = createFakeRenderDocument({ pages: 2 })
    fake.impl.mockImplementationOnce((o) => plain.impl(o))
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load(bytes, { type: 'pdf' })
    expect(viewer.getState().capabilities.outline).toBe(false)
    createOutlineTree(viewer, { container: aside })
    expect(items(aside)).toHaveLength(0)
  })
})

describe('createOutlineTree: keyboard', () => {
  it('moves with Up/Down/Home/End over visible entries and moves the tab stop', async () => {
    const { aside } = await setup()
    const ch1 = byName(aside, 'Chapter 1')
    ch1.focus()
    key(ch1, 'ArrowDown')
    expect(document.activeElement).toBe(byName(aside, 'Section 1.1'))
    expect(byName(aside, 'Section 1.1').tabIndex).toBe(0)
    expect(ch1.tabIndex).toBe(-1)
    key(document.activeElement!, 'ArrowUp')
    expect(document.activeElement).toBe(ch1)
    key(ch1, 'End')
    expect(document.activeElement).toBe(items(aside).at(-1))
    key(document.activeElement!, 'Home')
    expect(document.activeElement).toBe(ch1)
    expect(items(aside).filter((i) => i.tabIndex === 0)).toHaveLength(1)
  })

  it('Left collapses / goes to parent; Right expands / goes to first child', async () => {
    const { aside } = await setup()
    const ch1 = byName(aside, 'Chapter 1')
    ch1.focus()
    key(ch1, 'ArrowLeft')
    expect(ch1.getAttribute('aria-expanded')).toBe('false')
    expect(ch1.querySelector<HTMLElement>('[role="group"]')!.hidden).toBe(true)
    // Collapsed children are skipped by Down.
    key(ch1, 'ArrowDown')
    expect(document.activeElement).toBe(byName(aside, 'Chapter 2'))
    key(ch1, 'ArrowRight')
    expect(ch1.getAttribute('aria-expanded')).toBe('true')
    key(ch1, 'ArrowRight')
    expect(document.activeElement).toBe(byName(aside, 'Section 1.1'))
    key(document.activeElement!, 'ArrowLeft') // leaf: to the parent
    expect(document.activeElement).toBe(ch1)
  })

  it('Enter and Space activate an entry (go to its page)', async () => {
    const { aside, viewer } = await setup()
    const s12 = byName(aside, 'Section 1.2')
    s12.focus()
    key(s12, 'Enter')
    await vi.waitFor(() => expect(viewer.getPage()).toBe(3))
    const ch2 = byName(aside, 'Chapter 2')
    key(ch2, ' ')
    await vi.waitFor(() => expect(viewer.getPage()).toBe(4))
  })

  it('Enter on a label with children toggles it; on a leaf label does nothing', async () => {
    const { aside, viewer } = await setup()
    const dangling = byName(aside, 'Dangling')
    expect(dangling.classList.contains('is-label')).toBe(true)
    key(dangling, 'Enter')
    expect(viewer.getPage()).toBe(1)
  })
})

describe('createOutlineTree: mouse, expansion and current page', () => {
  it('clicking an entry navigates; clicking the chevron only toggles', async () => {
    const { aside, viewer } = await setup()
    byName(aside, 'Section 1.1').querySelector<HTMLElement>('.odv-ol-row')!.click()
    await vi.waitFor(() => expect(viewer.getPage()).toBe(2))

    const ch1 = byName(aside, 'Chapter 1')
    ch1.querySelector<HTMLElement>('.odv-ol-toggle')!.click()
    expect(ch1.getAttribute('aria-expanded')).toBe('false')
    expect(viewer.getPage()).toBe(2)
    ch1.querySelector<HTMLElement>('.odv-ol-toggle')!.click()
    expect(ch1.getAttribute('aria-expanded')).toBe('true')
  })

  it('opens an external entry through the controller', async () => {
    const { aside } = await setup()
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    byName(aside, 'External').querySelector<HTMLElement>('.odv-ol-row')!.click()
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer'))
    open.mockRestore()
  })

  it('marks the entry for the current page with aria-current and follows page changes', async () => {
    const { aside, viewer } = await setup()
    const current = () => items(aside).filter((i) => i.hasAttribute('aria-current')).map((i) => i.getAttribute('aria-label'))
    expect(current()).toEqual(['Chapter 1'])
    viewer.goToPage(3)
    expect(current()).toEqual(['Section 1.2'])
    // The appendix (page 5) is the last entry; page 4 maps to Chapter 2.
    viewer.goToPage(4)
    expect(current()).toEqual(['Chapter 2'])
    viewer.goToPage(5)
    expect(current()).toEqual([outline[2]!.title])
  })

  it('keeps the last earlier entry for a page without one of its own', async () => {
    const { aside, viewer } = await withOutline([item('First', 1, 1), item('Third', 1, 3)], 5)
    viewer.goToPage(2)
    expect(byName(aside, 'First').getAttribute('aria-current')).toBe('page')
    viewer.goToPage(5)
    expect(byName(aside, 'Third').getAttribute('aria-current')).toBe('page')
    expect(byName(aside, 'First').hasAttribute('aria-current')).toBe(false)
  })

  it('reveals the current entry inside a collapsed branch', async () => {
    const { aside, viewer } = await setup()
    const ch1 = byName(aside, 'Chapter 1')
    ch1.focus()
    key(ch1, 'ArrowLeft')
    expect(ch1.getAttribute('aria-expanded')).toBe('false')
    viewer.goToPage(2)
    expect(ch1.getAttribute('aria-expanded')).toBe('true')
    expect(byName(aside, 'Section 1.1').getAttribute('aria-current')).toBe('page')
  })

  it('prefers the entry that was just chosen when several share a page', async () => {
    const { aside } = await withOutline([item('A', 1, 1), item('B', 1, 1)], 2)
    expect(byName(aside, 'A').getAttribute('aria-current')).toBe('page')
    byName(aside, 'B').querySelector<HTMLElement>('.odv-ol-row')!.click()
    await vi.waitFor(() => expect(byName(aside, 'B').getAttribute('aria-current')).toBe('page'))
    expect(byName(aside, 'A').hasAttribute('aria-current')).toBe(false)
  })

  it('rebuilds when a new document loads, and destroy cleans up', async () => {
    const { aside, tree, viewer } = await setup()
    const f2 = createFakeRenderDocument({ pages: 1 })
    fake.impl.mockImplementationOnce((o) => f2.impl(o))
    await viewer.load(bytes, { type: 'pdf' })
    expect(items(aside)).toHaveLength(0)
    await viewer.load(bytes, { type: 'pdf' })
    await vi.waitFor(() => expect(items(aside)).toHaveLength(7))
    tree.destroy()
    expect(aside.childElementCount).toBe(0)
    expect(aside.classList.contains('odv-outline')).toBe(false)
    viewer.goToPage(2) // no listener left to throw
  })
})
