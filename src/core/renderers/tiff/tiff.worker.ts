/**
 * Web Worker entry of the TIFF renderer. Bundlers pick it up from
 * `new Worker(new URL('./tiff.worker.js', import.meta.url), { type: 'module' })` in `engine.ts`.
 * It answers requests with the host from `host.ts`; see `protocol.ts` for the conversation.
 */
import * as UTIF from 'utif2'
import { createHost, utifOf } from './host'
import { serve, type ScopeLike } from './protocol'

// utif2 is imported statically on purpose: the bundled worker has to be a single chunk (Vite 5-7 build workers
// as IIFE, which cannot be code-split and refuses a dynamic `import()`). tsup then puts utif2 inside `dist/tiff.worker.js`,
// so the worker has no import left: utif2 is CommonJS, and Vite's dev server serves a worker as it is (no pre-bundling),
// which would hand the page an empty module.
const host = createHost(async () => utifOf(UTIF))
// Say hello once utif2 has loaded, so the page knows this worker can really decode.
serve(host.api, self as unknown as ScopeLike, host.preload())
