import { describe, it, expect, afterEach, vi } from 'vitest'
import type { RenderResult } from '../../src/core/types'
import { DE } from '../helpers/messages'

// A document that really hits the size cap would be hundreds of thousands of paragraphs: force the flag instead.
vi.mock('../../src/core/renderers/rtf/parser', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/core/renderers/rtf/parser')>()
  return { ...real, parseRtf: (...args: Parameters<typeof real.parseRtf>) => ({ ...real.parseRtf(...args), truncated: true }) }
})

import { renderDocument } from '../../src/core/render'

let result: RenderResult | undefined
afterEach(() => result?.destroy())

describe('rtf messages', () => {
  it('translates the note about a document cut for size', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    result = await renderDocument({ container, source: new TextEncoder().encode('{\\rtf1\\ansi hello\\par}'), type: 'rtf', messages: { rtfTruncated: DE.rtfTruncated } })
    expect(container.querySelector('[role="note"]')!.textContent).toBe('[de] The rest of this very large document is not shown.')
    container.remove()
  })
})
