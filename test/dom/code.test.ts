import { describe, it, expect, afterEach } from 'vitest'
import { renderDocument } from '../../src/core/render'
import type { RenderResult, RenderWarning } from '../../src/core'

let result: RenderResult | undefined
afterEach(() => {
  result?.destroy()
  result = undefined
  document.body.replaceChildren()
})

async function show(source: string, name: string, extra: Record<string, unknown> = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const warnings: RenderWarning[] = []
  result = await renderDocument({ container, source: new File([source], name), type: 'code', onWarning: (w) => warnings.push(w), ...extra })
  const pre = container.querySelector('pre.odv-code') as HTMLElement
  return { container, pre, warnings }
}

const chunks = (pre: Element) => [...pre.querySelectorAll('.odv-code-chunk')]
const codeText = (pre: Element) => chunks(pre).map((c) => c.querySelector('.odv-code-text')!.textContent).join('\n')

const lines = (n: number, f: (i: number) => string = (i) => `line ${i}`) => Array.from({ length: n }, (_, i) => f(i + 1)).join('\n')

describe('code: chunked structure', () => {
  it('uses a handful of nodes per chunk, not per line', async () => {
    const src = lines(1000)
    const { pre } = await show(src + '\n', 'big.unknownext')
    expect(chunks(pre)).toHaveLength(4)
    expect(pre.querySelectorAll('*').length).toBeLessThan(20)
    expect(pre.querySelector('.odv-code-line')).toBeNull()
    expect(codeText(pre)).toBe(src)
  })

  it('has a single aria-hidden number text node per chunk with the right numbers', async () => {
    const { pre } = await show(lines(600), 'a.unknownext')
    const [c1, c2, c3] = chunks(pre)
    const ln = (c: Element) => c.querySelector('.odv-code-ln')!
    expect(ln(c1!).getAttribute('aria-hidden')).toBe('true')
    expect(ln(c1!).childNodes).toHaveLength(1)
    const nums = ln(c1!).textContent!.split('\n')
    expect(nums).toHaveLength(250)
    expect(nums[0]).toBe('1')
    expect(nums[249]).toBe('250')
    expect(ln(c2!).textContent!.split('\n')[0]).toBe('251')
    expect(ln(c3!).textContent!.split('\n')).toHaveLength(100)
    expect(ln(c3!).textContent!.endsWith('600')).toBe(true)
    expect((c3 as HTMLElement).style.getPropertyValue('--odv-code-n')).toBe('100')
    expect((c1 as HTMLElement).style.getPropertyValue('--odv-code-n')).toBe('')
  })

  it('normalises CRLF and the trailing newline; handles an empty file', async () => {
    const a = await show('a\r\nb\r\n', 'x.unknownext')
    expect(codeText(a.pre)).toBe('a\nb')
    expect(a.pre.querySelector('.odv-code-ln')!.textContent).toBe('1\n2')
    result!.destroy()
    const b = await show('', 'x.unknownext')
    expect(chunks(b.pre)).toHaveLength(1)
    expect(b.pre.querySelector('.odv-code-ln')!.textContent).toBe('1')
  })

  it('keeps data-language and the semi-public class names', async () => {
    const { pre } = await show('x = 1', 'tool.py')
    expect(pre.getAttribute('data-language')).toBe('py')
    expect(pre.querySelector('.odv-code-text')?.tagName).toBe('CODE')
  })
})

