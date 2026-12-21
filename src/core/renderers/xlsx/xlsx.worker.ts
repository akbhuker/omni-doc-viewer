/**
 * Web Worker entry of the spreadsheet renderer. Bundlers pick it up from
 * `new Worker(new URL('./xlsx.worker.js', import.meta.url), { type: 'module' })` in `engine.ts`.
 * It answers requests with the host from `host.ts`; see `protocol.ts` for the conversation.
 */
import * as XLSX from '@e965/xlsx'
import { createHost } from './host'
import { serve, type ScopeLike } from './protocol'

// SheetJS is imported statically on purpose: the bundled worker has to be a single chunk (see `createHost`).
const host = createHost(async () => XLSX)
// Say hello once SheetJS has loaded, so the page knows this worker can really parse.
serve(host.api, self as unknown as ScopeLike, host.preload())
