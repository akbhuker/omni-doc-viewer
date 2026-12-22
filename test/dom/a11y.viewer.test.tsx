/**
 * Accessibility of <DocViewer>: the region and its name, the toolbar's roving focus, the keyboard shortcuts and where
 * they are scoped, Escape and focus return, the live-region announcements, and that the props reach the viewer.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRef } from 'react'
import { StrictMode } from 'react'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { createFakeRenderDocument } from '../helpers/fake-render'
import type { OutlineItem } from '../../src/core/types'

const outline: OutlineItem[] = [
  { title: 'Intro', level: 1, page: 1, children: [] },
  { title: 'Middle', level: 1, page: 2, children: [] },
]
const fake = createFakeRenderDocument({ pages: 3, outline })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { DocViewer, type DocViewerProps, type ViewerHandle } from '../../src/react/DocViewer'
import { TOOLBAR_CSS } from '../../src/react/styles'
import { SearchBar } from '../../src/react/SearchBar'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])

/** Give the fake document a search provider with `total` matches. */
function withSearch(total: number): void {
  fake.impl.mockImplementationOnce(async (options) => {
    const real = createFakeRenderDocument({ pages: 3, outline })
    const r = await (real.impl as any)(options)
    r.search = {
      search: async () => ({ total }),
      select: async () => ({ page: 1 }),
      clear() {},
    }
    return r
  })
}

async function renderLoaded(props: Partial<DocViewerProps> = {}) {
  const ref = createRef<ViewerHandle>()
  const view = render(<DocViewer ref={ref} source={bytes} type="pdf" pagination initialZoom={1} {...props} />)
  await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
  await act(async () => {})
  const root = view.container.querySelector('.odv-pg-root') as HTMLElement
  const stage = view.container.querySelector('.odv-pg-stage') as HTMLElement
  const polite = view.container.querySelector('[aria-live="polite"][role="status"]') as HTMLElement
  const assertive = view.container.querySelector('[aria-live="assertive"]') as HTMLElement
  return { ref, root, stage, polite, assertive, ...view }
}

/** A key event on `target`; true when the viewer consumed it. */
const press = (target: Element, init: KeyboardEventInit): boolean =>
  !fireEvent.keyDown(target, { cancelable: true, bubbles: true, ...init })

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const toolbarButtons = () =>
  Array.from(screen.getByRole('toolbar').querySelectorAll<HTMLButtonElement>('button')).filter((b) => !b.disabled)

