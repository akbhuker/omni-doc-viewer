import { describe, it, expect, vi, beforeEach } from 'vitest'

type RenderAsync = (
  data: unknown,
  container: HTMLElement,
  styleContainer?: HTMLElement,
  options?: Record<string, unknown>,
) => Promise<void>

const renderAsync = vi.fn<RenderAsync>(async (_data, container) => {
  const section = document.createElement('section')
  section.textContent = 'page 1'
  container.appendChild(section)
})
vi.mock('docx-preview', () => ({ renderAsync }))

import { renderDocument } from '../../src/core/render'
import { getInjectedCss } from '../../src/core/styles'

// A minimal zip signature + `word/` marker so detection resolves to docx.
const docxBytes = Uint8Array.from([
  0x50, 0x4b, 0x03, 0x04, ...new Array(16).fill(0), ...[...'word/document.xml'].map((c) => c.charCodeAt(0)),
])

describe('docx renderer options', () => {
  beforeEach(() => {
    renderAsync.mockClear()
  })

  it('forwards the docx tuning options (headers, footers, comments, …) to docx-preview', async () => {
    const container = document.createElement('div')
    await renderDocument({
      container,
      source: docxBytes,
      docx: { renderHeaders: false, renderFooters: false, renderComments: true, ignoreLastRenderedPageBreak: false },
    })
    const opts = renderAsync.mock.calls[0]![3]!
    expect(opts).toMatchObject({
      renderHeaders: false,
      renderFooters: false,
      renderComments: true,
      ignoreLastRenderedPageBreak: false,
      breakPages: true,
    })
  })

  it('keeps the previous defaults when no docx options are given', async () => {
    const container = document.createElement('div')
    const result = await renderDocument({ container, source: docxBytes })
    const opts = renderAsync.mock.calls[0]![3]!
    expect(opts).toMatchObject({ breakPages: true, inWrapper: true, useBase64URL: true })
    expect(result.meta.pageCount).toBe(1)
  })
})

describe('docx page sizing for content-visibility', () => {
  const page = (style: string): HTMLElement => {
    const section = document.createElement('section')
    section.setAttribute('style', style)
    section.textContent = 'page'
    return section
  }

  it('lets the browser skip far pages and gives each its own size', async () => {
    renderAsync.mockImplementationOnce(async (_d, container) => {
      container.append(
        page('padding: 72pt; width: 612pt; min-height: 792pt;'), // Letter
        page('padding: 56.7pt 56.7pt 56.7pt 56.7pt; width: 595.3pt; min-height: 841.9pt;'), // A4
      )
    })
    const result = await renderDocument({ container: document.createElement('div'), source: docxBytes })
    const [letter, a4] = result.pages!
    expect(getInjectedCss()).toMatch(/\.odv-docx[^{]*>section[^{]*\{[^}]*content-visibility:auto/)
    // 612pt x 792pt, less the 72pt margins top and bottom, in px.
    expect(letter!.style.getPropertyValue('contain-intrinsic-size')).toBe('auto 816px auto 864px')
    expect(a4!.style.getPropertyValue('contain-intrinsic-size')).toBe('auto 793.73px auto 971.33px') // 841.9pt tall less 2 x 56.7pt
  })

  it('never skips a page whose size is unknown (ignoreHeight / ignoreWidth)', async () => {
    renderAsync.mockImplementationOnce(async (_d, container) => {
      container.append(page('padding: 72pt; width: 612pt;'), page('padding: 72pt; min-height: 792pt;'))
    })
    const result = await renderDocument({ container: document.createElement('div'), source: docxBytes })
    for (const p of result.pages!) expect(p.style.getPropertyValue('content-visibility')).toBe('visible')
  })
})
