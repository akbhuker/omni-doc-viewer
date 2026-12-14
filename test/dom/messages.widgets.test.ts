import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'
import { intersectionObservers } from '../setup.dom'
import { DE } from '../helpers/messages'
import type { RenderMessages } from '../../src/core/messages'

const fake = createFakeRenderDocument({
  pages: 2,
  outline: [
    { title: '', level: 1, page: 1, children: [] },
    { title: 'Kapitel', level: 1, page: 2, children: [] },
  ],
})
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { createViewer } from '../../src/core/viewer/controller'
import { createThumbnailStrip } from '../../src/core/viewer/thumbnails'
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

beforeEach(() => {
  fake.impl.mockClear()
  intersectionObservers.length = 0
})
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
})

describe('controller messages', () => {
  it('hands the merged messages to the renderer and reports them through getMessages()', async () => {
    const { scroller, host } = mount()
    viewer = createViewer({ host, scrollElement: scroller, messages: { csvData: 'A', hiddenSheet: 'B' } })
    expect(viewer.getMessages().csvData).toBe('A')
    expect(viewer.getMessages().imageAlt).toBe('Image document')

    await viewer.load(bytes, { type: 'pdf', messages: { csvData: 'C' } })
    const passed = fake.impl.mock.calls.at(-1)![0].messages as RenderMessages
    expect(passed.csvData).toBe('C')
    expect(passed.hiddenSheet).toBe('B')
    expect(passed.pageLabel(2)).toBe('Page 2')
    expect(viewer.getMessages().csvData).toBe('C')

    await viewer.load(bytes, { type: 'pdf' })
    expect(fake.impl.mock.calls.at(-1)![0].messages!.csvData).toBe('A')
  })
})

describe('widgets use the controller messages', () => {
  it('labels the thumbnails with pageLabel, unless the option overrides it', async () => {
    const { scroller, host, aside } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, messages: { pageLabel: DE.pageLabel } })
    await viewer.load(bytes, { type: 'pdf' })
    const strip = createThumbnailStrip(viewer, { container: aside })
    expect(Array.from(aside.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))).toEqual(['[de] Page 1', '[de] Page 2'])
    strip.destroy()

    const other = document.createElement('aside')
    document.body.appendChild(other)
    const strip2 = createThumbnailStrip(viewer, { container: other, label: (n) => `Seite ${n}` })
    expect(other.querySelector('button')!.getAttribute('aria-label')).toBe('Seite 1')
    strip2.destroy()
  })

  it('names the outline tree and untitled entries from the messages, unless the labels override them', async () => {
    const { scroller, host, aside } = mount()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, messages: { outlineLabel: DE.outlineLabel, outlineUntitled: DE.outlineUntitled } })
    await viewer.load(bytes, { type: 'pdf' })
    const tree = createOutlineTree(viewer, { container: aside })
    await vi.waitFor(() => expect(aside.querySelectorAll('[role="treeitem"]')).toHaveLength(2))
    expect(aside.querySelector('[role="tree"]')!.getAttribute('aria-label')).toBe('[de] Document outline')
    expect(aside.querySelector('[role="treeitem"]')!.getAttribute('aria-label')).toBe('[de] Untitled')
    tree.destroy()

    const other = document.createElement('aside')
    document.body.appendChild(other)
    const tree2 = createOutlineTree(viewer, { container: other, labels: { label: 'Gliederung', untitled: 'Ohne Titel' } })
    await vi.waitFor(() => expect(other.querySelectorAll('[role="treeitem"]')).toHaveLength(2))
    expect(other.querySelector('[role="tree"]')!.getAttribute('aria-label')).toBe('Gliederung')
    expect(other.querySelector('[role="treeitem"]')!.getAttribute('aria-label')).toBe('Ohne Titel')
    tree2.destroy()
  })
})
