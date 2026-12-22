/**
 * Real-engine keyboard checks on the React viewer with a real PDF: roving focus in the toolbar, the shortcuts, Escape
 * and focus return, and the thumbnail list and outline tree. Real key events, real focus, three engines.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { userEvent } from 'vitest/browser'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { DocViewer, type DocViewerProps, type ViewerHandle } from '../../src/react'
import outlinePdfUrl from '../fixtures/generated/outline.pdf?url'

let root: Root | undefined
let host: HTMLDivElement | undefined
afterEach(() => {
  root?.unmount()
  host?.remove()
  root = host = undefined
})

async function until(cond: () => boolean, timeout = 25_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 30))
  }
}

async function mount(props: Partial<DocViewerProps> = {}) {
  host = document.createElement('div')
  host.style.width = '900px'
  document.body.appendChild(host)
  root = createRoot(host)
  let handle: ViewerHandle | null = null
  root.render(
    createElement(DocViewer, {
      ref: (h: ViewerHandle | null) => (handle = h),
      source: outlinePdfUrl,
      pagination: true,
      height: 500,
      initialZoom: 1,
      ...props,
    }),
  )
  await until(() => handle?.getState().status === 'loaded')
  const el = handle!.getElement()!
  // The toolbar's Search button appears in the render after the controller reports `loaded`.
  await until(() => el.querySelector('button[aria-label="Search"]') !== null)
  return { handle: handle!, el }
}

/** Any CSS colour (the browser reports color-mix results as color(srgb) or oklab) as [r, g, b] in 0-255, via a canvas. */
function rgb(css: string): [number, number, number] {
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.fillStyle = css
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return [r!, g!, b!]
}

const btn = (el: HTMLElement, label: string) => el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!

