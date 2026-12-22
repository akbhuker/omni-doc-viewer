import { defineConfig } from 'vitest/config'
import { playwright } from '@vitest/browser-playwright'
// The explicit extension keeps Vite's native config loader happy; tsc only accepts it with allowImportingTsExtensions.
// @ts-expect-error TS5097: importing a .ts file by its extension
import { rangeServer } from './test/helpers/range-server.ts'

/**
 * Browser test files that assert on timing (frame gaps, ms per scroll, wall-clock budgets). Vitest's browser mode
 * runs test files in parallel as iframes of ONE page, so they share a main thread: a heavy file (100k-row sheets,
 * 300-page documents) stalls another file's frame probe and fails it by chance, mostly on WebKit. These files
 * therefore run alone, one at a time, in the `browser-perf` project; the `browser` project runs everything else.
 * Add a file here when it measures time; each file belongs to exactly one of the two projects.
 */
const PERF_FILES = [
  'test/browser/office.perf.test.ts', // 300-page DOCX / 200-slide PPTX: lazy layout vs. full layout
  'test/browser/xlsx-worker.test.ts', // the page keeps painting while a big workbook opens (longest frame gap)
  'test/browser/tiff-worker.perf.test.ts', // the page keeps painting while a big TIFF page decodes (longest timer / frame gap)
  'test/browser/xlsx-fontstyle.test.ts', // 100k x 10 styled sheet: scan and per-scroll cost
  'test/browser/xlsx-excel.test.ts', // 100k styled rows: per-scroll cost
  'test/browser/pdf.range.test.ts', // 94 MB PDF fetched in pieces: many big transfers that would load the machine for the files running next to it
  'test/browser/pdf.range.perf.test.ts', // 94 MB PDF: page 1 with range loading vs. a full download, as ratios
  'test/browser/archive-guard.test.ts', // zip bombs must be refused in under 1.5 s (failed at 11 s next to heavy files in WebKit)
]

/**
 * Time limits for the browser projects. They are safety nets for a hung test, not measurements: a busy laptop or a
 * small CI runner makes the heavy fixtures (300 pages, 100 000 rows, a 10 MB log) several times slower, and a test that
 * times out keeps running in the background and breaks the tests after it. Tests that measure time compare with a control
 * measured in the same test instead (see CONTRIBUTING, "Timing tests").
 */
const TEST_TIMEOUT = 120_000

/** Everything the two browser projects share: the engines, the provider and the custom commands. */
const browserSettings = () => ({
  enabled: true,
  headless: true,
  // Failure screenshots are named after the test; keep them off so
  // long names (data: URLs) can't break the run.
  screenshotFailures: false,
  // How long to wait for the browser page to connect to the runner (the default is 60 s): a busy machine starting
  // three browsers can take longer, and the run then fails with "Failed to connect to the browser session".
  connectTimeout: 180_000,
  provider: playwright(),
  commands: {
    // Playwright's Page API works in all three engines (the raw DevTools `cdp()` is Chromium-only).
    // Emulates the `print` / `screen` media type for the whole page, iframes included; null resets it.
    // Typed in test/browser/commands.d.ts.
    emulateMedia: async (ctx: { page: { emulateMedia(o: { media: 'print' | 'screen' | null }): Promise<void> } }, media: 'print' | 'screen' | null) => {
      await ctx.page.emulateMedia({ media })
    },
  },
  instances: [{ browser: 'chromium' as const }, { browser: 'firefox' as const }, { browser: 'webkit' as const }],
})

/**
 * Test projects:
 *  - unit:    pure functions, Node environment (detection, parsers, indexes)
 *  - dom:     renderers / viewer controller / React components in happy-dom
 *  - dom-worker: the spreadsheet- and TIFF-related dom tests again, with a Worker stand-in (messages instead of direct calls)
 *  - browser: real engines (pdf.js, docx-preview, SheetJS, pptx-preview) in
 *             headless Chromium, Firefox and WebKit (Safari's engine). Run with
 *             `pnpm test:browser` after `pnpm exec playwright install chromium firefox webkit`
 *             and `pnpm samples`. To run one engine: `pnpm test:browser:firefox`
 *             (or :chromium / :webkit), which passes vitest's `--browser` filter.
 *  - browser-perf: the timing-sensitive browser files (PERF_FILES above), same engines and settings, but one file at
 *             a time so nothing else competes for the page's main thread while they measure. `pnpm test:browser`
 *             runs `browser` and then `browser-perf`, never at the same time. Run it alone with
 *             `pnpm test:browser:perf` (or `pnpm exec vitest run --project browser-perf --browser.name=webkit`).
 *
 * `pnpm test` runs unit + dom only (see package.json), so contributors without
 * a browser download still get a fast, complete local loop.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['test/unit/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'dom',
          environment: 'happy-dom',
          include: ['test/dom/**/*.test.{ts,tsx}'],
          setupFiles: ['test/setup.dom.ts'],
        },
      },
      {
        // The spreadsheet- and TIFF-related dom tests again, with a Worker stand-in so the engine is reached over messages.
        test: {
          name: 'dom-worker',
          environment: 'happy-dom',
          include: [
            'test/dom/xlsx*.test.ts',
            'test/dom/tiff*.test.ts',
            'test/dom/print.test.ts',
            'test/dom/gettext.test.ts',
            'test/dom/render.test.ts',
            'test/dom/messages.test.ts',
            'test/dom/archive-bomb.test.ts',
            'test/dom/controller.test.ts',
          ],
          setupFiles: ['test/setup.dom.ts', 'test/setup.xlsx-worker.ts'],
        },
      },
      {
        // Serves the range-loading fixtures with chosen headers (test/helpers/range-server.ts).
        plugins: [rangeServer()],
        test: {
          name: 'browser',
          include: ['test/browser/**/*.test.ts'],
          exclude: PERF_FILES,
          testTimeout: TEST_TIMEOUT,
          hookTimeout: TEST_TIMEOUT,
          browser: browserSettings(),
        },
      },
      {
        // Timing-sensitive files, run alone and one at a time (see PERF_FILES). Same bounds as before: nothing is relaxed.
        plugins: [rangeServer()],
        test: {
          name: 'browser-perf',
          include: PERF_FILES,
          testTimeout: TEST_TIMEOUT,
          hookTimeout: TEST_TIMEOUT,
          fileParallelism: false,
          browser: browserSettings(),
        },
      },
    ],
  },
})
