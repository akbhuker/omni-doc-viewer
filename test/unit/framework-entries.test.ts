/**
 * The Vue, Svelte and web-component entries.
 *
 * 1. Importing them on a server (Node, no DOM) must be harmless.
 * 2. The BUILT package (`pnpm build` first; those tests are skipped when `dist/` is missing) must ship every
 *    entry `package.json` declares, with types, and must not pull React into the new entries.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  exports: Record<string, unknown>
  sideEffects: boolean | string[]
  typesVersions: Record<string, Record<string, string[]>>
  peerDependencies: Record<string, string>
  peerDependenciesMeta: Record<string, { optional?: boolean }>
}

describe('importing the framework entries without a DOM (server-side rendering)', () => {
  it('runs in an environment with no window, document or HTMLElement', () => {
    expect(typeof window).toBe('undefined')
    expect(typeof HTMLElement).toBe('undefined')
  })

  it('omni-doc-viewer/element: importing is inert and defining is a no-op', async () => {
    const mod = await import('../../src/element')
    expect(mod.defineDocViewerElement()).toBeUndefined()
    expect(mod.defineDocViewerElement('my-viewer')).toBeUndefined()
  })

  it('omni-doc-viewer/element/define: importing it does not throw', async () => {
    await expect(import('../../src/element/define')).resolves.toBeDefined()
  })

  it('omni-doc-viewer/vue: importing it does not throw and exposes the component', async () => {
    const mod = await import('../../src/vue')
    expect(mod.DocViewer.name).toBe('DocViewer')
  })

  it('omni-doc-viewer/svelte: importing it does not throw and exposes the action', async () => {
    const mod = await import('../../src/svelte')
    expect(typeof mod.docViewer).toBe('function')
  })
})

const entries = ['vue', 'svelte', 'element', 'element/define'] as const
const allBuilt = ['index', 'react/index', ...entries.map((e) => (e === 'element/define' ? e : `${e}/index`))]
const built = existsSync(resolve(root, 'dist/index.js'))

type Conditions = { import: { types: string; default: string }; require: { types: string; default: string } }

describe('package.json for every entry', () => {
  const files: Record<string, string> = {
    '.': 'index',
    './react': 'react/index',
    './vue': 'vue/index',
    './svelte': 'svelte/index',
    './element': 'element/index',
    './element/define': 'element/define',
  }

  it('gives import the .d.ts and require the .d.cts, so each module system sees matching types', () => {
    for (const [key, base] of Object.entries(files)) {
      expect(pkg.exports[key], key).toEqual({
        import: { types: `./dist/${base}.d.ts`, default: `./dist/${base}.js` },
        require: { types: `./dist/${base}.d.cts`, default: `./dist/${base}.cjs` },
      } satisfies Conditions)
    }
  })

  it('lists the types of every subpath for moduleResolution "node"', () => {
    for (const [key, base] of Object.entries(files)) {
      if (key === '.') continue
      expect(pkg.typesVersions['*']![key.slice(2)], key).toEqual([`./dist/${base}.d.ts`])
    }
  })

  it('marks only the auto-registering file as having side effects', () => {
    expect(pkg.sideEffects).toEqual(['./dist/element/define.js', './dist/element/define.cjs'])
  })

  it('keeps vue an optional peer dependency', () => {
    expect(pkg.peerDependencies.vue).toBeTruthy()
    expect(pkg.peerDependenciesMeta.vue).toEqual({ optional: true })
  })
})

/** Every file the entry loads at start-up through static `import ... from` / `require()`, followed through chunks. */
function staticGraph(entry: string): { files: Set<string>; externals: Set<string> } {
  const files = new Set<string>()
  const externals = new Set<string>()
  const visit = (file: string) => {
    if (files.has(file)) return
    files.add(file)
    const code = readFileSync(file, 'utf8')
    const refs = [
      ...code.matchAll(/(?:^|[;\n])\s*(?:import|export)\b[^;'"()]*?from\s*['"]([^'"]+)['"]/g),
      ...code.matchAll(/(?:^|[;\n])\s*import\s*['"]([^'"]+)['"]/g),
      ...code.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map((m) => m[1]!)
    for (const ref of refs) {
      if (ref.startsWith('.')) visit(resolve(dirname(file), ref))
      else externals.add(ref)
    }
  }
  visit(entry)
  return { files, externals }
}

describe.skipIf(!built)('built dist: the framework entries', () => {
  it('every file the exports map points at exists', () => {
    const walk = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(walk) : [])
    for (const [key, value] of Object.entries(pkg.exports)) {
      for (const file of walk(value)) expect(existsSync(resolve(root, file)), `${key}: ${file}`).toBe(true)
    }
    for (const base of allBuilt) expect(existsSync(resolve(root, `dist/${base}.d.cts`)), base).toBe(true)
  })

  for (const name of entries) {
    const base = name === 'element/define' ? 'element/define' : `${name}/index`
    it(`./${name}: ships ESM, CJS and both type files`, () => {
      for (const ext of ['js', 'cjs', 'd.ts', 'd.cts']) {
        expect(existsSync(resolve(root, `dist/${base}.${ext}`)), `dist/${base}.${ext}`).toBe(true)
      }
    })

    it(`./${name}: does not pull in React`, () => {
      for (const ext of ['js', 'cjs']) {
        const { externals } = staticGraph(resolve(root, `dist/${base}.${ext}`))
        expect([...externals].filter((e) => e === 'react' || e.startsWith('react/') || e.startsWith('react-dom')), `${base}.${ext}`).toEqual([])
      }
    })
  }

  it('./vue: imports vue, and only the vue entry does', () => {
    expect(staticGraph(resolve(root, 'dist/vue/index.js')).externals.has('vue')).toBe(true)
    for (const name of ['svelte/index', 'element/index', 'element/define', 'index']) {
      expect(staticGraph(resolve(root, `dist/${name}.js`)).externals.has('vue'), name).toBe(false)
    }
  })

  it('./svelte and ./element: have no framework dependency at all', () => {
    for (const name of ['svelte/index', 'element/index', 'element/define']) {
      for (const ext of ['js', 'cjs']) {
        const { externals } = staticGraph(resolve(root, `dist/${name}.${ext}`))
        expect([...externals], `${name}.${ext}`).toEqual([])
      }
    }
  })

  it('share ONE copy of the core: the renderer registry lives in a single chunk', () => {
    const entriesJs = ['index', 'react/index', 'vue/index', 'svelte/index', 'element/index']
    const holders = new Set<string>()
    for (const name of entriesJs) {
      for (const file of staticGraph(resolve(root, `dist/${name}.js`)).files) {
        if (/function registerRenderer\b/.test(readFileSync(file, 'utf8'))) holders.add(file)
      }
    }
    expect(holders.size).toBe(1)
  })

  it('the auto-register file calls defineDocViewerElement and the plain element entry does not', () => {
    const define = readFileSync(resolve(root, 'dist/element/define.js'), 'utf8')
    expect(define).toMatch(/defineDocViewerElement\(\)/)
    const entry = readFileSync(resolve(root, 'dist/element/index.js'), 'utf8')
    expect(entry).not.toMatch(/defineDocViewerElement\(\)/)
  })

  it('declares the element tag in the types', () => {
    expect(readFileSync(resolve(root, 'dist/element/index.d.ts'), 'utf8')).toContain("'omni-doc-viewer': DocViewerElement")
  })
})