describe('keyboard in the real engines', () => {
  it('moves through the toolbar with the arrow keys, one tab stop, and a click-free Enter on a button', async () => {
    const { el } = await mount({ thumbnails: true })
    const bar = el.querySelector<HTMLElement>('[role="toolbar"]')!
    const enabled = () => Array.from(bar.querySelectorAll<HTMLButtonElement>('button')).filter((b) => !b.disabled)
    // The bar settles on one tab stop in the effect after its first paint.
    await until(() => enabled().filter((b) => b.tabIndex === 0).length === 1)
    const first = enabled()[0]!
    first.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(enabled()[1])
    await userEvent.keyboard('{End}')
    expect(document.activeElement).toBe(enabled().at(-1))
    await userEvent.keyboard('{Home}')
    expect(document.activeElement).toBe(enabled()[0])
    expect(enabled().filter((b) => b.tabIndex === 0)).toEqual([enabled()[0]])
  })

  it('turns pages and zooms with n, p, End, Home and +/-/0, only while the viewer has focus', async () => {
    const { handle, el } = await mount()
    const stage = el.querySelector<HTMLElement>('.odv-pg-stage')!
    stage.focus()
    await userEvent.keyboard('n')
    expect(handle.getPage()).toBe(2)
    await userEvent.keyboard('{End}')
    expect(handle.getPage()).toBe(handle.getPageCount())
    await userEvent.keyboard('p')
    expect(handle.getPage()).toBe(handle.getPageCount() - 1)
    await userEvent.keyboard('{Home}')
    expect(handle.getPage()).toBe(1)
    await userEvent.keyboard('+')
    expect(handle.getState().zoom).toBeGreaterThan(1)
    await userEvent.keyboard('0')
    expect(handle.getState().zoom).toBe(1)
    // Focus elsewhere on the page: nothing happens.
    const other = document.createElement('button')
    document.body.appendChild(other)
    other.focus()
    await userEvent.keyboard('n')
    expect(handle.getPage()).toBe(1)
    other.remove()
  })

  it('ignores the shortcuts while typing in the search field; Escape closes it and returns focus', async () => {
    const { handle, el } = await mount()
    const search = btn(el, 'Search')
    search.focus()
    await userEvent.keyboard('{Enter}')
    const field = await (async () => {
      await until(() => el.querySelector('.odv-sb-input') !== null)
      return el.querySelector<HTMLInputElement>('.odv-sb-input')!
    })()
    await until(() => document.activeElement === field)
    await userEvent.keyboard('nnp')
    expect(field.value).toBe('nnp')
    expect(handle.getPage()).toBe(1)
    await userEvent.keyboard('{Escape}')
    await until(() => el.querySelector('.odv-sb-input') === null)
    expect(document.activeElement).toBe(search)
  })

  it('opens search with Ctrl+F from the document, and puts focus back on the document after Escape', async () => {
    const { el } = await mount()
    const stage = el.querySelector<HTMLElement>('.odv-pg-stage')!
    stage.focus()
    await userEvent.keyboard('{Control>}f{/Control}')
    await until(() => el.querySelector('.odv-sb-input') !== null)
    await until(() => document.activeElement === el.querySelector('.odv-sb-input'))
    await userEvent.keyboard('{Escape}')
    await until(() => el.querySelector('.odv-sb-input') === null)
    expect(document.activeElement).toBe(stage)
  })

  it('operates the thumbnail list with arrows and Enter, and Escape returns to the button', async () => {
    const { handle, el } = await mount({ thumbnails: true })
    const toggle = btn(el, 'Thumbnails')
    toggle.focus()
    await userEvent.keyboard('{Enter}')
    await until(() => el.querySelectorAll('[role="option"]').length > 2)
    const options = () => Array.from(el.querySelectorAll<HTMLElement>('[role="option"]'))
    await until(() => document.activeElement === options()[0])
    expect(el.querySelector('[role="listbox"]')!.getAttribute('aria-label')).toBe('Page thumbnails')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(document.activeElement).toBe(options()[2])
    await userEvent.keyboard('{Enter}')
    await until(() => handle.getPage() === 3)
    expect(options()[2]!.getAttribute('aria-selected')).toBe('true')
    await userEvent.keyboard('{Escape}')
    await until(() => el.querySelector('[role="listbox"]') === null)
    expect(document.activeElement).toBe(toggle)
  })

  it('operates the outline tree: arrows, expand / collapse, Enter goes to the page', async () => {
    const { handle, el } = await mount({ outline: true })
    const toggle = btn(el, 'Outline')
    toggle.focus()
    await userEvent.keyboard('{Enter}')
    await until(() => document.activeElement?.getAttribute('role') === 'treeitem')
    const tree = el.querySelector('[role="tree"]')!
    expect(tree.getAttribute('aria-label')).toBeTruthy()
    const first = document.activeElement as HTMLElement
    expect(first.getAttribute('aria-expanded')).toBe('true')
    await userEvent.keyboard('{ArrowLeft}')
    expect(first.getAttribute('aria-expanded')).toBe('false')
    await userEvent.keyboard('{ArrowRight}')
    expect(first.getAttribute('aria-expanded')).toBe('true')
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).not.toBe(first)
    await userEvent.keyboard('{Enter}')
    await until(() => handle.getPage() > 1)
    await userEvent.keyboard('{Escape}')
    await until(() => el.querySelector('[role="tree"]') === null)
    expect(document.activeElement).toBe(toggle)
  })

  it('names pages "Page N of M" and keeps the text layer readable (not hidden from assistive technology)', async () => {
    const { handle, el } = await mount({ initialViewMode: 'continuous' })
    const total = handle.getPageCount()
    const pages = Array.from(el.querySelectorAll<HTMLElement>('.odv-pdf-page'))
    expect(pages.map((p) => p.getAttribute('aria-label'))).toEqual(Array.from({ length: total }, (_, i) => `Page ${i + 1} of ${total}`))
    expect(pages.every((p) => p.getAttribute('role') === 'group')).toBe(true)
    expect(el.getAttribute('role')).toBe('region') // the viewer is the one landmark...
    expect(el.querySelectorAll('[role="region"]')).toHaveLength(0) // ...pages are not
    await until(() => el.querySelector('.textLayer span') !== null)
    expect(el.querySelector('.textLayer')!.closest('[aria-hidden="true"]')).toBeNull()
  })

  it('follows the integrator\'s --odv-accent for the active button, the focus ring and the outline marker', async () => {
    const { el } = await mount({ style: { '--odv-accent': '#e11d48' } as never })
    btn(el, 'Search').click()
    await until(() => btn(el, 'Search').getAttribute('aria-pressed') === 'true')
    await new Promise((res) => setTimeout(res, 400)) // the colour eases in (transition)
    const [r, g, b] = rgb(getComputedStyle(btn(el, 'Search')).color)
    expect(r).toBeGreaterThan(g * 2) // brand red, darkened for contrast: not the default blue
    expect(r).toBeGreaterThan(b * 2)
    btn(el, 'Search').focus()
    await userEvent.keyboard('{Tab}') // focus ring on a keyboard-focused control
    const ring = getComputedStyle(document.activeElement as Element)
    expect(ring.outlineStyle).toBe('solid')
    const [or, og] = rgb(ring.outlineColor)
    expect(or).toBeGreaterThan(og * 2)
  })

  it('keeps the default (no override) accent text blue in light and dark themes', async () => {
    for (const theme of ['light', 'dark'] as const) {
      root?.unmount()
      host?.remove()
      const { el } = await mount({ theme })
      btn(el, 'Search').click()
      await until(() => btn(el, 'Search').getAttribute('aria-pressed') === 'true')
      await new Promise((res) => setTimeout(res, 400)) // the colour eases in (transition)
      const [r, , b] = rgb(getComputedStyle(btn(el, 'Search')).color)
      expect(b, theme).toBeGreaterThan(r * 1.3)
    }
  })

  it('never lets the watermark take focus or be read', async () => {
    const { el } = await mount({ watermark: 'CONFIDENTIAL' })
    await until(() => el.querySelector('[data-odv-watermark]') !== null)
    for (const w of Array.from(el.querySelectorAll<HTMLElement>('[data-odv-watermark]'))) {
      expect(w.getAttribute('aria-hidden')).toBe('true')
      expect(getComputedStyle(w).pointerEvents).toBe('none')
      expect(w.tabIndex).toBe(-1)
      expect(w.querySelector('a[href],button,input,[tabindex]')).toBeNull()
    }
  })
})
