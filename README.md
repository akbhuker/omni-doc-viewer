# omni-doc-viewer

[![npm version](https://img.shields.io/npm/v/omni-doc-viewer.svg)](https://www.npmjs.com/package/omni-doc-viewer)
[![unpacked size](https://img.shields.io/npm/unpacked-size/omni-doc-viewer)](https://www.npmjs.com/package/omni-doc-viewer)
[![types included](https://img.shields.io/npm/types/omni-doc-viewer.svg)](https://www.npmjs.com/package/omni-doc-viewer)
[![license: MIT](https://img.shields.io/npm/l/omni-doc-viewer.svg)](./LICENSE)

> **One `<DocViewer>` for PDF, Word, Excel, PowerPoint, images, Markdown, CSV & text — 100% in the browser.**
> No server. No Microsoft Office iframe. No public-URL requirement. No API keys.

**[▶ Live demo](https://akbhuker.github.io/omni-doc-viewer/)** — drop in a file or try a sample. Works offline.

```tsx
import { DocViewer } from 'omni-doc-viewer/react'

<DocViewer source={file} pagination />
```

---

## Table of contents

- [Why omni-doc-viewer](#why-omni-doc-viewer)
- [Features](#features)
- [Supported formats](#supported-formats)
- [Installation](#installation)
- [Quick start](#quick-start)
  - [React](#react)
  - [Vue, Svelte and the web component](#vue-svelte-and-the-web-component)
  - [Without a framework](#without-a-framework)
- [Loading a document](#loading-a-document)
  - [Big PDFs from a URL (range loading)](#big-pdfs-from-a-url-range-loading)
- [React component (DocViewer)](#react-component-docviewer)
  - [Props](#props)
  - [Page navigation (pagination)](#page-navigation-pagination)
  - [Custom loading & error UI](#custom-loading--error-ui)
  - [Lifecycle callbacks](#lifecycle-callbacks)
  - [Imperative API (`ref`)](#imperative-api-ref)
  - [Search in document](#search-in-document)
  - [Text extraction & selection](#text-extraction--selection)
  - [Watermark](#watermark)
  - [PDF forms](#pdf-forms)
  - [Annotations (highlights and comments)](#annotations-highlights-and-comments)
  - [Theming, dark mode & CSP](#theming-dark-mode--csp)
  - [Customizing the toolbar & translations](#customizing-the-toolbar--translations)
- [Vue](#vue)
- [Svelte](#svelte)
- [Web component (any framework / plain HTML)](#web-component-any-framework--plain-html)
  - [What the Vue, Svelte and element wrappers do not include](#what-the-vue-svelte-and-element-wrappers-do-not-include)
- [Core API (framework-agnostic)](#core-api-framework-agnostic)
  - [`renderDocument(options)`](#renderdocumentoptions)
  - [`createViewer(options)` — the viewer controller](#createvieweroptions--the-viewer-controller)
  - [`RenderResult`](#renderresult)
  - [Format detection](#format-detection)
  - [`normalizeSource(source)`](#normalizesourcesource)
- [Spreadsheets](#spreadsheets)
- [Configuration & per-format tuning](#configuration--per-format-tuning)
- [Cancellation & timeouts](#cancellation--timeouts)
- [Error handling](#error-handling)
- [The pdf.js worker (bundler setup)](#the-pdfjs-worker-bundler-setup)
- [The spreadsheet worker](#the-spreadsheet-worker)
- [The TIFF worker](#the-tiff-worker)
- [Framework integration](#framework-integration)
  - [Next.js / SSR](#nextjs--ssr)
- [Bundle size & lazy loading](#bundle-size--lazy-loading)
- [Security](#security)
- [Accessibility](#accessibility)
- [Browser support](#browser-support)
- [TypeScript](#typescript)
- [Comparison](#comparison)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [Contributing](#contributing)
- [License](#license)

---

## Why omni-doc-viewer

Most "free" document viewers force a bad trade-off. They either:

- **embed Microsoft / Google Office Online in an iframe** — which needs the internet *and* a publicly reachable file URL, so it's useless for private, local, offline, or auth-gated files; or
- are **paid commercial SDKs**; or
- are **a pile of separate single-format libraries** you have to find, wire together, and maintain yourself.

`omni-doc-viewer` wraps proven, permissively-licensed rendering engines behind **one API**, with **automatic format detection** and **per-format lazy loading**. It runs entirely in the browser — works offline, no backend, no keys, no uploads.

```
 source (URL │ File │ Blob │ ArrayBuffer │ Uint8Array)
        │
        ▼
   normalize ──▶ detect ──▶ lazy-load the one engine ──▶ render ──▶ RenderResult
   (→ bytes)    (type)      (only what you use)          (into DOM)  (+ destroy())
```

---

## Features

- **16 formats, one component** — PDF, Word (`.docx`), Excel and OpenDocument spreadsheets (`.xlsx`, `.xls`, `.ods` and more), PowerPoint (`.pptx`), images, multi-page TIFF and fax, EPUB books, RTF, Markdown, CSV/TSV, plain text, source code, JSON, HTML, video and audio — plus a registry for your own renderers.
- **100% client-side** — no server, no Office iframe, no public URL, no API keys. Works offline.
- **Automatic format detection** — by file extension *and* by magic bytes, so it works even with no filename.
- **Selectable, searchable PDFs** — a real text layer means copy/paste and screen readers work, and the built-in **find bar** searches every page (even ones not rendered yet) with highlights. Password-protected PDFs, CJK fonts and a self-healing worker setup are handled.
- **Big PDFs open fast from a URL** — a PDF behind a URL is read in pieces (HTTP `Range`): page 1 shows after the first few hundred kilobytes and the rest is fetched only as you scroll, search or open thumbnails, instead of waiting for the whole file. A server that can't do ranges just gets a normal download ([details](#big-pdfs-from-a-url-range-loading)).
- **Virtualized rendering** — large PDFs only rasterize the pages near the viewport (with a memory cap), so a 500-page file stays fast and memory-light. Page sizes are read lazily, so first paint doesn't wait for every page.
- **Large Word and PowerPoint files** — the Word and PowerPoint engines build every page up front, so the browser is told to skip layout and paint of pages and slides that are far from the viewport (`content-visibility`); search, `getText()`, thumbnails, the outline and printing still cover every page ([details](#large-word-and-powerpoint-files)).
- **Crisp zoom & rotation** — zooming re-rasterizes PDF pages at the new scale after a short debounce (instant CSS zoom first, then sharp pixels); rotation is native for PDFs.
- **Large tables stay smooth** — CSV files and spreadsheets are rendered as virtualized tables (only the visible rows exist in the DOM), with search over the whole data set, merged cells, column widths, number formats, and a configurable row cap.
- **Fillable PDF forms** — text, multiline, checkbox, radio, drop-down and list fields are real inputs; what the reader enters survives scrolling, zoom and rotation, is read and set from code, and is saved by Download and used by Print ([details](#pdf-forms)).
- **Clickable links** — URLs open in a new tab, internal links jump to the target page.
- **Opt-in page navigation** — a polished, responsive toolbar: prev/next, jump-to-page, zoom, fit-width, fit-page, fullscreen, download, print, and a paged ⇄ continuous toggle, with keyboard shortcuts for zoom, print and fullscreen.
- **Text extraction & selection events** — `getText()` returns the plain text of a page or the whole document (even PDF pages that were never rendered, spreadsheets as TSV), and `onSelectionChange` reports what the user selected with page-relative rectangles you can store as citations or annotations ([details](#text-extraction--selection)).
- **Watermarks** — a repeated, rotated text overlay on every page that scales with zoom, survives virtualization and rotation, and is included when printing ([details](#watermark)).
- **Highlights and comments (PDF)** — select text, pick *Highlight* or *Comment*, or drop a note anywhere on a page. The annotations are plain JSON you store yourself, survive zoom, rotation and virtualization, are included when printing, and are never executed as HTML ([details](#annotations-highlights-and-comments)).
- **Accessible** — a labelled viewer region, a keyboard-operable toolbar with roving focus, scoped keyboard shortcuts, screen-reader announcements (document loaded, page, search results), keyboard-driven thumbnails and outline, visible focus, high-contrast and reduced-motion support ([details](#accessibility)).
- **Find with options** — the find bar has match-case and whole-word toggles (also available from code).
- **Document outline** — a table-of-contents sidebar from PDF bookmarks (nested, with named destinations and links), Word and Markdown headings, EPUB tables of contents, and PowerPoint slide titles ([details](#outline-sidebar)).
- **Real images in PowerPoint** — EMF/WMF metafiles are rasterized to PNG, layout-inherited picture placeholders are positioned correctly (cases most viewers drop), and slide media is served as object URLs (no base64 inflation on the heap). Decks with broken `[Content_Types]`/relationship structures are repaired before rendering instead of silently showing 0 slides.
- **Safe Markdown and EPUB** — rendered HTML is sanitized with DOMPurify (no XSS from untrusted files). Inline styles in a Markdown file are kept (they are formatting) but confined to the document's own area, so a file cannot paint a fake dialog over your application. EPUB chapters are also stripped of the book's own CSS, never fetch anything from the network (images come from inside the book only) and get a namespaced DOM.
- **Syntax highlighting** — source code, JSON and Markdown code fences are coloured with [highlight.js](https://highlightjs.org/) (one small grammar per language, loaded on demand, themeable and dark-mode aware). Huge files switch it off automatically and stay instant.
- **Big code and log files stay smooth** — code, JSON and plain text are laid out in chunks that the browser skips until they scroll into view, so a 100 000-line file or a 10 MB log opens in a fraction of a second, with line numbers, copy, search and print intact.
- **Faxes and scans** — multi-page TIFFs get one page box per image up front and only the pages near the viewport are decoded, in a Web Worker so a big scan never freezes the page (and freed again when far away); fax pixels (204 × 98 dpi) are shown with the right aspect.
- **Per-format lazy loading** — a consumer who only shows PDFs never ships the Excel/PowerPoint/Markdown code.
- **Framework-agnostic core + wrappers for React, Vue, Svelte and plain HTML** — use the core anywhere, drop in React's `<DocViewer />` or Vue's `DocViewer`, add the `use:docViewer` Svelte action, or use the `<omni-doc-viewer>` custom element in any page or framework ([Vue](#vue), [Svelte](#svelte), [web component](#web-component-any-framework--plain-html)).
- **First-class TypeScript** — full types, no `@types` package needed.
- **SSR-safe** — inert on the server, renders on the client.

---

## Supported formats

| Format | Extensions | Engine | Renders to |
|---|---|---|---|
| **PDF** | `.pdf` | [pdfjs-dist](https://github.com/mozilla/pdf.js) | `<canvas>` per page **+ selectable text layer**, virtualized |
| **Word** | `.docx` | [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) | semantic, paginated HTML |
| **Excel / OpenDocument** | `.xlsx` `.xls` `.xlsm` `.xlsb` `.xltx` `.xltm` `.ods` `.fods` | [SheetJS CE 0.20](https://github.com/SheetJS/sheetjs) via [`@e965/xlsx`](https://www.npmjs.com/package/@e965/xlsx) | sheet tabs + virtualized table (column letters, merged cells, column widths, number formats, cell fill colours, bold / italic / underline / strike-through, font colours, alignment and wrap text (`.xlsx`, `.xlsm`, `.xltx`, `.xltm`), hyperlinks, frozen panes; hidden sheets, rows and columns hidden), cell selection and copy, search across every sheet — see [Spreadsheets](#spreadsheets). Only the cell data is read: **macros in `.xlsm`/`.xlsb`/`.xltm` are never executed**. |
| **PowerPoint** | `.pptx` | [pptx-preview](https://www.npmjs.com/package/pptx-preview) + [emf-converter](https://www.npmjs.com/package/emf-converter) | HTML/CSS slides (EMF/WMF rasterized) |
| **Image** | `.png` `.jpg` `.jpeg` `.gif` `.webp` `.svg` `.bmp` `.avif` `.ico` | native | `<img>` |
| **TIFF / fax** | `.tif` `.tiff` | [utif2](https://github.com/photopea/UTIF.js) | one `<canvas>` page per image (IFD), decoded lazily near the viewport in a [Web Worker](#the-tiff-worker) and freed when far; thumbnails; non-square fax pixels corrected; reduced-resolution thumbnails inside the file are skipped |
| **EPUB** | `.epub` | built-in + [JSZip](https://stuk.github.io/jszip/) + [DOMPurify](https://github.com/cure53/DOMPurify) | one page per linear spine item; sanitized HTML in one readable style (the book's CSS is ignored); images served from the zip as object URLs; searchable; the book's table of contents feeds the outline sidebar |
| **RTF** | `.rtf` | built-in parser | a readable page: text formatting, paragraphs, lists, simple tables, PNG/JPEG pictures, http/https/mailto links; searchable |
| **Markdown** | `.md` `.markdown` `.mdown` `.mkd` | [marked](https://github.com/markedjs/marked) + [DOMPurify](https://github.com/cure53/DOMPurify) (+ [highlight.js](https://highlightjs.org/) for code fences) | sanitized HTML, fenced code highlighted; inline styles kept but confined to the article |
| **CSV / TSV** | `.csv` `.tsv` | built-in (RFC 4180) | virtualized table (sticky header, only visible rows in the DOM), delimiter auto-detected (`,` `\t` `;` `\|`) |
| **Text** | `.txt` `.log`, or any text (UTF-8, UTF-16 or Windows-1252) | built-in | wrapped `<pre>` blocks, only the visible ones laid out (10 MB logs open instantly) |
| **Code** | `.js` `.ts` `.py` `.java` `.go` `.rs` `.css` `.xml` `.yaml` `.sql` `.sh` … | built-in + [highlight.js](https://highlightjs.org/) | monospace with line numbers and syntax highlighting (`data-language` is set too) |
| **JSON** | `.json` `.jsonl` `.geojson` | built-in + [highlight.js](https://highlightjs.org/) | pretty-printed with line numbers and highlighting |
| **HTML** | `.html` `.htm` | built-in + [DOMPurify](https://github.com/cure53/DOMPurify) | sanitized, in a fully sandboxed `<iframe>` |
| **Video** | `.mp4` `.webm` `.mov` `.m4v` `.ogv` | native | `<video controls>` |
| **Audio** | `.mp3` `.wav` `.ogg` `.m4a` `.aac` `.flac` | native | `<audio controls>` |

Need another format (DICOM, MOBI, …)? [Register your own renderer](#custom-renderers-and-fallbacks).

### Out of scope

- **Legacy binary `.doc` / `.ppt`** (pre-2007 OLE). These need a server-side converter. Passing one throws an [`UnsupportedFormatError`](#error-handling) with a clear message. (`.xls` *does* work — SheetJS parses it.)
- **PowerPoint fidelity:** slides are a *readable preview* — animations, transitions, 3D, charts, SmartArt, OLE objects and speaker notes are not reproduced.
- **RTF is a readable preview, not a layout engine.** Character formatting, paragraphs, indents, lists, simple tables, PNG/JPEG pictures and http/https/mailto links are shown; headers/footers, footnotes, styles, text boxes/shapes, EMF/WMF pictures and OLE objects are skipped (a `rtf/unsupported-pictures` warning counts skipped pictures).
- **EPUB ignores the book's own styling** (CSS, fonts, inline styles), so every book looks the same and nothing can load remote content. Audio, video, scripted/interactive and fixed-layout content, and **DRM-protected books** (`EPUB_ENCRYPTED`) are not supported; remote images are never fetched.
- **TIFF:** only classic TIFF is read (no BigTIFF) and only the compressions [utif2](https://github.com/photopea/UTIF.js) can decode — none, CCITT G3/G4, LZW, PackBits, Deflate and baseline JPEG. A page with anything else (JPEG 2000, ZSTD, LZMA, old-style JPEG, planar layouts …) shows an explanatory message instead of its pixels while the other pages still render. Pages above 100 megapixels or 32 767 px on a side are refused (`TIFF_INVALID`). Pages are decoded one at a time in a [Web Worker](#the-tiff-worker) (on the page's own thread when no worker can start); the same size and structure limits apply in both places.

---

## Installation

```bash
npm install omni-doc-viewer
# or
pnpm add omni-doc-viewer
# or
yarn add omni-doc-viewer
# or
bun add omni-doc-viewer
```

- **React and Vue are optional.** They are peer dependencies you only need if you import `omni-doc-viewer/react` or `omni-doc-viewer/vue`. The core (`omni-doc-viewer`), the Svelte action and the web component have no UI-framework dependency.
- **ESM and CommonJS** builds are both shipped, with TypeScript declarations.
- **Node ≥ 18** to build/develop; at runtime it targets evergreen browsers.

```jsonc
// package.json "exports"
"."        // → renderDocument, detect, types, … (framework-agnostic)
"./react"  // → <DocViewer />, DocViewerProps, …
"./vue"    // → DocViewer (Vue 3 component)
"./svelte" // → docViewer (Svelte action)
"./element"        // → defineDocViewerElement() for <omni-doc-viewer> (no side effects)
"./element/define" // → registers <omni-doc-viewer> on import
```

---

## Quick start

### React

```tsx
'use client'
import { useState } from 'react'
import { DocViewer } from 'omni-doc-viewer/react'

export function Example() {
  const [file, setFile] = useState<File | string>('/docs/report.pdf')

  return (
    <>
      <input
        type="file"
        accept=".pdf,.docx,.xlsx,.xls,.ods,.pptx,.png,.jpg,.svg,.md,.csv,.txt"
        onChange={(e) => e.target.files?.[0] && setFile(e.target.files[0])}
      />

      <DocViewer
        source={file}            // URL | File | Blob | ArrayBuffer | Uint8Array
        pagination               // page-by-page toolbar (optional)
        style={{ height: '80vh' }}
        onLoad={(meta) => console.log('loaded', meta.type, meta.pageCount)}
        onError={(err) => console.error(err)}
      />
    </>
  )
}
```

### Vue, Svelte and the web component

```vue
<DocViewer :source="file" pagination />          <!-- import { DocViewer } from 'omni-doc-viewer/vue' -->
```

```svelte
<div use:docViewer={{ source: file, pagination: true }} />   <!-- import { docViewer } from 'omni-doc-viewer/svelte' -->
```

```html
<omni-doc-viewer src="/docs/report.pdf" pagination></omni-doc-viewer>   <!-- import 'omni-doc-viewer/element/define' -->
```

Props, events and methods: [Vue](#vue), [Svelte](#svelte), [web component](#web-component-any-framework--plain-html).

### Without a framework

The core gives you an element + a source. It works with any framework, or none.

```ts
import { renderDocument } from 'omni-doc-viewer'

const container = document.getElementById('viewer')!

const view = await renderDocument({
  container,                 // contents are replaced
  source: fileOrUrlOrBuffer, // anything in DocSource
})

console.log(view.type, view.meta.pageCount)

// later — free engine resources, listeners and DOM:
view.destroy()
```

---

## Loading a document

`source` accepts anything in the `DocSource` union — pick whatever you already have:

```ts
type DocSource =
  | string                                   // URL (http(s):, blob:) or data: URL
  | File | Blob | ArrayBuffer | Uint8Array
  | Response                                 // an already-fetched response
  | { base64: string; filename?: string; mime?: string }
```

| Source | How it's handled | Detection hints |
|---|---|---|
| `string` (URL) | `fetch`ed with your [`fetchOptions`](#authenticated-urls-fetchoptions) and [progress](#download-progress-onprogress); a PDF is read [in pieces](#big-pdfs-from-a-url-range-loading) when the server allows it | URL path filename, `Content-Type`, `Content-Disposition` |
| `string` (`data:` URL) | decoded locally — never fetched | media type |
| `File` | read via `arrayBuffer()` | `file.name`, `file.type` |
| `Blob` | read via `arrayBuffer()` | `blob.type` |
| `ArrayBuffer` / `Uint8Array` | used directly | magic bytes only |
| `Response` | body is streamed (progress works) | `Content-Type`, `Content-Disposition` filename |
| `{ base64 }` | decoded locally | `filename` / `mime` you pass |

```ts
// From a URL
renderDocument({ container, source: 'https://example.com/a.pdf' })

// From an <input type="file"> or drag-and-drop
renderDocument({ container, source: event.target.files[0] })

// From bytes you already have (e.g. a decrypted buffer)
renderDocument({ container, source: myUint8Array, type: 'pdf' })
```

> Detection order: explicit `type` → filename extension → MIME type (if specific) → magic bytes. When the source has no filename/extension (a `Blob`, `ArrayBuffer`, or an extensionless URL), detection falls back to the MIME type and then magic-byte sniffing. If you already know the format, pass `type` to skip detection entirely.

### Authenticated URLs (`fetchOptions`)

Private files — signed S3/GCS URLs, cookie-protected downloads, bearer tokens — work by passing the same options you'd give `fetch()`. Either a `RequestInit`, or a function that receives the URL and returns one (handy for per-request signing):

```tsx
<DocViewer source={url} fetchOptions={{ headers: { Authorization: `Bearer ${token}` }, credentials: 'include' }} />

renderDocument({
  container,
  source: url,
  fetchOptions: async (u) => ({ headers: { Authorization: await getToken(u) } }),
})
```

The library always manages the `AbortSignal` itself (so cancellation keeps working); a `signal` inside `fetchOptions` is ignored. Cross-origin URLs still need CORS headers from the server — that's a browser rule, not a library one. If you already fetched the file yourself, pass the `Response` (or its `Blob`) instead.

### Download progress (`onProgress`)

```tsx
<DocViewer
  source={url}
  onProgress={(loaded, total) => setPct(total ? Math.round((loaded / total) * 100) : null)}
  loading={(progress) => <Spinner value={progress?.loaded} max={progress?.total} />}
/>
```

`total` comes from `Content-Length` and is `undefined` when the server doesn't send it or compresses the body (`Content-Encoding`). Local sources (`File`, bytes, `data:`) report a single `(size, size)` call. The default loading indicator shows a percentage when the total is known.

For a PDF [read in pieces](#big-pdfs-from-a-url-range-loading), `loaded` is the number of bytes **actually fetched** so far and `total` the size of the whole file, so the numbers stay small until the reader scrolls: they keep being reported after the document has opened, each time another part of the file arrives.

### Big PDFs from a URL (range loading)

A PDF is often the one big file in a page: a 100 MB scan used to mean 100 MB of downloading before page 1 appeared. Now, when `source` is a **URL string** and the file is a PDF, the viewer asks the server for only the parts pdf.js needs:

1. The first request is `GET` with `Range: bytes=0-262143` (your [`fetchOptions`](#authenticated-urls-fetchoptions), headers and abort signal included). One request: there is no separate `HEAD`.
2. If the server answers **`206 Partial Content`** with a `Content-Range` (`bytes 0-262143/94388853`), the first 256 KiB and the total size are known. If the file is a PDF, the viewer opens it from there: pdf.js asks for the index at the end of the file, then for the pages being looked at, and each ask becomes one more `Range` request (at most six at a time). Nothing else is downloaded: scrolling to page 40 fetches page 40, and search, `getText()`, thumbnails and the outline fetch what *they* need.
3. If the server answers **`200`** (it ignores `Range`), that same response is read to the end, exactly as before: still one request, with progress. If the file is **not a PDF**, or the answer can't be trusted (no readable `Content-Range`, a `Content-Encoding`, a body of the wrong length), it is downloaded in full as before, which costs one extra request.

Small PDFs (smaller than the first piece) are one request and a normal document. `File`, `Blob`, bytes, `Response`, `{ base64 }` and `data:` sources are already in memory and never use this.

```tsx
<DocViewer source="https://cdn.example.com/big-report.pdf" />                       // on by default

<DocViewer source={url} pdf={{ rangeLoading: false }} />                            // always download the whole file first
<DocViewer source={url} pdf={{ rangeLoading: { chunkSize: 1024 * 1024 } }} />       // 1 MiB first request and request unit
<DocViewer source={url} pdf={{ rangeLoading: { autoFetch: true } }} />              // open early, but keep downloading the rest in the background
```

| Option (`pdf.rangeLoading`) | Default | Meaning |
|---|---|---|
| `true` / `false` | `true` | `false` always downloads the whole file before showing anything. |
| `chunkSize` | `262144` (256 KiB) | Size of the first request and the unit every later request is rounded to (kept between 16 KiB and 16 MiB). Larger means fewer round trips on a slow-to-answer server and more bytes per page; smaller the opposite. |
| `autoFetch` | `false` | After the document has opened, also download the rest of the file in the background so later pages are instant. |

**What your server needs.** `Accept-Ranges: bytes` support, which means answering a `Range` request with `206` and a `Content-Range` header. Almost every static server, S3, GCS, Azure Blob and CDN does by default. Compression must be off for PDFs (`Content-Encoding` makes byte positions meaningless): PDFs are already compressed, so most servers leave them alone.

**Cross-origin URLs (CORS).** A browser only lets a page read `Content-Range` from another origin if the server lists it in `Access-Control-Expose-Headers`. Without it the viewer cannot learn the size, quietly downloads the whole file like it always did, and nothing breaks, but you lose the speed-up (and pay one wasted 256 KiB request). To get it, send these from the server that hosts the PDFs:

```
Access-Control-Allow-Origin: https://your-app.example
Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length
```

A `Range` request with no other custom header needs no CORS preflight; adding headers through `fetchOptions` (such as `Authorization`) does, as for any request, so also allow them in `Access-Control-Allow-Headers`.

**What changes for you**

- `RenderResult.bytes` is **not set** while a PDF is read in pieces: the viewer holds only the parts it has fetched. For the whole file use `await (view.bytes ?? view.getBytes?.())`: `getBytes()` fetches whatever is still missing (not the parts already in) and resolves the complete file.
- **`download()`** (and the toolbar button) links straight to the URL when it is on your own origin and needs no `fetchOptions`; the browser then streams it to disk and the page never holds it. For a cross-origin or authenticated URL it fetches the file with `getBytes()` and downloads a Blob (a link to another origin ignores the filename and navigates away).
- **`print()`** needs the whole file, because the print frame must be same-origin, so it fetches what is missing first (a large PDF takes a moment before the print dialog opens; a [watermarked](#watermark) print is made from page images and doesn't). If the file can't be fetched, `onWarning` gets `print/fetch-failed` (or `download/fetch-failed`).
- Search, `getText()`, thumbnails, the outline, links, rotation and zoom are unchanged: they go through pdf.js, which fetches what each needs. Searching a whole big document fetches the text of every page, which is much of the file for a text-heavy PDF.
- A custom renderer you register for `'pdf'` always gets the whole file in `bytes`, as before.

**When the server misbehaves.** Every piece is checked: it must be a `206` for exactly the bytes asked for, from a file of the size first reported (and the same `ETag`, where the browser shows it), with a body of exactly that length. Anything else (a server that stops honouring `Range`, a wrong `Content-Range`, a short or long body, a file that changes while it is read) is an error, never a half-drawn page: while the document is opening, `renderDocument` rejects (the viewer shows its error state); once it is open, `onWarning` gets `pdf/range-failed` and the document is closed rather than left waiting for data that will not come. A failed piece is tried once more first if it may be temporary (network error, 5xx, 429). A server that *consistently* reports a smaller size than the real one looks like a truncated file; pdf.js then fails to find the file's index and reports `PDF_INVALID` or rebuilds it, which fetches the whole file.

Cancelling works as everywhere else: `destroy()`, loading another document or aborting your `signal` closes every transfer that is still running.

> **Measured** on a 94 MB, 40-page PDF (index at the end, one 2.4 MB image per page) from a local server: page 1 drawn after about **0.4 s and 7 MB** against about 0.65 s and the whole 94 MB for a full download. With a connection of 80 MB/s and 30 ms latency it is about **0.5–0.6 s against 1.7–2.0 s**, and at 10 MB/s about **0.8–1.0 s against 10 s**, in Chromium, Firefox and WebKit alike. The 7 MB is page 1 plus the pages the viewer renders ahead; a first page that is light and sits at the front of the file needs far less. A *linearized* ("fast web view") PDF is the best case; a file whose index is at the end (most are) costs one extra round trip for it.

---

## React component (DocViewer)

```tsx
import { DocViewer, type DocViewerProps, type ViewMode } from 'omni-doc-viewer/react'
```

### Props

`DocViewerProps` extends the per-format tuning options (`pdf`, `pptx`, `docx` — see [Configuration](#configuration--per-format-tuning)).

| Prop | Type | Default | Description |
|---|---|---|---|
| `source` | `DocSource` | **required** | URL string, `File`, `Blob`, `ArrayBuffer` or `Uint8Array`. |
| `type` | `DocType` | auto | Force a format and skip auto-detection. |
| `fetchOptions` | `RequestInit \| (url) => RequestInit` | — | Headers/credentials for URL sources ([details](#authenticated-urls-fetchoptions)). |
| `onProgress` | `(loaded, total?) => void` | — | Download progress ([details](#download-progress-onprogress)). |
| `pagination` | `boolean` | `false` | Enable the page-navigation toolbar inside a scrollable viewport. |
| `initialViewMode` | `'paged' \| 'continuous'` | `'paged'` | Layout when `pagination` is on: one page at a time, or a scrolling stack. |
| `initialZoom` | `number \| 'fit-width' \| 'auto'` | `'auto'` | Zoom after load. `'auto'` uses 100%, or shrinks the page to the viewer's width when it wouldn't fit. `'auto'` and `'fit-width'` keep the page fitted when the viewer is resized or the page rotated, until someone zooms. A number is used exactly, with horizontal scrolling if the page is wider than the viewer. |
| `gestures` | `boolean` | `true` | Pinch / <kbd>Ctrl</kbd>+wheel to zoom, horizontal swipe to flip pages (paged mode). |
| `height` | `number \| string` | `'80vh'` | Viewport height when `pagination` is on. Number = px. |
| `toolbar` | `boolean` | = `pagination` | Show the toolbar. Set `false` to keep navigation logic but hide the chrome. |
| `loading` | `ReactNode \| (progress?) => ReactNode` | spinner text | Shown while the engine + document load; the function form receives `{ loaded, total? }`. |
| `errorFallback` | `(error: Error) => ReactNode` | message | Render prop for the error state. |
| `onLoad` | `(meta: RenderMeta) => void` | — | Fired once the document has rendered. |
| `onError` | `(error: Error) => void` | — | Fired if rendering fails. |
| `onWarning` | `(warning: RenderWarning) => void` | — | Fired for recoverable problems the renderer worked around (see [Warnings](#warnings--diagnostics)). |
| `onPageChange` | `(page: number, total: number) => void` | — | Fired when the current page changes (1-based). |
| `onSelectionChange` | `(selection: DocumentSelection \| null) => void` | — | Fired (debounced ~100 ms) when the user's text selection inside the document changes; `null` when it collapses or leaves ([details](#text-extraction--selection)). |
| `onFormChange` | `(values: Record<string, PdfFormValue>) => void` | — | Fired after the reader changes a field of a fillable PDF, with every field's value keyed by name ([details](#pdf-forms)). |
| `watermark` | `string \| WatermarkOptions` | — | Repeated, rotated text over every page. A visual deterrent only ([details](#watermark)). |
| `annotate` | `{ enabled?, readOnly?, color?, author? }` | — | Highlights and comments over a PDF; off unless `enabled` ([details](#annotations-highlights-and-comments)). |
| `annotations` | `Annotation[]` | — | The saved annotations to show; a changed list replaces the viewer's own. |
| `onAnnotationsChange` | `(list, change) => void` | — | After every change by the user or the API, with the whole list. |
| `theme` | `'light' \| 'dark' \| 'auto'` | — | Colour theme ([details](#theming-dark-mode--csp)). |
| `styleNonce` | `string` | — | CSP nonce for injected stylesheets. |
| `labels` | `Partial<DocViewerLabels>` | English | Translate / override any string ([details](#customizing-the-toolbar--translations)). |
| `toolbarItems` | `Partial<Record<ToolbarItem, boolean>>` | all on | Hide toolbar sections: `pages`, `zoom`, `fitWidth`, `fitPage`, `rotate`, `search`, `thumbnails`, `outline`, `download`, `print`, `viewMode`, `fullscreen`. The keyboard shortcuts for zoom, print and fullscreen follow the matching item (`zoom`, `print`, `fullscreen`). Controls that don't apply to the current document are hidden automatically (no page/zoom/print controls for video or audio, no page controls for single-page files, no rotate/search/thumbnails/outline where unsupported). |
| `toolbarExtra` | `ReactNode` | — | Extra controls in the toolbar's action group. |
| `renderToolbar` | `(ctx) => ReactNode` | — | Replace or wrap the toolbar (`ctx.defaultToolbar`, `ctx.state`, `ctx.controller`, `ctx.labels`). |
| `thumbnails` | `boolean \| { width?, defaultOpen? }` | off | Page-thumbnail sidebar with a toolbar toggle ([details](#thumbnails-sidebar)). |
| `outline` | `boolean \| { width?, defaultOpen? }` | off | Outline (table of contents) sidebar with a toolbar toggle; shown only for documents that have an outline ([details](#outline-sidebar)). Opening it closes the thumbnails, and the other way round. |
| `pdf` | `PdfTuning` | — | PDF tuning: scale, text layer, worker, fonts, password ([details](#configuration--per-format-tuning)). |
| `pptx` | `{ width?, height?, showHiddenSlides? }` | — | PowerPoint slide size; whether to show hidden slides. |
| `docx` | `DocxTuning` | — | Word rendering options — headers/footers/comments/tracked changes/page breaks ([details](#configuration--per-format-tuning)). |
| `csv` | `{ delimiter?, maxRows? }` | auto / 200 000 | Force a delimiter; cap the rows kept in memory ([details](#configuration--per-format-tuning)). |
| `xlsx` | `{ showHiddenSheets?, showHiddenCells?, maxRows?, worker?, workerSrc? }` | false / false / 200 000 / true / bundled | Show hidden sheets; show hidden rows and columns; cap the rows parsed per sheet; read in a Web Worker and where its script lives ([details](#the-spreadsheet-worker)). |
| `tiff` | `{ worker?, workerSrc? }` | true / bundled | Decode TIFF pages in a Web Worker and where its script lives ([details](#the-tiff-worker)). |
| `html` | `{ sanitize?, height? }` | true / 80vh | HTML sanitization & iframe height. |
| `code` | `{ highlight?, language?, maxHighlightLength? }` | true / by file name / 300 000 | Syntax highlighting for code, JSON and Markdown fences ([details](#configuration--per-format-tuning)). |
| `limits` | `{ maxUncompressedBytes?, maxCompressionRatio? }` | 1 GiB / 200 | Zip-bomb limits for docx, pptx, xlsx and the EPUB book budget ([details](#security)). |
| `renderers` | `Record<string, loader \| registration>` | — | Custom / overriding renderers ([details](#custom-renderers-and-fallbacks)). |
| `fallback` | `AnyDocType \| loader` | — | What to render when detection fails. |
| `keyboardShortcuts` | `boolean` | `true` | The viewer's keyboard shortcuts while focus is inside it. `false` switches them all off ([details](#accessibility)). |
| `announcements` | `boolean` | `true` | Screen-reader announcements: document loaded, page, search result, zoom, and the error of a custom `errorFallback` ([details](#accessibility)). |
| `ariaLabel` | `string` | file name | Accessible name of the viewer region. Defaults to the file name, else `labels.documentLabel` (`Document`). |
| `alt` | `string` | file name | Alt text of an image document (`''` marks a decorative image). |
| `className` | `string` | — | Applied to the root element. |
| `style` | `CSSProperties` | — | Applied to the root element. |

### Page navigation (pagination)

Set `pagination` to turn the plain viewer into a full reading experience. The toolbar gives you:

- **Prev / next** and a **page number input** you can type into (`n / total`) to jump.
- **Zoom** (−, %, +), **fit-width**, **fit-page**, **download** (the original file), and **print**.
- **Fullscreen** — the whole viewer (toolbar included) fills the screen. The button only appears where the browser supports element fullscreen (not on iPhone Safari).
- A **paged ⇄ continuous** toggle (one page at a time, or a vertical scroll of all pages).
- **Keyboard shortcuts** while focus is inside the viewer, never page-wide (the full table is under [Accessibility](#accessibility)). `keyboardShortcuts={false}` turns them off.
- **Touch & trackpad:** pinch to zoom, <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+wheel to zoom, swipe left/right to flip pages in paged mode (`gestures`, on by default). A page wider than the viewer (phones, sidebars) is fitted to the width automatically (`initialZoom="auto"`).
- **Vertical *and* horizontal scrolling** (horizontal kicks in when zoomed or for wide slides).

```tsx
<DocViewer
  source={file}
  pagination
  initialViewMode="paged"     // or "continuous"
  height="80vh"               // or a number of px
  onPageChange={(page, total) => setLabel(`${page} / ${total}`)}
/>
```

The toolbar is **responsive to the viewer's own width** (via CSS container queries), so it stays usable in a narrow sidebar or on a phone — not just based on the window size.

> Pagination is meaningful for paged formats (PDF, PPTX, DOCX, TIFF, and EPUB, where each chapter is a page). Spreadsheets navigate by their own **sheet tabs** (`goToPage(n)` / the page input switch sheets); single images/text render as one page.

### Custom loading & error UI

```tsx
<DocViewer
  source={file}
  loading={<MySpinner />}
  errorFallback={(err) => <MyError message={err.message} />}
/>
```

### Lifecycle callbacks

```tsx
<DocViewer
  source={file}
  onLoad={(meta) => {
    // meta.type:      'pdf' | 'docx' | 'xlsx' | 'pptx' | 'image' | 'tiff' | 'epub' | 'rtf' | 'markdown' | 'csv' | 'text'
    // meta.pageCount: number | undefined  (pages/slides/sheets when meaningful)
  }}
  onPageChange={(page, total) => {}}
  onError={(err) => {}}
/>
```

`<DocViewer />` automatically **cancels an in-flight render** and **tears down resources** when the `source` changes or the component unmounts — no manual cleanup needed.

Callbacks are read through refs, so passing a new inline function on every render never reloads the document. Per-format tuning (`pdf`, `pptx`, `docx`) is compared **by value** — `pdf={{ scale: 2 }}` as an inline literal is fine; only an actual change (e.g. `textLayer: false`) triggers a re-render.

### Imperative API (`ref`)

Everything the toolbar can do is available programmatically, so you can build your own controls (or hide the toolbar with `toolbar={false}`):

```tsx
import { useRef } from 'react'
import { DocViewer, type ViewerHandle } from 'omni-doc-viewer/react'

function Reader({ file }: { file: File }) {
  const viewer = useRef<ViewerHandle>(null)
  return (
    <>
      <button onClick={() => viewer.current?.prevPage()}>‹</button>
      <button onClick={() => viewer.current?.nextPage()}>›</button>
      <button onClick={() => viewer.current?.goToPage(10)}>Go to 10</button>
      <button onClick={() => viewer.current?.fitWidth()}>Fit width</button>
      <button onClick={() => viewer.current?.rotate()}>Rotate</button>
      <button onClick={() => viewer.current?.download('report.pdf')}>Download</button>
      <DocViewer ref={viewer} source={file} pagination toolbar={false} />
    </>
  )
}
```

| Method | Description |
|---|---|
| `goToPage(n)`, `nextPage()`, `prevPage()`, `getPage()`, `getPageCount()` | Navigation (1-based; clamped). |
| `setZoom(z)`, `zoomIn()`, `zoomOut()`, `resetZoom()`, `fitWidth()`, `fitPage()` | Zoom (0.25–4). `fitPage()` scales the page to fit the viewport both ways. |
| `rotate(delta?)`, `setRotation(0 \| 90 \| 180 \| 270)` | Rotation — PDFs natively, images via CSS; a no-op where unsupported (see `getState().capabilities.rotate`). It is the turn the user adds: a PDF page stored with its own `/Rotate` is already shown upright and is turned further from there. |
| `setViewMode('paged' \| 'continuous')`, `toggleViewMode()` | Layout. |
| `search(query, options?)`, `findNext()`, `findPrev()`, `clearSearch()` | [In-document search](#search-in-document); `options` is `{ caseSensitive?, wholeWord? }`. |
| `print()`, `download(filename?)` | Same as the toolbar buttons. A [PDF form](#pdf-forms) that was filled in is saved and printed with its values. CSV files and spreadsheets print every loaded row (for spreadsheets, of the current sheet). With a [watermark](#watermark), PDFs are printed as page images so the watermark is on the paper. |
| `getText(options?)` | Promise of the document's plain text: `{ page?, signal? }`. See [Text extraction & selection](#text-extraction--selection). |
| `getSelection()` | The current text selection inside the document (`DocumentSelection`), or `null`. |
| `getFormFields()`, `getFormValues()`, `setFormValues(values)`, `getFilledBytes()` | Fillable [PDF forms](#pdf-forms): list the fields, read and set their values, and get the PDF with the entered values written into it. |
| `getAnnotations()`, `setAnnotations(list)`, `addAnnotation(a)`, `updateAnnotation(id, patch)`, `removeAnnotation(id)`, `setAnnotationTool('select' \| 'note')` | [Annotations](#annotations-highlights-and-comments) (PDF): read, load, add, change and delete highlights and notes. |
| `toggleFullscreen()` | Enter / leave fullscreen on the viewer's root element (needs `pagination`). Returns a promise that always resolves: a refused request (for example, no user gesture) is ignored. Call it from a click handler. |
| `getOutline()`, `goToOutlineItem(item)` | The document's [outline](#outline-sidebar) (an empty array when it has none), and go to one of its entries: its page and position, or its link in a new tab. |
| `getState()`, `subscribe(listener)` | Read / observe the [viewer state](#createvieweroptions--the-viewer-controller). |
| `getController()`, `getElement()` | Escape hatches to the core controller and the root element. |

All methods are safe to call before the document has loaded (they no-op). The `ViewerHandle` type is exported from `omni-doc-viewer/react`.

### Search in document

With `pagination` on, the toolbar has a **Find** button (also <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>F</kbd> while the viewer is focused). It opens a find bar with a match counter, **match case** (`Aa`) and **whole word** toggles, next/previous (<kbd>Enter</kbd> / <kbd>Shift</kbd>+<kbd>Enter</kbd>) and close (<kbd>Esc</kbd>). Flipping a toggle re-runs the search at once. Whole-word matching understands non-English letters (`café`, `мир`) and treats `_` and digits as part of a word. Matches are highlighted; the active one is scrolled into view — and, for PDFs, **pages that are virtualized away are searched too**: the index is built from pdf.js text content for every page, and selecting a match renders that page.

Programmatic use (React ref or core controller):

```ts
const total = await viewer.search('quarterly revenue')   // highlights all matches, selects the first
await viewer.findNext()                                  // wraps around
await viewer.findPrev()
await viewer.search('Revenue', { caseSensitive: true })  // omitted options keep their current value
viewer.getState().search                                 // { query, status, total, current, caseSensitive, wholeWord }
viewer.clearSearch()                                     // clears the query; keeps the two toggles
```

The two toggles live in `getState().search` and survive `clearSearch()` and loading another document.

Highlights use the CSS Custom Highlight API where available (no DOM changes), falling back to `<mark class="odv-hl">` wrappers — style them with `::highlight(odv-search)` / `::highlight(odv-search-active)` or `.odv-hl` / `.odv-hl-active`. Search is available for every format except images and TIFF scans (`getState().capabilities.search`); for spreadsheets it covers **every visible sheet** (see [Spreadsheets](#spreadsheets)). The `<SearchBar>` component is exported from `omni-doc-viewer/react` if you want to place it yourself: pass `onOptionsChange={(options, query) => viewer.search(query, options)}` to show the toggles (without it they are not rendered).

### Text extraction & selection

**Reading the text.** `getText()` resolves the plain text of the document, or of one page. It does not depend on what is rendered: PDF pages that are virtualized away, spreadsheet sheets that are not open, and pages hidden in paged mode all work. Before a document has loaded it resolves `''`.

```ts
await viewer.getText()                    // whole document: pages joined by a blank line
await viewer.getText({ page: 3 })         // one page (1-based); '' when there is no such page
await viewer.getText({ signal })          // abortable; rejects with an AbortError
```

| Format | Result |
|---|---|
| PDF | Text from pdf.js for each page: a new line where the line ends or the baseline moves, a space between words that are visibly apart. |
| CSV, spreadsheets | Tab-separated values built from the data, not from the rows on screen. Tabs and line breaks inside a cell become spaces. Spreadsheets skip hidden rows and columns (unless `xlsx.showHiddenCells`); a page is a sheet, and the whole workbook lists each sheet under its name. |
| Text, code, JSON | The displayed text (code and JSON without line numbers; JSON as pretty-printed). |
| HTML | The text of the sanitized markup shown in the iframe (scripts, styles and the `<head>` are left out). |
| DOCX, PPTX, Markdown | The rendered text: a new line at each block, `<br>` and table row, a tab between table cells. Works for pages that are `display: none`. |
| Images, video, audio | `''` |

Custom renderers can provide `getText(page?)` on their `RenderResult`; without it the DOM walk above is used.

**Selections.** Pass `onSelectionChange` to hear about the user's selection:

```tsx
<DocViewer
  source={file}
  pagination
  onSelectionChange={(selection) => {
    if (!selection) return                    // collapsed, or moved outside the document
    save({ text: selection.text, page: selection.page, rects: selection.rects })
  }}
/>
```

```ts
interface DocumentSelection {
  text: string
  page: number                  // the page the selection starts on (the active sheet for spreadsheets, 1 for single-flow formats)
  rects: Array<{ page: number; x: number; y: number; width: number; height: number }>
  range: Range                  // a copy of the DOM range
}
```

`rects` are fractions (0–1) of each **page box**, one rectangle per line of text, so they do not change with zoom or scroll and can be stored as citations or drawn later as highlights (`left: x * 100%`, `top: y * 100%`, …). For formats without pages (Markdown, text, CSV, …) the page box is the whole content. For a PDF rotated in the viewer, the rectangles are reported on the page as it is before the user's rotation (a page's own `/Rotate` stays applied, as in any PDF reader).

Behaviour: reports are debounced by about 100 ms; only selections *inside the document* are reported, so text selected in the toolbar or the search box is not (and moving the selection there reports `null`). `getSelection()` reads the current selection immediately, without waiting. It works for the PDF text layer, DOCX, PPTX, Markdown, text, code and tables. Text inside an HTML document's sandboxed iframe cannot be observed. The listener is removed when the viewer is destroyed.

### Watermark

```tsx
<DocViewer source={file} pagination watermark="CONFIDENTIAL" />

<DocViewer
  source={file}
  pagination
  watermark={{ text: 'user@example.com', opacity: 0.2, color: '#c00', fontSize: 28, rotation: -30, gap: 120 }}
/>
```

| Option | Default | |
|---|---|---|
| `text` | — | The text to repeat. It is escaped, so it can contain anything; empty means no watermark. |
| `opacity` | `0.15` | 0–1. |
| `color` | `'#000000'` | Any CSS colour (not `var()`). |
| `fontSize` | `24` | CSS px at 100% zoom; it grows and shrinks with zoom. |
| `rotation` | `-30` | Degrees. |
| `gap` | `100` | Space in px between repeats. |

The text is laid over every page (PDF page, slide, Word page) or, for formats without pages (Markdown, text, tables, …), over the whole content. It cannot be clicked, selected or found by search, and is not part of `getText()`. It follows the page through zoom, rotation, paged/continuous switches and PDF virtualization, and it is printed: DOM-printed formats include it (for formats without pages it is repeated on every printed sheet), and a **PDF is printed as page images** (about 150 dpi, rendered one page at a time) instead of from the original file, so the watermark reaches the paper. That makes printing a watermarked PDF slower and the printout non-selectable: **every page is rasterized, roughly N pages × ~100 ms** (more for pages heavy with images or vector art), so a large PDF takes a while before the print dialog opens; if a page cannot be rendered, nothing is printed and `onWarning` gets `print/watermark-failed` rather than an unwatermarked copy. Change it at any time without reloading: update the prop, or call `setWatermark()` on the controller.

> **A watermark is a visual deterrent, not protection.** `download()` and the toolbar's download button give the **original file** without it, `getText()` returns the unmarked text, and anyone with the file or the page can remove an overlay. Use it to discourage casual sharing and to mark screenshots and printouts, not to enforce confidentiality.

**What it does protect against: the document itself.** A file you open is untrusted, and a hostile or careless one must not be able to switch the watermark off on screen or on paper. Whatever CSS a document manages to apply (a `<style>` rule, a `style=""` attribute, `display:none`, `opacity:0`, `transform`, `clip-path`, `mix-blend-mode`, `content-visibility`, an element with `z-index: 2147483647`, a `::before` / `::after` drawn over it, …), the overlay stays visible, in front and the size of its page. How, in short: the overlay is an `<img>` (browsers never generate `::before` / `::after` for it) with every property set inline and `!important` after `all: initial`, which no author rule can override; it has the top `z-index`, is kept as the **last** child of its page (which is made a stacking context), and is put back if anything changes or removes it; the pseudo-elements of the page and of the elements above it are switched off; Word / PowerPoint CSS is scoped to the document (and cascade `@layer`s and any rule naming the overlay are dropped); Markdown cannot add a `<style>` or `<link>` to the page; and the print frame gets its own hardened overlays. This is checked in real Chromium, Firefox and WebKit (`test/browser/watermark.tamper.test.ts`).

**What it does not protect against:** the page that embeds the viewer. Your own CSS or JavaScript can always hide, remove or restyle the overlay (it is just an element in your page), and so can anyone with the browser's developer tools, a screenshot-free copy of the file, or `download()` / `getText()`. It is a deterrent for casual sharing and for marking screenshots and printouts, not DRM. One document-side limit remains: a document that is able to hide or move an entire **page** element hides its own content with it, so that is not treated as a way to get an unmarked view.

It is styled through the CSSOM (inline, with `!important`) and the library's own stylesheet, so it works under a strict CSP (set `styleNonce` for the `<style>` fallback). The tile is a small SVG `data:` image, so `img-src` must allow `data:` (the library's image rendering already requires it). In the core API, pass `watermark` to `createViewer()` (or call `setWatermark()`); it is a viewer option, not a `renderDocument()` option. The `WatermarkOptions` type is exported from both entry points.

### PDF forms

A PDF with AcroForm fields is shown with **real inputs** instead of a picture of them: text fields, multiline text, check boxes, radio buttons, drop-downs and lists. It works out of the box, with no option to turn on; a PDF without fields is drawn exactly as before.

```tsx
import { useRef } from 'react'
import { DocViewer, type ViewerHandle } from 'omni-doc-viewer/react'

function Application({ file }: { file: File }) {
  const viewer = useRef<ViewerHandle>(null)

  async function submit() {
    const values = await viewer.current!.getFormValues()   // { fullName: 'Ada', subscribe: true, plan: 'pro', ... }
    const pdf = await viewer.current!.getFilledBytes()     // Uint8Array: the PDF with those values written into it
    await fetch('/api/forms', { method: 'POST', body: pdf })
  }

  return (
    <>
      <DocViewer
        ref={viewer}
        source={file}
        pagination
        onFormChange={(values) => console.log('edited', values)}   // every keystroke and click
      />
      <button onClick={() => viewer.current!.setFormValues({ fullName: 'Ada Lovelace', plan: 'team' })}>Prefill</button>
      <button onClick={submit}>Send</button>
    </>
  )
}
```

Without React, the same methods are on the [`createViewer()`](#createvieweroptions--the-viewer-controller) controller, and `onFormChange` is one of its options (or of `renderDocument()`'s). On a `RenderResult` they are `getFormFields()`, `getFormValues()`, `setFormValues()`, `getFilledBytes()` and `hasFormChanges()`, present only for a PDF that has fields.

**Option.** `pdf={{ forms: false }}` keeps the static look: the field values are painted into the page and cannot be edited (and the form methods below do nothing). Default `true`.

| Method | What it does |
|---|---|
| `getFormFields()` | Promise of the fields in page order: `{ name, type, value, options?, multiple?, readOnly, required, page }`. `type` is `'text'`, `'multiline'`, `'checkbox'`, `'radio'`, `'combo'` (drop-down) or `'list'`. `options` (`{ value, label }[]`) is set for radio groups, drop-downs and lists. `page` is 1-based. Resolves `[]` for any other document. |
| `getFormValues()` | Promise of every field's value, keyed by the field's full name. |
| `setFormValues(values)` | Set values by name; the pages on screen are redrawn. Unknown names and values that do not fit the field (a string for a check box, an option the field does not have) are ignored. Read-only fields can be set (it is your prefill; the reader still cannot edit them). A radio group cannot be set to `null`: the promise rejects with a `TypeError` and nothing is written, because a PDF saved by pdf.js cannot say "no button selected". It does not call `onFormChange`. |
| `getFilledBytes()` | Promise of the PDF with the entered values written into it (pdf.js `saveDocument()`), or a copy of the original bytes while nothing was changed. |
| `onFormChange(values)` | Option / prop: called after the *reader* changes a field (every keystroke in a text field, each click on a check box, radio button or choice), with all values. Not called by `setFormValues()`. |

What a value is: `text` and `multiline` a string, `checkbox` a boolean, `radio` the export value of the selected button (or `null`), `combo` the selected option's value (or `null`), `list` the selected value (or `null`), or an array of them when the list allows several (`multiple: true`). Values are plain data: they are shown with `value` / `textContent` and never as HTML, so a value like `<img src=x onerror=...>` is just text.

**What it does for you**

- *Values are kept.* They live in pdf.js's annotation storage, not in the page elements, so they survive pages being freed when they scroll far away (virtualization), zoom (including the re-raster after it) and rotation.
- *Download and print.* `download()` saves the PDF with the entered values (`getFilledBytes()`) once any field was changed, and `print()` prints that PDF; with a [watermark](#watermark) the page images are drawn with the values. Until then both use the original file, exactly as for any PDF. If the filled PDF cannot be made, nothing is saved or printed and `onWarning` gets `pdf/forms-save-failed` (the unfilled file is never handed out in its place).
- *Looks and keyboard.* Inputs take their tint, focus ring and "required" outline from the theme tokens (`--odv-accent`, `--odv-accent-ring`, `--odv-error`), show a visible focus ring, and are reached with <kbd>Tab</kbd> in page order (each input has an `aria-label`: the field's tooltip, else its name). Plain keys typed in a field (arrows, <kbd>Home</kbd>, <kbd>PageDown</kbd>, <kbd>f</kbd>…) are not viewer shortcuts. In paged mode only the shown page's fields can be reached; in continuous mode pages far from the viewport are not drawn, so <kbd>Tab</kbd> from the last drawn field goes on to whatever follows the viewer.
- *Watermark.* The [watermark](#watermark) stays on top of the page and does not take clicks, so the fields under it can be clicked and typed into.

**Limits**

- **No PDF JavaScript.** Calculations, field formatting and validation, show/hide scripts and button actions that run code are not run (`enableScripting` is off, the pdf.js sandbox is never created). A field shows the value that is stored, not a formatted one. Push buttons that open a link or jump to a page work; "submit" buttons do nothing (collect the data with `getFormValues()` or `getFilledBytes()` instead).
- **No XFA.** Forms made with Adobe's XFA technology (also called "dynamic forms") are not drawn as forms; a hybrid file shows its AcroForm fallback.
- **Signature fields are not supported**: they are not listed, cannot be signed, and are drawn as in the file.
- Only AcroForm fields that have a name are listed. Several widgets with the same name (a radio group, one value shown on two pages) are one field.
- Two viewers showing the same form on one page share field names, and pdf.js looks fields up by name in the whole document, so values you type into one can leak into the other. Show one form per page.
- Zooming or rotating redraws the page, so a field loses keyboard focus (its value is kept).
- **What the reader typed lives in the open document.** Loading again throws it away: a new `source`, and in React a change of `theme`, `labels` (translations) or the `pdf` / other tuning values, reload the document. To keep entries across that, save them with `getFormValues()` (for example in `onFormChange`) and put them back with `setFormValues()` once the new document has loaded (`onLoad`).
- **Thumbnails show the file's own values**, not what has been entered (they are drawn from the original page). The page images printed for a watermarked PDF do show the entered values.
- A PDF whose only fields are signatures or push buttons is not treated as a form (`capabilities.forms` is `false`): it is drawn as any PDF.
- A page whose form layer cannot be built is shown as a static page (the fields painted as in the file, no inputs) and `onWarning` gets `pdf/forms-layer-failed` once.
- Annotations the page keeps in their own canvas (notes and stamps with the NoRotate flag) stay visible but, as without forms, are only a picture: no popup, not clickable.
- Saving goes through pdf.js's `saveDocument()`, which writes the values into the file and regenerates the text fields' appearance; other tools may lay a field out a little differently.

### Annotations (highlights and comments)

Turn on highlights and comments for PDF documents. It is off by default.

```tsx
<DocViewer
  source={file}
  pagination
  annotate={{ enabled: true, author: 'Ann' }}
  annotations={saved}                       // the list you stored last time (optional)
  onAnnotationsChange={(list, change) => save(list)}
/>
```

With `annotate.enabled`, selecting text on a PDF page shows a small menu with **Highlight** and **Comment**. *Comment* opens a text box (Enter saves, Shift+Enter adds a line, Escape cancels). A **note** is a comment on one spot: the toolbar's *Add note* button (or `setAnnotationTool('note')`) makes the next click on a page place one. Clicking a highlight or a note marker opens its comment, where you can edit or delete it.

| Option | Default | |
|---|---|---|
| `enabled` | `false` | Turns the feature on (PDF only; other formats ignore it). |
| `readOnly` | `false` | Show the annotations and their comments, but offer no way to create, edit or delete them. Your code can still call the API below. |
| `color` | `'#4ade80'` | Colour of new highlights: a hex colour (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`). |
| `author` | none | Stored on every annotation created by the user (or by `addAnnotation` without an `author`). |

#### The data model

An annotation is plain JSON, so you can keep it in your database or in `localStorage`:

```ts
interface Annotation {
  id: string                       // unique within the document
  type: 'highlight' | 'note'
  page: number                     // 1-based
  rects: { x: number; y: number; w: number; h: number }[]  // see below
  color: string                    // '#4ade80'
  comment?: string                 // plain text
  quote?: string                   // the highlighted text
  author?: string                  // plain text
  createdAt: number                // ms since the epoch
  updatedAt: number
}
```

`rects` are in **PDF points** (1/72 inch) on the **unrotated page** (before the page's own `/Rotate` and before your view rotation: a page the file turns 90 degrees is annotated in its unturned form), measured from its top-left corner with *y growing downward*: one rectangle per highlighted line, and for a note a single zero-size rectangle (`w: 0, h: 0`) that is its anchor point. Because they are points on the page and not screen pixels, a saved annotation lands on the same text at any zoom, after rotating the view, on another screen, and after the page was scrolled out of view and rendered again. Nothing is written into the PDF file: `download()` still gives you the original.

#### Saving and loading

Plain JavaScript (`createViewer`):

```js
import { createViewer } from 'omni-doc-viewer'

const viewer = createViewer({
  host: document.getElementById('viewer'),
  annotate: { enabled: true, author: 'Ann' },
  annotations: JSON.parse(localStorage.getItem('notes:' + docId) ?? '[]'),
  onAnnotationsChange: (list, change) => {
    // change = { type: 'add' | 'update' | 'remove', annotation, previous?, source: 'user' | 'api' }
    localStorage.setItem('notes:' + docId, JSON.stringify(list))
  },
})
await viewer.load(file)

viewer.getAnnotations()                       // copies of everything
viewer.setAnnotations(listFromServer)         // replace; returns { loaded, skipped }
const a = viewer.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 72, y: 100, w: 200, h: 14 }], comment: 'Check this' })
viewer.updateAnnotation(a.id, { comment: 'Checked' })
viewer.removeAnnotation(a.id)
viewer.setAnnotationTool('note')              // the next click on a page places a note
```

React: pass the list in `annotations` and feed changes back through `onAnnotationsChange`; the same methods are on the `ref` handle.

```tsx
function Reader({ file, docId }: { file: File; docId: string }) {
  const [list, setList] = useState<Annotation[]>(() => load(docId))
  const ref = useRef<ViewerHandle>(null)
  return (
    <DocViewer
      ref={ref}
      source={file}
      pagination
      annotate={{ enabled: true, author: 'Ann' }}
      annotations={list}
      onAnnotationsChange={(next) => {
        setList(next)
        save(docId, next)
      }}
    />
  )
}
```

- `annotations` is the list for the document. The viewer takes it over **when its content changes** from what it was on the previous render (compared by value, so a new array with the same content, such as `annotations={load(id)}` written inline, does nothing and never undoes what the user did since), and again when `source` changes (a new document starts from the prop; the viewer's list is emptied for a new source). Passing back what `onAnnotationsChange` gave you changes nothing. Changing `annotate` reloads the same source and keeps the user's annotations.
- `onAnnotationsChange(list, change)` runs after every change by the user or by `addAnnotation` / `updateAnnotation` / `removeAnnotation`, with the **whole** list. It does **not** run for `setAnnotations` or the initial list: that is you loading data.
- `addAnnotation` fills in `id`, `color`, `author` and the timestamps, and throws a `TypeError` that says what is wrong when the annotation is invalid. `updateAnnotation` returns `null` for an unknown id (`comment: ''` removes the comment), `removeAnnotation` returns `false`.
- The list belongs to the document: it stays when the same source is reloaded (for instance when you change `annotate`), and is emptied when you load a different one. Before a document has loaded, `getAnnotations()` returns the list it will start with and `addAnnotation()` returns `null`.
- **Everything that comes in is validated**: types, finite numbers within a sane range, hex colours only, `id` up to 128 characters, `comment` up to 5 000, `quote` up to 2 000, `author` up to 200, up to 500 rectangles per annotation and 5 000 annotations per document, a `page` that exists. The whole document is bounded too: 20 000 rectangles in total (every one is a DOM element). `setAnnotations`, the `annotations` option and the `annotations` prop skip invalid, duplicate and over-limit entries, or a value that is not an array, instead of failing: `setAnnotations` returns `{ loaded, skipped }` and `onWarning` gets one `annotations/invalid` warning that says why (the option and the prop warn the same way, and a prop that is not an array is treated as empty). Entries for a page beyond the last one are skipped with that warning, once per load. Unknown fields are dropped. An unusable `annotate.color` or `annotate.author` is ignored with an `annotations/option` warning. When the user's action would pass a limit (too many annotations or highlighted lines), nothing is added and `onWarning` gets `annotations/limit`; a selection over several pages is added entirely or not at all.
- Comment text, author names and quotes are only ever shown with `textContent`, never parsed as HTML, so `<img src=x onerror=…>` in a comment is displayed as those characters.
- The helpers `parseAnnotation`, `parseAnnotationList` and the coordinate functions (`rectToDisplay`, `rectFromDisplay`, `pageRectToCss`, `cssRectToPage`) are exported from `omni-doc-viewer` for your own tooling.

#### Keyboard

Highlights and notes are buttons: **Tab** reaches them (a highlight's button is invisible until focused unless it has a comment), **Enter** or **Space** opens the comment, **Escape** closes it and puts focus back in the page. With text selected, **Alt+Shift+H** highlights it and **Alt+Shift+C** opens the comment box, so the menu is not mouse-only; they act only while focus is in the viewer (or on the page body with the selection inside the viewer), never while it is in another control of your application. In note mode **Escape** leaves the mode, and it closes the selection menu; the viewer takes the key only when it has one of those to dismiss. The comment box keeps Tab inside it while it is open and has a visible label. A comment you have started typing is not lost by scrolling, resizing (a phone's keyboard) or clicking elsewhere: the box stays (pinned to the edge of the screen if its highlight scrolls away) until you save, press Escape or choose Cancel.

The menu and the comment box are shown above everything else, also in **fullscreen** (they move into the fullscreen element and back), and they use the viewer's colours: the theme and every `--odv-*` custom property set on the viewer or above it.

#### Printing, search and thumbnails

- **Printing:** highlights are not in the PDF file, so a document with highlights is printed like a watermarked one: every page is rendered to an image at about 150 dpi (one page at a time) with the highlights painted in, instead of printing the original file. That is slower than the direct print and the printed text is no longer selectable. Notes and comment markers are not printed. If a page cannot be rendered and there is no watermark, `onWarning` gets `print/annotations-skipped` and the original file is printed without the highlights. With a [watermark](#watermark) a failure follows the watermark's rule instead: `print/watermark-failed` and **nothing is printed** (never an unmarked copy).
- **Search:** highlights are drawn with a *multiply* blend above the text layer and the default colour is green, so a yellow/orange search match underneath stays visible through them.
- **Thumbnails** do not show annotations.

#### Limits

PDF only in this version (the option is ignored for other formats). The annotations live in memory and in your own storage, not in the PDF; there is no freehand drawing, underline or strike-through, and no replies or threads. A highlight follows the text layer, so a scanned PDF without text cannot be highlighted by selection (use `addAnnotation` with your own rectangles). Changing `annotate` in React reloads the document (the annotations stay).


### Thumbnails sidebar

```tsx
<DocViewer source={file} pagination thumbnails />                              // toggle in the toolbar
<DocViewer source={file} pagination thumbnails={{ defaultOpen: true, width: 100 }} />
```

Thumbnails are rendered lazily as they scroll into view and evicted when far away, so a 500-page PDF costs nothing until you open the sidebar. PDFs and TIFFs get real rasterized thumbnails (one at a time, cached); other formats show a scaled, inert copy of the page, made again (after a short quiet time) when the page changes, so a PowerPoint chart that the engine draws a moment after load shows up in its thumbnail. The current page is highlighted and kept in view; clicking jumps to it. Under 560px the sidebar overlays the document. From the core: `createThumbnailStrip(controller, { container, width })`.

### Outline sidebar

```tsx
<DocViewer source={file} pagination outline />                              // toggle in the toolbar
<DocViewer source={file} pagination outline={{ defaultOpen: true, width: 280 }} />
```

The outline is the document's table of contents. Where it comes from:

| Format | Entries |
|---|---|
| PDF | The bookmarks (`/Outlines`), nested as authored. Named and explicit destinations are resolved to pages (and to the position on the page when the destination gives one). A bookmark that links to a URL opens it in a new tab (`noopener,noreferrer`); one whose target can't be resolved stays as a plain label. |
| Word (`.docx`) | Paragraphs with a heading style (Heading 1–9, or any style that has an outline level), nested by level, with the page they are on. An outline level set directly on a single paragraph (not through a style) is not detected. |
| Markdown | `h1`–`h6`, nested by level. |
| PowerPoint | A flat list of slide titles (the title placeholder of each slide). Slides without a title are skipped. |
| EPUB | The book's own table of contents, nested as authored: the EPUB 3 navigation document (`<nav epub:type="toc">`), else the EPUB 2 NCX (`navPoint`s). Each entry jumps to its chapter and to the anchor inside it. Entries that point at a missing or non-linear chapter, or at a web address, stay as plain labels (external links are never opened). Titles are plain text, nesting is capped at 10 levels and 5,000 entries. A book with neither falls back to the `h1`/`h2` headings of its chapters. |

The toolbar button only appears when the document has at least one entry (`getState().capabilities.outline`). The tree is keyboard accessible (<kbd>↑</kbd>/<kbd>↓</kbd> move, <kbd>→</kbd>/<kbd>←</kbd> expand, collapse or step to the parent, <kbd>Home</kbd>/<kbd>End</kbd> jump, <kbd>Enter</kbd>/<kbd>Space</kbd> open an entry), the entry for the current page is highlighted (`aria-current`) and kept in view, and long titles are truncated with the full text in a tooltip. Only one sidebar is open at a time, and under 560px it overlays the document like the thumbnails. The label is `labels.outline`.

From the core, bind a tree to any controller:

```ts
import { createViewer, createOutlineTree } from 'omni-doc-viewer'

const tree = createOutlineTree(viewer, {
  container: document.getElementById('outline')!,      // contents replaced; style it like any sidebar
  labels: { label: 'Table of contents', untitled: 'Untitled' },   // optional
})
// or build your own UI from the data:
const items = await viewer.getOutline()                 // OutlineItem[] — { title, level, page?, url?, children }
await viewer.goToOutlineItem(items[0])                  // go to its page and scroll to it, or open its url
tree.destroy()
```

### Theming, dark mode & CSP

```tsx
<DocViewer source={file} pagination theme="dark" />   // or "light" | "auto" (follows prefers-color-scheme)
```

The viewer is styled entirely through `--odv-*` custom properties (toolbar, stage, page shadow, inputs, highlights, text colours), defined with zero-specificity `:where()` selectors so your own rules always win:

```css
.my-viewer { --odv-accent: #e11d48; --odv-bg: #0b0b0d; --odv-toolbar-bg: #17171a; }
/* Render PDF/image pages dark too (they are white by default): */
.my-viewer { --odv-page-filter: invert(0.9) hue-rotate(180deg); }
```

Tokens: `--odv-font`, `--odv-bg`, `--odv-fg`, `--odv-fg-muted`, `--odv-border`, `--odv-toolbar-bg`, `--odv-toolbar-fg`, `--odv-toolbar-hover`, `--odv-toolbar-active`, `--odv-input-bg`, `--odv-input-border`, `--odv-accent`, `--odv-accent-ring`, `--odv-accent-text`, `--odv-accent-strong`, `--odv-focus`, `--odv-page-bg`, `--odv-page-shadow`, `--odv-page-filter`, `--odv-highlight`, `--odv-highlight-active`, `--odv-selection`, `--odv-link` (spreadsheet links), `--odv-surface`, `--odv-surface-alt`, `--odv-error`, and the syntax colours `--odv-code-comment`, `--odv-code-keyword`, `--odv-code-string`, `--odv-code-number`, `--odv-code-title`, `--odv-code-attr`, `--odv-code-builtin`, `--odv-code-addition`, `--odv-code-deletion`. When no `theme` is passed nothing is tagged and the light defaults apply.

**Accent tokens.** `--odv-accent` is your brand colour for borders and fills. Three more tokens are derived from it, so setting only `--odv-accent` recolours everything, and each can be set on its own: `--odv-accent-text` (accent used as *text or icon*: links in Markdown, EPUB and RTF, the pressed toolbar button, the current outline entry; default: the accent darkened 30% in the light theme, lightened 30% in the dark one, to reach 4.5:1), `--odv-accent-strong` (a fill under white text, such as the password button; default: the accent darkened 30%) and `--odv-focus` (the keyboard focus ring; default `--odv-accent-text`). They are computed where they are used, so `--odv-accent` can be set on the viewer or any ancestor. Choose an accent that is dark enough for white text, or set `--odv-accent-strong` yourself.

**Visible changes to the default look** (made for WCAG AA contrast): `--odv-fg-muted` is darker (`#636368` light, `#9a9aa2` dark), `--odv-input-border` is darker (`#8a8a90` light, `#8a8a94` dark) so field borders are visible, links in Markdown, EPUB and RTF and the pressed-button colour are a darker shade of the accent, and keyboard focus now draws a 2 px outline. If you override these tokens, check your own contrast.

**Content Security Policy.** Stylesheets are injected through constructable stylesheets (`adoptedStyleSheets`), which CSP `style-src` doesn't restrict; where that API is missing they fall back to `<style>` elements carrying your nonce: `<DocViewer styleNonce={nonce} />` or `renderDocument({ styleNonce })` / `setStyleNonce(nonce)`. Inline styles are set through the CSSOM (`element.style.x = …`), which is likewise CSP-clean. The pdf.js worker needs `worker-src` to allow its URL (or `blob:` when a CDN fallback is used); so do the [spreadsheet worker](#the-spreadsheet-worker) and the [TIFF worker](#the-tiff-worker).

### Customizing the toolbar & translations

```tsx
<DocViewer
  source={file}
  pagination
  labels={{ nextPage: 'Weiter', previousPage: 'Zurück', download: 'Herunterladen', matches: (c, t) => `${c} von ${t}` }}
  toolbarItems={{ print: false, viewMode: false }}
  toolbarExtra={<button onClick={share}>Share</button>}
/>

// Or take over the whole bar and reuse the default one where you like:
<DocViewer
  source={file}
  pagination
  renderToolbar={({ state, controller, defaultToolbar }) => (
    <header className="my-bar">
      <span>{state.page} / {state.pageCount}</span>
      {defaultToolbar}
      <button onClick={() => controller?.fitWidth()}>Fit</button>
    </header>
  )}
/>
```

`labels` is **one object for every string the viewer shows**: the toolbar, find bar and password prompt, plus the text the renderers put on the page (table notices, accessible names, in-page fallbacks). Pass only the keys you want to change; `DEFAULT_LABELS` is exported if you prefer to spread and override. A **rotate** button appears automatically for formats that support rotation (PDF, images).

**Toolbar, find bar and password prompt**

| Key | Default |
|---|---|
| `toolbar` | `Document navigation` |
| `previousPage` / `nextPage` | `Previous page` / `Next page` |
| `pageNumber` | `Page number` |
| `searchWithShortcut(shortcut)` | `Search (Ctrl+F)`, or `Search (⌘F)` on macOS (tooltip of the Search button) |
| `zoomIn` / `zoomOut` / `resetZoom` | `Zoom in` / `Zoom out` / `Reset zoom` |
| `resetZoomAt(percent)` | `Reset zoom, now 125%` (the name of the zoom button, which shows the zoom) |
| `fitWidth` / `fitPage` | `Fit width` / `Fit page` |
| `fullscreen` / `exitFullscreen` | `Fullscreen` / `Exit fullscreen` |
| `rotate` | `Rotate` |
| `thumbnails` / `outline` | `Thumbnails` / `Outline` (sidebar buttons and sidebar names) |
| `search` / `download` / `print` | `Search` / `Download` / `Print` |
| `singlePage` / `continuous` | `Single page` / `Continuous` |
| `switchToContinuous` / `switchToSinglePage` | `Switch to continuous scrolling` / `Switch to single page` |
| `loading` | `Loading document…` |
| `loadingProgress(percent)` | `Loading document… 40%` |
| `error(message)` | `Could not display document: …` |
| `searchPlaceholder` | `Find in document` |
| `nextMatch` / `previousMatch` / `closeSearch` | `Next match` / `Previous match` / `Close search` |
| `noMatches` | `No matches` |
| `matchCase` / `wholeWord` | `Match case` / `Whole word` |
| `matches(current, total)` | `3 / 12` |
| `passwordTitle` | `This document is password-protected` |
| `passwordIncorrect` | `Incorrect password, please try again` |
| `passwordPlaceholder` / `passwordSubmit` / `passwordCancel` | `Password` / `Open` / `Cancel` |
| `documentLabel` | `Document` (name of the viewer region when the file has no name) |
| `documentLoaded(type, pageCount?)` | `PDF document loaded, 12 pages.` (spoken) |
| `pageChanged(page, total)` | `Page 3 of 12` (spoken) |
| `searchResult(current, total)` | `3 of 12` (spoken; `noMatches` when there are none) |
| `zoomChanged(percent)` | `Zoom 125%` (spoken) |

**Renderer messages** (`RenderMessages`, the same keys work in the core, see below)

| Key | Default | Where |
|---|---|---|
| `locale` | the browser's | BCP 47 tag (`'de'`) used to format the numbers in `rowsShown`. |
| `pageLabel(page)` | `Page 3` | Accessible name of a PDF / TIFF page, a thumbnail, and a printed TIFF image. |
| `pageOfLabel(page, total)` | `Page 3 of 12` | Accessible name of a page region in the viewer (PDF, Word, TIFF pages). |
| `slideOfLabel(slide, total)` | `Slide 3 of 12` | Accessible name of a slide region (PowerPoint). |
| `thumbnailsLabel` | `Page thumbnails` | Accessible name of the thumbnail list. |
| `sectionLabel(section)` | `Section 2` | Accessible name of an EPUB section. |
| `rowsShown(shown, total, locale?)` | `Showing first 1,000 of 2,500 rows` | Notice under a CSV / spreadsheet cut at its row cap (also printed). |
| `csvData` | `CSV data` | Accessible name of a CSV table. |
| `hiddenSheet` | `Hidden sheet` | Tooltip of a hidden sheet's tab (`xlsx.showHiddenSheets`). |
| `imageAlt` | `Image document` | Alt text of an image that has no file name (the file name, or the `alt` option, wins). |
| `videoLabel` / `audioLabel` | `Video` / `Audio` | Accessible name of a player when the file has no name. |
| `htmlTitle` | `HTML document` | Title of the iframe showing an HTML document. |
| `tiffPageImage(page)` | `TIFF page 1` | Accessible name of a decoded TIFF page. |
| `tiffPageFailed` | `This TIFF page could not be decoded.` | Shown instead of a TIFF page that fails. |
| `tiffUnsupportedCompression(code)` | `Unsupported TIFF compression (34712).` | Same, for each reason: |
| `tiffUnsupportedSampleFormat` | `Unsupported TIFF sample format.` | |
| `tiffPlanar` | `Planar (separate-plane) TIFF is not supported.` | |
| `tiffTooLarge` | `This TIFF page needs too much memory to decode.` | |
| `tiffNoData` | `This TIFF page has no image data.` | |
| `tiffInvalidTiles` / `tiffOversizedTiles` / `tiffMissingTiles` | `This TIFF page has invalid tiles.` / `…has oversized tiles.` / `…is missing tiles.` | |
| `tiffDataOutsideFile` | `The image data of this TIFF page lies outside the file (is it truncated?).` | |
| `tiffPrintFailed(page)` | `Page 2 could not be decoded.` | Printed in place of a TIFF page that fails. |
| `epubSectionUnreadable` | `This section is too large or could not be read.` | EPUB section placeholders. |
| `epubSectionUnparsable` | `This section could not be parsed.` | |
| `epubSectionFailed` | `This section could not be displayed.` | |
| `rtfEmpty` | `This document has no readable text.` | RTF without text. |
| `rtfTruncated` | `The rest of this very large document is not shown.` | RTF cut for size. |
| `outlineLabel` | `Document outline` | Accessible name of the outline tree (`<DocViewer>` uses `labels.outline` for the sidebar and tree). |
| `outlineUntitled` | `Untitled` | Outline entry without a title. |

Developer-facing text stays English and stable: `Error` / `RenderError` messages and `onWarning` warnings are never translated.

A German example, including the renderer messages:

```tsx
<DocViewer
  source={file}
  pagination
  thumbnails
  outline
  labels={{
    // toolbar & find bar
    previousPage: 'Vorherige Seite', nextPage: 'Nächste Seite', download: 'Herunterladen', print: 'Drucken',
    search: 'Suchen', searchPlaceholder: 'Im Dokument suchen', noMatches: 'Keine Treffer',
    matches: (c, t) => `${c} von ${t}`,
    loading: 'Dokument wird geladen…', error: (m) => `Dokument konnte nicht angezeigt werden: ${m}`,
    // what the renderers print on the page
    locale: 'de',
    pageLabel: (n) => `Seite ${n}`,
    sectionLabel: (n) => `Abschnitt ${n}`,
    rowsShown: (shown, total, locale) => `Die ersten ${shown.toLocaleString(locale)} von ${total.toLocaleString(locale)} Zeilen werden angezeigt`,
    csvData: 'CSV-Daten',
    hiddenSheet: 'Ausgeblendetes Blatt',
    imageAlt: 'Bilddokument',
    htmlTitle: 'HTML-Dokument',
    tiffPageFailed: 'Diese TIFF-Seite konnte nicht dekodiert werden.',
    rtfEmpty: 'Dieses Dokument enthält keinen lesbaren Text.',
    outlineUntitled: 'Ohne Titel',
  }}
/>
```

Changing a toolbar string never touches the document. The renderer messages are part of the rendered page, so changing one of **them** (e.g. switching language at runtime) re-renders the document, which returns to its first page. Messages are compared by what they say, not by identity, so inline arrow functions like the ones above do not reload on every render. Without React, pass `messages` to `renderDocument()` / `createViewer()` / `viewer.load()`, and the `createThumbnailStrip` / `createOutlineTree` widgets pick the same strings up from the controller:

```ts
import { createViewer, createOutlineTree, DEFAULT_MESSAGES, type RenderMessages } from 'omni-doc-viewer'

const messages: Partial<RenderMessages> = { ...germanMessages, pageLabel: (n) => `Seite ${n}` }
const viewer = createViewer({ host, messages })
createOutlineTree(viewer, { container })   // uses messages.outlineLabel / outlineUntitled
```

`DEFAULT_MESSAGES` (the English defaults) and `resolveMessages(...partials)` are exported for custom renderers, which receive the partial as `input.options.messages`.

---

## Vue

```bash
npm install omni-doc-viewer vue   # Vue >= 3.3
```

```vue
<script setup lang="ts">
import { ref } from 'vue'
import { DocViewer, type DocViewerInstance } from 'omni-doc-viewer/vue'

const file = ref<File | string>('/docs/report.pdf')
const viewer = ref<DocViewerInstance | null>(null)
</script>

<template>
  <input type="file" @change="(e) => (file = (e.target as HTMLInputElement).files![0]!)" />
  <button @click="viewer?.nextPage()">Next page</button>

  <DocViewer
    ref="viewer"
    :source="file"
    pagination
    height="70vh"
    :pdf="{ scale: 2 }"
    @load="(meta) => console.log(meta.type, meta.pageCount)"
    @error="(err) => console.error(err)"
    @page-change="(page, total) => console.log(page, total)"
  />
</template>
```

`DocViewer` is a plain `defineComponent` (no `.vue` file, so nothing to compile) and has the same props as the [React component](#props) except the toolbar-related ones (see [what the wrappers do not include](#what-the-vue-svelte-and-element-wrappers-do-not-include)). It renders in `onMounted`, so it is inert during server-side rendering (use it inside `<ClientOnly>` in Nuxt only if you hit a bundler edge). Unmounting destroys the viewer. Edits inside a reactive `pdf` / `labels` / ... object are noticed too.

**When does it load again?** Exactly these changes reload the document: a different `source` (compared by identity), `type`, `theme`, `initialViewMode`, `initialZoom`, `gestures`, any *value* inside `pdf` / `pptx` / `docx` / `csv` / `xlsx` / `tiff` / `html` / `code` / `limits` (compared by value, so a fresh object literal with the same values does not), and a change in the text of the renderer strings in `labels` (compared by what they say, so inline functions do not). Flipping `pagination` rebuilds the viewer (a different layout) and loads again, keeping a numeric zoom. Nothing else reloads: callbacks, `watermark` (repainted in place), `height`, `styleNonce`, `statusOverlay`, the loading / error / password texts in `labels`, and `fetchOptions` / `renderers` / `fallback` on their own (they are read the next time a document loads). A `pdf.password` that is a function never counts as a change.

| Prop | Type | Default | Notes |
|---|---|---|---|
| `source` | `string \| File \| Blob \| ArrayBuffer \| Uint8Array \| Response \| { base64 }` | none | Nothing is shown (and nothing loaded) without one. |
| `type` | `DocType` | auto-detected | Skip detection. |
| `renderers`, `fallback` | as in React | | Custom renderers for this viewer. |
| `fetchOptions` | `RequestInit \| (url) => RequestInit` | | Headers / credentials for URL sources. |
| `pagination` | `boolean` | `false` | A scrollable viewport with page-by-page or continuous layout, zoom, gestures and keyboard shortcuts. |
| `initialViewMode` | `'paged' \| 'continuous'` | `'paged'` | |
| `initialZoom` | `number \| 'fit-width' \| 'auto'` | `'auto'` | |
| `gestures` | `boolean` | `true` | Pinch / Ctrl+wheel zoom, swipe to flip pages. |
| `height` | `number \| string` | `'80vh'` | Height of the viewport when `pagination` is on. |
| `watermark` | `string \| WatermarkOptions` | | Repaints in place. |
| `theme` | `'light' \| 'dark' \| 'auto'` | | |
| `keyboardShortcuts` | `boolean` | `true` | `false` takes no key at all (see [Accessibility](#accessibility)). Plain keys typed in a form field or text widget, and IME composition, are never shortcuts; <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>P</kbd> and zoom still work in a field. |
| `ariaLabel` | `string` | file name, else `'Document'` | Accessible name of the viewer, which is a `role="region"`. |
| `alt` | `string` | file name | Alt text of an image document; `''` marks it decorative. Changing it loads again. |
| `annotate` | `AnnotateOptions` | | [Highlights and comments](#annotations-highlights-and-comments) on a PDF (`{ enabled: true }`). Changing it loads again; the annotations stay. |
| `annotations` | `Annotation[]` | | The saved annotations: taken over with each new `source` and when their content changes (an equal list does nothing). |
| `styleNonce` | `string` | | CSP nonce for the injected stylesheets. |
| `labels` | `Partial<DocViewerLabels>` | English | Translate the renderers' text and the loading / error / password states. |
| `statusOverlay` | `boolean` | `true` | Turn off to draw your own loading / error UI from `stateChange`. The built-in password form is then off too: pass `pdf.password`, or an encrypted PDF ends in the normal error state. |
| `pdf`, `pptx`, `docx`, `csv`, `xlsx`, `tiff`, `html`, `code`, `limits` | as in React | | [Per-format tuning](#configuration--per-format-tuning). |

Events (emit names are camelCase; `@page-change` and `@pageChange` both work in templates):

| Event | Arguments |
|---|---|
| `load` | `(meta: RenderMeta)` |
| `error` | `(error: Error)` |
| `warning` | `(warning: RenderWarning)` |
| `progress` | `(loaded: number, total?: number)` |
| `pageChange` | `(page: number, total: number)` |
| `selectionChange` | `(selection: DocumentSelection \| null)` |
| `stateChange` | `(state: ViewerState)` |
| `annotationsChange` | `(list: Annotation[], change: AnnotationChange)` |
| `formChange` | `(values: Record<string, PdfFormValue>)` ([PDF forms](#pdf-forms)) |

Methods (on a template ref; safe to call before the document has loaded): `goToPage`, `nextPage`, `prevPage`, `getPage`, `getPageCount`, `setZoom`, `zoomIn`, `zoomOut`, `resetZoom`, `fitWidth`, `fitPage`, `rotate`, `setRotation`, `setViewMode`, `toggleViewMode`, `search`, `findNext`, `findPrev`, `clearSearch`, `print`, `download`, `getOutline`, `goToOutlineItem`, `getText`, `getSelection`, `getAnnotations`, `setAnnotations`, `addAnnotation`, `updateAnnotation`, `removeAnnotation`, `setAnnotationTool`, `getFormFields`, `getFormValues`, `setFormValues`, `getFilledBytes`, `getState`, `subscribe`, `toggleFullscreen`, `getController`, `getElement`. They are the same as the [React `ref` handle](#imperative-api-ref).

---

## Svelte

```bash
npm install omni-doc-viewer
```

No extra package and no compiler plugin: `docViewer` is a [Svelte action](https://svelte.dev/docs/svelte/use), which is just a function `(node, options) => { update, destroy }`, so it works in Svelte 4 and Svelte 5 alike.

```svelte
<script lang="ts">
  import { docViewer, type ViewerController } from 'omni-doc-viewer/svelte'

  let file: File | string = '/docs/report.pdf'
  let controller: ViewerController | null = null
  let page = 1
</script>

<button on:click={() => controller?.nextPage()}>Next page {page}</button>

<div
  style="height: 70vh"
  use:docViewer={{
    source: file,
    pagination: true,
    pdf: { scale: 2 },
    onController: (c) => (controller = c),
  }}
  on:load={(e) => console.log(e.detail.type, e.detail.pageCount)}
  on:error={(e) => console.error(e.detail)}
  on:pagechange={(e) => (page = e.detail.page)}
/>
```

In Svelte 5 use `onload={...}` / `onpagechange={...}` instead of `on:load`; the action is the same. The options object is read again whenever it changes (`update`): a new `source` or a changed tuning value loads again, `watermark`, `height`, callbacks and the rest apply in place. The element you put the action on keeps its own class and style (give it a height when using `pagination`); the viewer is added inside it and removed again on destroy.

The options are the [Vue props](#vue) (`source`, `type`, `pagination`, `height`, `labels`, `pdf`, ...) plus callbacks: `onLoad`, `onError`, `onWarning`, `onProgress`, `onPageChange`, `onSelectionChange`, `onStateChange`, `onAnnotationsChange`, `onFormChange`, and `onController(controller | null)`, which hands you the controller (`goToPage()`, `search()`, `print()`, ...) once the viewer exists and `null` when it is destroyed.

Events are `CustomEvent`s fired on the element (they do not bubble): `load` (`detail`: the `RenderMeta`), `error` (the `Error`), `progress` (`{ loaded, total }`), `pagechange` (`{ page, total }`), `warning`, `selectionchange`, `statechange`, `annotationschange` (`{ annotations, change }`), `formchange` (the values). `DocViewerEvent<'load'>` and friends type them.

---

## Web component (any framework / plain HTML)

`<omni-doc-viewer>` is a standard custom element, so it works in plain HTML, Angular, Solid, Lit, Astro, Alpine, htmx pages, or any framework with custom-element support.

```bash
npm install omni-doc-viewer
```

```html
<script type="module">
  import 'omni-doc-viewer/element/define'   // registers <omni-doc-viewer>
</script>

<omni-doc-viewer src="/docs/report.pdf" pagination height="600" theme="auto"></omni-doc-viewer>
```

Without a bundler, load it from a CDN that rewrites bare imports (the viewer's engines are dependencies it loads on demand), for example `import 'https://esm.sh/omni-doc-viewer/element/define'`.

Choose the tag yourself (or register it later, once) with `defineDocViewerElement`:

```ts
import { defineDocViewerElement } from 'omni-doc-viewer/element'

defineDocViewerElement('my-doc-viewer')   // default: 'omni-doc-viewer'
```

Importing `omni-doc-viewer/element` has **no side effects** (it is also safe on a server: `defineDocViewerElement()` does nothing there). Only `omni-doc-viewer/element/define` registers the default tag, and it is the only file marked in `sideEffects`, so bundlers keep it.

**Attributes** (simple values; every attribute also has a property):

| Attribute | Property | Notes |
|---|---|---|
| `src` | `src` / `source` | A URL. |
| `type` | `type` | Skip format detection. |
| `theme` | `theme` | `light`, `dark` or `auto`. |
| `pagination` | `pagination` | Boolean attribute: present means on (`pagination="false"` means off). |
| `initial-view-mode` | `initialViewMode` | `paged` or `continuous`. |
| `initial-zoom` | `initialZoom` | `auto`, `fit-width` or a number such as `1.25`. An empty or non-positive value counts as not set (the default `auto` applies). |
| `gestures` | `gestures` | On by default; `gestures="false"` turns it off. |
| `height` | `height` | A number means px (`600`), or any CSS length (`70vh`). |
| `watermark` | `watermark` | Text. |
| `style-nonce` | `styleNonce` | CSP nonce for the injected stylesheets. |
| `status-overlay` | `statusOverlay` | `status-overlay="false"` hides the built-in loading / error / password states (an encrypted PDF then needs `pdf.password`, or ends in the error state). |
| `keyboard-shortcuts` | `keyboardShortcuts` | On by default; `keyboard-shortcuts="false"` takes no key at all. |
| `alt` | `alt` | Alt text of an image document. |

**Properties only** (objects and files): `source` (also `File`, `Blob`, `ArrayBuffer`, `Uint8Array`, `Response`, `{ base64 }`), `fetchOptions`, `renderers`, `fallback`, `labels`, `watermark` as an object, `ariaLabel` (the accessible name of the viewer region; it replaces the browser's own `ariaLabel` property on this element), `annotate`, `annotations`, and the per-format tuning `pdf`, `pptx`, `docx`, `csv`, `xlsx`, `tiff`, `html`, `code`, `limits`.

```js
const viewer = document.querySelector('omni-doc-viewer')
viewer.fetchOptions = { headers: { Authorization: `Bearer ${token}` } }
viewer.pdf = { scale: 2 }
viewer.source = fileInput.files[0]            // a File, Blob or bytes
viewer.addEventListener('load', (e) => console.log(e.detail.type, e.detail.pageCount))
viewer.nextPage()
```

Several property writes in the same task cause one load. Reloading follows the same rules as [Vue](#vue) (see *When does it load again?* there; the same rules apply to the Svelte action's `update`). Properties set before the element is defined are picked up when it is.

**Events** are `CustomEvent`s that do not bubble: `load` (`detail`: the `RenderMeta`), `error` (the `Error`), `progress` (`{ loaded, total }`), `pagechange` (`{ page, total }`), `warning`, `selectionchange`, `statechange` (the `ViewerState`), `annotationschange` (`{ annotations, change }`) and `formchange` (the field values). `viewer.addEventListener('load', (e) => ...)` is typed in TypeScript, and `HTMLElementTagNameMap` knows `'omni-doc-viewer'`.

**Methods** are the controller's: `goToPage`, `nextPage`, `prevPage`, `setZoom`, `zoomIn`, `fitWidth`, `rotate`, `toggleViewMode`, `search`, `findNext`, `print`, `download`, `getText`, `getState`, `getController`, ... (the same list as [Vue](#vue)). They are safe to call before the document has loaded.

**Lifecycle.** The viewer is built when the element is connected and destroyed when it is removed from the page. Two limits to know:

- A move to another parent in the same task (`parent.appendChild(el)`) keeps the viewer, but a real removal does not: if you remove the element and put it back after an `await` (or any later task), it is destroyed in between, so the document **loads again** (and the page, zoom and search are back to the start).
- Moving the element into **another document** (an iframe or a popup window) is not supported. The viewer, its stylesheets and its print frame belong to the document the element was first connected in; create a new element in the other document instead.

Rendering needs the browser, so the element is inert on a server.

**Why light DOM and not shadow DOM?** The library adds its stylesheets to the document (`document.adoptedStyleSheets`, or a `<style>` tag with your CSP nonce), and the print frame copies those same sheets. A shadow root would not see them, so the viewer would have to inject everything again per element and keep the two in sync; theme tokens (`--odv-*`) and your own CSS would also be unable to reach inside. In the light DOM the viewer styles itself, you can restyle it with ordinary CSS and the `--odv-*` variables, and `styleNonce` keeps working. The cost is that the page's global CSS can reach the viewer's markup, like it can with the React and Vue versions.

### What the Vue, Svelte and element wrappers do not include

They are a thin shell over the framework-agnostic [`createViewer`](#createvieweroptions--the-viewer-controller), and they ship **without the React toolbar, the thumbnail sidebar and the outline sidebar**. You get the scrollable viewport (`pagination`), keyboard shortcuts (arrows, PageUp/PageDown, Home/End, Ctrl/Cmd +/-/0, Ctrl/Cmd+P, `f`), pinch and swipe gestures, the loading / error / password states, and every controller method, so you build the buttons you want with your own UI. Of the [accessibility](#accessibility) features they have the labelled region (`ariaLabel`), `role="document"` on the scroll area, `alt`, `keyboardShortcuts` and the same typing / IME rules for shortcuts; the live announcements (page, search result, zoom), the find bar and the toolbar's roving focus belong to the React toolbar and are not included. `getOutline()`, `search()` and the other data methods work as in React. The core also exports `createThumbnailStrip` and `createOutlineTree` if you want the sidebars.

---

## Core API (framework-agnostic)

```ts
import {
  renderDocument,
  detect,
  detectFromExtension,
  detectFromBytes,
  normalizeSource,
  setPdfWorkerSrc,
  UnsupportedFormatError,
  FormatDetectionError,
} from 'omni-doc-viewer'
```

### `renderDocument(options)`

Detects the format, lazy-loads the matching engine, renders into `container`, and returns a handle.

```ts
function renderDocument(options: RenderOptions): Promise<RenderResult>
```

| Option | Type | Notes |
|---|---|---|
| `container` | `HTMLElement` | **required** — its contents are replaced. |
| `source` | `DocSource` | **required** — URL, `File`, `Blob`, `ArrayBuffer`, `Uint8Array`. |
| `type` | `DocType` | Optional override; skips detection. |
| `signal` | `AbortSignal` | Cancel an in-flight render ([details](#cancellation--timeouts)). |
| `fetchOptions` | `RequestInit \| (url) => RequestInit` | Headers/credentials for URL sources. |
| `onProgress` | `(loaded, total?) => void` | Download progress. |
| `onNavigate` | `(page: number) => void` | An internal PDF link/named action asked to go to `page`. Default: scroll that page into view (the viewer controller routes it to `goToPage`). |
| `onError` | `(error: Error) => void` | Called on failure; the promise also rejects. |
| `onWarning` | `(warning: RenderWarning) => void` | Called for recoverable problems (see [Warnings](#warnings--diagnostics)). |
| `pdf` | `PdfTuning` | PDF tuning: scale, text layer, worker, fonts, password. |
| `pptx` | `{ width?, height?, showHiddenSlides? }` | Slide size; hidden slides. |
| `docx` | `DocxTuning` | Word options (headers, footers, comments, changes, page breaks). |
| `csv` | `{ delimiter?, maxRows? }` | Delimiter override; row cap (default 200 000). |
| `xlsx` | `{ showHiddenSheets?, showHiddenCells?, maxRows?, worker?, workerSrc? }` | Hidden sheets; hidden rows/columns; per-sheet row cap; the [worker](#the-spreadsheet-worker). |
| `tiff` | `{ worker?, workerSrc? }` | Decode pages in a Web Worker; its script URL ([details](#the-tiff-worker)). |
| `html` | `{ sanitize?, height? }` | HTML sanitization & iframe height. |
| `code` | `{ highlight?, language?, maxHighlightLength? }` | Syntax highlighting for code, JSON and Markdown fences. |
| `limits` | `{ maxUncompressedBytes?, maxCompressionRatio? }` | Zip-bomb limits (default 1 GiB inflated, ratio 200); see [Security](#security). |
| `renderers` | `Record<string, loader \| registration>` | Custom / overriding renderers. |
| `fallback` | `AnyDocType \| loader` | Render undetectable input with this type/loader. |
| `messages` | `Partial<RenderMessages>` | Translations of the text renderers put on the page ([details](#customizing-the-toolbar--translations)). |
| `annotate`, `annotations`, `onAnnotationsChange` | see [Annotations](#annotations-highlights-and-comments) | PDF highlights and comments; the handle then has `getAnnotations()`, `setAnnotations()`, `addAnnotation()`, `updateAnnotation()`, `removeAnnotation()` and `setAnnotationTool()`. |

```ts
const view = await renderDocument({
  container: document.getElementById('viewer')!,
  source: file,
  pdf: { scale: 2 },
})
```

> `renderDocument` runs **in the browser only**. On the server it throws a clear error — defer to the client (see [Next.js / SSR](#nextjs--ssr)).

### `createViewer(options)` — the viewer controller

Everything `<DocViewer pagination>` does — page tracking, paged/continuous layout, zoom, rotation, keyboard navigation, download/print, search — lives in a framework-agnostic controller. Use it directly from Vue, Svelte, Angular or vanilla JS and get feature parity with the React component:

```ts
import { createViewer } from 'omni-doc-viewer'

const viewer = createViewer({
  host: document.getElementById('host')!,          // the document renders here
  scrollElement: document.getElementById('stage')!, // scroll container (defaults to the nearest scrollable ancestor)
  pagination: true,
  initialViewMode: 'paged',
  onPageChange: (page, total) => label.textContent = `${page} / ${total}`,
  onLoad: (meta) => console.log(meta),
})

await viewer.load(file)            // or a URL, Blob, bytes, Response, { base64 }
viewer.nextPage()
viewer.fitWidth()
viewer.subscribe((state) => render(state))   // state: page, pageCount, zoom, rotation, viewMode, status, progress, capabilities…
stage.addEventListener('keydown', (e) => viewer.handleKeyDown(e))   // arrows / Page / n p / Home / End, + - 0 (with or without Ctrl/⌘)
// later
viewer.destroy()
```

`ViewerState`:

```ts
interface ViewerState {
  status: 'idle' | 'loading' | 'loaded' | 'error'
  error: Error | null
  type?: DocType
  meta?: RenderMeta
  filename?: string                         // of the loaded document, when known
  page: number; pageCount: number
  zoom: number; rotation: 0 | 90 | 180 | 270
  viewMode: 'paged' | 'continuous'
  progress?: { loaded: number; total?: number }
  search: { query: string; status: 'idle' | 'searching' | 'done'; total: number; current: number; caseSensitive: boolean; wholeWord: boolean }
  capabilities: { paged: boolean; zoom: boolean; print: boolean; rotate: boolean; search: boolean; thumbnails: boolean; outline: boolean; rescale: boolean; forms: boolean }
}
```

`keyboardShortcuts: false` makes `handleKeyDown()` consume nothing, and `alt` sets the alt text of an image document. `handleKeyDown()` never handles a plain key typed into a field, editable content or text widget (it looks at the real origin of the event, through shadow roots; this includes the inputs of a [PDF form](#pdf-forms)), nor an IME composition, so it is safe to call it for every `keydown` that bubbles up to your container; call it only for keys pressed inside the viewer. <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> (zoom) still work with focus in a field, since they are not typing.

The controller has the same methods as the React [`ViewerHandle`](#imperative-api-ref) (except `toggleFullscreen()`, which is React-level) plus `load(source, overrides?)`, `reload()`, `getResult()`, `setWatermark(watermark)` and `destroy()`. Its options also take `onSelectionChange`, `watermark` and `onFormChange` (see [Text extraction & selection](#text-extraction--selection), [Watermark](#watermark) and [PDF forms](#pdf-forms)).

### `mountViewer(container, options)` — the viewer shell

`createViewer` needs you to build the DOM (a scroll container, a host, a loading message) and to decide when to reload. `mountViewer` does that for you and is what the Vue, Svelte and web-component wrappers are made of. It adds the viewer inside `container`, shows the loading / error / password states, and reloads on `update()` only when something that affects the document changed (the same rules as React). It takes the [Vue props](#vue) plus the `onLoad` ... `onStateChange` callbacks and `onController`.

```ts
import { mountViewer } from 'omni-doc-viewer'

const mount = mountViewer(el, { source: file, pagination: true, height: 600 })
mount.update({ source: otherFile, pagination: true, height: 600 })  // a full set of options each time
mount.api.nextPage()      // every controller method, safe before the document loads
mount.destroy()           // removes what it added; `el` and its other children stay
```

### `RenderResult`

```ts
interface RenderResult {
  type: DocType
  meta: RenderMeta            // { type, pageCount?, truncated? }
  pages?: HTMLElement[]       // page/slide/section elements, in order
  bytes?: Uint8Array          // the exact bytes that were rendered (not set for a PDF read in pieces, see getBytes)
  getBytes?(): Promise<Uint8Array>             // the whole file; set when `bytes` is not (a PDF read in pieces), fetches what is missing
  filename?: string           // from the URL path / File.name, when known
  destroy(): void             // free listeners, engine resources, clear container
  // optional capabilities a renderer may implement (used by the viewer controller):
  setScale?(scale): Promise<void> | void       // crisp re-rasterization at a new scale
  rotate?(deg): Promise<void> | void           // native rotation
  goToPage?(n): void | Promise<void>           // e.g. switch spreadsheet tab (a big sheet's rows may have to arrive first)
  getPrintHtml?(): string                      // full printable HTML when the DOM only holds a window of the data
  preparePrint?(): Promise<void>               // resolves when getPrintHtml() has everything (data that arrives in the background, TIFF pages decoded in the worker); the viewer awaits it before printing
  getText?(page?, signal?): Promise<string>    // plain text of a page / the whole document
  renderPageImage?(page, { dpi, signal }): Promise<{ blob, width, height }>   // page raster, used to print a watermarked PDF
  search?: SearchProvider                      // in-document search
  thumbnails?: ThumbnailProvider               // page thumbnails
  outline?: OutlineProvider                    // table of contents: items() and goTo(item); only set when the document has entries
  getFormFields?(): Promise<PdfFormField[]>    // PDF forms: only set for a PDF that has fillable fields (and pdf.forms !== false)
  getFormValues?(): Promise<Record<string, PdfFormValue>>
  setFormValues?(values): Promise<void>
  getFilledBytes?(): Promise<Uint8Array>       // the PDF with the entered values written into it
  hasFormChanges?(): boolean                   // true once a field was changed by the reader or setFormValues()
}
```

`bytes` and `filename` let you offer a download or print **without re-fetching** — and without cross-origin trouble, because you can build a same-origin `Blob` URL from them (this is exactly what the toolbar's download/print buttons do):

```ts
const view = await renderDocument({ container, source: 'https://cdn.example.com/signed/report.pdf' })
const url = URL.createObjectURL(new Blob([view.bytes!], { type: 'application/pdf' }))
// <a href={url} download={view.filename}> … URL.revokeObjectURL(url) when done
```

A PDF opened from a URL is [read in pieces](#big-pdfs-from-a-url-range-loading) and does not hold the whole file, so `bytes` is `undefined` for it. Use `view.bytes ?? await view.getBytes?.()` to get the file in either case (`getBytes()` downloads only what is not in yet).

Always call `destroy()` when you're done (the React wrapper does this for you):

```ts
const view = await renderDocument({ container, source })
// …
view.destroy()
```

### Format detection

Detection runs in priority order: **explicit override → filename/URL extension → MIME type (when specific) → magic bytes**.

```ts
// Full resolver (throws on unsupported/undetectable):
detect({ bytes, filename?, mime?, override? }): DocType

// Lower-level helpers (return undefined instead of throwing):
detectFromExtension(nameOrUrl: string): DocType | undefined
detectFromBytes(bytes: Uint8Array): DocType | undefined
```

```ts
detectFromExtension('report.PDF?token=1#p2') // → 'pdf'
detectFromExtension('data.csv')              // → 'csv'

detectFromBytes(pdfBytes)                     // → 'pdf'  (via "%PDF")
detectFromBytes(new Uint8Array([0x89,0x50]))  // → 'image' (PNG)
```

- OOXML files (`.docx`/`.xlsx`/`.pptx`) are all ZIPs — detection peeks at the internal part names (`word/`, `xl/`, `ppt/`) to tell them apart **without unzipping**. An OpenDocument spreadsheet (`.ods`) is recognized by its stored `mimetype` entry.
- An EPUB is a ZIP whose first entry is a stored `mimetype` file (`application/epub+zip`); TIFF is recognised by its `II*\0` / `MM\0*` header and RTF by a leading `{\rtf`, so all three work without a filename.
- Anything that isn't a known binary but looks like text falls back to `'text'`.
- Legacy `.doc`/`.ppt` throw [`UnsupportedFormatError`](#error-handling); truly unknown input throws `FormatDetectionError`.

### Custom renderers and fallbacks

Add a format the library doesn't ship, or replace a built-in engine, without forking:

```ts
import { registerRenderer, type Renderer } from 'omni-doc-viewer'

const render: Renderer = async ({ container, bytes, filename, options, warn, signal }) => {
  const { default: dicomParser } = await import('dicom-parser')   // lazy-load your engine
  // … draw into `container` …
  return { type: 'dicom', meta: { type: 'dicom', pageCount: 1 }, destroy: () => container.replaceChildren() }
}

// App-wide: extension / MIME / magic-byte detection + loader
registerRenderer('dicom', {
  load: async () => ({ render }),
  extensions: ['dcm'],
  mimeTypes: ['application/dicom'],
  sniff: (bytes) => bytes.length > 131 && String.fromCharCode(...bytes.subarray(128, 132)) === 'DICM',
})

// Or per call / per component:
renderDocument({ container, source, renderers: { dicom: async () => ({ render }) }, type: 'dicom' })
<DocViewer source={file} renderers={{ pdf: async () => ({ render: myPdfRenderer }) }} />   // override a built-in
```

Resolution order is per-call `renderers` → `registerRenderer()` → built-ins, for both detection rules and loaders. A custom renderer receives the same `RendererInput` as the built-ins (`container`, `bytes`, `filename`, `mime`, `options`, `signal`, `warn`) and may implement the optional capabilities (`search`, `thumbnails`, `outline`, `setScale`, `rotate`, `goToPage`) — the viewer picks them up automatically. A `SearchProvider` that only covers the page being shown can set `scope: 'page'`, and the viewer then repeats the search whenever the page changes; the default (`'document'`) is searched once. `createDomSearchProvider`, `createHighlighter`, `createVirtualTable` and `createTableSearchProvider` are exported so you can reuse the built-in machinery.

When detection fails (`FormatDetectionError`), `fallback` renders the bytes anyway:

```ts
renderDocument({ container, source, fallback: 'text' })        // show undetectable input as text
<DocViewer source={file} fallback={async () => ({ render: hexDump })} />
```

Type-level note: `RenderResult.type` / `RenderMeta.type` are `AnyDocType` (`DocType | string`) so custom types fit; narrow with `if (meta.type === 'pdf')` as before.

### `normalizeSource(source, options?)`

Turn any `DocSource` into raw bytes (+ filename / MIME hints when available). Useful if you want to inspect or detect before rendering.

```ts
const { bytes, filename, mime } = await normalizeSource(source, { signal?, fetchOptions?, onProgress? })
const type = detect({ bytes, filename, mime })
```

(The older `normalizeSource(source, signal)` form still works.)

---

## Large Word and PowerPoint files

PDF, TIFF, tables and spreadsheets are virtualized: only what is near the viewport exists. The Word (`docx-preview`) and PowerPoint (`pptx-preview`) engines cannot do that: each parses the whole file and builds the DOM of **every** page or slide in one go. What the viewer does about it:

- **Far pages and slides are not laid out or painted.** Every Word page and every slide is `content-visibility: auto`, so the browser skips the layout and paint of the ones that are off screen and does that work only as they come near. A page keeps its exact box while skipped (a Word page is given its own `contain-intrinsic-size`, computed from the paper size and margins in the file; a slide has a fixed size already), so the scrollbar, fit-width, fit-page, zoom and page numbers behave exactly as before. The skipped content is still in the DOM, so find (also on a far page: selecting a match scrolls it into view), `getText()`, the outline, selection events, thumbnails (a thumbnail of a far page shows its real content) and the watermark are unaffected, and printing lifts the skipping so **every** page is printed.
- **PowerPoint is parsed once.** The media patch (EMF/WMF to PNG, missing images) needs the engine's classes before the real parse; it now gets them without loading the whole deck a second time, and the pass that repairs picture placeholders reads each layout once instead of once per slide.

Measured with generated files in headless Chrome (a 300-page Word file with a picture on every page, and a 200-slide deck with a picture on every slide and a chart on every fourth, ~30 MB): the layout work done while opening the Word file fell from 110-420 ms to under 10 ms and style recalculation from 35-55 ms to 3-19 ms; the Word outline is built in ~25 ms instead of ~410 ms (it used to force the layout of every page); for the deck, layout while opening and the charts drawing fell from ~170 ms to ~50 ms and style recalculation by about two thirds; the pass that repairs picture placeholders went from ~630 ms to ~60 ms, and the deck is parsed by the engine once instead of twice (about 0.2 s). Together that is roughly a 30% shorter open for the Word file and 0.5-0.8 s for the deck on an otherwise idle machine. The engines' own JavaScript (parsing the XML, creating the nodes, encoding images) and reading a big zip are not affected and still make up most of the open time. Memory was not clearly different (the images are not decoded while their page is skipped, but they were not decoded off screen before either).

What stays up to you:

- **Word pages come from page breaks.** By default `docx-preview` ignores the page breaks Word recorded (`ignoreLastRenderedPageBreak: true`), so a document without explicit page or section breaks is *one* very long page, which cannot be skipped in parts. For files saved by Word, `docx={{ ignoreLastRenderedPageBreak: false }}` splits the document at Word's own pages, so each page can be skipped and paged mode shows real pages.
- **A page whose size the file does not give is not skipped** (for example with `docx={{ ignoreHeight: true }}`), because a guessed size would make the scrollbar jump.
- **A Word page taller than its paper** (content that overflows the fixed page height) is laid out at its true height once it has been on screen; until then it is counted at its paper height.
- `content-visibility` also clips what a page paints outside its own box (for example a floating picture hanging off the edge of the paper).
- A browser without `content-visibility` renders every page as before; nothing else changes.

## Spreadsheets

`.xlsx`, `.xls`, `.ods` and the other [spreadsheet formats](#supported-formats) open as sheet tabs over a virtualized grid (only the rows near the viewport are in the DOM, so 100 000-row sheets stay fast). CSV/TSV files share the same grid, so selection and copy work there too.

- **Responsive.** Workbooks are read in a Web Worker, so even a 25 MB file does not freeze scrolling, clicks or the loading spinner while it opens; the rest of a big sheet streams in behind the first screen. If no worker can start, the page falls back to reading on its own thread and warns `xlsx/worker-fallback`. See [The spreadsheet worker](#the-spreadsheet-worker).
- **Formatting.** Cell **fill colours** are drawn, with the text colour switched to white or near-black so it stays readable on dark and light fills (theme colours and tints are resolved). Numbers and dates are right-aligned, text left-aligned, booleans and errors centred, as in Excel. For `.xlsx`, `.xlsm`, `.xltx` and `.xltm` files the cell's **font** and **alignment** are shown too: bold, italic, underline (single and double), strike-through, the font colour (RGB, theme colours with tints, and the indexed palette), the font size (relative to the workbook's default font, kept within 85 % to 130 %), horizontal alignment (it overrides the number/text default above), vertical `top`/`bottom`, indent and **wrap text**. They are read from `xl/styles.xml` and from each cell's style index in the worksheet XML, one sheet at a time the first time it is shown, copied or printed (about 10 bytes of memory per styled cell, and about 0.4 s for a 100 000 x 10 sheet). **`.xls`, `.xlsb` and `.ods` files show fill colours only**: those formats do not go through that reader. Details:
  - *Readable colours.* An explicit font colour is used as it is when it has at least 3:1 contrast with what is behind the cell: its fill, or the viewer's surface colour (`--odv-surface`) in the current light or dark theme. When it does not (Excel's dark red `#C00000` or dark green on the dark theme, amber `#FFC000` on white), its **lightness is adjusted, keeping the hue**: as little as possible, towards the side that contrasts more (lighter on dark backgrounds, darker on light ones), until it reaches 4.5:1 (or 3:1 if that is all that can be reached), so red negatives stay red and green positives stay green. Greys and white have no hue to keep, so they get the automatic colour (the readable black/white for a fill, the theme's own text colour otherwise). Excel's default black font therefore stays theme-coloured, and turns light in dark mode. The check follows the theme when it changes at run time.
  - *Wrap text.* Rows have a fixed height in the virtual grid, so a wrapped cell shows as many lines as fit in the row (two) and ends in an ellipsis; it is not enlarged. Wrapped cells are never drawn in a larger font. Formatting applied to only part of a cell's text (rich text), conditional formats, and styles set on a whole row or column are not shown.
- **Hyperlinks.** `http:`, `https:` and `mailto:` links open in a new tab (`rel="noopener noreferrer"`). Links to another place in the workbook (`#Sheet2!B3`, `'My Sheet'!A1`) switch to that sheet and select the cell. Any other target (`javascript:`, `file:`, relative paths, unknown sheets) is shown as plain text, never as a link.
- **Frozen panes.** Rows and columns frozen in Excel stay put while you scroll, under the column header and next to the left edge, with a divider after the last frozen one. They are read from the worksheet XML of `.xlsx`, `.xlsm`, `.xltx` and `.xltm` files (other formats show no frozen panes). Hidden rows and columns inside the frozen area stay hidden, and a frozen area that would cover more than half of the viewer is ignored. Style the divider with `--odv-fz-divider`.
- **Selecting and copying.** Click a cell to select it, <kbd>Shift</kbd>+click or drag for a range, <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>A</kbd> for everything. Copy (<kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>C</kbd>) puts the selected cells on the clipboard as tab-separated text and as an HTML table, read from the data — rows scrolled out of view are included. Selected cells use `--odv-selection`; the active cell is outlined. The grid has `role="grid"` and `aria-selected` on selected cells.
- **Searching.** Find searches **all visible sheets**; a match's `page` is its sheet number, and stepping to a match on another sheet switches to it. The search stops collecting at **10 000 matches** (`MAX_SEARCH_MATCHES`), so a one-letter query on a huge workbook stays responsive.

| Keys (grid focused: click a cell or <kbd>Tab</kbd> to it) | Action |
| --- | --- |
| <kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd> | Move the active cell. The viewer does not change page. |
| <kbd>Shift</kbd> + arrows | Extend the selection. |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + arrows | Jump to the first / last row or column. |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>A</kbd> | Select all cells. |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>C</kbd> | Copy the selection. |
| <kbd>Enter</kbd> | Follow the link in the active cell. |
| <kbd>Esc</kbd> | Clear the selection (with nothing selected the key goes to the viewer as usual). |

Printing always prints every row of the sheet as a plain table, without selection or fills. Bold, italic, underline, strike-through, explicit alignment and font colours (as they are when readable on white paper, otherwise with adjusted lightness) are kept in the printout and in the HTML flavour of **copied** cells (inline styles, so they survive pasting into Word or another sheet). Font colours there are `style` attributes, so under a strict `style-src` CSP without `'unsafe-inline'` for attributes they are dropped by the browser and the text stays black.

## Configuration & per-format tuning

Pass `pdf`, `pptx`, `docx`, `csv`, `xlsx`, `html` and/or `code` to either `renderDocument` or `<DocViewer />`.

```ts
interface RenderTuning {
  pdf?: {
    scale?: number               // canvas render scale. Default 1.5 (crisp on most displays)
    textLayer?: boolean          // selectable/searchable text overlay. Default true
    password?: string | (reason: 'need' | 'incorrect') => string | null | Promise<string | null>
    workerSrc?: string           // explicit pdf.js worker URL (see worker section)
    workerFallbackCdn?: boolean | string // load the worker from a CDN if the bundled one fails. Default false
    assetsUrl?: string           // self-hosted pdfjs-dist folder (cmaps/, standard_fonts/, wasm/) for CJK fonts & JPX images
    cMapUrl?, standardFontDataUrl?, wasmUrl?, iccUrl?: string // per-folder overrides
    legacy?: boolean             // use pdfjs-dist/legacy for older browsers. Default false
    annotations?: boolean        // clickable links (URLs + internal jumps). Default true
    forms?: boolean              // fillable AcroForm fields as real inputs (see PDF forms). Default true
    externalLinkTarget?: '_blank' | '_self' // Default '_blank'
    maxRenderedPages?: number    // memory cap on simultaneously rasterized pages. Default 12
    rangeLoading?: boolean | { chunkSize?: number; autoFetch?: boolean } // open URL sources in pieces (HTTP Range). Default true
  }
  pptx?: {
    width?: number       // slide width in px. Default: container width (or 960)
    height?: number      // slide height in px. Default: width * 9/16
    showHiddenSlides?: boolean // render slides PowerPoint marks hidden. Default false
  }
  docx?: {
    breakPages?: boolean                  // one <section> per page. Default true
    ignoreLastRenderedPageBreak?: boolean // honour Word's own page-break marks when false. Default true
    renderHeaders?: boolean               // Default true
    renderFooters?: boolean               // Default true
    renderFootnotes?: boolean             // Default true
    renderEndnotes?: boolean              // Default true
    renderComments?: boolean              // review comments (experimental). Default false
    renderChanges?: boolean               // tracked changes (insertions/deletions). Default false
    ignoreWidth?: boolean                 // fluid width instead of the page width. Default false
    ignoreHeight?: boolean                // Default false
    ignoreFonts?: boolean                 // skip embedded fonts. Default false
  }
  csv?: {
    delimiter?: string    // ',' '\t' ';' '|' …  Default: auto-detected from the first lines (quote-aware)
    maxRows?: number      // rows kept in memory; the rest are counted. Default 200000
  }
  xlsx?: {
    showHiddenSheets?: boolean // render sheets Excel marks hidden / very hidden. Default false
    showHiddenCells?: boolean  // show rows and columns hidden in the workbook. Default false
    maxRows?: number           // rows parsed per sheet; the rest are counted. Default 200000
    worker?: boolean           // read workbooks in a Web Worker so the page never freezes. Default true
    workerSrc?: string         // URL of the spreadsheet worker script when your bundler can't resolve it (see worker section)
  }
  tiff?: {
    worker?: boolean           // decode TIFF pages in a Web Worker so the page never freezes. Default true
    workerSrc?: string         // URL of the TIFF worker script when your bundler can't resolve it (see the TIFF worker section)
  }
  html?: {
    sanitize?: boolean         // DOMPurify before display (the iframe is sandboxed regardless). Default true
    height?: string            // iframe height. Default '80vh'
  }
  code?: {
    highlight?: boolean         // syntax highlighting (code, JSON, Markdown fences). Default true
    language?: string           // force a language, e.g. 'python' or 'ts', instead of using the file name
    maxHighlightLength?: number // skip highlighting above this many characters. Default 300000
  }
  limits?: {
    maxUncompressedBytes?: number  // most the whole archive may inflate to (docx, pptx, xlsx, ods…). Default 1073741824 (1 GiB); EPUB: 200000000
    maxCompressionRatio?: number   // most a part over 10 MB may expand vs. its stored size. Default 200; EPUB: 150
  }
}
```

| Option | Default | When to change it |
|---|---|---|
| `pdf.scale` | `1.5` | Raise (e.g. `2`–`3`) for sharper text/zoom; lower to save memory on huge docs. |
| `pdf.textLayer` | `true` | Set `false` for a pure-canvas, image-only render (slightly faster, not selectable). |
| `pdf.workerSrc` | auto | Set if your bundler can't resolve the worker — see [the worker section](#the-pdfjs-worker-bundler-setup). |
| `pdf.workerFallbackCdn` | `false` | `true` to fall back to jsDelivr (same pdf.js version) when the bundled worker can't load. |
| `pdf.assetsUrl` | derived | Point at a hosted copy of `pdfjs-dist` when CJK text renders as boxes or JPEG‑2000 images are missing. |
| `pdf.password` | — | Static password, or a callback that's asked again with `'incorrect'` after a wrong attempt. |
| `pdf.annotations` | `true` | Set `false` to skip the link layer (URLs and internal jumps). |
| `pdf.maxRenderedPages` | `12` | Lower on memory-constrained devices; pages beyond the cap are re-rendered when scrolled back. |
| `pdf.rangeLoading` | `true` | A PDF behind a URL is fetched in pieces instead of whole. `false` to download it first; `{ chunkSize, autoFetch }` to tune. See [Big PDFs from a URL](#big-pdfs-from-a-url-range-loading). |
| `pptx.width` / `pptx.height` | container / 16:9 | Force an exact slide size. |
| `docx.ignoreLastRenderedPageBreak` | `true` | Set `false` for documents saved by MS Word to get pagination that matches Word's. |
| `docx.renderComments` / `docx.renderChanges` | `false` | Show review comments / tracked changes. |
| `xlsx.showHiddenCells` | `false` | Show rows and columns hidden in the workbook. When some are hidden, an `xlsx/hidden-cells` warning says how many. They are only hidden from view: the original file, including its download, still contains them. |
| `xlsx.worker` | `true` | Read and search workbooks in a Web Worker. `false` reads on the page's own thread (the page freezes while a big file opens) and never starts a worker. If a worker can't start, the page falls back by itself and warns `xlsx/worker-fallback`. See [the spreadsheet worker](#the-spreadsheet-worker). |
| `xlsx.workerSrc` | bundled | URL of the spreadsheet worker script (`dist/xlsx.worker.standalone.js` hosted by you), for bundlers that can't resolve the bundled one. |
| `tiff.worker` | `true` | Decode TIFF pages in a Web Worker. `false` decodes on the page's own thread (the page freezes while a big page decodes) and never starts a worker. If a worker can't start, the page falls back by itself and warns `tiff/worker-fallback`. See [the TIFF worker](#the-tiff-worker). |
| `tiff.workerSrc` | bundled | URL of the TIFF worker script (`dist/tiff.worker.standalone.js` hosted by you), for bundlers that can't resolve the bundled one. |
| `code.highlight` | `true` | Set `false` to show code, JSON and Markdown fences as plain monospace text (nothing from highlight.js is downloaded). |
| `code.language` | from the file name | Force a language for a file without a useful extension (`'python'`, `'ts'`, `'dockerfile'`, …). Unknown names stay plain: the language is never guessed. Does not affect Markdown fences, which use their own ```` ```lang ```` tag. |
| `code.maxHighlightLength` | `300000` | Highlighting runs on the main thread (about 0.3–0.4 s for 300 000 characters in Chrome), so larger files, and files with a line over 1000 characters (minified bundles), are shown plain. For Markdown the budget is shared by all fences in the document. Raise it if you accept a longer pause. |
| `limits.maxUncompressedBytes` | 1 GiB (EPUB 200 MB) | The most an archive may really inflate to before `.docx`, `.pptx`, `.xlsx` (and `.xlsm`, `.xlsb`, `.ods`) are refused with `ARCHIVE_TOO_LARGE`. Raise it for legitimately huge workbooks; lower it on small devices. See [Security](#security). |
| `limits.maxCompressionRatio` | `200` (EPUB `150`) | A part that inflates past 10 MB and to more than this many times its stored size is refused. Real documents sit around 3–30; set `Infinity` to switch the ratio rule off (the size cap still applies). |
| `csv.maxRows` / `xlsx.maxRows` | `200000` | Lower for memory-constrained devices. When the cap cuts data, `meta.truncated = { rows, total }` is set, a notice is shown and a `csv/truncated` / `xlsx/truncated` warning is emitted. |

> **Code view markup.** Rows are no longer one element per line: the view is `pre.odv-code` > `.odv-code-body` > `.odv-code-chunk` (250 lines each, skipped by the browser until visible), each holding `.odv-code-ln` (the line numbers, one text node, not selectable) and `code.odv-code-text` (the code, with `.odv-tk-*` token spans). The old `.odv-code-line` rows are gone, so update any CSS that targeted them. Plain text uses `div.odv-text` > `pre.odv-text-chunk` (1 000 lines each) in the same way.

```tsx
<DocViewer source={file} pdf={{ scale: 2, textLayer: true }} />
<DocViewer source={deck} pptx={{ width: 1280, height: 720 }} />
<DocViewer source={doc} docx={{ renderComments: true, ignoreLastRenderedPageBreak: false }} />
```

You can also set the pdf.js worker globally, once, before rendering any PDF:

```ts
import { setPdfWorkerSrc } from 'omni-doc-viewer'
setPdfWorkerSrc('/pdf.worker.min.mjs')
```

---

## Cancellation & timeouts

`renderDocument` accepts a standard [`AbortSignal`](https://developer.mozilla.org/docs/Web/API/AbortSignal). Aborting rejects the promise with a `DOMException` whose `name` is `'AbortError'`.

**Cancel manually** (e.g. the user navigated away):

```ts
const controller = new AbortController()

renderDocument({ container, source, signal: controller.signal })
  .catch((err) => {
    if (err.name === 'AbortError') return // expected — ignore
    throw err
  })

// somewhere else:
controller.abort()
```

**Add a timeout** — there's no `timeout` option; compose one from a signal. Modern environments have `AbortSignal.timeout`:

```ts
await renderDocument({ container, source, signal: AbortSignal.timeout(10_000) })
```

Or combine a manual abort with a timeout:

```ts
const controller = new AbortController()
const t = setTimeout(() => controller.abort(), 10_000)
try {
  const view = await renderDocument({ container, source, signal: controller.signal })
} finally {
  clearTimeout(t)
}
```

> `<DocViewer />` manages cancellation **automatically** — it aborts the previous render whenever `source` changes and on unmount.

---

## Error handling

`renderDocument` **rejects** *and* calls `onError`. `<DocViewer />` calls `onError` and shows `errorFallback`.

```ts
import { UnsupportedFormatError, FormatDetectionError, RenderError } from 'omni-doc-viewer'

try {
  await renderDocument({ container, source })
} catch (err) {
  if (err instanceof UnsupportedFormatError) {
    // legacy .doc/.ppt — inspect err.detectedFormat ('doc' | 'ppt' | undefined)
  } else if (err instanceof FormatDetectionError) {
    // couldn't determine the format — ask the user, or pass `type`
  } else if (err instanceof RenderError) {
    // a known engine failure — branch on err.code, log err.details
  } else if (err.name === 'AbortError') {
    // render was cancelled — usually safe to ignore
  } else {
    // fetch failure, corrupt file, engine error, …
  }
}
```

| Error | Thrown when | How to recover |
|---|---|---|
| `UnsupportedFormatError` | Legacy binary `.doc` / `.ppt`. | Convert to OOXML/PDF server-side, or tell the user. |
| `FormatDetectionError` | Format can't be determined from bytes/extension. | Pass an explicit `type`, or surface a message. |
| `RenderError` | An engine failed for a known reason. `code` is stable, `format` names the renderer, `details` holds structured context. | Branch on `code`; include `details` in bug reports. |

`RenderError` codes:

| Code | Format | Meaning | `details` |
|---|---|---|---|
| `PPTX_NO_SLIDES` | pptx | The deck declares slides but the engine could read none of them, even after repair. | `{ inspection }` — see [Troubleshooting](#powerpoint-shows-0-slides--renders-nothing) |
| `PPTX_ENGINE_ERROR` | pptx | The engine threw while rendering. | `{ inspection, cause }` |
| `PPTX_UNSAFE` | pptx | The deck could not be made safe before rendering (CDATA sections that are unterminated, nested to hide markup, or grow past 64 MB when escaped; or the package clean-up failed), so it is refused rather than shown unchecked. | `{ cause }` when the clean-up itself failed |
| `PDF_PASSWORD_REQUIRED` | pdf | The PDF is encrypted and no (correct) password was supplied, or the password callback returned `null`. | `{ reason: 'need' \| 'incorrect' \| 'cancelled' }` |
| `PDF_INVALID` | pdf | pdf.js could not parse the file (corrupt / not a PDF). | `{ cause }` |
| `OFFICE_ENCRYPTED` | docx, xlsx, pptx | The Office file is password-protected. These can't be opened in the browser; remove the password first. | `{ cause }` when reported by the spreadsheet engine |
| `TIFF_INVALID` | tiff | The file is not a readable classic TIFF (damaged, truncated before the first page, BigTIFF), or a page is larger than 100 megapixels / 32 767 px on a side. | `{ width, height }` for oversized pages |
| `EPUB_ENCRYPTED` | epub | The book is DRM-protected (`META-INF/encryption.xml` encrypts something other than fonts), so its content can't be read. | `{ encrypted }` — the first encrypted paths |
| `EPUB_INVALID` | epub | Not a readable EPUB: not a zip, missing/broken `container.xml` or package file, or no readable chapters. | `{ cause }` for zip errors |
| `ARCHIVE_TOO_LARGE` | docx, xlsx, pptx | The file is a zip that unpacks to more than `limits.maxUncompressedBytes` (default 1 GiB), has a part past 10 MB that expands more than `limits.maxCompressionRatio` (default 200) times, lists more than 20 000 files, or uses ZIP64. Measured by really inflating it, not from the sizes in the headers. | `{ inflated, limit, reason: 'total' \| 'ratio' \| 'entries' \| 'zip64', entry? }` |
| `ARCHIVE_INVALID` | docx, xlsx, pptx | The zip is malformed or read differently by different engines: data before or after the archive (a truncated end record included), offsets outside the file, entry counts that disagree, a local header that contradicts the central directory (method, flags, name, sizes), a part whose deflate data stops early or has extra bytes, overlapping entries, an absurd file name, or a split archive. | `{ reason }` |
| `XLSX_TOO_LARGE` | xlsx | An OpenDocument spreadsheet repeats cells more than 2 million times (a tiny file can describe billions of cells), which would freeze the tab. | `{ maxCells }` |
| `DOMException` (`name: 'AbortError'`) | The render was cancelled via `signal`. | Ignore. |
| `Error` (generic) | Network/`fetch` failure, corrupt file, or engine error. | Retry / show the message. |

### Warnings & diagnostics

Renderers sometimes have to work around a broken file or a missing browser feature and keep going. Those are reported through `onWarning` rather than thrown, so you can log them, show a notice, or attach them to a bug report:

```ts
interface RenderWarning {
  code: string        // stable identifier, e.g. 'pptx/removed-phantom-overrides'
  format?: DocType    // which renderer raised it
  message: string     // human-readable explanation
  details?: unknown   // structured context
}

renderDocument({ container, source, onWarning: (w) => console.warn(w.code, w.message, w.details) })
```

Warning codes currently emitted:

| Code | Meaning |
|---|---|
| `pptx/removed-phantom-overrides` | `[Content_Types].xml` listed parts that aren't in the file (pptxgenjs does this); the entries were dropped so the engine doesn't abort. |
| `pptx/added-overrides` | Slides/layouts/masters/themes were only covered by `<Default>` entries; explicit overrides were added so the engine can find them. |
| `pptx/normalized-content-types` | The content-types root was namespace-prefixed (`<ct:Types>`); normalized. |
| `pptx/stripped-bom` | A UTF-8 BOM preceded `[Content_Types].xml`; removed. |
| `pptx/injected-slide-size` | `presentation.xml` had no slide size; 16:9 assumed. |
| `pptx/slide-order-unknown` | Rendered slides couldn't be mapped to `p:sldIdLst`; shown in engine (file-name) order. |
| `pptx/empty-deck` | The presentation genuinely has no slides. |
| `pdf/worker-fallback-cdn` | The bundled worker couldn't be loaded; the CDN copy of the same version is used. |
| `pdf/forms-save-failed` | A PDF form was filled in, but the filled PDF could not be made (pdf.js `saveDocument()` failed), so `download()` / `print()` did nothing instead of handing out the unfilled file; `message` has the reason. |
| `pdf/forms-layer-failed` | The form fields of a PDF page could not be built (pdf.js threw); that page is drawn as a static page, without inputs, and the rest of the document is unaffected. Reported once per document. |
| `pdf/fake-worker` | No worker could be loaded; pdf.js runs on the main thread (slow). Set `pdf.workerSrc` or enable `pdf.workerFallbackCdn`. |
| `pdf/range-failed` | A PDF read [in pieces](#big-pdfs-from-a-url-range-loading) could not get a part it needed after it had opened (network failure, a server that stopped honouring `Range`, a changed file); the document is closed because nothing more can be shown. `details = { cause }`. While the document is still opening the same problem rejects `renderDocument` instead. |
| `print/fetch-failed` / `download/fetch-failed` | The rest of a PDF read in pieces could not be fetched, so it was not printed / downloaded. |
| `csv/truncated` | The row cap (`csv.maxRows`) cut the data; `details = { rows, total }`. |
| `xlsx/truncated` | A sheet exceeded `xlsx.maxRows`; `details = { sheet, rows, total }`. |
| `xlsx/hidden-cells` | A sheet has hidden rows or columns that aren't shown (see `xlsx.showHiddenCells`); `details = { sheet, rows, cols }`. |
| `xlsx/worker-fallback` | The spreadsheet worker couldn't start (blocked by a CSP, a bundler that didn't emit it, `file://`, a wrong `xlsx.workerSrc`); the workbook is read on the page's own thread, which freezes the page while a big file opens. `details = { reason, workerSrc }`. See [the spreadsheet worker](#the-spreadsheet-worker). |
| `tiff/worker-fallback` | The TIFF worker couldn't start (blocked by a CSP, a bundler that didn't emit it, `file://`, a wrong `tiff.workerSrc`), or died after it started; the remaining pages are decoded on the page's own thread, which freezes the page while a big page decodes. `details = { reason, workerSrc }`. See [the TIFF worker](#the-tiff-worker). |
| `tiff/page-failed` | A TIFF page can't be shown (unsupported compression, damaged data, a decoder error); the page shows a message and the others still render; `details = { page }`. |
| `tiff/truncated` / `tiff/page-limit` | The TIFF's page list is damaged or looping and only the readable pages are shown / there are more than 5 000 pages and only the first 5 000 are shown. |
| `xlsx/sheet-failed` | A sheet could not be read after the workbook was open (the worker died, e.g. out of memory); `details = { sheet }`. |
| `code/highlight-failed` | The syntax highlighter (or the grammar for this language) couldn't be loaded, e.g. offline or blocked by a CSP; the code is shown as plain text. |
| `html/unsanitized` | DOMPurify couldn't run or didn't work in this environment; only the iframe sandbox protects the page. |
| `docx/removed-unsafe-content` | The Word document contained something that could run code or reach the network and it was removed (see [Security](#security)); `details = { elements, attributes, links, resources, styles, externalRelationships }` are the counts. At most once per document. |
| `pptx/removed-unsafe-content` | The same for a PowerPoint deck; `externalRelationships` counts hyperlinks, linked pictures and linked media dropped from the package before the engine read it. At most once per deck. |

In React:

```tsx
<DocViewer
  source={file}
  errorFallback={(err) =>
    err instanceof UnsupportedFormatError
      ? <p>Legacy Office files aren't supported — please upload a .docx/.pptx or PDF.</p>
      : <p>Couldn't display this document: {err.message}</p>
  }
/>
```

---

## The pdf.js worker (bundler setup)

PDF rendering uses a pdf.js Web Worker. The library resolves it through a chain and tells you (via `onWarning`) if it had to deviate:

1. **Explicit** — `pdf.workerSrc` / `setPdfWorkerSrc()`: used as-is.
2. **Bundled** — `new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url)`, which **Vite, webpack 5, Next.js and Parcel handle automatically**. The URL is verified with a quick request first, so a 404 or an SPA `index.html` fallback (the classic "Setting up fake worker failed" cause) is caught instead of crashing.
3. **CDN** (opt-in, `pdf.workerFallbackCdn: true`) — the *same* pdf.js version from jsDelivr. Warning `pdf/worker-fallback-cdn`.
4. **Last resort** — pdf.js tries to run on the main thread. Warning `pdf/fake-worker`.

`pdfjs-dist` is pinned to an exact version, so the API and worker can never mismatch when both come from this package. If your app *also* depends on `pdfjs-dist` (e.g. via react-pdf), make sure it resolves to one copy.

You usually don't need to do anything. If your bundler can't resolve the worker, point at a copy you host yourself:

```ts
// Option A — globally, once, before any PDF renders:
import { setPdfWorkerSrc } from 'omni-doc-viewer'
setPdfWorkerSrc('/pdf.worker.min.mjs')

// Option B — per render:
renderDocument({ container, source, pdf: { workerSrc: '/pdf.worker.min.mjs' } })
```

```tsx
// Option C — per <DocViewer />:
<DocViewer source={file} pdf={{ workerSrc: '/pdf.worker.min.mjs' }} />
```

Copy `node_modules/pdfjs-dist/build/pdf.worker.min.mjs` into your `public/`/static dir (or serve it from a CDN) and reference that path.

### Fonts, CJK text and JPEG‑2000 (`assetsUrl`)

pdf.js loads CMaps (for CJK and other non-Latin PDFs), standard fonts and wasm decoders (JPX/ICC) on demand from folders next to its worker. Bundlers only emit the worker file, so those folders aren't reachable in a production build and such PDFs render with fallback glyphs or missing images. Fix it by hosting the `pdfjs-dist` package folder and pointing at it:

```ts
// copy node_modules/pdfjs-dist/{build,cmaps,standard_fonts,wasm,iccs} → public/pdfjs/
<DocViewer source={file} pdf={{ workerSrc: '/pdfjs/build/pdf.worker.min.mjs' }} />
// assetsUrl is derived from a workerSrc that ends in build/pdf.worker*.mjs; set it explicitly otherwise:
<DocViewer source={file} pdf={{ assetsUrl: '/pdfjs/' }} />
```

With `workerFallbackCdn: true` the CDN copy provides these folders automatically.

### Password-protected PDFs

`<DocViewer />` **asks the user** with an inline password form (retrying on a wrong password, cancel → error state) whenever an encrypted PDF is opened and you didn't supply `pdf.password`. Strings are translatable through `labels` (`passwordTitle`, `passwordIncorrect`, `passwordPlaceholder`, `passwordSubmit`, `passwordCancel`). To handle it yourself:

```tsx
// Static:
<DocViewer source={file} pdf={{ password: 'secret' }} />

// Interactive — asked again with 'incorrect' after a wrong attempt; return null to cancel:
<DocViewer
  source={file}
  pdf={{ password: async (reason) => window.prompt(reason === 'incorrect' ? 'Wrong password, try again' : 'Password') }}
  errorFallback={(err) => (err instanceof RenderError && err.code === 'PDF_PASSWORD_REQUIRED' ? <p>Password required.</p> : <p>{err.message}</p>)}
/>
```

Without a password (or after cancelling) the render rejects with `RenderError` code `PDF_PASSWORD_REQUIRED` — no browser prompt loops. The core `renderDocument`/`createViewer` don't include UI: pass `pdf.password` (string or callback) there.

---

## The spreadsheet worker

SheetJS needs seconds to read a big workbook (an 18-27 MB `.xlsx` took 13-23 s in Chrome), and on the page's own thread that freezes everything: no scrolling, no clicks, no spinner. So `.xlsx`, `.xls`, `.ods` and the other spreadsheet formats are read **in a Web Worker**: the archive check, the parse, the style scan, search and text export all run there, and the page only receives the rows it shows. While a big workbook opens, the page stays responsive: in Chrome, a 25 MB workbook of 200 000 x 20 cells blocked the page for 16.6 s when read on the page, and with the worker no main-thread task over 50 ms was measured (opening takes about as long as before, the parse just no longer runs on the page).

How the page and the worker split the work:

- The worker keeps the parsed workbook. It sends the page **row chunks** (about 32 000 cells each): one packed string per chunk plus two small typed arrays (cell styles, hyperlinks), so a 200 000 x 20 sheet costs the page roughly the size of its text instead of one object per cell.
- Only the chunk with the first rows is awaited before a sheet is drawn. The rest of the sheet streams in behind it, in order, and a chunk the grid asks for jumps the queue. A row whose chunk has not arrived yet shows **blank for a moment** (when you jump far down a big sheet before it has loaded) and fills in when it arrives; scrolling never waits.
- Search runs in the worker over every sheet and can be cancelled by the next search. Copy waits for the selected rows if some are still on their way. Print and `getText()` read the whole sheet from the worker.
- Switching to a sheet that has not been shown yet takes a moment (the old sheet stays up until the new one's first rows arrive); `result.goToPage()` therefore returns a promise.
- Destroying the viewer, loading another document or aborting the load **terminates the worker** (and whatever it was parsing).

### Bundlers

The worker is resolved the way modern bundlers expect, from the library's own file:

```ts
new Worker(new URL('./xlsx.worker.js', import.meta.url), { type: 'module' })
```

**Vite, webpack 5, Parcel and Next.js** see that and emit the worker (together with SheetJS) as a hashed asset: nothing to configure for a production build. The package ships two worker files in `dist/`:

| File | What it is |
| --- | --- |
| `xlsx.worker.js` | What the bundler picks up. It imports SheetJS (`@e965/xlsx`) as a package, so it needs a bundler. |
| `xlsx.worker.standalone.js` | The same worker with SheetJS inside (about 0.5 MB), for hosting yourself. |

Before using a worker the library waits for its hello message, so a worker that cannot load is detected (a 404, an SPA `index.html` served in its place, a blocked CSP, a bundler that left the URL alone): the render then **falls back to reading the workbook on the page's own thread** and reports an `xlsx/worker-fallback` warning whose `details.reason` says why. Nothing else changes; only a big workbook freezes the page again.

#### Vite

This was checked with a real app that installs the packed library (`pnpm pack`) and opens an `.xlsx` through both `createViewer` and `<DocViewer>` (`omni-doc-viewer/react`), in headless Chromium and Firefox (WebKit too on Vite 8). Vite versions tried: 8.4, 7.3, 6.4 and 5.4.

| Setup | Vite 8 | Vite 5, 6, 7 |
| --- | --- | --- |
| `vite build` + `vite preview` (production) | worker | worker (needs the library release after 0.2.6, see below) |
| `vite` dev, no configuration | **worker** | **falls back** (`xlsx/worker-fallback`) |
| `vite` dev with `xlsx.workerSrc` (below) | worker | worker |
| `vite` dev with `optimizeDeps.exclude: ['omni-doc-viewer']` | worker with `createViewer`; breaks `<DocViewer>` | worker with `createViewer`; `<DocViewer>` needs more config (below) |

- **Vite 8: nothing to configure**, in dev or in production.
- **Vite 5, 6 and 7 in dev** pre-bundle the library into `node_modules/.vite/deps/`, and the worker file is not copied there: the worker URL points to `.vite/deps/xlsx.worker.js`, which does not exist, so the page reads the workbook itself and warns. A production build is not affected. Fix it with the explicit URL (works with and without React):

```ts
// 1. copy node_modules/omni-doc-viewer/dist/xlsx.worker.standalone.js into your public/ folder
// 2. point the viewer at it
<DocViewer source={file} xlsx={{ workerSrc: '/xlsx.worker.standalone.js' }} />
renderDocument({ container, source: file, xlsx: { workerSrc: '/xlsx.worker.standalone.js' } })
```

  Or keep Vite from pre-bundling the library: `optimizeDeps: { exclude: ['omni-doc-viewer'] }` in `vite.config.ts`. That is enough when you use `createViewer` / `renderDocument` from `omni-doc-viewer`. With `omni-doc-viewer/react` Vite then serves React's CommonJS files as they are and the page dies with `does not provide an export named …`; on Vite 7 this config worked:

```ts
optimizeDeps: {
  exclude: ['omni-doc-viewer'],
  include: ['omni-doc-viewer/react > react', 'omni-doc-viewer/react > react/jsx-runtime', 'omni-doc-viewer/react > react-dom'],
},
```

  The `workerSrc` way is shorter for React apps. Do not add `exclude` on Vite 8: it is not needed there, and with the React entry it breaks the page unless you also add the `include` lines (not tried on Vite 8).
- **Vite 5, 6 and 7 production builds** need the library release after 0.2.6. Up to 0.2.6 the worker contained a dynamic `import()`, and these Vite versions build workers as IIFE, which cannot be split into chunks, so `vite build` stopped with `Invalid value "iife" for option "worker.format"` (workaround on 0.2.6: `worker: { format: 'es' }` in `vite.config.ts`).

#### Any other bundler that cannot resolve the worker

Host `dist/xlsx.worker.standalone.js` yourself (copy it into your `public/` folder) and set `xlsx.workerSrc` exactly as in the Vite example above.

Other things to know:

- **CSP.** The worker needs `worker-src` to allow its URL (`'self'` for a file you host; bundlers emit it next to your other assets). When it is blocked, the fallback above applies.
- **No worker at all** (`xlsx: { worker: false }`, SSR, an old browser): the page reads the workbook itself, as before, without a warning for `worker: false`.
- **CommonJS** builds fall back the same way when the bundler cannot locate the worker.
- **Memory.** The parsed workbook lives in the worker, off the page's heap; the page holds only the packed rows of the sheet that is shown (the other sheets' rows are dropped when you leave them). In Chrome, a 100 000 x 20 sheet added about 30 MB to the page's JS heap (about 330 MB when read on the page).

---

## The TIFF worker

Decompressing a big TIFF page (LZW, Deflate or CCITT, in JavaScript) takes seconds, and on the page's own thread that freezes everything: no scrolling, no clicks, no spinner. So TIFF and fax files are read **in a Web Worker**: the directory scan with all of its [safety limits](#security) and the pixel decoding both run there, and the page only paints the pixels it gets back. The decoded pixels are *transferred* (moved, not copied) to the page, which draws them into the page's `<canvas>` a band of rows at a time so the page keeps painting while a big page arrives.

How the page and the worker split the work:

- When a TIFF opens, the page gives the worker its own copy of the file and gets back the size of every page, so a 200-page fax scrolls and paginates at once. Nothing is decoded yet.
- A page is decoded when it comes near the viewport (one at a time, in order), and its canvas is freed when it scrolls away. A page that scrolls away before its turn is never asked for. Once its decode has started it cannot be interrupted: the pixels are dropped if the page is still away when they arrive, and a page that scrolls back in meanwhile joins the decode that is under way instead of starting another.
- Thumbnails use the same decode. **Printing** needs every page: the viewer awaits `preparePrint()`, which decodes the pages that are not on screen (one at a time, overlapping calls share one run) and keeps them as PNGs for `getPrintHtml()`. Those PNGs are let go as soon as `getPrintHtml()` has built the markup, so they are not held for the life of the viewer; if you call `getPrintHtml()` yourself, await `preparePrint()` before **every** call, otherwise pages that were never shown print as a "could not be decoded" note. While a print is being prepared, memory holds the PNG of every page plus the finished markup (a second copy of them), so printing a document of hundreds of big colour pages needs memory for both.
- Destroying the viewer, loading another document or aborting the load **terminates the worker** (and whatever it was decoding).
- If the worker dies after it started (out of memory, a crash), the remaining pages are decoded on the page's own thread, with one `tiff/worker-fallback` warning; a reply the page cannot read fails only the page it was for.
- Errors are the same as before: a file that is not a readable TIFF rejects with `TIFF_INVALID`; a page that cannot be decoded shows its message and warns `tiff/page-failed`, and the other pages still render.

The worker is resolved the way modern bundlers expect, from the library's own file:

```js
new Worker(new URL('./tiff.worker.js', import.meta.url), { type: 'module' })
```

**Vite, webpack 5, Parcel and Next.js** see that and emit the worker as a hashed asset: nothing to configure for a production build. The package ships two worker files in `dist/`:

| File | What it is |
| --- | --- |
| `tiff.worker.js` | What the bundler picks up. utif2 is inside (about 290 kB, readable), so it imports nothing. |
| `tiff.worker.standalone.js` | The same worker, minified (about 115 kB), for hosting yourself. |

Before using a worker the library waits for its hello message, so a worker that cannot load is detected (a 404, an SPA `index.html` served in its place, a blocked CSP, a bundler that left the URL alone): the render then **falls back to decoding on the page's own thread** and reports a `tiff/worker-fallback` warning whose `details.reason` says why. Nothing else changes; only a big page freezes the page again.

#### Vite

This was checked with a real app that installs the packed library (`pnpm pack`) and opens a `.tiff` through both `createViewer` and `<DocViewer>` (`omni-doc-viewer/react`), in headless Chromium and Firefox. Vite versions tried: 8.4, 7.3 and 5.4 (6 was not tried; the [spreadsheet worker](#the-spreadsheet-worker) behaved the same on 6 as on 5 and 7). The TIFF worker has utif2 inside its file (utif2 is CommonJS, and Vite's dev server serves a worker without pre-bundling it), so it needs nothing from your bundler's dependency handling:

| Setup | Vite 8 | Vite 5, 6, 7 |
| --- | --- | --- |
| `vite build` + `vite preview` (production) | worker | worker |
| `vite` dev, no configuration | **worker** | **falls back** (`tiff/worker-fallback`) |
| `vite` dev with `tiff.workerSrc` (below) | worker | worker |

- **Vite 8: nothing to configure**, in dev or in production.
- **Vite 5, 6 and 7 in dev** pre-bundle the library into `node_modules/.vite/deps/`, and the worker file is not copied there: the worker URL points to `.vite/deps/tiff.worker.js`, which does not exist, so the page decodes the pages itself and warns. A production build is not affected. Fix it with the explicit URL (works with and without React):

```tsx
// 1. copy node_modules/omni-doc-viewer/dist/tiff.worker.standalone.js into your public/ folder
// 2.
<DocViewer source={file} tiff={{ workerSrc: '/tiff.worker.standalone.js' }} />
renderDocument({ container, source: file, tiff: { workerSrc: '/tiff.worker.standalone.js' } })
```

  The `optimizeDeps.exclude: ['omni-doc-viewer']` alternative described for the [spreadsheet worker](#the-spreadsheet-worker) applies here too (it was not re-tested for TIFF).
- **Production builds on every version** emit the worker as its own hashed file (`tiff.worker-<hash>.js`). The worker has no `import()` and no imports, so Vite 5-7 can build it as an IIFE.

#### Any other bundler that cannot resolve the worker

Host `dist/tiff.worker.standalone.js` yourself (copy it into your `public/` folder) and set `tiff.workerSrc`:

```tsx
<DocViewer source={file} tiff={{ workerSrc: '/tiff.worker.standalone.js' }} />
renderDocument({ container, source: file, tiff: { workerSrc: '/tiff.worker.standalone.js' } })
```

Other things to know:

- **CSP.** The worker needs `worker-src` to allow its URL (`'self'` for a file you host; bundlers emit it next to your other assets). When it is blocked, the fallback above applies. The decoded pixels are drawn on the page, so no `img-src` or `blob:` rule is involved.
- **No worker at all** (`tiff: { worker: false }`, SSR, an old browser): the page decodes the pages itself, as before. Where there is no `Worker` (or none can start) you get one `tiff/worker-fallback` warning **per document opened**, unless you set `worker: false`, which never warns.
- **CommonJS** builds fall back the same way when the bundler cannot locate the worker.
- **Memory.** The file is held twice while the viewer shows it (once on the page, once in the worker, which gets its own copy). Printing keeps the prepared PNGs until the markup is built (see above). A decoded page lives in the worker only while it is being decoded; the page then holds one canvas per page near the viewport. A 36-megapixel page is about 144 MB of canvas.
- **What it does not do.** The decode of one page is not split across workers, so a big page takes about as long to appear as before; what changes is that the page stays usable while it does.
- **Measured** with a 6000 x 6000 pixel (36 megapixel) Deflate page, the same file with and without the worker in one test (`test/browser/tiff-worker.perf.test.ts`). The worker costs the page one short task (about 0.1 s in Chrome: allocating the 144 MB canvas), the page-side decode blocks it for the whole decode:

  | Engine | Longest timer gap, worker | Longest timer gap, on the page | Longest frame gap, worker | Longest frame gap, on the page |
  | --- | --- | --- | --- | --- |
  | Chromium | 0.14-0.23 s | 1.0-1.5 s | 0.12-0.15 s | 1.0-1.5 s |
  | Firefox | 0.06-0.19 s | 1.1-10 s | 0.05-0.19 s | 1.1-10 s |
  | WebKit (on a machine with a load average of 175) | 0.7-0.8 s | 3.7-4.8 s | 1.0-1.3 s | 4.5-5.3 s |

  The page showed its first page after about the same time either way (1.2-1.7 s in Chromium). The numbers are one developer machine's; the test only asserts ratios against the control.

---

## Framework integration

The core is framework-agnostic: give it a DOM element and a source.

```ts
// Vanilla — plain render
const view = await renderDocument({ container: el, source })

// Vanilla — full viewer (navigation, zoom, rotation, keyboard, download/print)
const viewer = createViewer({ host: el, pagination: true })
await viewer.load(source)

// Vanilla — the viewer shell the Vue, Svelte and element wrappers use: scrollable stage, loading / error / password
// states, reloads when the options change. `update()` takes a full set of options each time.
const mount = mountViewer(el, { source, pagination: true })
mount.update({ source: otherSource, pagination: true })
mount.api.nextPage()
mount.destroy()
```

Prefer the wrappers where there is one:

```tsx
import { DocViewer } from 'omni-doc-viewer/react'   // React
```

```ts
import { DocViewer } from 'omni-doc-viewer/vue'      // Vue 3
import { docViewer } from 'omni-doc-viewer/svelte'   // Svelte 4 and 5 (an action)
import 'omni-doc-viewer/element/define'              // <omni-doc-viewer> for any framework or plain HTML
```

### Next.js / SSR

`<DocViewer />` is SSR-safe (rendering is deferred to a client effect). In the App Router, use it in a Client Component. If your bundler/runtime hits an SSR edge, load it client-only:

```tsx
'use client'
import dynamic from 'next/dynamic'

const DocViewer = dynamic(
  () => import('omni-doc-viewer/react').then((m) => m.DocViewer),
  { ssr: false },
)
```

---

## Bundle size & lazy loading

The package is built around **dynamic imports**, so you only pay for the formats you actually render:

- The core entry (`renderDocument` + detection) is tiny.
- Each engine — pdf.js, docx-preview, SheetJS (`@e965/xlsx`), pptx-preview, utif2 (TIFF) — is imported **the first time that format is rendered**. Show only PDFs, and SheetJS/PowerPoint code never reaches the user.
- The heaviest extras load **on demand, conditionally**:
  - `emf-converter` — only when a PPTX actually contains an EMF/WMF metafile.
  - `marked` + `dompurify` — only when a Markdown file is opened.
  - `jszip` — only for PPTX media extraction and EPUB books.
  - `highlight.js` — only when a code, JSON or Markdown file with code fences is opened and highlighting is on: the core (about 22 KB gzipped before your bundler minifies it) plus one grammar of 1–6 KB gzipped (JavaScript/TypeScript also load the small XML grammar for JSX). Languages are never auto-detected, so no other grammar is fetched. Set `code={{ highlight: false }}` to skip it entirely.
  - `utif2` (with its `pako` dependency) — only when a TIFF is opened. It is inside the [TIFF worker](#the-tiff-worker) file (about 290 kB, loaded by the worker only); the page itself loads it only when it has to decode without a worker. EPUB and RTF need no engine beyond `jszip`/DOMPurify (RTF is parsed by built-in code).

The package's `"sideEffects"` lists only `dist/element/define.js` and `dist/element/define.cjs` (the file that registers `<omni-doc-viewer>`); everything else is side-effect free, so bundlers can tree-shake unused exports.

---

## Security

- **Everything is client-side.** Files are never uploaded; nothing leaves the browser.
- **Office files are zip archives, and archives can be bombs.** Before the Word, PowerPoint or spreadsheet engine sees a `.docx`, `.pptx`, `.xlsx` (`.xlsm`, `.xlsb`, `.ods`, …) the library walks the zip's central directory itself (entry count, name lengths and offsets are bounds-checked; overlapping entries, ZIP64 and split archives are refused) and cross-checks it against every local header, because the engines read a zip differently (SheetJS takes the method and sizes from the local header and inflates to the end of the stream; JSZip trusts the central directory and finds the end record anywhere in the file): files whose headers disagree, whose entry counts differ, that have data before the archive, or whose deflate data does not end exactly where the directory says are refused as `ARCHIVE_INVALID`, so every engine reads what was measured. It then inflates every part just to count the bytes it really produces, keeping nothing. The sizes in the zip headers are never trusted, only used to refuse early. It stops and rejects with `RenderError` `ARCHIVE_TOO_LARGE` the moment the real total passes `limits.maxUncompressedBytes` (default 1 GiB), a part past 10 MB expands more than `limits.maxCompressionRatio` (default 200) times, or the archive lists more than 20 000 files; a malformed directory is `ARCHIVE_INVALID`. The check uses the browser's native `DecompressionStream('deflate-raw')` and falls back to a small built-in decoder where it is missing or lenient about stream ends (older browsers, Node). In Chrome it inflates around 500 MB/s: a 27 MB `.xlsx` that unpacks to 192 MB is checked in about 0.3 s (for spreadsheets inside the [spreadsheet worker](#the-spreadsheet-worker), so the page does not feel it) (SheetJS then needs about 23 s to parse it) and a 30 MB `.docx` of images in about 0.02 s. Non-zip input (legacy `.xls`, CSV, flat XML) is skipped (a spreadsheet is only read as a zip when it starts with `PK`, as SheetJS does; other input with no end-of-central-directory record is not an archive). `<DocViewer limits={{ maxUncompressedBytes: 2 * 1024 ** 3 }} />` or `renderDocument({ limits })` change the limits; an EPUB reads the same option for its book-wide budget (200 MB and ratio 150 by default). Opening a file on purpose built to stay just under the limits can still cost up to about 2 s of inflating before it is accepted or refused.
- **EPUB is untrusted markup.** Chapters are parsed inertly, sanitized with DOMPurify (no scripts, frames, forms, `<style>`/`<link>`, or event handlers), stripped of the book's CSS and inline styles, and walked a second time: images resolve only from inside the zip (object URLs, revoked on destroy) and anything remote, unresolvable or using `url(...)` is removed; zip paths are percent-decoded and refused when they climb out of the archive; links open `http(s)`/`mailto` in a new tab with `rel="noopener noreferrer"` and every other scheme is dropped; element ids are namespaced per chapter. Archives are inflated through a counting stream that ignores the sizes in the zip headers: an entry is abandoned as soon as it passes its limit or an implausible compression ratio, and the whole book is capped at 200 MB inflated (a decompression bomb gets a placeholder and an `epub/size-limit` warning, not a frozen tab). If DOMPurify can't be loaded the book is shown as plain text.
- **Word and PowerPoint files are untrusted markup.** `docx-preview` and `pptx-preview` build their own DOM from the file, so a pass over everything they produce (and over whatever they add later, such as charts) removes what could run code or touch the network, and reports it once per document as `docx/removed-unsafe-content` / `pptx/removed-unsafe-content` with counts. Removed: `<script>`, `<iframe>`, `<object>`, `<embed>`, form controls, `<base>`, `<meta>`, `<link>`, external SVG `<use>` and animation elements; every `on*` attribute, `srcdoc`, `srcset` and the like; links that are not `http(s)`, `mailto` or an in-document `#anchor` (`javascript:`, `vbscript:`, `data:`, `file:`, `ppaction:` … are unlinked, their text stays); images and media that are not `blob:` or inline `data:` (a remote or linked picture is never requested: nothing is fetched on behalf of the document); and CSS the file smuggles in through font names, list text or VML shapes, namely `url()` to anything but an inline image or font, `@import`, `expression()`, `image-set()`, bindings, and rules that escape the document's own scope (a crafted value can't close its rule and restyle your page). Normal formatting, fonts, colours, tables, lists and embedded pictures are left alone. Kept links open in a new tab with `rel="noopener noreferrer"`, and in-document anchors scroll inside the document without touching the page's URL or hash. For PowerPoint the package is also cleaned before the engine reads it: external relationships (hyperlinks, linked pictures, linked media, OLE) are dropped, and linked pictures become a blank image so the layout is kept. A Word `altChunk` (embedded HTML, which `docx-preview` would put in an unsandboxed iframe) is shown as sanitized inline markup instead: no frame, object or embed element is ever created. Every id in a Word document gets a per-document prefix (with in-document links and `url(#…)` references rewritten to match) and `name` attributes are dropped, so a bookmark called `location` or `alert` can't shadow properties of your page (DOM clobbering).
- **A document can only paint inside its own area.** A Markdown file keeps its inline `style=""` attributes, and Word / PowerPoint engines write positioned markup (a crafted Word file can even add `position` rules to the generated stylesheet), so a file could otherwise ask for `position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; z-index: 2147483647` and draw a fake login or dialog over your application, or take its clicks. The viewer prevents that: the element it creates around the document (the Markdown article, the Word / PowerPoint root, each PDF page, each thumbnail) is a containment boundary (`contain: paint`, plus an identity `transform` that WebKit needs), written inline with `!important` through the CSSOM so no CSS in the file can undo it and a strict CSP still allows it. Everything the document positions, fixed or absolute, whatever its `z-index`, is laid out against that element and clipped to it, in Chromium, Firefox and WebKit. The styles stay; they just cannot leave. Legitimate wide content is not cut off: tables and code blocks scroll by themselves, a wide block in a Markdown file scrolls sideways inside the article, and zoomed Word pages and slides still scroll in your scroll area. Popovers (`popover` and the buttons that open them) are removed from Markdown, EPUB and Word / PowerPoint markup, because the browser draws them in a layer above everything that no containment reaches. The printed copy is deliberately printed without the boundary (the print frame is a separate hidden document). Checked in real browsers by `test/browser/containment.test.ts`. One visible side effect: the thin shadow around a Word page or slide is cut at the document's own edge when a page exactly fills the viewer's width.
- **RTF becomes DOM, never markup.** The parser is iterative (deep nesting or a huge `\bin` length can't hang or overflow it), the page is built with `createElement`/`textContent` only, and links are limited to `http`, `https` and `mailto`.
- **TIFF files are bounds-checked before decoding.** The checks run inside the TIFF worker (or, with no worker, on the page), before utif2 sees a byte. The image directory is read by the library itself with every count, offset and dimension validated (utif2's own parser is only given validated pixel data), so a hostile file can't ask for billions of values or a gigapixel canvas; the total tag data read, the number of directories visited and overlapping directories/value ranges are capped across the whole file, not per tag.
- **Markdown and HTML are sanitized.** Untrusted Markdown can contain raw HTML; the generated HTML is run through **DOMPurify** before it touches the DOM, stripping `<script>`, inline event handlers (`onerror`, …), `javascript:`/`vbscript:` URLs and `<iframe>`s. Syntax highlighting never uses `innerHTML`: highlighted code is rebuilt from `createElement`/text nodes and only used when its text equals the source. HTML files are sanitized the same way **and** displayed inside an `<iframe sandbox>` with every permission off, so nothing in them can run, navigate, or reach your page.
- **PDF form values are data, not markup.** A field's value (from the file, typed by the reader or set with `setFormValues()`) reaches the page only through `value`, `textContent` and attributes, never `innerHTML`, and PDF JavaScript is never run (the pdf.js scripting sandbox is not created), so a value such as `<img src=x onerror=...>` is shown as text. Checked in `test/browser/pdf.forms.test.ts`.
- **Annotation text is text.** The comment, author and quote of an annotation are only ever written with `textContent` (and the author, quote and comment in accessible names with `setAttribute`), never parsed as HTML; a list loaded with `setAnnotations()` or `annotations` is validated (types, finite numbers in range, hex colours only, bounded lengths and counts) and only the known fields are copied.
- **No `eval`, no remote code.** Rendering engines parse bytes; they don't execute document scripts.
- **Undecodable/missing images fail closed** — e.g. a PPTX metafile that can't be rasterized is hidden rather than rendered as a broken element.
- **Runtime dependencies are kept advisory-free.** CI fails on any High/Critical advisory in the production dependency tree (`pnpm audit --prod`). Spreadsheets use SheetJS CE 0.20.x via `@e965/xlsx` (an unmodified republish of the official release, which is no longer pushed to npm) — it contains the prototype-pollution and ReDoS fixes that the npm `xlsx@0.18.5` package lacks.

---

## Accessibility

The viewer is built to be used with a keyboard and a screen reader, and is checked with [axe-core](https://github.com/dequelabs/axe-core) in Chromium, Firefox and WebKit for every format (PDF, Word, Excel, PowerPoint, image, Markdown, EPUB, CSV, TIFF) with the toolbar, find bar, thumbnails and outline open.

**What is supported**

- **A labelled region.** The viewer is `role="region"` named after the file (or `ariaLabel`, or `labels.documentLabel`: "Document") and has `aria-busy` while it loads. The scrollable document area is focusable.
- **Toolbar.** `role="toolbar"` with a name, one tab stop and arrow-key movement between its buttons (roving tab index: <kbd>←</kbd>/<kbd>→</kbd> move, <kbd>Home</kbd>/<kbd>End</kbd> jump, <kbd>Tab</kbd> leaves). Every button has a name, the toggles (search, thumbnails, outline) use `aria-pressed`, the zoom button's name carries the zoom ("Reset zoom, now 125%") and the buttons advertise their shortcuts with `aria-keyshortcuts`. Controls you add with `toolbarExtra` are yours: they keep their own Tab stops and their own arrow keys, and are not part of the arrow-key ring.
- **Announcements.** A polite live region says that the document loaded (type and page count), the page after you stop moving (never a flood while scrolling), the search result ("3 of 12" or "No matches") and a zoom you asked for (buttons, keys, gestures; not the automatic re-fit after a resize). All text is in `labels`, so it can be translated. Turn it off with `announcements={false}`.
- **Page and slide names.** Every page is a `group` named "Page 3 of 12" (PowerPoint: "Slide 3 of 12"; an EPUB section keeps its "Section 2" region). Pages are deliberately not landmarks, so a 1,000-page document does not flood a screen reader's landmark list; the viewer is the one region. The PDF text layer stays readable, searchable and selectable.
- **Images** get alt text from the file name, or from the `alt` prop / option (`alt=""` for a decorative image).
- **Thumbnails** are a labelled listbox (one tab stop, <kbd>↑</kbd>/<kbd>↓</kbd>, <kbd>Home</kbd>/<kbd>End</kbd>, <kbd>Enter</kbd> or <kbd>Space</kbd> to go to the page) and the current page is the selected option (`aria-selected`). The **outline** is an ARIA tree (`role="tree"`, `aria-expanded`, <kbd>↑</kbd>/<kbd>↓</kbd>, <kbd>←</kbd>/<kbd>→</kbd> to collapse and expand).
- **Spreadsheets and CSV** are real grids (`role="grid"`, `aria-rowcount`, `aria-rowindex`); sheet tabs are a tablist with arrow-key movement and a labelled tab panel.
- **Panels and focus.** Opening the find bar, thumbnails or outline from the toolbar moves focus into it; <kbd>Escape</kbd> closes it and puts focus back on the button (or the place you opened find from with <kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>F</kbd>). Nothing traps focus.
- **Visible focus** on every control, drawn with the `--odv-focus` theme token. The colours of the default light and dark themes meet WCAG AA (text 4.5:1, controls 3:1); if you override `--odv-*` tokens, check your own contrast.
- **Reduced motion and high contrast.** With `prefers-reduced-motion: reduce` the viewer stops smooth scrolling and transitions. In `forced-colors` mode (Windows high contrast) the focus ring, the pressed buttons, the current thumbnail and the current outline entry are drawn with system colours.
- **PDF form fields** are native inputs: each has an accessible name (the field's tooltip or name), a required field is marked `aria-required`, a visible focus ring follows the theme, and <kbd>Tab</kbd> walks the fields in page order ([details](#pdf-forms)). Plain keys typed in a field are never viewer shortcuts; <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>P</kbd> and zoom still work there.
- **Annotations:** highlights and notes are real buttons with accessible names, reachable with <kbd>Tab</kbd>; the selection menu has keyboard equivalents (<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> / <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd>); the comment box is a labelled dialog that keeps <kbd>Tab</kbd> inside it, saves with <kbd>Enter</kbd>, closes with <kbd>Escape</kbd> and returns focus to the page ([details](#annotations-highlights-and-comments)).
- **Watermarks** are `aria-hidden`, ignore the pointer and are never focusable, so they neither get read nor take focus.

**Keyboard shortcuts**

They work only while focus is inside the viewer (the toolbar, the document, a sidebar), never page-wide, and never while you type: keys typed into an input, textarea, select, editable content or a `role="textbox"` / `searchbox` / `combobox` / `spinbutton` widget (also inside a shadow root), and keys of an IME composition, are never taken. The exceptions are the combinations that are not typing and that a field would otherwise hand to the browser: <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>F</kbd>, <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>P</kbd> and <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + zoom keys also work with focus in a field (inside a PDF form, say), so printing prints the document and not the host page.

Single-key shortcuts (<kbd>n</kbd>, <kbd>p</kbd>, <kbd>+</kbd>, <kbd>-</kbd>, <kbd>0</kbd>, <kbd>f</kbd>) can collide with speech-recognition and switch-access software, and with screen readers: in a screen reader's browse (virtual cursor) mode the screen reader takes these keys for its own navigation, so they only reach the viewer in focus mode (NVDA and JAWS switch to it automatically on form fields and widgets). Turn them all off with `keyboardShortcuts={false}` if that matters for your users.

| Keys | Action |
|---|---|
| <kbd>PageDown</kbd> or <kbd>n</kbd> / <kbd>PageUp</kbd> or <kbd>p</kbd> | Next / previous page |
| <kbd>→</kbd> / <kbd>←</kbd> | Next / previous page (in the document area) |
| <kbd>Home</kbd> / <kbd>End</kbd> | First / last page (in the document area) |
| <kbd>+</kbd> or <kbd>=</kbd> / <kbd>-</kbd> / <kbd>0</kbd> | Zoom in / out / reset (also with <kbd>Ctrl</kbd>/<kbd>⌘</kbd>) |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>F</kbd> | Open find (or focus its field). Outside the viewer, or for a document that cannot be searched, the browser's own find runs |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>P</kbd> | Print the document |
| <kbd>F</kbd> | Toggle fullscreen |
| <kbd>Escape</kbd> | Close find, or the sidebar that has focus, and return focus to its button |
| <kbd>←</kbd> <kbd>→</kbd> <kbd>Home</kbd> <kbd>End</kbd> in the toolbar | Move between toolbar buttons |
| <kbd>↑</kbd> <kbd>↓</kbd> <kbd>Home</kbd> <kbd>End</kbd> <kbd>Enter</kbd> in thumbnails / outline | Move / choose |

Keys held with <kbd>Alt</kbd> (browser Back) or `Ctrl`/`⌘` (other than the ones above) are never taken.

**Switching shortcuts off**

```tsx
<DocViewer source={file} pagination keyboardShortcuts={false} />   // React
createViewer({ host, keyboardShortcuts: false })                    // core: handleKeyDown() then consumes nothing
```

With shortcuts off the viewer takes no key at all (the browser's find and print work as usual) and the toolbar no longer advertises them. The arrow-key movement inside the toolbar, thumbnails, outline and find field, and <kbd>Escape</kbd> inside the find field, are controls working as controls and stay.

**Labelling the viewer**

```tsx
<DocViewer source={url} ariaLabel="Q3 financial report" />          // name of the viewer region
<DocViewer source={photo} alt="A lighthouse at dusk" />              // alt text of an image document
<DocViewer source={file} labels={{ documentLoaded: (type, n) => `${type} geöffnet, ${n} Seiten`, pageChanged: (p, t) => `Seite ${p} von ${t}` }} />
```

**Known limits**

- A PDF is only as accessible as the file: a *tagged* PDF's structure (headings, lists, table cells, alt text of figures) is **not** exposed. The viewer shows pdf.js's text layer, which gives reading order by position and works with screen-reader browse mode, but it is not the PDF's tag tree. Scanned PDFs without a text layer are pictures.
- Pages are drawn on a canvas; the text layer sits on top of it. Text inside images, canvases, and PowerPoint charts or shapes drawn as pictures has no text alternative unless the document supplies one.
- Word, PowerPoint, EPUB and HTML content keeps the markup its engine produces; headings and lists come through, but the viewer cannot add structure the file lacks.
- Some assistive technologies handle a thousand-page document's page regions slowly; use the outline and "go to page" for long files.
- Custom toolbars (`renderToolbar`) and `toolbarExtra` controls are yours to make accessible; the built-in toolbar's roving focus only covers its own buttons.
- Errors: the default error text is a `role="alert"`. With a custom `errorFallback` the viewer announces the error through its assertive live region instead; make sure your own UI does not also announce it.

---

## Browser support

Targets modern evergreen browsers — **Chrome / Edge 125+, Firefox 128+ (ESR), Safari 18+** (and Chromium-based mobile browsers). The floor is set by pdf.js 6; for older browsers set `pdf: { legacy: true }` to load the `pdfjs-dist/legacy` build. It relies on widely-available web platform features:

- ES2020, dynamic `import()`, `fetch`, `<canvas>`, `Blob`/`URL.createObjectURL`.
- `IntersectionObserver` and `ResizeObserver` power virtualization and the text layer; if absent, the library **degrades gracefully** (e.g. PDFs render eagerly).
- The toolbar uses CSS **container queries** with a `@media` fallback for older engines.

There is no IE11 support.

**Tested engines.** The real-browser test suite runs in CI on all three engines: Chromium (Chrome, Edge), Firefox and WebKit (Safari). Differences between them that the library works around, or that you may notice:

- **Large text and code files** are laid out lazily with CSS `content-visibility:auto`. Firefox leaves the skipped (off-screen) parts out of its own selection text, so the library rebuilds the full text when you copy; Chrome and Safari need no help.
- **Search highlights** use the CSS Custom Highlight API where it exists, and `<mark>` elements otherwise. Safari adds highlights slowly one by one, so very large result sets are painted in batches.
- **Safari** only knows `-webkit-user-select`; the watermark and the toolbar set both forms.

---

## TypeScript

Types ship with the package — no `@types/*` needed.

```ts
import type {
  DocType,        // 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'image' | 'text' | 'markdown' | 'csv' | 'video' | 'audio' | 'html' | 'json' | 'code' | 'tiff' | 'epub' | 'rtf'
  AnyDocType,     // DocType | string (custom renderers)
  DocSource,      // string | File | Blob | ArrayBuffer | Uint8Array
  RenderOptions,
  RenderResult,
  RenderMeta,
  RenderTuning,
  RenderWarning,
  DocxTuning,
  FetchOptions,
  Base64Source,
  PdfTuning,
  PdfPasswordProvider,
  Renderer, RendererInput, RendererRegistration,
} from 'omni-doc-viewer'

import type { DocViewerProps, ViewerHandle, ViewerState, ViewMode } from 'omni-doc-viewer/react'
import type { ViewerController, ViewerOptions } from 'omni-doc-viewer'
```

---

## Comparison

| | omni-doc-viewer | Office Online iframe | Per-format libraries |
|---|---|---|---|
| Works offline / on local files | ✅ | ❌ (needs internet + public URL) | ➖ varies |
| One API for all formats | ✅ | ➖ | ❌ wire each yourself |
| No server / no API keys | ✅ | ❌ | ✅ |
| Selectable PDF text | ✅ | ✅ | ➖ |
| Large-doc virtualization | ✅ | ✅ | ❌ usually |
| EMF/WMF + placeholder images in PPTX | ✅ | ✅ | ❌ usually |
| Lazy per-format loading | ✅ | n/a | ➖ |

---

## Troubleshooting

### "Setting up fake worker failed" / PDF never renders

The pdf.js worker URL didn't serve JavaScript (usually a 404, or an SPA route that returns `index.html`). Check `onWarning` for `pdf/fake-worker` — its `details.reason` says what was wrong. Fixes, in order of preference: let your bundler emit the worker (Vite/webpack 5/Next.js do), host it yourself and set `pdf.workerSrc`, or enable `pdf.workerFallbackCdn`. See [The pdf.js worker](#the-pdfjs-worker-bundler-setup).

### A big PDF still downloads completely before it shows

Range loading only works when the server answers a `Range` request with `206` **and** the browser may read `Content-Range`. Open the Network tab: the first request should have a `Range: bytes=0-262143` request header and a `206` status. A `200` means the server ignores `Range` (or a proxy strips it); a `206` from another origin that the viewer still downloads in full means `Content-Range` is not exposed, see [CORS](#big-pdfs-from-a-url-range-loading). Also check that nothing compresses the PDF (`Content-Encoding`). `pdf.rangeLoading: false` turns the feature off.

### "The API version … does not match the Worker version"

Two copies of `pdfjs-dist` are in play (yours and this package's). Dedupe them in your lockfile, or set `pdf.workerSrc` to the worker of the copy this package resolves.

### A big spreadsheet freezes the page / `xlsx/worker-fallback` warning

The spreadsheet worker could not start, so the workbook was read on the page's own thread. `details.reason` of the warning says why (a missing file, a CSP that blocks it, `file://`, a wrong `xlsx.workerSrc`). Let your bundler emit the worker, or host `xlsx.worker.standalone.js` and set `xlsx.workerSrc`. See [The spreadsheet worker](#the-spreadsheet-worker).

### CJK text renders as boxes / JPEG‑2000 images are blank

pdf.js needs its `cmaps/`, `standard_fonts/` and `wasm/` folders — see [Fonts, CJK text and JPEG‑2000](#fonts-cjk-text-and-jpeg2000-assetsurl).

### PowerPoint shows 0 slides / renders nothing

`pptx-preview` (the PPTX engine) only discovers parts through `<Override>` entries in `[Content_Types].xml`, and gives up silently on the first part it can't load. omni-doc-viewer inspects and repairs the package before handing it over (see the `pptx/*` [warning codes](#warnings--diagnostics)), renders slides in the presentation's own order, and hides hidden slides. If the engine still can't read any slide you get a `RenderError` with `code: 'PPTX_NO_SLIDES'` instead of an empty view.

To diagnose a deck — or to attach the facts to a bug report without sharing the file — run the inspector:

```ts
import { inspectPptx } from 'omni-doc-viewer'

const info = await inspectPptx(await file.arrayBuffer())
console.log(info)
// {
//   producer: 'Microsoft Office PowerPoint',
//   slideSize: { cx: 12192000, cy: 6858000 },
//   slideParts: ['ppt/slides/slide1.xml', …],   // declared via Overrides
//   slideOrder: ['ppt/slides/slide1.xml', …],   // p:sldIdLst order
//   hiddenSlides: [], missingParts: [], unresolvedLayouts: [], missingRels: [],
//   nonStandardNames: [], prefixedRoot: false, overrideCount: 12,
//   problems: []   // e.g. ['missing-parts', 'missing-overrides', 'prefixed-root', …]
// }
```

`problems` names every structure known to trip the engine. If it's empty and the deck still fails, please open an issue with the `inspection` object from the error's `details` and the producer app — we add repairs for new producers as they show up.

## FAQ

**Does it upload my files anywhere?**
No. Everything runs in the browser; bytes never leave the page.

**Can it render a PDF from a `Uint8Array` / decrypted buffer?**
Yes — pass the bytes as `source`. Add `type: 'pdf'` if there's no filename.

**My file is behind authentication / a signed S3 URL.**
Pass `fetchOptions` (headers, credentials) — see [Authenticated URLs](#authenticated-urls-fetchoptions). If you already have the bytes (e.g. from your own `fetch`), pass the `Response`, `Blob`, or a `{ base64 }` object instead.

**Why is my PDF text not selectable?**
Make sure `pdf.textLayer` isn't set to `false`. Note that scanned/image-only PDFs have no text to select.

**Which pdf.js version is used?**
An exact-pinned `pdfjs-dist` 6.x. Security fixes in pdf.js are picked up promptly; check the [changelog](./CHANGELOG.md).

**Can I print or download from code?**
The pagination toolbar has built-in download & print buttons. For programmatic download, you already hold the `source` — use a normal anchor/`URL.createObjectURL`.

**It says "renders in the browser only" on my server.**
That's expected during SSR — defer rendering to the client (see [Next.js / SSR](#nextjs--ssr)).

**How big is it?**
The core is small; engines load on demand. You only ship the formats you actually render — see [Bundle size & lazy loading](#bundle-size--lazy-loading).

---

## Contributing

Contributions are welcome! This is a pnpm monorepo (library + Vite demo).

```bash
pnpm install
pnpm dev:demo       # Vite playground — drag-drop any format, works offline
pnpm build          # ESM + CJS + .d.ts for "." and "./react"
pnpm test           # vitest: unit (node) + dom (happy-dom) projects
pnpm test:browser   # real engines in headless Chromium, Firefox and WebKit (needs: pnpm exec playwright install chromium firefox webkit)
pnpm test:browser:firefox   # one engine only (or :chromium / :webkit)
pnpm typecheck      # tsc --noEmit
pnpm lint           # eslint
pnpm verify         # lint + typecheck + test (run before a PR)
pnpm samples        # regenerate the demo sample documents
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for a step-by-step guide (fork → branch → fix → test → PR).

- Commits follow **[Conventional Commits](https://www.conventionalcommits.org/)** (enforced by commitlint): `feat:`, `fix:`, `docs:`, `chore:`, …
- Run `pnpm verify` before opening a pull request.
- Found a bug or have a feature request? [Open an issue](https://github.com/akbhuker/omni-doc-viewer/issues).

---

## License

[MIT](./LICENSE) © akbhuker.

The bundled rendering engines keep their own licenses — see [`NOTICE`](./NOTICE).
