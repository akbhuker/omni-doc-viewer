/**
 * Syntax highlighting (highlight.js, BSD-3-Clause) shared by the code / JSON
 * renderer and Markdown code fences.
 *
 * - `highlight.js/lib/core` plus ONE grammar are imported lazily, through an
 *   explicit extension -> `import()` table (bundlers need literal specifiers).
 *   Languages are never auto-detected; unknown ones stay plain.
 * - highlight.js returns an HTML string. The file is untrusted, so it is never
 *   assigned to `innerHTML`: {@link walkHighlighted} tokenizes the (tiny,
 *   fixed) markup grammar `<span class="…">` / `</span>` / escaped text and
 *   hands events to the caller, which builds nodes with `createElement` and
 *   `textContent`. Anything else in the string is treated as text.
 */

import type { HLJSApi, LanguageFn } from 'highlight.js'

type Hljs = Pick<HLJSApi, 'highlight' | 'registerLanguage' | 'getLanguage'>
type Loader = () => Promise<{ default: LanguageFn }>

/** Names are highlight.js grammar names. Literal specifiers so bundlers can split them. */
const LOADERS: Record<string, Loader> = {
  bash: () => import('highlight.js/lib/languages/bash'),
  c: () => import('highlight.js/lib/languages/c'),
  cpp: () => import('highlight.js/lib/languages/cpp'),
  csharp: () => import('highlight.js/lib/languages/csharp'),
  css: () => import('highlight.js/lib/languages/css'),
  dart: () => import('highlight.js/lib/languages/dart'),
  diff: () => import('highlight.js/lib/languages/diff'),
  dockerfile: () => import('highlight.js/lib/languages/dockerfile'),
  dos: () => import('highlight.js/lib/languages/dos'),
  go: () => import('highlight.js/lib/languages/go'),
  gradle: () => import('highlight.js/lib/languages/gradle'),
  graphql: () => import('highlight.js/lib/languages/graphql'),
  ini: () => import('highlight.js/lib/languages/ini'),
  java: () => import('highlight.js/lib/languages/java'),
  javascript: () => import('highlight.js/lib/languages/javascript'),
  json: () => import('highlight.js/lib/languages/json'),
  kotlin: () => import('highlight.js/lib/languages/kotlin'),
  latex: () => import('highlight.js/lib/languages/latex'),
  less: () => import('highlight.js/lib/languages/less'),
  lua: () => import('highlight.js/lib/languages/lua'),
  makefile: () => import('highlight.js/lib/languages/makefile'),
  objectivec: () => import('highlight.js/lib/languages/objectivec'),
  perl: () => import('highlight.js/lib/languages/perl'),
  php: () => import('highlight.js/lib/languages/php'),
  powershell: () => import('highlight.js/lib/languages/powershell'),
  properties: () => import('highlight.js/lib/languages/properties'),
  protobuf: () => import('highlight.js/lib/languages/protobuf'),
  python: () => import('highlight.js/lib/languages/python'),
  r: () => import('highlight.js/lib/languages/r'),
  ruby: () => import('highlight.js/lib/languages/ruby'),
  rust: () => import('highlight.js/lib/languages/rust'),
  scala: () => import('highlight.js/lib/languages/scala'),
  scss: () => import('highlight.js/lib/languages/scss'),
  sql: () => import('highlight.js/lib/languages/sql'),
  swift: () => import('highlight.js/lib/languages/swift'),
  typescript: () => import('highlight.js/lib/languages/typescript'),
  xml: () => import('highlight.js/lib/languages/xml'),
  yaml: () => import('highlight.js/lib/languages/yaml'),
}

/** Grammars that embed another one (JSX in JS/TS). Registered together so those parts are coloured too. */
const DEPS: Record<string, string[]> = { javascript: ['xml'], typescript: ['xml'] }

/**
 * File extension / fence alias -> grammar. Extensions in `CODE_EXTENSIONS`
 * without a highlight.js grammar (fish, sass, vue, svelte, astro) are absent
 * on purpose: they render as plain text.
 */