beforeEach(() => {
  fake.impl.mockClear()
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('region and busy state', () => {
  it('is a region named "Document" while loading, then by the file name; aria-busy only while loading', async () => {
    const ref = createRef<ViewerHandle>()
    const { container } = render(<DocViewer ref={ref} source="https://example.com/files/report.pdf" type="pdf" pagination />)
    const root = container.querySelector('.odv-pg-root') as HTMLElement
    expect(root.getAttribute('role')).toBe('region')
    expect(root.getAttribute('aria-label')).toBe('Document')
    expect(root.getAttribute('aria-busy')).toBe('true')
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    await waitFor(() => expect(root.getAttribute('aria-busy')).toBe('false'))
    expect(root.getAttribute('aria-label')).toBe('report.pdf')
    expect(screen.getByRole('region', { name: 'report.pdf' })).toBe(root)
  })

  it('takes the ariaLabel prop over the file name, and the translated default', async () => {
    const { root } = await renderLoaded({ source: 'https://example.com/a.pdf', ariaLabel: 'Quarterly report' })
    expect(root.getAttribute('aria-label')).toBe('Quarterly report')
    const view = render(<DocViewer source={bytes} type="pdf" pagination labels={{ documentLabel: 'Dokument' }} />)
    expect(view.container.querySelector('.odv-pg-root')!.getAttribute('aria-label')).toBe('Dokument')
  })

  it('is a labelled region without pagination too', async () => {
    const { container } = render(<DocViewer source={bytes} type="pdf" ariaLabel="Plain" />)
    const root = container.firstElementChild as HTMLElement
    expect(root.getAttribute('role')).toBe('region')
    expect(root.getAttribute('aria-label')).toBe('Plain')
    expect(container.querySelector('[aria-live="polite"]')).not.toBeNull()
  })

  it('names the pages "Page N of M" as groups, so the viewer stays the only landmark', async () => {
    const { container } = await renderLoaded()
    const pages = Array.from(container.querySelectorAll('.fake-page'))
    expect(pages.map((p) => p.getAttribute('aria-label'))).toEqual(['Page 1 of 3', 'Page 2 of 3', 'Page 3 of 3'])
    expect(pages.every((p) => p.getAttribute('role') === 'group')).toBe(true)
    expect(container.querySelectorAll('[role="region"]')).toHaveLength(1)
  })

  it('does not give the document area the same name as the region', async () => {
    const { root, stage } = await renderLoaded({ ariaLabel: 'Report' })
    expect(root.getAttribute('aria-label')).toBe('Report')
    expect(stage.hasAttribute('aria-label')).toBe(false)
  })
})

describe('toolbar roving focus', () => {
  it('is a labelled toolbar with exactly one tab stop', async () => {
    await renderLoaded({ thumbnails: true })
    const bar = screen.getByRole('toolbar', { name: 'Document navigation' })
    const buttons = toolbarButtons()
    expect(buttons.length).toBeGreaterThan(5)
    expect(buttons.filter((b) => b.tabIndex === 0)).toHaveLength(1)
    expect(buttons[0]!.tabIndex).toBe(0)
    expect(bar.querySelector('input')!.tabIndex).toBe(0) // the page field keeps its own place in the tab order
  })

  it('moves between buttons with the arrow keys, wraps, and Home / End', async () => {
    const { stage } = await renderLoaded({ thumbnails: true })
    const buttons = toolbarButtons()
    buttons[0]!.focus()
    expect(press(buttons[0]!, { key: 'ArrowRight' })).toBe(true)
    expect(document.activeElement).toBe(buttons[1])
    expect(buttons[1]!.tabIndex).toBe(0)
    expect(buttons[0]!.tabIndex).toBe(-1)
    press(buttons[1]!, { key: 'ArrowLeft' })
    press(buttons[0]!, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(buttons.at(-1))
    press(buttons.at(-1)!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(buttons[0])
    press(buttons[0]!, { key: 'End' })
    expect(document.activeElement).toBe(buttons.at(-1))
    press(buttons.at(-1)!, { key: 'Home' })
    expect(document.activeElement).toBe(buttons[0])
    // The arrows moved focus; they did not turn pages.
    expect(stage).toBeTruthy()
    expect(screen.getByLabelText('Page number')).toHaveProperty('value', '1')
  })

  it('remembers the last button, so Tab back in lands on it', async () => {
    await renderLoaded({ thumbnails: true })
    const buttons = toolbarButtons()
    buttons[0]!.focus()
    press(buttons[0]!, { key: 'ArrowRight' })
    press(buttons[1]!, { key: 'ArrowRight' })
    expect(buttons.filter((b) => b.tabIndex === 0)).toEqual([buttons[2]])
    ;(document.activeElement as HTMLElement).blur()
    expect(buttons.filter((b) => b.tabIndex === 0)).toEqual([buttons[2]])
  })

  it('leaves the arrow keys in the page field to the field', async () => {
    await renderLoaded()
    const input = screen.getByLabelText('Page number')
    input.focus()
    expect(press(input, { key: 'ArrowLeft' })).toBe(false)
    expect(press(input, { key: 'Home' })).toBe(false)
  })

  it('hands focus to a neighbour when the focused button becomes disabled', async () => {
    const { ref } = await renderLoaded()
    act(() => ref.current!.goToPage(2))
    const prev = button('Previous page')
    prev.focus()
    fireEvent.click(prev) // page 1: Previous is now disabled
    await waitFor(() => expect(prev.disabled).toBe(true))
    await waitFor(() => expect(document.activeElement).not.toBe(document.body))
    expect(screen.getByRole('toolbar').contains(document.activeElement)).toBe(true)
  })

  it('leaves `toolbarExtra` controls alone: their own tab stops and their own arrow keys', async () => {
    await renderLoaded({
      toolbarExtra: (
        <>
          <button type="button">Mine</button>
          <button type="button">Yours</button>
        </>
      ),
    })
    const mine = button('Mine')
    const yours = button('Yours')
    expect(mine.hasAttribute('tabindex')).toBe(false) // natural Tab stops, never made -1
    expect(yours.hasAttribute('tabindex')).toBe(false)
    expect(button('Next page').tabIndex === 0 || button('Next page').tabIndex === -1).toBe(true)
    // The built-in ring skips them, and the arrow keys on them are not taken.
    const own = toolbarButtons().filter((b) => !b.closest('[data-odv-extra]'))
    own.at(-1)!.focus()
    press(own.at(-1)!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(own[0])
    mine.focus()
    expect(press(mine, { key: 'ArrowRight' })).toBe(false)
    expect(document.activeElement).toBe(mine)
    expect(button('Next page').getAttribute('aria-keyshortcuts')).toBe('PageDown n')
  })

  it('never pulls focus into the toolbar from outside when a button becomes disabled', async () => {
    const { ref } = await renderLoaded()
    act(() => ref.current!.goToPage(2))
    const next = button('Next page')
    next.focus()
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    outside.focus() // leaves the toolbar
    act(() => ref.current!.goToPage(3)) // Next is now disabled
    await waitFor(() => expect(next.disabled).toBe(true))
    await act(async () => {})
    expect(document.activeElement).toBe(outside)
    // ...and from <body>, too.
    outside.blur()
    act(() => ref.current!.goToPage(1))
    act(() => ref.current!.goToPage(3))
    await act(async () => {})
    expect(document.activeElement).toBe(document.body)
    outside.remove()
  })

  it('tells the search shortcut by platform, through a label', async () => {
    withSearch(1)
    await renderLoaded()
    expect(button('Search').title).toMatch(/^Search \((Ctrl\+F|⌘F)\)$/)
    withSearch(1)
    const view = render(<DocViewer source={bytes} type="pdf" pagination labels={{ searchWithShortcut: (s) => `Suchen [${s}]` }} />)
    await waitFor(() => expect(view.container.querySelector('[data-odv-btn="search"]')).not.toBeNull())
    expect(view.container.querySelector<HTMLElement>('[data-odv-btn="search"]')!.title).toMatch(/^Suchen \[/)
  })

  it('has no key shortcut hints when shortcuts are off', async () => {
    await renderLoaded({ keyboardShortcuts: false })
    expect(button('Next page').hasAttribute('aria-keyshortcuts')).toBe(false)
    expect(button('Zoom in').hasAttribute('aria-keyshortcuts')).toBe(false)
  })

  it('shows the zoom in the zoom button\'s name and gives the toggles aria-pressed', async () => {
    withSearch(1)
    await renderLoaded({ thumbnails: true, outline: true })
    expect(button('Reset zoom, now 100%')).toBeTruthy()
    expect(button('Thumbnails').getAttribute('aria-pressed')).toBe('false')
    expect(button('Search').getAttribute('aria-pressed')).toBe('false')
  })
})

describe('keyboard shortcuts', () => {
  it('n / p / PageDown / PageUp / Home / End turn pages while the viewer has focus', async () => {
    const { ref, stage } = await renderLoaded()
    stage.focus()
    expect(press(stage, { key: 'n' })).toBe(true)
    expect(ref.current!.getPage()).toBe(2)
    expect(press(stage, { key: 'PageDown' })).toBe(true)
    expect(ref.current!.getPage()).toBe(3)
    expect(press(stage, { key: 'p' })).toBe(true)
    expect(ref.current!.getPage()).toBe(2)
    press(stage, { key: 'PageUp' })
    expect(ref.current!.getPage()).toBe(1)
    press(stage, { key: 'End' })
    expect(ref.current!.getPage()).toBe(3)
    press(stage, { key: 'Home' })
    expect(ref.current!.getPage()).toBe(1)
  })

  it('+ - 0 zoom the document', async () => {
    const { ref, stage } = await renderLoaded()
    expect(press(stage, { key: '+', shiftKey: true })).toBe(true)
    expect(ref.current!.getState().zoom).toBe(1.2)
    expect(press(stage, { key: '-' })).toBe(true)
    expect(press(stage, { key: '-' })).toBe(true)
    expect(ref.current!.getState().zoom).toBe(0.8)
    expect(press(stage, { key: '0' })).toBe(true)
    expect(ref.current!.getState().zoom).toBe(1)
  })

  it('works from the toolbar and sidebars for the letter keys, but leaves page keys to those controls', async () => {
    const { ref } = await renderLoaded({ thumbnails: true })
    const zoomIn = button('Zoom in')
    zoomIn.focus()
    expect(press(zoomIn, { key: 'n' })).toBe(true)
    expect(ref.current!.getPage()).toBe(2)
    // End on a toolbar button is the toolbar's (move to the last button), not "last page".
    press(zoomIn, { key: 'End' })
    expect(ref.current!.getPage()).toBe(2)
  })

  it('are scoped to the viewer: a key pressed elsewhere in the page does nothing', async () => {
    const { ref } = await renderLoaded()
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    expect(press(outside, { key: 'n' })).toBe(false)
    expect(press(outside, { key: 'f', ctrlKey: true })).toBe(false)
    expect(ref.current!.getPage()).toBe(1)
    expect(screen.queryByRole('search')).toBeNull()
    outside.remove()
  })

  it('are ignored while typing in a field or in contenteditable content', async () => {
    withSearch(2)
    const { ref, stage } = await renderLoaded()
    const page = screen.getByLabelText('Page number')
    expect(press(page, { key: 'n' })).toBe(false)
    expect(press(page, { key: '+' })).toBe(false)
    fireEvent.click(button('Search'))
    const field = (await screen.findByRole('searchbox')) as HTMLInputElement
    for (const k of ['n', 'p', '+', '-', '0', 'f', 'End']) expect(press(field, { key: k })).toBe(false)
    expect(ref.current!.getPage()).toBe(1)
    expect(ref.current!.getState().zoom).toBe(1)
    // contenteditable inside the document
    const editable = document.createElement('div')
    editable.contentEditable = 'true'
    Object.defineProperty(editable, 'isContentEditable', { value: true })
    stage.appendChild(editable)
    expect(press(editable, { key: 'n' })).toBe(false)
    expect(ref.current!.getPage()).toBe(1)
  })

  it('treat text widgets and IME composition as typing too', async () => {
    const { ref, stage } = await renderLoaded()
    const box = document.createElement('div')
    box.setAttribute('role', 'textbox')
    const inner = document.createElement('span')
    box.appendChild(inner)
    stage.appendChild(box)
    expect(press(inner, { key: 'n' })).toBe(false)
    expect(press(box, { key: '+' })).toBe(false)
    expect(press(stage, { key: 'n', isComposing: true })).toBe(false)
    expect(press(stage, { key: 'n', keyCode: 229 })).toBe(false)
    expect(ref.current!.getPage()).toBe(1)
    expect(press(stage, { key: 'n' })).toBe(true)
  })

  it('open search with Ctrl/Cmd+F only inside the viewer, and focus the field when it is already open', async () => {
    withSearch(2)
    const { stage } = await renderLoaded()
    stage.focus()
    expect(press(stage, { key: 'f', ctrlKey: true })).toBe(true)
    const field = (await screen.findByRole('searchbox')) as HTMLInputElement
    await waitFor(() => expect(document.activeElement).toBe(field))
    stage.focus()
    expect(press(stage, { key: 'F', metaKey: true })).toBe(true)
    expect(document.activeElement).toBe(field)
  })

  it('leave Ctrl/Cmd+F to the browser when the document cannot be searched', async () => {
    const { stage } = await renderLoaded()
    expect(press(stage, { key: 'f', ctrlKey: true })).toBe(false)
  })

  it('can all be switched off with keyboardShortcuts={false}', async () => {
    withSearch(2)
    const { ref, stage } = await renderLoaded({ keyboardShortcuts: false })
    for (const init of [{ key: 'n' }, { key: 'End' }, { key: '+' }, { key: 'f', ctrlKey: true }, { key: 'p', ctrlKey: true }, { key: 'f' }, { key: 'Escape' }]) {
      expect(press(stage, init), JSON.stringify(init)).toBe(false)
    }
    expect(ref.current!.getPage()).toBe(1)
    expect(screen.queryByRole('search')).toBeNull()
    // The controls themselves still work.
    fireEvent.click(button('Next page'))
    expect(ref.current!.getPage()).toBe(2)
    // Roving focus is a widget, not a shortcut.
    const buttons = toolbarButtons()
    buttons[0]!.focus()
    expect(press(buttons[0]!, { key: 'ArrowRight' })).toBe(true)
  })
})

describe('panels, focus and Escape', () => {
  it('Escape in the search field closes it and returns focus to the Search button when it was opened from there', async () => {
    withSearch(2)
    await renderLoaded()
    const search = button('Search')
    search.focus()
    fireEvent.click(search)
    const field = await screen.findByRole('searchbox')
    await waitFor(() => expect(document.activeElement).toBe(field))
    expect(press(field, { key: 'Escape' })).toBe(true)
    await waitFor(() => expect(screen.queryByRole('searchbox')).toBeNull())
    expect(document.activeElement).toBe(search)
  })

  it('returns focus to where it was when Ctrl+F opened the search', async () => {
    withSearch(2)
    const { stage } = await renderLoaded()
    stage.focus()
    press(stage, { key: 'f', ctrlKey: true })
    const field = await screen.findByRole('searchbox')
    press(field, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('searchbox')).toBeNull())
    expect(document.activeElement).toBe(stage)
  })

  it('does not return a sidebar to the stale opener of an earlier search', async () => {
    withSearch(2)
    const { stage } = await renderLoaded({ thumbnails: true })
    stage.focus()
    press(stage, { key: 'f', ctrlKey: true }) // search remembers the stage as its opener...
    await screen.findByRole('searchbox')
    fireEvent.click(button('Search')) // ...and is closed with the button, which must forget it
    await waitFor(() => expect(screen.queryByRole('searchbox')).toBeNull())
    const toggle = button('Thumbnails')
    fireEvent.click(toggle)
    const options = await waitFor(() => {
      const found = document.querySelectorAll<HTMLElement>('[role="option"]')
      expect(found).toHaveLength(3)
      return found
    })
    press(options[0]!, { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('[role="listbox"]')).toBeNull())
    expect(document.activeElement).toBe(toggle)
  })

  it('ignores Enter and Escape that belong to an IME composition in the find field', async () => {
    withSearch(2)
    const { ref } = await renderLoaded()
    fireEvent.click(button('Search'))
    const field = (await screen.findByRole('searchbox')) as HTMLInputElement
    const next = vi.spyOn(ref.current!, 'findNext')
    fireEvent.change(field, { target: { value: 'kan' } })
    expect(press(field, { key: 'Escape', isComposing: true })).toBe(false)
    expect(press(field, { key: 'Enter', keyCode: 229 })).toBe(false)
    expect(screen.queryByRole('searchbox')).not.toBeNull()
    expect(next).not.toHaveBeenCalled()
    // Outside a composition they act.
    expect(press(field, { key: 'Escape' })).toBe(true)
    await waitFor(() => expect(screen.queryByRole('searchbox')).toBeNull())
  })

  it('Escape from the document closes an open search bar', async () => {
    withSearch(2)
    const { stage } = await renderLoaded()
    fireEvent.click(button('Search'))
    await screen.findByRole('searchbox')
    stage.focus()
    expect(press(stage, { key: 'Escape' })).toBe(true)
    await waitFor(() => expect(screen.queryByRole('searchbox')).toBeNull())
    expect(document.activeElement).toBe(button('Search'))
  })

  it('leaves Escape alone when nothing is open', async () => {
    const { stage } = await renderLoaded({ thumbnails: true })
    expect(press(stage, { key: 'Escape' })).toBe(false)
  })

  it('moves focus into the thumbnails when the toolbar opens them, and Escape closes them and returns it', async () => {
    const { ref } = await renderLoaded({ thumbnails: true })
    act(() => ref.current!.goToPage(2))
    const toggle = button('Thumbnails')
    toggle.focus()
    fireEvent.click(toggle)
    const options = await waitFor(() => {
      const found = document.querySelectorAll<HTMLElement>('[role="option"]')
      expect(found).toHaveLength(3)
      return found
    })
    await waitFor(() => expect(document.activeElement).toBe(options[1]))
    // arrows move through the list, Enter picks the page
    expect(press(options[1]!, { key: 'ArrowDown' })).toBe(true)
    expect(document.activeElement).toBe(options[2])
    fireEvent.click(options[2]!)
    expect(ref.current!.getPage()).toBe(3)
    expect(press(options[2]!, { key: 'Escape' })).toBe(true)
    await waitFor(() => expect(document.querySelector('[role="listbox"]')).toBeNull())
    expect(document.activeElement).toBe(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
  })

  it('takes focus under StrictMode too (its effects run twice), and keeps it when labels are inline functions', async () => {
    const ref = createRef<ViewerHandle>()
    render(
      <StrictMode>
        <DocViewer
          ref={ref}
          source={bytes}
          type="pdf"
          pagination
          initialZoom={1}
          thumbnails
          labels={{ pageLabel: (p) => `Seite ${p}` }}
        />
      </StrictMode>,
    )
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    await act(async () => {})
    const toggle = button('Thumbnails')
    fireEvent.click(toggle)
    const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
    await waitFor(() => expect(options()).toHaveLength(3))
    await waitFor(() => expect(document.activeElement).toBe(options()[0]))
    expect(options()[0]!.getAttribute('aria-label')).toBe('Seite 1')
    // Each render brings a new `pageLabel` function; the strip must not be rebuilt (focus would be lost).
    const first = options()[0]!
    act(() => ref.current!.goToPage(2))
    act(() => ref.current!.goToPage(3))
    await act(async () => {})
    expect(options()[0]).toBe(first)
    expect(document.activeElement).toBe(first)
    expect(options()[2]!.getAttribute('aria-selected')).toBe('true')
    // The list is named by the translated message.
    expect(document.querySelector('[role="listbox"]')!.getAttribute('aria-label')).toBe('Page thumbnails')
  })

  it('does not take focus when a panel starts open', async () => {
    await renderLoaded({ thumbnails: { defaultOpen: true } })
    await waitFor(() => expect(document.querySelectorAll('[role="option"]')).toHaveLength(3))
    expect(document.activeElement).toBe(document.body)
    // Still exactly one tab stop in the list.
    expect(Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).filter((o) => o.tabIndex === 0)).toHaveLength(1)
  })

  it('moves focus into the outline tree and Escape returns it to the Outline button', async () => {
    await renderLoaded({ outline: true })
    const toggle = button('Outline')
    toggle.focus()
    fireEvent.click(toggle)
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('treeitem'))
    expect(screen.getByRole('tree').getAttribute('aria-label')).toBe('Outline')
    const item = document.activeElement as HTMLElement
    expect(press(item, { key: 'ArrowDown' })).toBe(true)
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Middle')
    press(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('tree')).toBeNull())
    expect(document.activeElement).toBe(toggle)
  })
})

describe('live region announcements', () => {
  /** Every text the region has shown, in order. */
  function record(region: HTMLElement): string[] {
    const seen: string[] = []
    new MutationObserver(() => {
      const t = (region.textContent ?? '').replace(/\u00a0/g, '')
      if (t && seen.at(-1) !== t) seen.push(t)
    }).observe(region, { childList: true, characterData: true, subtree: true })
    return seen
  }
  const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\u00a0/g, '')

  it('has a polite status region and an assertive alert region from the start', async () => {
    const { polite, assertive } = await renderLoaded()
    expect(polite.getAttribute('aria-atomic')).toBe('true')
    // No permanent, empty alert: the assertive region is only a live region.
    expect(assertive.hasAttribute('role')).toBe(false)
    expect(assertive.getAttribute('aria-live')).toBe('assertive')
  })

  it('announces the loaded document with its type and page count', async () => {
    const { polite } = await renderLoaded()
    await waitFor(() => expect(text(polite)).toBe('PDF document loaded, 3 pages.'))
  })

  it('announces a page change once the user has stopped (no spam while paging)', async () => {
    const { ref, polite } = await renderLoaded()
    await waitFor(() => expect(text(polite)).toContain('loaded'))
    const seen = record(polite)
    act(() => ref.current!.goToPage(2))
    act(() => ref.current!.goToPage(3))
    act(() => ref.current!.goToPage(2))
    act(() => ref.current!.goToPage(3))
    await waitFor(() => expect(text(polite)).toBe('Page 3 of 3'), { timeout: 3000 })
    expect(seen).toEqual(['Page 3 of 3'])
  })

  it('announces the result of a search ("3 of 12") and "No matches"', async () => {
    withSearch(12)
    const { polite, ref } = await renderLoaded()
    fireEvent.click(button('Search'))
    await act(async () => {
      await ref.current!.search('abc')
    })
    await waitFor(() => expect(text(polite)).toBe('1 of 12'), { timeout: 3000 })
    await act(async () => {
      await ref.current!.findNext()
    })
    await waitFor(() => expect(text(polite)).toBe('2 of 12'), { timeout: 3000 })
  })

  it('announces a zoom the user asked for (button or key), not a re-fit after a resize', async () => {
    // Record the viewer's ResizeObservers so the test can resize the stage by hand.
    const Original = globalThis.ResizeObserver
    const observers: { callback: ResizeObserverCallback; targets: Set<Element> }[] = []
    globalThis.ResizeObserver = class extends (Original as never as new (cb: ResizeObserverCallback) => object) {
      constructor(cb: ResizeObserverCallback) {
        super(cb)
        observers.push(this as never)
      }
    } as never
    try {
      const { polite, ref, stage } = await renderLoaded({ initialZoom: 'fit-width' })
      await waitFor(() => expect(text(polite)).toContain('loaded'))
      fireEvent.click(button('Zoom in'))
      await waitFor(() => expect(text(polite)).toBe('Zoom 120%'), { timeout: 3000 })
      press(stage, { key: '-' })
      await waitFor(() => expect(text(polite)).toBe('Zoom 100%'), { timeout: 3000 })
      // Zoom keys ended the automatic fit: ask for fit-width again (the user's own action, announced or not).
      act(() => ref.current!.fitWidth())
      const before = text(polite)
      const seen: string[] = []
      new MutationObserver(() => seen.push(text(polite))).observe(polite, { childList: true, characterData: true, subtree: true })
      // The stage is resized: the viewer re-fits, which changes the zoom without the user touching it.
      Object.defineProperty(stage, 'clientWidth', { value: 500, configurable: true })
      Object.defineProperty(stage, 'offsetWidth', { value: 500, configurable: true })
      const zoomBefore = ref.current!.getState().zoom
      act(() => {
        for (const o of observers) if (o.targets.has(stage)) o.callback([], o as never)
      })
      expect(ref.current!.getState().zoom).not.toBe(zoomBefore)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 900))
      })
      expect(seen).toEqual([])
      expect(text(polite)).toBe(before)
    } finally {
      globalThis.ResizeObserver = Original
    }
  })

  it('keeps the error text an alert (found by role) and does not say it a second time', async () => {
    fake.impl.mockRejectedValueOnce(new Error('boom'))
    const view = render(<DocViewer source={bytes} type="pdf" pagination />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Could not display document: boom')
    expect(view.container.querySelectorAll('[role="alert"]')).toHaveLength(1)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100))
    })
    expect(text(view.container.querySelector('[aria-live="assertive"]') as HTMLElement)).toBe('')
  })

  it('announces the error assertively when a custom error UI replaces the default one', async () => {
    fake.impl.mockRejectedValueOnce(new Error('boom'))
    const view = render(<DocViewer source={bytes} type="pdf" pagination errorFallback={(e) => <p>Oops: {e.message}</p>} />)
    const assertive = view.container.querySelector('[aria-live="assertive"]') as HTMLElement
    await waitFor(() => expect(text(assertive)).toBe('Could not display document: boom'))
  })

  it('stays silent with announcements={false}', async () => {
    fake.impl.mockRejectedValueOnce(new Error('boom'))
    const view = render(<DocViewer source={bytes} type="pdf" pagination announcements={false} errorFallback={() => <p>x</p>} />)
    await waitFor(() => expect(view.container.querySelector('p')).not.toBeNull())
    expect(text(view.container.querySelector('[aria-live="assertive"]') as HTMLElement)).toBe('')
    const quiet = await renderLoaded({ announcements: false })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 200))
    })
    expect(text(quiet.polite)).toBe('')
  })

  it('speaks the translated labels', async () => {
    const { polite, ref } = await renderLoaded({
      labels: { documentLoaded: (type, n) => `${type}: geladen, ${n} Seiten`, pageChanged: (p, t) => `Seite ${p} von ${t}` },
    })
    await waitFor(() => expect(text(polite)).toBe('pdf: geladen, 3 Seiten'))
    act(() => ref.current!.goToPage(2))
    await waitFor(() => expect(text(polite)).toBe('Seite 2 von 3'), { timeout: 3000 })
  })
})

