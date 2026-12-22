/**
 * <omni-doc-viewer> in real engines: the `src` attribute renders a real PDF and a real Word file (pdf.js and
 * docx-preview), fires `load`, and the element cleans up when removed.
 */
import { describe, it, expect, afterEach } from 'vitest'
import '../../src/element/define'
import type { DocViewerElement } from '../../src/element'
import pdfUrl from '../../demo/public/samples/sample.pdf?url'
import docxUrl from '../../demo/public/samples/sample.docx?url'

const made: DocViewerElement[] = []

function make(attrs: Record<string, string>): DocViewerElement {
  const el = document.createElement('omni-doc-viewer')
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  el.style.display = 'block'
  el.style.width = '800px'
  document.body.appendChild(el)
  made.push(el)
  return el
}

function once<K extends 'load' | 'error'>(el: DocViewerElement, name: K): Promise<CustomEvent> {
  return new Promise((resolve) => el.addEventListener(name, (e) => resolve(e as CustomEvent), { once: true }))
}

async function until(cond: () => boolean, timeout = 15_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 50))
  }
}

afterEach(async () => {
  for (const el of made.splice(0)) el.remove()
  await new Promise((r) => setTimeout(r, 0))
})

describe('<omni-doc-viewer>', () => {
  it('is registered by importing element/define', () => {
    expect(customElements.get('omni-doc-viewer')).toBeDefined()
    expect(document.createElement('omni-doc-viewer').shadowRoot).toBeNull()
  })

  it('renders a PDF from the src attribute and fires load', async () => {
    const el = make({ src: pdfUrl })
    const loaded = once(el, 'load')
    const event = await loaded
    expect(event.detail.type).toBe('pdf')
    expect(event.detail.pageCount).toBeGreaterThan(0)
    await until(() => el.querySelector('canvas') !== null)
    expect(el.getState().status).toBe('loaded')
    expect(el.getPageCount()).toBeGreaterThan(0)
  })

  it('renders a DOCX from the src attribute and fires load', async () => {
    const el = make({ src: docxUrl })
    const event = await once(el, 'load')
    expect(event.detail.type).toBe('docx')
    await until(() => (el.textContent ?? '').trim().length > 0)
    expect((el.textContent ?? '').trim().length).toBeGreaterThan(0)
  })

  it('renders bytes given through the source property, paginated, and navigates', async () => {
    const bytes = new Uint8Array(await (await fetch(pdfUrl)).arrayBuffer())
    const el = make({ pagination: '', height: '500', 'initial-view-mode': 'continuous' })
    el.source = bytes
    await once(el, 'load')
    expect(el.querySelector('.odv-pg-stage')).not.toBeNull()
    expect(el.getController()).not.toBeNull()
    if (el.getPageCount() > 1) {
      el.goToPage(2)
      expect(el.getPage()).toBe(2)
    }
    expect((await el.getText()).trim().length).toBeGreaterThan(0)
  })

  it('fires error for a source that cannot be shown and shows the message', async () => {
    const el = make({ src: '/no-such-file.pdf' })
    const event = await once(el, 'error')
    expect(event.detail).toBeInstanceOf(Error)
    await until(() => el.querySelector('[role="alert"]') !== null)
  })

  it('removes everything it added when disconnected', async () => {
    const el = make({ src: pdfUrl })
    await once(el, 'load')
    el.remove()
    await new Promise((r) => setTimeout(r, 0))
    expect(el.childElementCount).toBe(0)
    expect(el.getController()).toBeNull()
  })
})
