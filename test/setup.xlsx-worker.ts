/**
 * Setup of the `dom-worker` test project: the spreadsheet tests run again with a (fake, in-process)
 * `Worker`, so the page talks to the engine over messages instead of calling it directly.
 */
import { FakeXlsxWorker } from './helpers/fake-xlsx-worker'

;(globalThis as unknown as { Worker: unknown }).Worker = FakeXlsxWorker