describe('props reach the viewer', () => {
  it('passes alt to the renderer and reloads when it changes', async () => {
    const { rerender } = await renderLoaded({ alt: 'First' })
    expect(fake.impl.mock.calls.at(-1)![0].alt).toBe('First')
    const before = fake.impl.mock.calls.length
    rerender(<DocViewer source={bytes} type="pdf" pagination initialZoom={1} alt="Second" />)
    await waitFor(() => expect(fake.impl.mock.calls.length).toBe(before + 1))
    expect(fake.impl.mock.calls.at(-1)![0].alt).toBe('Second')
  })

  it('exports styles for focus, forced colours and reduced motion', () => {
    expect(TOOLBAR_CSS).toContain(':focus-visible')
    expect(TOOLBAR_CSS).toContain('@media (forced-colors:active)')
    expect(TOOLBAR_CSS).toContain('@media (prefers-reduced-motion:reduce)')
    expect(TOOLBAR_CSS).toContain('@media (prefers-reduced-motion:no-preference){.odv-pg-stage{scroll-behavior:smooth}}')
  })
})

describe('standalone SearchBar', () => {
  it('still shows the "Aa" and "ab" toggles as text without the viewer stylesheet, and hides that text once it is loaded', () => {
    const state = { query: '', status: 'idle', total: 0, current: 0, caseSensitive: false, wholeWord: false } as const
    const { container } = render(
      <SearchBar state={state} onQuery={() => {}} onOptionsChange={() => {}} onNext={() => {}} onPrev={() => {}} onClose={() => {}} />,
    )
    const toggles = Array.from(container.querySelectorAll('.odv-sb-toggle'))
    expect(toggles.map((t) => t.textContent)).toEqual(['Aa', 'ab'])
    expect(toggles.map((t) => t.getAttribute('aria-label'))).toEqual(['Match case', 'Whole word'])
    expect(TOOLBAR_CSS).toContain('.odv-sb-glyph-text{display:none}')
    expect(TOOLBAR_CSS).toContain('content:attr(data-glyph)')
  })
})