const KEYS: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', javascript: 'javascript',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', typescript: 'typescript',
  py: 'python', python: 'python', rb: 'ruby', ruby: 'ruby', php: 'php', java: 'java',
  kt: 'kotlin', kts: 'kotlin', kotlin: 'kotlin', scala: 'scala', go: 'go', golang: 'go', rs: 'rust', rust: 'rust',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', 'c++': 'cpp', cs: 'csharp', csharp: 'csharp',
  swift: 'swift', m: 'objectivec', objectivec: 'objectivec', dart: 'dart', lua: 'lua', r: 'r',
  pl: 'perl', pm: 'perl', perl: 'perl',
  sh: 'bash', bash: 'bash', zsh: 'bash', shell: 'bash', ps1: 'powershell', powershell: 'powershell',
  bat: 'dos', cmd: 'dos', dos: 'dos', sql: 'sql', graphql: 'graphql', gql: 'graphql', proto: 'protobuf', protobuf: 'protobuf',
  css: 'css', scss: 'scss', less: 'less',
  xml: 'xml', xsl: 'xml', xsd: 'xml', 'svg-src': 'xml', html: 'xml', htm: 'xml', svg: 'xml',
  yaml: 'yaml', yml: 'yaml', toml: 'ini', ini: 'ini', cfg: 'ini', conf: 'ini', env: 'ini',
  dockerfile: 'dockerfile', docker: 'dockerfile', makefile: 'makefile', make: 'makefile',
  gradle: 'gradle', properties: 'properties', tex: 'latex', latex: 'latex', diff: 'diff', patch: 'diff',
  json: 'json', jsonc: 'json', jsonl: 'json', geojson: 'json',
}

/** Default size cap (characters) above which highlighting is skipped. */
export const DEFAULT_MAX_HIGHLIGHT = 300_000
/** Files with a line longer than this (minified bundles) are not highlighted. */
export const MAX_HIGHLIGHT_LINE = 1_000

/** Grammar name for an extension / alias (`ts`, `language-python`, `shell`…), or `undefined` (plain). */
export function languageFor(key: string | undefined): string | undefined {
  if (!key) return undefined
  const k = key.trim().toLowerCase().replace(/^language-/, '')
  return Object.prototype.hasOwnProperty.call(KEYS, k) ? KEYS[k] : undefined
}

/** Whether `text` is small and regular enough to highlight within the time budget. */
export function canHighlight(text: string, maxLength: number = DEFAULT_MAX_HIGHLIGHT): boolean {
  if (text.length > maxLength) return false
  let start = 0
  for (;;) {
    const nl = text.indexOf('\n', start)
    const end = nl < 0 ? text.length : nl
    if (end - start > MAX_HIGHLIGHT_LINE) return false
    if (nl < 0) return true
    start = nl + 1
  }
}

let corePromise: Promise<Hljs> | undefined

function core(): Promise<Hljs> {
  corePromise ??= import('highlight.js/lib/core').then((m) => m.default as Hljs)
  corePromise.catch(() => (corePromise = undefined)) // allow a retry after a network failure
  return corePromise
}

/** Import and register a grammar (and the ones it embeds). Rejects if a chunk cannot be fetched. */
export async function loadLanguage(name: string): Promise<LanguageFn> {
  const hljs = await core()
  let main: LanguageFn | undefined
  for (const n of [name, ...(DEPS[name] ?? [])]) {
    const loader = LOADERS[n]
    if (!loader) throw new Error(`No highlight.js grammar for "${n}"`)
    const fn = (await loader()).default
    if (!hljs.getLanguage(n)) hljs.registerLanguage(n, fn)
    if (n === name) main = fn
  }
  return main!
}

/**
 * highlight.js markup for `text`, or `undefined` for an unknown language.
 * Rejects when the library or grammar cannot be loaded.
 */
