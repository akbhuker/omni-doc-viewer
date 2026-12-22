/**
 * The BUILT workers (`pnpm build` first; skipped when `dist/` is missing).
 *
 * Vite 5-7 builds a worker as an IIFE, which cannot be code-split, and refuses ("UMD and IIFE output formats are
 * not supported for code-splitting builds") a worker that contains a dynamic `import()`. And Vite's dev server serves a worker
 * as it is, so a bare `import 'utif2'` would load utif2's CommonJS file as a module with no exports. So `tiff.worker.js` holds
 * utif2 itself: no `import(...)` and no import at all.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const path = (name: string) => fileURLToPath(new URL(`../../dist/${name}`, import.meta.url))
const worker = path('tiff.worker.js')
const standalone = path('tiff.worker.standalone.js')

describe.skipIf(!existsSync(worker))('dist/tiff.worker.js', () => {
  it('has no dynamic import(), so Vite 5-7 can bundle it as an IIFE', () => {
    expect(readFileSync(worker, 'utf8')).not.toMatch(/\bimport\s*\(/)
  })

  it('has utif2 inside and imports nothing by name, so a dev server can serve it as it is', () => {
    const code = readFileSync(worker, 'utf8')
    expect(code).not.toMatch(/^import\s/m)
    expect(code).not.toMatch(/\bfrom\s*["'](utif2|pako)["']/)
    expect(code).toContain('decodeImage') // utif2's own API
  })

  it('carries the scan and its safety limits, so they hold inside the worker', () => {
    const code = readFileSync(worker, 'utf8')
    for (const text of ['too large to display', 'directories overlap', 'declares more tag data', 'needs too much memory']) expect(code).toContain(text)
  })
})

describe.skipIf(!existsSync(standalone))('dist/tiff.worker.standalone.js', () => {
  it('has utif2 inside, imports nothing by name, and has no dynamic import()', () => {
    const code = readFileSync(standalone, 'utf8')
    expect(code).not.toMatch(/\bimport\s*\(/)
    expect(code).not.toMatch(/\bfrom\s*["'](utif2|pako)["']/)
    expect(code).not.toMatch(/^import\s/m)
  })
})
