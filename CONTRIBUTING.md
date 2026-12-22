# Contributing to omni-doc-viewer

Thank you for helping make omni-doc-viewer better! This guide walks you through
everything from your first fork to a merged pull request. It assumes you know
some TypeScript and git, but **not** that you have contributed to open source
before — every step is spelled out.

If anything here is unclear, open an issue and say so; improving this guide is
a contribution too.

---

## Table of contents

- [Ways to contribute](#ways-to-contribute)
- [How the project is organised](#how-the-project-is-organised)
- [Step 1 — Fork and clone the repository](#step-1--fork-and-clone-the-repository)
- [Step 2 — Set up your machine](#step-2--set-up-your-machine)
- [Step 3 — Create a branch](#step-3--create-a-branch)
- [Step 4 — Make your change](#step-4--make-your-change)
  - [Where things live](#where-things-live)
  - [Write a test first](#write-a-test-first)
  - [Running the tests](#running-the-tests)
  - [Trying it in the demo](#trying-it-in-the-demo)
- [Step 5 — Fixing a reported issue, end to end](#step-5--fixing-a-reported-issue-end-to-end)
- [Step 6 — Update the documentation](#step-6--update-the-documentation)
- [Step 7 — Verify everything](#step-7--verify-everything)
- [Step 8 — Commit with a Conventional Commit message](#step-8--commit-with-a-conventional-commit-message)
- [Step 9 — Push and open a pull request](#step-9--push-and-open-a-pull-request)
- [After you open the PR](#after-you-open-the-pr)
- [Keeping your fork up to date](#keeping-your-fork-up-to-date)
- [Reporting bugs and requesting features](#reporting-bugs-and-requesting-features)
- [Adding a new format or renderer](#adding-a-new-format-or-renderer)
- [Dependency policy](#dependency-policy)
- [Releases (maintainers)](#releases-maintainers)
- [Troubleshooting your setup](#troubleshooting-your-setup)
- [Scope reminder](#scope-reminder)
- [License](#license)

---

## Ways to contribute

You don't have to write code to help:

| Contribution | How |
|---|---|
| **Report a bug** | [Open a bug report](https://github.com/akbhuker/omni-doc-viewer/issues/new?template=bug_report.yml). A sample file that reproduces it is gold. |
| **Request a feature** | [Open a feature request](https://github.com/akbhuker/omni-doc-viewer/issues/new?template=feature_request.yml) and describe the problem you're solving. |
| **Improve docs** | Typos, unclear sections, missing examples — README and this guide. |
| **Triage** | Reproduce open issues, add missing details, confirm fixes. |
| **Fix a bug / build a feature** | Follow the steps below. Issues labelled `good first issue` are a great start. |

Before starting a large change, open an issue first so we can agree on the
approach — it saves everyone time.

---

## How the project is organised

```
omni-doc-viewer/
├─ src/
│  ├─ core/                    # framework-agnostic library ("omni-doc-viewer")
│  │  ├─ index.ts              #   public exports
│  │  ├─ render.ts             #   renderDocument(): normalize → detect → lazy-load engine → render
│  │  ├─ detect.ts             #   format detection (extension, MIME, magic bytes)
│  │  ├─ office-sanitize.ts    #   clean-up of what docx-preview / pptx-preview write into the page (scripts, unsafe links, remote
│  │  │                          #   resources, hostile CSS); tests: test/dom/office-sanitize.test.ts, test/browser/office-hostile.test.ts
│  │  ├─ contain.ts            #   confine(): makes the element around an untrusted document a boundary its positioned content cannot
│  │  │                          #   leave (`contain: paint`); tests: test/browser/containment.test.ts, test/dom/contain.test.ts
│  │  ├─ zip-guard.ts          #   zip-bomb pre-check run by the docx/pptx/xlsx renderers (see test/unit/zip-guard.test.ts)
│  │  ├─ source.ts             #   normalizeSource(): URL/File/Blob/bytes → Uint8Array (+ progress, auth); probes a PDF URL with one Range request
│  │  ├─ range.ts              #   HTTP Range reading: checks every piece the server sends; tests: test/dom/source-range.test.ts, test/unit/range.test.ts
│  │  ├─ types.ts              #   all public types and error classes
│  │  ├─ mime.ts               #   MIME/extension tables
│  │  ├─ viewer/               #   the viewer controller, download/print helpers, and the shell the non-React wrappers share:
│  │  │                          #   mount.ts (mountViewer: stage, loading/error/password states, reload rules) and events.ts
│  │  │                          #   (the CustomEvents); tests: test/dom/mount.test.ts
│  │  ├─ annotate/             #   highlights and comments (format-independent): model.ts (validation + coordinates),
│  │  │                          #   store.ts (the list), layer.ts (the drawing), ui.ts (menu + comment box), manager.ts (glue),
│  │  │                          #   canvas.ts (painting highlights into a printed page image)
│  │  ├─ table/                #   the grid shared by spreadsheets and CSV: windowed rows, selection, copy, search
│  │  └─ renderers/            #   one module per format, each lazy-loaded
│  │     ├─ pdf.ts             #     pdf.js — canvas + text layer, virtualized (pdf/range.ts feeds it a URL PDF in pieces)
│  │     │                     #     (pdf/forms.ts: form field model, pdf/form-session.ts: values, saving, onFormChange)
│  │     ├─ docx.ts            #     docx-preview
│  │     ├─ xlsx/              #     SheetJS (@e965/xlsx): sheets and tabs (index.ts), cell fills (style.ts),
│  │     │                     #     fonts / alignment / wrap from xl/styles.xml + each cell's `s` index (cellstyle.ts),
│  │     │                     #     the theme's surface colour (surface.ts), frozen panes (frozen.ts),
│  │     │                     #     hyperlinks (links.ts), all-sheet search (search.ts)
│  │     ├─ pptx/              #     pptx-preview + our EMF/WMF + placeholder fixes
│  │     ├─ tiff/              #     utif2 in a Web Worker — lazily decoded canvas per page (index.ts); our own IFD reader and
│  │     │                     #     every safety limit (scan.ts); the engine that decodes (host.ts), the page/worker conversation
│  │     │                     #     (protocol.ts), starting the worker or falling back to the page (engine.ts), the worker entry (tiff.worker.ts)
│  │     ├─ epub.ts            #     JSZip + DOMPurify, no network, one page per chapter
│  │     ├─ rtf/               #     built-in RTF parser + DOM builder
│  │     ├─ image.ts, text.ts, markdown.ts, csv.ts
│  │     ├─ code.ts            #     source code / JSON: chunked rows + line numbers
│  │     └─ code-highlight.ts  #     highlight.js (lazy, one grammar), shared with Markdown fences
│  ├─ react/                   # React wrapper ("omni-doc-viewer/react")
│  │  ├─ DocViewer.tsx         #   <DocViewer> component
│  │  ├─ Toolbar.tsx           #   pagination toolbar
│  │  └─ styles.ts, icons.tsx
│  ├─ vue/                     # Vue 3 wrapper ("omni-doc-viewer/vue"): DocViewer.ts is defineComponent + h, no .vue file
│  ├─ svelte/                  # Svelte action ("omni-doc-viewer/svelte"): docViewer(node, options), no Svelte dependency
│  └─ element/                 # web component ("omni-doc-viewer/element" and ".../element/define")
│     ├─ index.ts              #   defineDocViewerElement(): the <omni-doc-viewer> class, created only when called
│     └─ define.ts             #   registers the default tag; the one file in "sideEffects"
├─ test/
│  ├─ unit/                    # pure functions, Node (detection, parsers…)
│  ├─ dom/                     # renderers + React components in happy-dom
│  ├─ browser/                 # real engines in headless Chromium, Firefox and WebKit (Playwright)
│  ├─ helpers/                 # shared test utilities (fake renderer, hostile Word/PowerPoint builders…)
│  └─ setup.dom.ts             # polyfills for the dom project
├─ demo/                       # Vite playground (deployed to GitHub Pages)
├─ scripts/                    # sample/fixture generators
└─ .github/                    # CI workflows, issue & PR templates
```

Key ideas:

- **Everything runs in the browser.** No server, no uploads. Don't add code that needs one.
- **Engines are lazy.** Each renderer does `await import('engine')` so consumers only ship what they use. Keep it that way.
- **Core first, wrappers second.** Put logic in `src/core` and keep `src/react`, `src/vue`, `src/svelte` and `src/element` thin wrappers, so every framework gets the same features. The Vue, Svelte and element wrappers all sit on `mountViewer()` (`src/core/viewer/mount.ts`): a change to how options reload a document, or to the loading / error / password states, goes there, once. (The React wrapper has its own toolbar and its own copy of those rules in `src/react/useViewer.ts`; keep the two in step.)
- **Form values live in pdf.js, not in the page.** A fillable PDF's inputs are built by pdf.js's `AnnotationLayer` (`renderForms: true`); what the reader types goes into pdf.js's `annotationStorage` (a map from a widget's id to `{ value }`), and every time a page is drawn again (scrolled away and back, zoomed, rotated) the layer reads it from there. So never keep a value only in an `<input>`, and never put one into markup: set `value` / `textContent` / attributes. `src/core/renderers/pdf/forms.ts` turns widgets and that storage into `getFormFields()` / `getFormValues()` and writes `setFormValues()` back; it has no DOM, so it is tested in plain Node (`test/unit/pdf-forms.test.ts`). The real thing, with typing, scrolling away and saving, is tested against the generated `test/fixtures/generated/form.pdf` (`pnpm fixtures`; built with pdf-lib in `scripts/lib/samples.mjs`, `makeFormPdf()`) in `test/browser/pdf.forms.test.ts`. Three pdf.js details that are easy to trip over, each covered by a test: a text field with text in the file's appearance is shown from that text, not from the storage, unless `textContent` is cleared first (an edit would be lost on the next draw); a choice field must be stored as an array (a string selects every option it contains, so `form-session.ts` rewrites the strings pdf.js writes and copies a pick to a field's other widgets); an annotation with its own canvas (NoRotate notes and stamps) needs an element in the layer to be placed, which `keepOwnCanvasOnly()` in `index.ts` reduces to the bare canvas; a radio group cannot be saved as "none selected", so `setFormValues()` refuses `null` for one; and check boxes and radio buttons are drawn onto canvases of their own that need the `annotationCanvasMap` passed to both `page.render()` and the layer. PDF JavaScript stays off (`enableScripting: false`) on purpose.
- **Fail loudly, not silently.** A renderer that can't render must throw a `RenderError` with a `code`; a problem it worked around goes through `warn()` (→ `onWarning`).

---

## Step 1 — Fork and clone the repository

You can't push directly to this repository, so you work on your own copy (a *fork*).

1. Go to <https://github.com/akbhuker/omni-doc-viewer> and click **Fork** (top right). Keep the default settings and click **Create fork**. You now have `https://github.com/<your-username>/omni-doc-viewer`.
2. Clone **your fork** to your computer and add the original repository as `upstream` so you can pull in new changes later:

   ```bash
   git clone https://github.com/<your-username>/omni-doc-viewer.git
   cd omni-doc-viewer
   git remote add upstream https://github.com/akbhuker/omni-doc-viewer.git
   git remote -v   # origin = your fork, upstream = the main project
   ```

   If you use the GitHub CLI, `gh repo fork akbhuker/omni-doc-viewer --clone` does all of this in one go.

---

## Step 2 — Set up your machine

Requirements:

- **Node.js 20 or newer** (22 recommended — that's what CI uses). Check with `node -v`.
- **pnpm 10**. The easiest way is Corepack, which ships with Node:

  ```bash
  corepack enable
  corepack prepare pnpm@latest --activate
  pnpm -v
  ```

Install dependencies and confirm the baseline is green before you change anything:

```bash
pnpm install     # installs dependencies AND the git hooks (commitlint, lint)
pnpm verify      # lint + typecheck + unit/dom tests — should pass
```

Optional, for the real-browser tests (recommended if you touch a renderer):

```bash
pnpm exec playwright install chromium firefox webkit   # one-time, a few hundred MB
pnpm samples                                           # generate the sample documents the tests render
pnpm test:browser                                      # runs on Chromium, Firefox and WebKit
```

The browser tests run in **three engines** (Chromium = Chrome/Edge, Firefox, and
WebKit = Safari's engine) because the same code can behave differently in each.
Each engine runs the whole suite, so `pnpm test:browser` takes a few minutes.
While you are iterating you can run just one:

```bash
pnpm test:browser:chromium    # or :firefox / :webkit
```

If you only want one engine locally, install only that one
(`pnpm exec playwright install firefox`) and use its script. CI always runs all three.

Each browser command actually runs **two** vitest projects, one after the other: `browser`
(most test files, run in parallel) and `browser-perf` (the timing-sensitive files, run alone).
See [Timing tests run alone](#timing-tests-run-alone) below for why.

---

## Step 3 — Create a branch

Never work on `main`. Create a short-lived branch per change, named after the
kind of change (same prefixes as commit types):

```bash
git checkout main
git pull upstream main          # make sure you start from the latest code
git checkout -b fix/pptx-zero-slides     # or feat/…, docs/…, refactor/…, chore/…
```

---

## Step 4 — Make your change

### Where things live

| I want to… | Look at |
|---|---|
| change how a format is drawn | `src/core/renderers/<format>.ts` |
| change how a file's format is detected | `src/core/detect.ts` (+ `test/unit/detect.test.ts`) |
| change how URLs/Files are loaded | `src/core/source.ts` |
| add an option to `renderDocument()` / `<DocViewer>` | `src/core/types.ts` (types) → renderer → `src/react/DocViewer.tsx` (prop) → README |
| change the toolbar | `src/react/Toolbar.tsx`, styles in `src/react/styles.ts` (the Vue / Svelte / element wrappers have no toolbar) |
| change keyboard shortcuts, focus or screen-reader announcements | shortcuts in `onKeyDown` of `src/react/DocViewer.tsx` (and of `src/core/viewer/mount.ts` for the Vue / Svelte / element wrappers) and `handleKeyDown` in `src/core/viewer/controller.ts`, with what counts as typing in `src/core/viewer/keys.ts`; toolbar arrow keys in `src/react/Toolbar.tsx`; spoken messages in `src/react/useAnnouncements.ts` and `src/react/labels.ts`; thumbnail list `src/core/viewer/thumbnails.ts`; outline tree `src/core/viewer/outline.ts` |
| add an option to the Vue / Svelte / element wrappers | `MountOptions` in `src/core/viewer/mount.ts` → the props in `src/vue/DocViewer.ts`, `VALUE_PROPS` (and `ATTRIBUTES` for an attribute) in `src/element/index.ts` → README ("Vue", "Svelte", "Web component") |
| add a viewer event | `src/core/viewer/events.ts` (name, detail type, dispatcher), the `emits` in `src/vue/DocViewer.ts`, the README event lists |
| change download/print | `src/core/viewer/download.ts`, `src/core/viewer/print.ts` |
| change fillable PDF forms | which values a field has and how `setFormValues()` writes them: `src/core/renderers/pdf/forms.ts` (pure, tested in `test/unit/pdf-forms.test.ts`); reading the fields, `onFormChange` and saving: `src/core/renderers/pdf/form-session.ts`; how the page draws them: the annotation layer in `src/core/renderers/pdf/index.ts` and the input styles in `css.ts`; which bytes download/print use: `src/core/viewer/controller.ts` |
| change highlights and comments | `src/core/annotate/` (see below); the PDF renderer only asks it for a layer per page (`src/core/renderers/pdf/index.ts`, search for `annot`) |
| change the outline (table of contents) sidebar | the tree in `src/core/viewer/outline.ts`; what each format lists in `src/core/renderers/pdf/outline.ts`, `docx-outline.ts`, `pptx/titles.ts` and (Markdown) `markdown.ts`; shared helper `src/core/outline.ts` |

### How annotations work (highlights and comments)

Everything lives in `src/core/annotate/`, and it knows nothing about pdf.js, so another format can reuse it later. Read the files in this order:

1. `types.ts` and `model.ts`: the `Annotation` shape, `parseAnnotation()` (validation: **everything that comes from a host application is untrusted**, so check types, finite numbers and lengths) and the coordinate functions. Annotations are stored in *PDF points on the unrotated page*, so they do not change with zoom or rotation; `rectToDisplay()` / `rectFromDisplay()` turn them into what is on screen for each of the four rotations.
2. `store.ts`: the list in memory (add, update, remove, `set`), which validates and emits events.
3. `layer.ts`: draws one page's annotations into a `div.odv-annot-layer` using **percentages** of the page box, so the browser keeps them in place while you zoom. Only `textContent`, attributes and CSSOM styles are used, never `innerHTML`: comment text must not be able to inject markup.
4. `ui.ts`: the little menu over selected text and the comment dialog. They are appended to `document.body` and positioned with `position: fixed`, because a page is a `contain: paint` box that would clip them.
5. `manager.ts`: connects all of it to the page elements (selection to annotations, clicks, keyboard, focus, the `onChange` callback). The PDF renderer creates one manager and calls `createLayer(page)` each time it (re)renders a page, which is how annotations survive virtualization.

The renderer's part is deliberately small (search `annot` in `src/core/renderers/pdf/index.ts`). It makes a layer with `createLayer(page)` and tells the manager with `commitLayer(page, layer)` once that render is the one on screen (a render that is dropped half way never gets updates). The page's turn (view rotation) reaches the manager and the print painter through one function, `annotationTurn`, so there is one place to change if pages are ever drawn with another base rotation. Printing paints the highlights into the page images with `canvas.ts` (see `printPdfPages` in `src/core/viewer/print.ts`).

To try a change by hand, run `pnpm dev:demo` and open a PDF with `annotate={{ enabled: true }}`. Tests: `test/unit/annotate-*.test.ts` (validation, coordinates), `test/dom/annotate-manager.test.ts` and `test/dom/controller.annotations.test.ts` (events, API, dialogs), and `test/browser/annotate.test.ts` (real pdf.js: the rectangles line up with the text at 100% and 200% zoom and rotated, they survive scrolling away and back, print).

### Write a test first

We practise test-driven development: **write a failing test that shows the bug
or the missing behaviour, watch it fail, then make it pass.** A test that was
never red proves nothing.

Pick the right test project:

| Project | Environment | Use it for | Location |
|---|---|---|---|
| `unit` | Node | pure functions: detection, parsers, string/byte helpers | `test/unit/*.test.ts` |
| `dom` | happy-dom | renderers that only need a DOM, React components, download/print | `test/dom/*.test.{ts,tsx}` |
| `browser` | headless Chromium, Firefox and WebKit | anything that needs a real engine: pdf.js, docx-preview, SheetJS, pptx-preview, canvas; also real layout, `content-visibility`, DOMPurify and timing (code/text views, Markdown fences) | `test/browser/*.test.ts` (except the files listed in `PERF_FILES`) |
| `browser-perf` | the same three engines, one file at a time | browser tests whose assertions are about **time**: frame gaps, milliseconds per scroll, lazy vs. full layout | the files listed in `PERF_FILES` in `vitest.config.ts` |

Tips:

- Mock as little as possible. The React tests use `test/helpers/fake-render.ts`
  (a stand-in for `renderDocument`) so they can test navigation without an engine.
- For bugs caused by a specific file, don't commit someone's real document.
  Build a **minimal fixture** in `scripts/lib/samples.mjs` / `scripts/make-fixtures.mjs`
  (we generate PDFs, DOCX, XLSX and PPTX programmatically) or mutate an
  existing sample in the test with JSZip to reproduce the broken structure.
- Range loading (a PDF fetched in pieces) is about **HTTP headers**, which the browser tests
  cannot set per test, so `test/helpers/range-server.ts` is a small file server that Vitest's
  own Vite server runs (see `plugins` in `vitest.config.ts`). It serves `test/fixtures/generated/`
  as `/__range/<mode>/<file>`, where the mode is how the server behaves (`ranged`, `no-range`,
  `wrong-range`, `later-500`, ... the list is at the top of the file), and also on a second port, so
  CORS can be tested for real. It logs every request, and `test/helpers/range-client.ts` reads the log
  back, so a test can say "page 1 showed after fewer than 15 % of the bytes". The 94 MB `range-big.pdf`
  it uses is generated by `pnpm fixtures` (`makeBigPdf()`; a few seconds, git-ignored).
  `test/browser/pdf.range.test.ts` is the example; `test/dom/pdf-range.test.ts` tests the renderer
  against a fake pdf.js and a fake `fetch` (no browser needed).
- Performance tests need big files: `makeLargeDocx()` (300 pages with pictures) and
  `makeLargePptx()` (200 slides with pictures and charts) in `scripts/lib/samples.mjs`
  are written to `test/fixtures/generated/` by `pnpm fixtures` (about 5 MB and 30 MB,
  git-ignored, ~15 s). Don't assert absolute milliseconds (machines differ): measure the
  same file with the optimisation switched off in the same test and compare, as
  `test/browser/office.perf.test.ts` does.
- Anything that must be visible *on screen* (the watermark, say) is best checked with a
  screenshot, not only with computed styles: `page.screenshot({ element, save: false })` from
  `vitest/browser` gives you the real pixels. Draw with a colour nothing else uses (the
  watermark tests use pure blue), draw the result into a canvas and count those pixels.
  `test/browser/watermark.tamper.test.ts` shows it, together with how to throw hostile CSS
  at a rendered document. Never screenshot a hidden element (the call waits for it to show up).
- If a renderer puts anything from the file into the page that can position itself (a `style`
  attribute, a generated stylesheet, a library that writes `position: absolute`), call
  `confine()` from `src/core/contain.ts` on the element **you** create around it, and add a case
  to `test/browser/containment.test.ts`: it puts buttons around the viewer and checks, with
  `document.elementFromPoint` and a screenshot, that a `position: fixed` box with a huge
  `z-index` in the document cannot cover them.
- Name tests after the behaviour: `it('hides sheets flagged hidden in the workbook')`,
  not `it('works')`.

### Accessibility checks

Anything a user can see or press must also work with a keyboard and a screen reader. When you add or change UI:

- **Name it.** Every button, input and region needs an accessible name (`aria-label` or visible text). A new string
  goes through `src/core/messages.ts` (text a renderer puts on the page) or `src/react/labels.ts` (text in the toolbar,
  find bar, announcements), never as a hard-coded English literal, so it can be translated. Add it to the README tables.
- **Make it reachable.** Use a real `<button>`; if it is a custom widget, give it a role, a roving tab index and arrow
  keys (copy the toolbar in `src/react/Toolbar.tsx` or the thumbnail list in `src/core/viewer/thumbnails.ts`).
- **Keep shortcuts scoped.** A shortcut may only fire while focus is inside the viewer, never on `document`, and never
  while the user types in a field. Add it next to the others in `DocViewer.tsx` / `controller.ts`, and make sure
  `keyboardShortcuts={false}` still turns it off.
- **Colour from the accent.** Accent used as text, as a fill under white text, or as a focus ring comes from `ACCENT_TEXT`, `ACCENT_STRONG` and `FOCUS_RING` in `src/core/accent.ts` (they follow the integrator's `--odv-accent` and still reach AA contrast); don't hard-code a blue.
- **Show focus** with the `--odv-focus` token and `:focus-visible`, use theme colours that pass WCAG AA (text 4.5:1,
  controls 3:1), and don't depend on `box-shadow` alone (it disappears in Windows high-contrast mode: add a
  `@media (forced-colors: active)` rule).
- **Test it.** `test/browser/a11y.axe.test.ts` runs [axe-core](https://github.com/dequelabs/axe-core) on the viewer for
  every format (add yours to its `CASES`; the test fails on any violation). `test/browser/a11y.keyboard.test.ts` presses
  real keys in a real engine, and `test/dom/a11y.viewer.test.tsx` / `a11y.core.test.ts` cover the same fast, without a
  browser. Try it yourself too: unplug the mouse, use <kbd>Tab</kbd> and the arrow keys, and turn on VoiceOver (macOS,
  <kbd>⌘</kbd>+<kbd>F5</kbd>) or NVDA (Windows).

```bash
pnpm exec vitest run --project browser --browser.name=chromium test/browser/a11y.axe.test.ts
```

### Running the tests

```bash
pnpm test                                  # unit + dom (fast, no browser needed)
pnpm test:watch                            # same, re-runs on save
pnpm exec vitest run --project dom test/dom/docx.test.ts   # one file
pnpm test:browser                          # real engines in Chromium, Firefox and WebKit (see Step 2)
pnpm test:browser:firefox                  # the same suite in one engine (or :chromium / :webkit)
pnpm test:browser:perf                     # only the timing files, in all engines
pnpm exec vitest run --project browser -t "pptx"           # filter by test name
pnpm exec vitest run --project browser --browser.name=webkit test/browser/zoom.test.ts   # one file, one engine
pnpm exec vitest run --project browser-perf --browser.name=webkit                        # the timing files in one engine
```

When you run one file by path, use `--project browser-perf` if the file is listed in
`PERF_FILES`, and `--project browser` otherwise (the wrong project reports "No test files found").

#### Timing tests run alone

Vitest's browser mode opens every test file as an iframe inside **one** browser page, and
runs several at once to be fast. Those iframes share a single main thread. That is fine for
ordinary tests, but a test that measures time ("the page never freezes for more than 400 ms",
"scrolling costs less than 150 ms per frame") can fail at random when a heavy neighbour
(a 100 000-row spreadsheet, a 300-page document) happens to be busy at the same moment. It
shows up mostly in WebKit, which is the slowest of the three engines on this kind of work.

So the files that measure time live in a second project, `browser-perf`. It uses the same
engines and settings as `browser`, but with `fileParallelism: false`, so only one file runs
at a time. The package scripts run `browser` first and `browser-perf` after it, never together,
and CI does the same in two steps of each `browser (<engine>)` job. The limits in those tests
are unchanged; only the noise is removed.

When you add a test that asserts on elapsed time, add its file to the `PERF_FILES` list at the
top of `vitest.config.ts` (a file can only be in one project: the `browser` project excludes
that list). Tests that only use generous guards ("under 10 s, catches a hang") or compare two
measurements taken in the same run do not need it.

#### Writing timing tests that survive a busy machine

A test that passes on your idle laptop and fails on a busy one (a CI runner, or your own machine
while a build runs) is measuring the machine, not the library. Three habits keep timing tests honest:

- **Compare with a control from the same test, not with a fixed number of milliseconds.** Time the
  same work on less data (or the unoptimised path) first, then assert on the ratio. A busy machine
  slows both numbers, so the ratio holds. Examples: `test/browser/code.test.ts` (`limit()`: the cap
  is the larger of a generous floor and a multiple of the control), `test/browser/text.test.ts` (the
  chunked view against one big `<pre>`), `test/browser/xlsx-worker.test.ts` (the worker against
  reading the file on the page). Keep a fixed number only as a generous safety net for a quiet machine.
- **Wait for a condition, never for a fixed sleep.** `await sleep(600)` "until the re-raster is done"
  works until the machine is slow enough that it is not done yet. Poll for the thing you need (a new
  canvas width, a fresh text layer) with the file's `until(...)` helper. Its timeout is a safety net
  and costs nothing when the condition comes true quickly.
- **Keep per-test state local.** A test that times out keeps running in the background and then
  touches the shared `viewer` / `result` / `stage` variables of the *next* test, which then fails
  with a confusing error (a 1600 px misalignment, "BodyStreamBuffer was aborted"). The browser
  projects use a generous `testTimeout` (see `vitest.config.ts`) so this does not start, and helpers
  that run inside a test should use their own local variables.

To check a test on a busy machine, keep the CPU cores busy while it runs:

```bash
# half of this machine's cores busy (use your core count / 2), running one file in one engine
node scripts/cpu-load.mjs 6 -- pnpm exec vitest run --project browser --browser.name=webkit test/browser/code.test.ts
```

`scripts/cpu-load.mjs <threads> -- <command>` starts that many busy loops, runs the command, stops
the loops and returns the command's exit code. A test that fails under load but passes quietly
needs one of the habits above. Do not leave the load running while you do other work.

#### When a browser test fails in only one engine

That usually means a real difference between browsers, which is exactly what the
three-engine run is for. First work out which kind it is:

- **The library is wrong** for that browser (a feature the engine lacks or does
  differently). Fix `src/`, with a test that fails before the fix.
- **The test assumed one browser** (an exact pixel size, a Chrome-only API, a
  timing). Make the test robust. If a feature truly doesn't exist in an engine, use
  `it.skipIf(<condition>)` **with a comment saying why**, and list the gap in the
  README's *Browser support* section. Never skip a test without a stated reason.
- **Chrome-only test tools:** Playwright's raw DevTools session (`cdp()`) works only
  in Chromium. Use a command registered in `vitest.config.ts` under `browser.commands` (for
  example `commands.emulateMedia('print')`), which works in all three.

### Trying it in the demo

```bash
pnpm dev:demo      # http://localhost:5173 — Vite playground, uses the library source directly
```

Drop a real file onto the page. If you changed a renderer, also toggle
**DevTools → Network → Offline** and reload: the document must still render
(that's the whole point of this library).

---

## Step 5 — Fixing a reported issue, end to end

A worked example, using the kind of report we actually get: *"I upload a PPTX
and it shows 0 slides, no error in the console."*

1. **Reproduce it.** Ask the reporter for the file if they can share it (or the
   output of `inspectPptx()` / the `onWarning` messages — see the bug template).
   Open it in the demo. Confirm you see the same thing.
2. **Find the cause.** Add `console.log`s or step through with DevTools. Here the
   engine (`pptx-preview`) silently returns zero slides when
   `[Content_Types].xml` references a part that isn't in the zip.
3. **Write the failing test.** In `test/browser/`, build a fixture that has the
   same defect (e.g. take `sample.pptx`, add a phantom `<Override>` with JSZip)
   and assert that `renderDocument()` either renders the slides or throws a
   `RenderError` with a clear `code` — never a silent `pageCount: 0`.
   Run it. It must fail.
4. **Fix it** in `src/core/renderers/pptx/`. Run the test until it passes, then
   run the whole suite (`pnpm test && pnpm test:browser`).
5. **Document it.** If users can now do something new, or an error/warning code
   was added, update the README (see Step 6).
6. **Commit** with a message that references the issue, e.g.
   `fix(pptx): repair Content_Types overrides so decks no longer render 0 slides (#7)`.
7. **Open the PR** with `Closes #7` in the description so the issue closes on merge.

---

## Step 6 — Update the documentation

Documentation is part of the change, not an afterthought. Depending on what you
touched, update:

| You changed… | Update |
|---|---|
| a prop / option / callback | README → *Props* table, *Core API* table, *Configuration* section |
| an error or warning code | README → *Error handling* / *Warnings & diagnostics* |
| format support (new extension, new limitation) | README → *Supported formats* / *Out of scope* |
| how something is built/tested/released | this file (`CONTRIBUTING.md`) |
| a dependency's license | `NOTICE` |

Do **not** edit `CHANGELOG.md` or the `version` in `package.json` — both are
generated from commit messages by release-please (see [Releases](#releases-maintainers)).

---

## Step 7 — Verify everything

Before you commit:

```bash
pnpm verify          # lint + typecheck + unit/dom tests
pnpm test:browser    # if you touched a renderer, the worker setup, or fetching
pnpm build           # make sure the library still builds (dist/)
```

**Working on the Vue, Svelte or web-component wrappers?** They have no toolbar and no
framework-specific logic of their own: they pass options to `mountViewer()` and turn its callbacks into
the framework's events. The tests mirror that:

- `test/dom/mount.test.ts`: the shared shell (states, password form, reload rules).
- `test/dom/vue.DocViewer.test.ts` (uses `@vue/test-utils`), `test/dom/svelte.action.test.ts` and
  `test/dom/element.test.ts`: props/attributes to options, a changed source reloads, events, cleanup.
  They replace `renderDocument` with a fake (`test/helpers/fake-render.ts`), so they are fast and need no browser.
- `test/browser/element.test.ts`: `<omni-doc-viewer src=...>` renders a real PDF and Word file.
- `test/unit/framework-entries.test.ts`: importing the entries on a server is harmless, and (after
  `pnpm build`) every entry in `dist/` has its types, shares one copy of the core and does not pull in React.

Adding a new entry point? Put it in `tsup.config.ts` and in `package.json` `"exports"` with nested
conditions (`import` gets the `.d.ts`, `require` gets the `.d.cts`), add it to `"typesVersions"` (for
older `moduleResolution: node`), and list it in `test/unit/framework-entries.test.ts`.

```bash
pnpm exec vitest run --project dom test/dom/element.test.ts
pnpm exec vitest run --project browser --browser.name=chromium test/browser/element.test.ts
```

Spreadsheets run in a Web Worker (`src/core/renderers/xlsx/xlsx.worker.ts`) and so do TIFFs
(`src/core/renderers/tiff/tiff.worker.ts`), so `pnpm test` also runs the spreadsheet and TIFF dom
tests a second time with a stand-in `Worker` (the `dom-worker` project in `vitest.config.ts`,
which proves the page and the engine talk correctly over messages). If you changed that area,
also build and run the browser tests that load the built `dist/` the way a bundler would:

```bash
pnpm build
pnpm exec vitest run --project browser test/browser/xlsx-worker.dist.test.ts   # skipped when dist/ is missing
pnpm exec vitest run --project browser test/browser/tiff-worker.dist.test.ts
pnpm exec vitest run test/unit/tiff-worker-bundle.test.ts                      # what the built TIFF worker may and may not contain
```

The TIFF worker is built differently from the spreadsheet one on purpose: it has utif2 *inside*
`dist/tiff.worker.js` (no `import` left), because utif2 is a CommonJS package and Vite's dev
server hands a worker to the browser as it is. `test/unit/tiff-worker-bundle.test.ts` guards that.
When you touch the TIFF renderer, remember three rules: the page never imports utif2 for the
worker path (everything that decodes lives in `host.ts` and `scan.ts`, which must not touch the
DOM); every safety limit stays in `scan.ts`, so it holds in the worker and on the page alike; and
a worker that cannot start must fall back to decoding on the page with a `tiff/worker-fallback`
warning (`test/unit/tiff-engine.test.ts` and `test/dom/tiff-worker.test.ts` cover this).

Timing tests (`test/browser/*.perf.test.ts`, `xlsx-worker.test.ts`) are listed in `PERF_FILES` in
`vitest.config.ts` and run alone, one engine at a time, because they measure how long the page is
blocked: `pnpm exec vitest run --project browser-perf --browser.name=chromium test/browser/tiff-worker.perf.test.ts`.
They compare the worker with a control (the same file decoded on the page, in the same test) and
assert only ratios, never fixed milliseconds, so a slow machine cannot make them fail by itself.
The big TIFF they use (`test/fixtures/generated/big.tiff`, 6000 x 6000 pixels) comes from
`makeBigTiff` in `scripts/lib/samples.mjs`: run `pnpm fixtures` once to create it.

That test runs inside this repo, where Vite does not pre-bundle the library, so it cannot see how a
consumer's app behaves. If you touched how the worker is built or found (`tsup.config.ts`,
`engine.ts`, `xlsx.worker.ts`), also try it the way a user would: `pnpm pack`, install the `.tgz`
into a throw-away Vite app (outside this repo), open an `.xlsx` (and a `.tiff`) with `createViewer` and watch for the
`xlsx/worker-fallback` (`tiff/worker-fallback`) warning, in `vite` (dev) and in `vite build` + `vite preview`. Do it on Vite 8
and on an older one (for example 7): they behave differently (see README → *The spreadsheet worker* and *The TIFF worker*).

CI runs exactly these on every pull request (on Node 22 and 24), plus a
production-dependency security audit (`pnpm audit --prod --audit-level=high`).

---

## Step 8 — Commit with a Conventional Commit message

Commit messages are **machine-read**: they decide the next version number and
write the changelog. Every commit must follow
[Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<optional scope>): <short description in the imperative>

<optional body: what and why, not how>

<optional footer, e.g. "Closes #123" or "BREAKING CHANGE: …">
```

| Type | Use for | Version bump |
|---|---|---|
| `fix` | bug fixes | patch (0.2.0 → 0.2.1) |
| `feat` | new user-facing features | patch while we're pre-1.0 (0.2.0 → 0.2.1), minor after that |
| `perf` | performance improvements | patch |
| `docs`, `test`, `refactor`, `chore`, `build`, `ci`, `style`, `revert` | everything else | none |
| any type with `!` or a `BREAKING CHANGE:` footer | incompatible changes | minor while we're pre-1.0 (0.2.0 → 0.3.0), major after that |

Scopes we use: `pdf`, `docx`, `xlsx`, `pptx`, `csv`, `markdown`, `image`, `text`,
`core`, `react`, `demo`, `deps`.

Examples:

```
fix(pdf): fall back to a CDN worker when the bundled worker URL 404s
feat(react): expose docx rendering options as a prop
perf(csv): virtualize rows so 100k-line files stay responsive
docs: explain how to pass auth headers for signed URLs
chore(deps): bump dompurify to 3.5.1
```

A `commit-msg` git hook (installed by `pnpm install`) rejects messages that
don't match, and CI checks them again. If the hook rejects your message, just
`git commit --amend` and fix it.

**Do not** add generated "co-authored-by" trailers or tool signatures to commits.

---

## Step 9 — Push and open a pull request

```bash
git push -u origin fix/pptx-zero-slides
```

Then open a pull request from your branch to `akbhuker/omni-doc-viewer:main` —
GitHub shows a **Compare & pull request** button right after you push, or run
`gh pr create --fill`.

- Give the PR a Conventional Commit title too, so it reads well in the list of PRs.
- Fill in the template: what and why, `Closes #<issue>`, the checklist.
- Keep one logical change per PR. Two unrelated fixes = two PRs.
- Include screenshots/GIFs for anything visual.

---

## After you open the PR

1. **CI runs** (lint, typecheck, build, tests on two Node versions, browser
   tests, commit-message lint, security audit). Click *Details* on a red check
   to see why; push a fix commit — no need to open a new PR.
2. **A maintainer reviews.** Expect questions and suggestions; that's normal.
   Reply to each comment, push follow-up commits, and click *Resolve* when done.
3. **Tidy your commits before merge.** PRs are merged with **Rebase and merge**:
   every commit in your PR lands on `main` exactly as it is, and each one becomes a
   line in the changelog. So each commit should be one meaningful change with a
   good Conventional Commit message. Fold review fixes into the commit they fix
   instead of adding "fix typo" commits:

   ```bash
   git commit --fixup <sha-of-the-commit-to-fix>   # for each follow-up change
   git rebase -i --autosquash main                  # folds the fixups in (save and close the editor)
   git push --force-with-lease                      # update the PR
   ```

   If you're unsure, push the follow-up commits normally and say so: a maintainer
   can tidy them before merging.
4. **Merge.** A maintainer rebases your commits onto `main`.
5. Your change ships in the next release (see [Releases](#releases-maintainers)).

---

## Keeping your fork up to date

If `main` moved while you were working:

```bash
git fetch upstream
git rebase upstream/main        # replay your commits on top of the latest main
git push --force-with-lease     # update your PR branch
```

To sync your fork's `main` itself:

```bash
git checkout main
git pull upstream main
git push origin main
```

---

## Reporting bugs and requesting features

Good bug reports make fixes fast. Please include:

- the **version** (`npm ls omni-doc-viewer`), the **format**, and whether you use
  `omni-doc-viewer` (core) or `omni-doc-viewer/react`;
- your **bundler/framework** (Vite, Next.js App Router, webpack, CRA…) — many
  PDF issues are worker/bundler related;
- the **browser** and OS;
- the **file**, or a minimal one with the same structure. If you can't share
  it, include what `onWarning` reported and, for PPTX, the output of
  `inspectPptx()` (see README → Troubleshooting);
- the **console output** (errors *and* warnings).

For features, describe the problem you're trying to solve, not just the
solution — there may be a simpler way that fits the library.

---

## Adding a new format or renderer

1. Add the type to `DocType` in `src/core/types.ts` and its extensions/MIME
   types in `src/core/detect.ts` and `src/core/mime.ts` (with unit tests).
2. Create `src/core/renderers/<format>.ts` exporting `render: Renderer`. Lazy-load
   any engine (`await import('engine')`). Return `{ type, meta, pages?, destroy }`.
   Report recoverable problems with `warn({ code, message })`; throw
   `RenderError` for real failures.
3. Register it in `RENDERER_LOADERS` (`src/core/render.ts`).
4. Add a sample to `scripts/lib/samples.mjs`, a browser smoke test in
   `test/browser/render.smoke.test.ts`, and any dom/unit tests.
5. Document it: README *Supported formats* table, *Bundle size* section, and
   `NOTICE` if the engine has its own license.
6. Engines must be permissively licensed (MIT/Apache/ISC/BSD) and work fully
   client-side.

---

## Dependency policy

- Prefer **no new runtime dependency**. If one is needed, discuss it in the
  issue first: size, license, maintenance, and whether it can be lazy-loaded.
- Runtime dependencies must be free of High/Critical advisories — CI enforces
  `pnpm audit --prod --audit-level=high`.
- Pin engines whose worker/API versions must match (pdf.js) exactly; use caret
  ranges elsewhere.
- Bumps that fix advisories use `fix(deps): …` so a release is published;
  routine bumps use `chore(deps): …`.

---

## Releases (maintainers)

Releases are automated with
[release-please](https://github.com/googleapis/release-please). Nobody bumps the
version or edits `CHANGELOG.md` by hand.

1. Conventional commits land on `main` through pull requests merged with
   **Rebase and merge** (the only merge method enabled), so each commit appears
   once in the changelog. Merge commits and squash merges are disabled: GitHub
   puts the PR title into those, and release-please would count the change twice.
2. release-please opens/updates a **"chore(main): release x.y.z"** PR that bumps
   the version and writes the changelog from those commits.
3. Merging that PR creates a git tag + GitHub Release, which triggers the
   *Release* workflow to `npm publish` the new version (with provenance) and the
   *Deploy demo* workflow to publish the playground to GitHub Pages.

Publishing uses npm **trusted publishing**: npm trusts this repository's
`release.yml` workflow through GitHub's OIDC identity, so there is no npm token
to store or renew. One-time setup on npmjs.com: package **omni-doc-viewer** →
*Settings* → *Trusted publishing* → GitHub Actions, repository
`akbhuker/omni-doc-viewer`, workflow `release.yml`. If a publish fails with
`404 Not Found - PUT`, check that this link still exists. `GITHUB_TOKEN` is provided by Actions.

---

## Troubleshooting your setup

| Problem | Fix |
|---|---|
| `ERR_PNPM_ADDING_TO_ROOT` when running `pnpm add` | This is a workspace (library + demo). Add `-w` for root deps: `pnpm add -w -D <pkg>`; for the demo: `pnpm --filter omni-doc-viewer-demo add <pkg>`. |
| `pnpm test:browser` fails with "browser not found" or "Executable doesn't exist" | Run `pnpm exec playwright install chromium firefox webkit` once (and again after Playwright is upgraded). To use just one engine, install it and run `pnpm test:browser:<engine>`. |
| Browser tests can't find `sample.pdf` etc. | Run `pnpm samples` to generate them. |
| Commit rejected by the `commit-msg` hook | Your message isn't a Conventional Commit. `git commit --amend` and use `type(scope): description`. |
| Hooks don't run at all | They're installed by `pnpm install` (via Husky). Re-run it, and make sure you're inside a git checkout. |
| `pnpm verify` passes locally but CI fails on lint | CI uses the same command; check you're on Node ≥ 20 and ran `pnpm install` after pulling (the lint config may have changed). |
| pdf.js "worker" errors in the demo | Vite resolves the worker automatically; if you changed how it's resolved, see README → *The pdf.js worker*. |
| `xlsx/worker-fallback` warning in the demo or your app | The spreadsheet worker did not start; the warning's `details.reason` says why. See README → *The spreadsheet worker*. |
| `tiff/worker-fallback` warning in the demo or your app | The TIFF worker did not start; the warning's `details.reason` says why. See README → *The TIFF worker*. |
| Windows: line-ending noise in diffs | `git config core.autocrlf input`. |

---

## Scope reminder

This package renders documents **client-side only**. Things that need a server
(faithful legacy `.doc`/`.ppt` conversion, pixel-perfect PPTX with
animations/charts) are intentionally out of scope — see the README's scope
table before proposing them. Framework-specific wrappers beyond React are
welcome as separate packages built on the core API.

---

## License

By contributing, you agree your contributions are licensed under the project's
[MIT license](./LICENSE).
