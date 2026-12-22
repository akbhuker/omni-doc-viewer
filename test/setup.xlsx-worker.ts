/**
 * Setup of the `dom-worker` test project: the spreadsheet and TIFF tests run again with a (fake, in-process)
 * `Worker`, so the page talks to the engine over messages instead of calling it directly.
 */
import { FakeXlsxWorker } from './helpers/fake-xlsx-worker'
import { FakeTiffWorker } from './helpers/fake-tiff-worker'

/** The renderers each start their own worker script; pick the stand-in by the script's name. */
class FakeWorker {
  constructor(url?: unknown, options?: unknown) {
    return String(url).includes('tiff.worker') ? new FakeTiffWorker(url, options) : new FakeXlsxWorker(url, options)
  }
}

;(globalThis as unknown as { Worker: unknown }).Worker = FakeWorker
