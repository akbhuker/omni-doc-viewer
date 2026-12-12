import { describe, it, expect, afterEach } from 'vitest'
import { renderDocument } from '../../src/core/render'
import type { RenderResult, RenderWarning } from '../../src/core'

let result: RenderResult | undefined
afterEach(() => {
  result?.destroy()
  result = undefined
  document.body.replaceChildren()
})

async function show(md: string, extra: Record<string, unknown> = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const warnings: RenderWarning[] = []
  result = await renderDocument({ container, source: new File([md], 'doc.md'), onWarning: (w) => warnings.push(w), ...extra })
  return { container, warnings }
}

describe('markdown: highlighted code fences', () => {
  it('highlights a known language and keeps the text identical', async () => {
    const code = 'const x = "hi" // note\nreturn x\n'
    const { container, warnings } = await show('# T\n\n```js\n' + code + '```\n')
    const el = container.querySelector('pre > code.language-js') as HTMLElement
    expect(el.querySelector('.odv-tk-keyword')?.textContent).toBe('const')
    expect(el.querySelector('.odv-tk-string')).not.toBeNull()
    expect(el.textContent).toBe(code)
    expect(warnings).toEqual([])
  })

  it('leaves unknown languages and fences without a language plain', async () => {
    const { container } = await show('```nosuchlang\nconst a = 1\n```\n\n```\nconst b = 2\n```\n')
    expect(container.querySelector('[class*=odv-tk-]')).toBeNull()
    expect(container.querySelectorAll('pre > code')).toHaveLength(2)
  })

  it('never turns a fence containing script/HTML into live markup', async () => {
    const code = '<script>window.__pwned = 1</script>\n<img src=x onerror="window.__pwned = 2">\n<b class="hljs-keyword">x</b> &amp; &lt;\n'
    for (const lang of ['html', 'xml', 'js']) {
      const { container } = await show('```' + lang + '\n' + code + '```\n')
      const el = container.querySelector('pre > code') as HTMLElement
      expect(el.textContent).toBe(code)
      expect(container.querySelector('script, img, b')).toBeNull()
      expect([...container.querySelectorAll('*')].some((n) => n.hasAttribute('onerror'))).toBe(false)
      expect((window as unknown as Record<string, unknown>).__pwned).toBeUndefined()
      result?.destroy()
      document.body.replaceChildren()
    }
  })

  it('does not touch inline code or raw HTML <pre><code> without a language', async () => {
    const { container } = await show('Use `const x` here.\n\n<pre><code>const y = 1</code></pre>\n')
    expect(container.querySelector('[class*=odv-tk-]')).toBeNull()
  })

  it('respects code.highlight = false', async () => {
    const { container } = await show('```js\nconst x = 1\n```\n', { code: { highlight: false } })
    expect(container.querySelector('[class*=odv-tk-]')).toBeNull()
    expect(container.querySelector('pre > code')!.textContent).toBe('const x = 1\n')
  })

  it('respects code.maxHighlightLength across all fences of the document', async () => {
    const fence = '```js\nconst x = 1\n```\n\n'
    const { container } = await show(fence + fence, { code: { maxHighlightLength: 15 } })
    const codes = [...container.querySelectorAll('pre > code')]
    expect(codes[0]!.querySelector('[class*=odv-tk-]')).not.toBeNull()
    expect(codes[1]!.querySelector('[class*=odv-tk-]')).toBeNull()
  })

  it('keeps fenced text searchable across token boundaries', async () => {
    await show('```js\nconst answer = 42\n```\n')
    expect((await result!.search!.search('const answer = 42')).total).toBe(1)
  })
})