export async function highlightHtml(text: string, language: string): Promise<string | undefined> {
  const name = languageFor(language)
  if (!name || !LOADERS[name]) return undefined
  await loadLanguage(name)
  const hljs = await core()
  return hljs.highlight(text, { language: name, ignoreIllegals: true }).value
}

export interface TokenSink {
  open(className: string): void
  close(): void
  text(text: string): void
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" }
const TOKEN = /<span class="([^"]*)">|<\/span>|([^<]+)|(<)/g

function classes(raw: string): string {
  const out: string[] = []
  for (const c of raw.split(' ')) {
    if (!/^[A-Za-z0-9_-]+$/.test(c)) continue
    out.push(c.startsWith('hljs-') ? `odv-tk-${c.slice(5)}` : `odv-tk-${c}`)
  }
  return out.join(' ')
}

/**
 * Walk highlight.js output, calling `sink` for each scope open/close and text
 * run (entities decoded). Unbalanced closes are ignored; scopes still open at
 * the end are closed.
 */
export function walkHighlighted(html: string, sink: TokenSink): void {
  let depth = 0
  TOKEN.lastIndex = 0
  for (let m = TOKEN.exec(html); m; m = TOKEN.exec(html)) {
    if (m[1] !== undefined) {
      sink.open(classes(m[1]))
      depth++
    } else if (m[2] !== undefined) {
      sink.text(m[2].replace(/&(?:amp|lt|gt|quot|#x27);/g, (e) => ENTITIES[e]!))
    } else if (m[3] !== undefined) {
      sink.text('<')
    } else if (depth > 0) {
      sink.close()
      depth--
    }
  }
  while (depth-- > 0) sink.close()
}

/**
 * Replace `parent`'s children with highlighted nodes built from highlight.js
 * markup (`createElement` / text nodes only). Returns `false` and leaves
 * `parent` untouched unless the result's text equals `expected`.
 */
export function replaceWithHighlighted(parent: HTMLElement, html: string, expected: string): boolean {
  const root = document.createDocumentFragment()
  let cur: Node = root
  walkHighlighted(html, {
    open(cls) {
      const s = document.createElement('span')
      s.className = cls
      cur.appendChild(s)
      cur = s
    },
    close() {
      cur = cur.parentNode!
    },
    text(t) {
      cur.appendChild(document.createTextNode(t))
    },
  })
  if (root.textContent !== expected) return false
  parent.replaceChildren(root)
  return true
}

/**
 * Token colours. Fallbacks equal the light theme values from `theme.ts`.
 * Contrast against `--odv-surface` AND `--odv-surface-alt` is >= 4.5:1 in
 * both themes (checked by test/unit/code-highlight.test.ts).
 */
export const TOKEN_CSS = `
.odv-tk-comment,.odv-tk-quote{color:var(--odv-code-comment,#57606a);font-style:italic}
.odv-tk-keyword,.odv-tk-selector-tag,.odv-tk-doctag,.odv-tk-name{color:var(--odv-code-keyword,#cf222e)}
.odv-tk-string,.odv-tk-regexp,.odv-tk-template-string{color:var(--odv-code-string,#0a3069)}
.odv-tk-number{color:var(--odv-code-number,#0550ae)}
.odv-tk-title,.odv-tk-section{color:var(--odv-code-title,#6f42c1)}
.odv-tk-attr,.odv-tk-attribute,.odv-tk-property,.odv-tk-variable,.odv-tk-template-variable{color:var(--odv-code-attr,#116329)}
.odv-tk-built_in,.odv-tk-type,.odv-tk-literal,.odv-tk-meta,.odv-tk-symbol,.odv-tk-bullet,.odv-tk-selector-class,.odv-tk-selector-id,.odv-tk-selector-attr,.odv-tk-selector-pseudo{color:var(--odv-code-builtin,#953800)}
.odv-tk-addition{color:var(--odv-code-addition,#116329)}
.odv-tk-deletion{color:var(--odv-code-deletion,#82071e)}
.odv-tk-emphasis{font-style:italic}
.odv-tk-strong{font-weight:700}
`
