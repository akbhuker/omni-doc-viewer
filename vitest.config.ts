import { defineConfig } from 'vitest/config'
import { playwright } from '@vitest/browser-playwright'

/**
 * Three test projects:
 *  - unit:    pure functions, Node environment (detection, parsers, indexes)
 *  - dom:     renderers / viewer controller / React components in happy-dom
 *  - dom-worker: the spreadsheet-related dom tests again, with a Worker stand-in (messages instead of direct calls)
 *  - browser: real engines (pdf.js, docx-preview, SheetJS, pptx-preview) in
 *             headless Chromium, Firefox and WebKit (Safari's engine). Run with
 *             `pnpm test:browser` after `pnpm exec playwright install chromium firefox webkit`
 *             and `pnpm samples`. To run one engine: `pnpm test:browser:firefox`
 *             (or :chromium / :webkit), which passes vitest's `--browser` filter.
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
        // The spreadsheet-related dom tests again, with a Worker stand-in so the engine is reached over messages.
        test: {
          name: 'dom-worker',
          environment: 'happy-dom',
          include: [
            'test/dom/xlsx*.test.ts',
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
        test: {
          name: 'browser',
          include: ['test/browser/**/*.test.ts'],
          testTimeout: 30_000,
          browser: {
            enabled: true,
            headless: true,
            // Failure screenshots are named after the test; keep them off so
            // long names (data: URLs) can't break the run.
            screenshotFailures: false,
            provider: playwright(),
            commands: {
              // Playwright's Page API works in all three engines (the raw DevTools `cdp()` is Chromium-only).
              // Emulates the `print` / `screen` media type for the whole page, iframes included; null resets it.
              // Typed in test/browser/commands.d.ts.
              emulateMedia: async (ctx: { page: { emulateMedia(o: { media: 'print' | 'screen' | null }): Promise<void> } }, media: 'print' | 'screen' | null) => {
                await ctx.page.emulateMedia({ media })
              },
            },
            instances: [{ browser: 'chromium' }, { browser: 'firefox' }, { browser: 'webkit' }],
          },
        },
      },
    ],
  },
})
