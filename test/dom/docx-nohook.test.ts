import { describe, it, expect, vi } from 'vitest'

// A docx-preview without an element factory to wrap (no `defaultOptions`).
const renderAsync = vi.fn(async (_d: unknown, container: HTMLElement, _s?: unknown, _o?: Record<string, unknown>) => {
  const section = document.createElement('section')
  section.textContent = 'page'
  container.appendChild(section)
})
vi.mock('docx-preview', () => ({ renderAsync }))

import { renderDocument } from '../../src/core/render'

const docxBytes = Uint8Array.from([
  0x50, 0x4b, 0x03, 0x04, ...new Array(16).fill(0), ...[...'word/document.xml'].map((c) => c.charCodeAt(0)),
])

describe('docx renderer when the engine factory cannot be wrapped', () => {
  it('turns altChunk rendering off instead of risking an unsandboxed frame', async () => {
    await renderDocument({ container: document.createElement('div'), source: docxBytes, docx: {} })
    expect(renderAsync.mock.calls[0]![3]).toMatchObject({ renderAltChunks: false })
    expect(renderAsync.mock.calls[0]![3]).not.toHaveProperty('h')
  })
})