describe('code: highlighting', () => {
  it('highlights by extension and keeps the text byte-identical', async () => {
    const src = 'const answer = 42 // the answer\nfunction f(a) { return "s" }\n'
    const { pre, warnings } = await show(src, 'a.ts')
    expect(pre.querySelector('.odv-tk-keyword')?.textContent).toBe('const')
    expect(pre.querySelector('.odv-tk-comment')).not.toBeNull()
    expect(codeText(pre)).toBe(src.trimEnd())
    expect(warnings).toEqual([])
  })

  it('never turns file content into elements (HTML / script tags)', async () => {
    const src = [
      'const s = "<script>window.pwned = 1</script>"',
      '// <img src=x onerror="window.pwned = 2">',
      '</span><b onclick=1>x</b>',
      '`</code></pre><iframe src=//evil></iframe>`',
    ].join('\n')
    const { container, pre } = await show(src, 'evil.js')
    expect(container.querySelectorAll('script,img,iframe,b').length).toBe(0)
    expect(codeText(pre)).toBe(src)
    for (const e of pre.querySelectorAll('*')) {
      expect(e.getAttributeNames().filter((n) => n !== 'class' && n !== 'aria-hidden' && n !== 'style')).toEqual([])
    }
    expect((window as any).pwned).toBeUndefined()
  })

  it('re-opens scopes at chunk boundaries (a block comment spanning chunks)', async () => {
    const body = lines(620, (i) => ` * comment ${i}`)
    const src = `const a = 1\n/*\n${body}\n */\nconst b = 2\n`
    const { pre } = await show(src, 'long.js')
    const cs = chunks(pre)
    expect(cs).toHaveLength(3)
    // Every chunk that is inside the comment starts with a comment span covering its text.
    for (const c of cs.slice(1)) {
      const code = c.querySelector('.odv-code-text')!
      expect(code.firstElementChild?.className).toContain('odv-tk-comment')
    }
    expect(codeText(pre)).toBe(src.trimEnd())
    // No chunk starts or ends mid-line.
    expect(pre.querySelectorAll('.odv-code-ln').length).toBe(3)
  })

  it('highlights JSON (pretty-printed)', async () => {
    const { pre } = await show('{"a":1,"b":"x","c":[true,null]}', 'd.json')
    expect(pre.querySelector('.odv-tk-attr')?.textContent).toBe('"a"')
    expect(pre.querySelector('.odv-tk-number')?.textContent).toBe('1')
    expect(pre.getAttribute('data-language')).toBe('json')
  })

  it('honours code.highlight=false, code.language and unknown extensions', async () => {
    const off = await show('const a = 1', 'a.ts', { code: { highlight: false } })
    expect(off.pre.querySelector('[class*=odv-tk-]')).toBeNull()
    result!.destroy()
    const unknown = await show('const a = 1', 'a.fish')
    expect(unknown.pre.querySelector('[class*=odv-tk-]')).toBeNull()
    result!.destroy()
    const forced = await show('def f(x):\n    return x', 'script.unknownext', { type: 'code', code: { language: 'python' } })
    expect(forced.pre.querySelector('.odv-tk-keyword')?.textContent).toBe('def')
    expect(forced.pre.getAttribute('data-language')).toBe('python')
    result!.destroy()
    const bogus = await show('const a = 1', 'a.ts', { code: { language: 'klingon' } })
    expect(bogus.pre.querySelector('[class*=odv-tk-]')).toBeNull()
    expect(bogus.warnings).toEqual([])
  })

  it('skips highlighting above the size cap and for very long lines', async () => {
    const big = await show('const a = 1\n'.repeat(100), 'a.js', { code: { maxHighlightLength: 50 } })
    expect(big.pre.querySelector('[class*=odv-tk-]')).toBeNull()
    result!.destroy()
    const min = await show(`var a=1;${'a=a+1;'.repeat(400)}`, 'min.js')
    expect(min.pre.querySelector('[class*=odv-tk-]')).toBeNull()
  })
})

describe('code: search', () => {
  it('finds a match spanning highlighted tokens and skips the line numbers', async () => {
    const { pre } = await show('const answer = 42\nlet other = 1\n', 'a.js')
    expect(pre.querySelector('.odv-tk-keyword')).not.toBeNull()
    const s = result!.search!
    expect((await s.search('const answer')).total).toBe(1)
    expect((await s.search('= 42')).total).toBe(1)
    expect((await s.search('1\n2')).total).toBe(0) // the gutter text is not searchable
    s.clear()
  })

  it('searches across chunks and select() returns an element to scroll to', async () => {
    const src = lines(900, (i) => (i === 777 ? 'needle in line 777' : `line ${i}`))
    const { pre } = await show(src, 'a.unknownext')
    const s = result!.search!
    const r = await s.search('needle')
    expect(r.total).toBe(1)
    const sel = await s.select(0)
    expect(sel.element).toBeInstanceOf(Element)
    expect(pre.contains(sel.element as Element)).toBe(true)
    expect((sel.element as Element).textContent).toBe('')
  })
})
