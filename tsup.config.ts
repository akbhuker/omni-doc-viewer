import { defineConfig } from 'tsup'

// Heavy engines stay external so the consumer's bundler code-splits them
// (they are dynamically imported inside each renderer).
const external = ['react', 'react-dom', 'vue', 'pdfjs-dist', 'docx-preview', '@e965/xlsx', 'pptx-preview', 'utif2']

const worker = 'src/core/renderers/xlsx/xlsx.worker.ts'
const tiffWorker = 'src/core/renderers/tiff/tiff.worker.ts'

export default defineConfig([
  {
    entry: {
      index: 'src/core/index.ts',
      'react/index': 'src/react/index.ts',
      'vue/index': 'src/vue/index.ts',
      'svelte/index': 'src/svelte/index.ts',
      'element/index': 'src/element/index.ts',
      'element/define': 'src/element/define.ts',
    },
    format: ['esm', 'cjs'],
    dts: true,
    splitting: true,
    treeshake: true,
    sourcemap: true,
    // No `clean` here: the three builds run in parallel, so one config cleaning `dist/` could delete
    // another's output. `pnpm build` empties `dist/` once before tsup starts instead.
    external,
  },
  // The spreadsheet worker, as `dist/xlsx.worker.js`: the library finds it with
  // `new Worker(new URL('./xlsx.worker.js', import.meta.url), { type: 'module' })`, which
  // bundlers (Vite, webpack 5, Parcel, Next.js) pick up and bundle together with `@e965/xlsx`.
  {
    entry: { 'xlsx.worker': worker },
    format: ['esm'],
    splitting: false,
    treeshake: true,
    sourcemap: true,
    external,
  },
  // The same worker with SheetJS inside, for hosting yourself (`xlsx.workerSrc`) without a bundler.
  {
    entry: { 'xlsx.worker.standalone': worker },
    format: ['esm'],
    splitting: false,
    treeshake: true,
    sourcemap: true,
    minify: true,
    external: external.filter((name) => name !== '@e965/xlsx'),
    noExternal: ['@e965/xlsx'],
  },
  // The TIFF worker, as `dist/tiff.worker.js`: found with `new Worker(new URL('./tiff.worker.js', import.meta.url), { type: 'module' })`
  // and emitted by the consumer's bundler. Unlike the spreadsheet worker it has utif2 INSIDE, not as an import: utif2 is CommonJS, and a
  // worker is not pre-bundled by Vite's dev server, which would serve utif2's CommonJS file as a module with no exports.
  {
    entry: { 'tiff.worker': tiffWorker },
    format: ['esm'],
    splitting: false,
    treeshake: true,
    sourcemap: true,
    external: external.filter((name) => name !== 'utif2'),
    noExternal: ['utif2'],
  },
  // The same worker, minified, for hosting yourself (`tiff.workerSrc`) without a bundler.
  {
    entry: { 'tiff.worker.standalone': tiffWorker },
    format: ['esm'],
    splitting: false,
    treeshake: true,
    sourcemap: true,
    minify: true,
    external: external.filter((name) => name !== 'utif2'),
    noExternal: ['utif2'],
  },
])
