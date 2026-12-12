import { describe, it, expect, vi } from 'vitest'

// happy-dom cannot sanitize (DOMPurify refuses to run), so use a stand-in; the real one is covered in test/browser.
vi.mock('../../src/core/sanitize', () => ({ loadSanitizer: async () => ({ sanitize: (html: string) => html }) }))
vi.mock('highlight.js/lib/languages/python', () => {
  throw new Error('chunk load failed')
})

describe('markdown: highlighter failure', () => {
  it('keeps the fence plain and warns once with code/highlight-failed', async () => {
    const { renderDocument } = await import('../../src/core/render')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const warnings: Array<{ code: string; format?: string }> = []
    const md = '```python\nprint(1)\n```\n\n```python\nprint(2)\n```\n\nBody text\n'
    const r = await renderDocument({ container, source: new File([md], 'a.md'), onWarning: (w) => warnings.push(w) })
    expect(container.querySelector('[class*=odv-tk-]')).toBeNull()
    expect([...container.querySelectorAll('pre > code')].map((c) => c.textContent)).toEqual(['print(1)\n', 'print(2)\n'])
    expect(container.textContent).toContain('Body text')
    expect(warnings.map((w) => w.code)).toEqual(['code/highlight-failed'])
    expect(warnings[0]!.format).toBe('markdown')
    r.destroy()
  })
})
