import { describe, it, expect } from 'vitest'
import { CODE_EXTENSIONS } from '../../src/core/detect'
import { THEME_CSS } from '../../src/core/theme'
import {
  TOKEN_CSS,
  canHighlight,
  highlightHtml,
  languageFor,
  loadLanguage,
  walkHighlighted,
  type TokenSink,
} from '../../src/core/renderers/code-highlight'

/** Extensions in CODE_EXTENSIONS that highlight.js has no grammar for: shown as plain text. */
const NOT_SUPPORTED = ['fish', 'sass', 'vue', 'svelte', 'astro']

describe('languageFor', () => {
  it('covers every supported extension in CODE_EXTENSIONS', () => {
    const missing = [...CODE_EXTENSIONS].filter((e) => !NOT_SUPPORTED.includes(e) && !languageFor(e))
    expect(missing).toEqual([])
    for (const e of NOT_SUPPORTED) expect(languageFor(e)).toBeUndefined()
  })

  it('maps extensions, names and markdown fence aliases case-insensitively', () => {
    expect(languageFor('ts')).toBe('typescript')
    expect(languageFor('TSX')).toBe('typescript')
    expect(languageFor('language-python')).toBe('python')
    expect(languageFor('js')).toBe('javascript')
    expect(languageFor('html')).toBe('xml')
    expect(languageFor('shell')).toBe('bash')
    expect(languageFor('json')).toBe('json')
    expect(languageFor('klingon')).toBeUndefined()
    expect(languageFor(undefined)).toBeUndefined()
    expect(languageFor('')).toBeUndefined()
  })

  it('every mapped language actually loads', async () => {
    const names = new Set([...CODE_EXTENSIONS, 'json'].map((e) => languageFor(e)).filter((n): n is string => !!n))
    expect(names.size).toBeGreaterThan(30)
    for (const n of names) await expect(loadLanguage(n)).resolves.toBeTypeOf('function')
  })
})

describe('canHighlight', () => {
  it('rejects oversized and minified input, accepts normal code', () => {
    expect(canHighlight('a = 1\n'.repeat(100))).toBe(true)
    expect(canHighlight('x'.repeat(600_000))).toBe(false)
    expect(canHighlight('a\n'.repeat(10), 5)).toBe(false)
    expect(canHighlight('a\n'.repeat(10), 5_000)).toBe(true)
    expect(canHighlight(`ok\n${'y'.repeat(5_000)}\nok`)).toBe(false)
  })
})

function collect(html: string): string {
  const out: string[] = []
  const sink: TokenSink = {
    open: (c) => out.push(`<${c}>`),
    close: () => out.push('</>'),
    text: (t) => out.push(t),
  }
  walkHighlighted(html, sink)
  return out.join('')
}

describe('walkHighlighted', () => {
  it('turns hljs markup into sink events, decoding entities and namespacing classes', () => {
    expect(collect('<span class="hljs-keyword">const</span> a = &quot;&lt;b&gt;&quot; &amp;&amp; &#x27;x&#x27;')).toBe(
      `<odv-tk-keyword>const</> a = "<b>" && 'x'`,
    )
    expect(collect('<span class="hljs-title function_">f</span>')).toBe('<odv-tk-title odv-tk-function_>f</>')
  })

  it('never interprets anything but plain spans: foreign tags are text', () => {
    const evil = '<img src=x onerror=alert(1)><span class="a" onclick="x">t</span><script>x</script></span></span>'
    const out = collect(evil)
    expect(out).toContain('<img src=x onerror=alert(1)>')
    expect(out).toContain('<script>x</script>')
  })

  it('sanitizes class names', () => {
    expect(collect('<span class="hljs-a b&quot;c">x</span>')).toBe('<odv-tk-a>x</>')
  })

  it('round-trips a real highlighted source to the exact original text', async () => {
    const src = 'const s = "</span><script>alert(1)</script>"\n/* multi\nline */\nlet x = a < b && c > d // &amp; &lt;\n'
    const html = await highlightHtml(src, 'javascript')
    expect(html).toBeDefined()
    expect(html).toContain('hljs-keyword')
    const text: string[] = []
    walkHighlighted(html!, { open() {}, close() {}, text: (t) => text.push(t) })
    expect(text.join('')).toBe(src)
  })

  it('returns undefined for languages it cannot load', async () => {
    expect(await highlightHtml('x', 'klingon')).toBeUndefined()
  })
})

// ---- WCAG contrast of the --odv-code-* tokens ------------------------------

function lum(hex: string): number {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex
  const n = parseInt(full.slice(1), 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}
function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of block.matchAll(/(--odv-(?:code-[a-z]+|surface|surface-alt)):\s*(#[0-9a-fA-F]{3,6})\b/g)) out[m[1]!] = m[2]!
  return out
}
const light = tokens(THEME_CSS.slice(0, THEME_CSS.indexOf("[data-odv-theme='dark']")))
const dark = tokens(THEME_CSS.slice(THEME_CSS.indexOf("[data-odv-theme='dark']"), THEME_CSS.indexOf('@media')))

describe('--odv-code-* tokens', () => {
  const names = Object.keys(light).filter((k) => k.startsWith('--odv-code-'))
  it('are defined for both themes', () => {
    expect(names.length).toBeGreaterThanOrEqual(8)
    expect(Object.keys(dark).filter((k) => k.startsWith('--odv-code-')).sort()).toEqual([...names].sort())
  })
  it.each(['light', 'dark'] as const)('meet WCAG AA (4.5:1) on both surfaces in the %s theme', (theme) => {
    const t = theme === 'light' ? light : dark
    for (const name of names) {
      for (const bg of ['--odv-surface', '--odv-surface-alt']) {
        const ratio = contrast(t[name]!, t[bg]!)
        expect(ratio, `${theme} ${name} on ${bg}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
  it('CSS fallbacks equal the light values', () => {
    for (const name of names) expect(TOKEN_CSS).toContain(`var(${name},${light[name]})`)
  })
})
