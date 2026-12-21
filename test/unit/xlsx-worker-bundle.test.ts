/**
 * The BUILT worker (`pnpm build` first; skipped when `dist/` is missing).
 *
 * Vite 5-7 builds a worker as an IIFE, which cannot be code-split, and refuses ("UMD and IIFE output formats are
 * not supported for code-splitting builds") a worker that contains a dynamic `import()`. So `xlsx.worker.js` must
 * import SheetJS statically and hold no `import(...)` of its own.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const worker = fileURLToPath(new URL('../../dist/xlsx.worker.js', import.meta.url))

describe.skipIf(!existsSync(worker))('dist/xlsx.worker.js', () => {
  it('has no dynamic import(), so Vite 5-7 can bundle it as an IIFE', () => {
    const code = readFileSync(worker, 'utf8')
    expect(code).not.toMatch(/\bimport\s*\(/)
  })

  it('imports SheetJS statically', () => {
    const code = readFileSync(worker, 'utf8')
    expect(code).toMatch(/^import[^;]*from\s*["']@e965\/xlsx["']/m)
  })
})
