import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderDocument } from '../../src/core'
import type { RenderResult } from '../../src/core'
import imageUrl from '../fixtures/generated/image.pptx?url'

// Count what the engine is asked to parse (an empty stub is how we reach its classes without parsing).
const parsed = vi.hoisted(() => ({ decks: 0, stubs: 0 }))
vi.mock('pptx-preview', async (importOriginal) => {
  const real = await importOriginal<typeof import('pptx-preview')>()
  return {
    ...real,
    init: (dom: HTMLElement, options: any) => {
      const previewer: any = real.init(dom, options)
      for (const method of ['load', 'preview']) {
        const orig = previewer[method].bind(previewer)
        previewer[method] = (buffer: ArrayBuffer) => {
          parsed[buffer.byteLength > 0 ? 'decks' : 'stubs']++
          return orig(buffer)
        }
      }
      return previewer
    },
  }
})

let result: RenderResult | undefined
afterEach(() => result?.destroy())

describe('pptx: engine parse', () => {
  it('parses the deck once, even though the media patch needs the engine class first', async () => {
    const container = document.createElement('div')
    container.style.width = '800px'
    document.body.appendChild(container)
    result = await renderDocument({ container, source: imageUrl })
    expect(container.querySelector<HTMLImageElement>('.pptx-preview-slide-wrapper img')!.src).toMatch(/^blob:/) // media patch active
    expect(parsed.decks).toBe(1)
    container.remove()
  })
})
