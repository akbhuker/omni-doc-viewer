import { describe, it, expect, vi } from 'vitest'

// A grammar chunk that cannot be fetched (offline / blocked).
vi.mock('highlight.js/lib/languages/go', () => {
  throw new Error('chunk load failed')
})

describe('code: highlighter failure', () => {
  it('shows plain code and warns code/highlight-failed', async () => {
    const { renderDocument } = await import('../../src/core/render')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const warnings: Array<{ code: string; format?: string }> = []
    const r = await renderDocument({ container, source: new File(['package main\nfunc main() {}\n'], 'main.go'), onWarning: (w) => warnings.push(w) })
    expect(container.querySelector('[class*=odv-tk-]')).toBeNull()
    expect(container.querySelector('.odv-code-text')!.textContent).toBe('package main\nfunc main() {}')
    expect(warnings.map((w) => w.code)).toEqual(['code/highlight-failed'])
    expect(warnings[0]!.format).toBe('code')
    r.destroy()
  })
})
