# Changelog

All notable changes to this project are documented here.

This file is maintained automatically by
[release-please](https://github.com/googleapis/release-please) from
[Conventional Commits](https://www.conventionalcommits.org/). Do not edit it by
hand — write good commit messages instead.

## [0.3.0](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.2.7...omni-doc-viewer-v0.3.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* **pdf:** RenderResult.bytes is undefined for a PDF opened from a URL with range loading. Use `result.bytes ?? await result.getBytes?.()`, or set pdf.rangeLoading to false to keep the old behaviour.

### Features

* highlights and comments on PDFs ([ba4ac42](https://github.com/akbhuker/omni-doc-viewer/commit/ba4ac42b5fafdf5387513d069ad6dcde4b86db9e))
* **pdf:** fill in PDF forms ([8d2aea4](https://github.com/akbhuker/omni-doc-viewer/commit/8d2aea43753bb6341184772c2fe0e5face0a95b5))
* **pdf:** open big PDFs from a URL in pieces ([67d92d5](https://github.com/akbhuker/omni-doc-viewer/commit/67d92d5d785a5c28ce6bc1d53044e9ed718d8877))
* **tiff:** decode TIFF pages in a web worker ([3fd6e6f](https://github.com/akbhuker/omni-doc-viewer/commit/3fd6e6fabf63138f6191cde7b0955204486c1481))
* **viewer:** keyboard and screen-reader accessibility ([6d7e4c9](https://github.com/akbhuker/omni-doc-viewer/commit/6d7e4c92fb3a85ef80ce50e8c6f2ea7bc951c84d))
* Vue, Svelte and web-component versions ([ea42c8a](https://github.com/akbhuker/omni-doc-viewer/commit/ea42c8aeb1ec00ef4a1f1c677dc436d0acb2a0a2))


### Bug Fixes

* **pdf:** honour each page's own /Rotate ([4981c62](https://github.com/akbhuker/omni-doc-viewer/commit/4981c62b0d64e661d7c74522948284c41c5d148b))

## [0.2.7](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.2.6...omni-doc-viewer-v0.2.7) (2026-12-21)


### Bug Fixes

* **deps:** pin emf-converter to 2.0.2 ([afb6dd8](https://github.com/akbhuker/omni-doc-viewer/commit/afb6dd825b6e1e6e946cc48caa22ad11c1cf92ad))
* **viewer:** pdf pages no longer stay small when the zoom returns mid-redraw ([4b8862d](https://github.com/akbhuker/omni-doc-viewer/commit/4b8862d043373e55aa427928d0a2eea76ad22eb9))
* **viewer:** thumbnails pick up content drawn after they were made ([6e92354](https://github.com/akbhuker/omni-doc-viewer/commit/6e9235445fb980326d6ecd05e548df563413d02c))
* **xlsx:** let vite 5-7 build apps that use the spreadsheet worker ([01ffc70](https://github.com/akbhuker/omni-doc-viewer/commit/01ffc70f12b2152f8a90520b85b25f8a263bbf01))

## [0.2.6](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.2.5...omni-doc-viewer-v0.2.6) (2026-12-14)


### Bug Fixes

* **core:** keep a document's content inside the viewer's area ([c11ad84](https://github.com/akbhuker/omni-doc-viewer/commit/c11ad845018bbdc8a97f3642d1b4c2ad6d5a27fb))

## [0.2.5](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.2.4...omni-doc-viewer-v0.2.5) (2026-12-14)


### Bug Fixes

* **markdown:** drop style, link, meta and base elements from markdown files ([838bb44](https://github.com/akbhuker/omni-doc-viewer/commit/838bb4403e6d446bab25d2ad8b5a4ffa9868a9e9))
* **viewer:** keep the watermark visible whatever css the document brings ([8900610](https://github.com/akbhuker/omni-doc-viewer/commit/89006102016f0993e35f27c5afc3a311bd1cdd21))

## [0.2.4](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.2.3...omni-doc-viewer-v0.2.4) (2026-12-14)


### Bug Fixes

* **core:** copy whole chunked files in firefox, fast highlights and unselectable watermark in safari ([0b470b6](https://github.com/akbhuker/omni-doc-viewer/commit/0b470b676483c446aba41deef851803066e6e461))


### Performance Improvements

* **office:** skip layout of off-screen word pages and slides, parse decks once ([6826e33](https://github.com/akbhuker/omni-doc-viewer/commit/6826e3363cd141fec10f739f7393c3d6a7080c44))
* **xlsx:** read workbooks in a web worker so the page never freezes ([434d4b3](https://github.com/akbhuker/omni-doc-viewer/commit/434d4b343cbfd94207bc57c8b8b1a6b93c7c1415))

## [0.2.3](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.2.2...omni-doc-viewer-v0.2.3) (2026-12-14)


### Bug Fixes

* **core:** sanitize word and powerpoint output from untrusted files ([4a1c738](https://github.com/akbhuker/omni-doc-viewer/commit/4a1c738287b9229eaec74285b5c3cbac156df89c))

## [0.2.2](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.2.1...omni-doc-viewer-v0.2.2) (2026-12-14)


### Features

* **core:** make renderer and widget text translatable ([b83848d](https://github.com/akbhuker/omni-doc-viewer/commit/b83848dd3e68f08f689050347a2e36d5dfa63153))
* **core:** make renderer and widget text translatable ([d91bfee](https://github.com/akbhuker/omni-doc-viewer/commit/d91bfee8b2484c2927bb0642c69f45ddcdec1453))
* **epub:** show the book's table of contents in the outline sidebar ([3371159](https://github.com/akbhuker/omni-doc-viewer/commit/3371159e71b5935f6086dc65e5cb0352c1954a77))
* **epub:** show the book's table of contents in the outline sidebar ([580e11e](https://github.com/akbhuker/omni-doc-viewer/commit/580e11eddd539b58b4fb298d2731a5abbc6c9b5a))
* **xlsx:** show bold, italic, underline, font colours, alignment and wrap text ([1cdffbe](https://github.com/akbhuker/omni-doc-viewer/commit/1cdffbed318328a82408fdf5a9ef68baa8ba6b55))
* **xlsx:** show bold, italic, underline, font colours, alignment and wrap text ([93545d5](https://github.com/akbhuker/omni-doc-viewer/commit/93545d57ba55358d8ccd61123921bcd5fdfa1549))


### Bug Fixes

* **core:** print margins on every sheet, whole docx pages and tall pdf pages ([3f72e23](https://github.com/akbhuker/omni-doc-viewer/commit/3f72e23893e46cc138311d31e82cabf5569dfa66))
* **core:** print margins on every sheet, whole docx pages and tall pdf pages ([5c8a5b5](https://github.com/akbhuker/omni-doc-viewer/commit/5c8a5b5267cb4b53209ee2a9a92d7e3d0b8a88f7))
* **core:** refuse office files that decompress beyond a real size limit ([41229a7](https://github.com/akbhuker/omni-doc-viewer/commit/41229a7b358eb12e7cfe50f09c2821832f6ea7ae))
* **core:** refuse office files that decompress beyond a real size limit ([5c0bd1a](https://github.com/akbhuker/omni-doc-viewer/commit/5c0bd1a8bdd1f7f1bb04dbb1e9accd50d1ca1c46))

## [0.2.1](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.2.0...omni-doc-viewer-v0.2.1) (2026-12-12)


### Features

* **code:** syntax highlighting and fast large code and text files ([02a91b7](https://github.com/akbhuker/omni-doc-viewer/commit/02a91b7af5bff35f7639e91ebffdf200a2c07242))
* **code:** syntax highlighting for code, json and markdown code blocks ([958ab71](https://github.com/akbhuker/omni-doc-viewer/commit/958ab7189ca7730664c9691253199928a1044a77))
* **core:** getText(), selection events and a watermark option ([73aa284](https://github.com/akbhuker/omni-doc-viewer/commit/73aa28420fff9af865e34716e65c94adb9b62f10))
* **core:** getText(), selection events and a watermark option ([d67b1e9](https://github.com/akbhuker/omni-doc-viewer/commit/d67b1e9202be224c2df1cf671e6147a945501a98))
* **core:** render tiff, epub and rtf documents ([0be5116](https://github.com/akbhuker/omni-doc-viewer/commit/0be5116bd81cc23acbb52539cb08a57cf82c83ce))
* **core:** render tiff, epub and rtf documents ([9265935](https://github.com/akbhuker/omni-doc-viewer/commit/9265935e6bc4b032fdffd431cb7667a847d2d4f2))
* **react:** outline sidebar for pdf bookmarks, docx and markdown headings, pptx titles ([8f7b5fd](https://github.com/akbhuker/omni-doc-viewer/commit/8f7b5fd5539f48ab0e547c1b41de34fb3c852234))
* **react:** outline sidebar for pdf bookmarks, docx and markdown headings, pptx titles ([153ae10](https://github.com/akbhuker/omni-doc-viewer/commit/153ae1010853f4790ba83e6f4b585da9ec691370))
* **react:** search options, fit page, fullscreen and keyboard shortcuts ([81fe3de](https://github.com/akbhuker/omni-doc-viewer/commit/81fe3de0cb4559ae7be730db68472efb2a3d95ed))
* **react:** search options, fit page, fullscreen, shortcuts and more spreadsheet formats ([46a7a36](https://github.com/akbhuker/omni-doc-viewer/commit/46a7a363097748f577c38a9cc843db69d4333667))
* **xlsx:** excel-like sheets: fills, links, frozen panes, cell selection, all-sheet search ([ab260b6](https://github.com/akbhuker/omni-doc-viewer/commit/ab260b6a2f8d7acc5bc512c966a770fa79ebabd1))
* **xlsx:** excel-like sheets: fills, links, frozen panes, cell selection, all-sheet search ([b2795e5](https://github.com/akbhuker/omni-doc-viewer/commit/b2795e526c6477f23c2f157b9122e5435e354f3a))
* **xlsx:** open ods, fods, xlsm, xlsb, xltx and xltm spreadsheets ([f51a499](https://github.com/akbhuker/omni-doc-viewer/commit/f51a499f6acef56b893f6ce35105538493ac0d51))


### Bug Fixes

* **core:** detect uncompressed zips, decode legacy text, explain protected office files ([dab8cd2](https://github.com/akbhuker/omni-doc-viewer/commit/dab8cd2422964c2466db28924f20ec2bda606a2c))
* **core:** keep search highlighting working with very many matches ([81582d6](https://github.com/akbhuker/omni-doc-viewer/commit/81582d61bd6e24b5fc32aaee7bfd3c1ee1c0c242))
* **core:** let pages zoom past the viewer width and page through sheets ([415f9c2](https://github.com/akbhuker/omni-doc-viewer/commit/415f9c2941fbbc196373382f2661e8b0f38b964d))
* **deps:** bump dompurify to 3.5.1 and verify it sanitizes before use ([6f29ded](https://github.com/akbhuker/omni-doc-viewer/commit/6f29ded86bae1847cb94e5d5986f473e08e9460c))
* **pdf:** rotate the text and link layers with the page ([3c05f00](https://github.com/akbhuker/omni-doc-viewer/commit/3c05f007ba7d0bba10930571e00bd38c99babbce))
* **xlsx:** honour hidden cells, search past merged cells and print every row ([c73e6c1](https://github.com/akbhuker/omni-doc-viewer/commit/c73e6c124870ad3929c8decccf2be0e545f576fe))
* zoom past the viewer, sheet paging, printing, detection and text encoding ([4d8a9c6](https://github.com/akbhuker/omni-doc-viewer/commit/4d8a9c63e92532674f31b5c3ab27c7219221086c))


### Performance Improvements

* **text:** lay out large text files in chunks ([6e9312b](https://github.com/akbhuker/omni-doc-viewer/commit/6e9312b9b0ad3fbfd45b7235fc42eaf8310d4c62))

## [0.2.0](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.1.3...omni-doc-viewer-v0.2.0) (2026-08-31)


### ⚠ BREAKING CHANGES

* **pdf:** pdfjs-dist 6 raises the browser floor to Chrome/Edge 125+, Safari 18+ and Firefox ESR 128+. Set `pdf: { legacy: true }` to load the pdfjs-dist/legacy build instead.

### Features

* **core:** fetch options, progress, new sources, structured errors, renderer registry ([3f5351b](https://github.com/akbhuker/omni-doc-viewer/commit/3f5351b6c880317e3367e6138ee11086dc595d6d))
* **core:** framework-agnostic viewer controller with search, theming and thumbnails ([9d6b7b9](https://github.com/akbhuker/omni-doc-viewer/commit/9d6b7b9d2223859fb140572433aad90fcad5c6e5))
* **core:** video, audio, sandboxed HTML, JSON and code renderers; docx options ([5ca9be3](https://github.com/akbhuker/omni-doc-viewer/commit/5ca9be3c262fed5e82270271bf0af73dbeff1a57))
* **pdf:** pdf.js 6 with resilient worker, fonts, password, crisp zoom, rotation, links ([26fb390](https://github.com/akbhuker/omni-doc-viewer/commit/26fb3906464b55b63def8f1a2ed760d6bd256b25))
* **react:** ref API, find bar, theming, labels, toolbar customization, password prompt ([c5d6d64](https://github.com/akbhuker/omni-doc-viewer/commit/c5d6d645592a0346dd544acfcd8c5f127f21e73a))


### Bug Fixes

* **deps:** patch runtime advisories, replace xlsx with @e965/xlsx, pin pdfjs-dist 6 ([75018db](https://github.com/akbhuker/omni-doc-viewer/commit/75018db6d048356f3c52a9e85e6fd24ec877d707))
* **pptx:** inspect and repair decks that rendered 0 slides ([524e03d](https://github.com/akbhuker/omni-doc-viewer/commit/524e03d6181156916642dcdd3a296e620f23e279)), closes [#7](https://github.com/akbhuker/omni-doc-viewer/issues/7)


### Performance Improvements

* **table:** virtualized CSV and XLSX tables with data-set search, sniffing and row caps ([162660f](https://github.com/akbhuker/omni-doc-viewer/commit/162660f33504b08a01f450b0f34e38cfe68580d2))

## [0.1.3](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.1.2...omni-doc-viewer-v0.1.3) (2026-06-12)


### Features

* **core:** render images, text, markdown and csv ([ef78d74](https://github.com/akbhuker/omni-doc-viewer/commit/ef78d74f2f4027be1b4e2193196e6c63d9243d8d))
* **core:** render images, text, markdown and csv ([4eb5005](https://github.com/akbhuker/omni-doc-viewer/commit/4eb5005af797d0f698bc84be333d83c5de11b284))
* **pdf:** add selectable text layer and virtualized rendering ([d0443e4](https://github.com/akbhuker/omni-doc-viewer/commit/d0443e4d71ac9d0e2885e1817d990a95cb500394))
* **react:** add download, print and fit-width toolbar actions ([485705c](https://github.com/akbhuker/omni-doc-viewer/commit/485705c41478e369485cc0f5f07a7c0ebf08ca00))

## [0.1.2](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.1.1...omni-doc-viewer-v0.1.2) (2026-06-11)


### Features

* **react:** add opt-in paginated viewer with page navigation ([2ffadce](https://github.com/akbhuker/omni-doc-viewer/commit/2ffadcea125be8b7f714d7f1ecc1fe12cb611816))


### Bug Fixes

* **pptx:** render EMF/WMF metafiles and placeholder pictures ([9a0d8e9](https://github.com/akbhuker/omni-doc-viewer/commit/9a0d8e9d9005f11660f8fd2f6653c59d4975ed0a))
* **pptx:** render EMF/WMF metafiles and placeholder pictures ([ad7353a](https://github.com/akbhuker/omni-doc-viewer/commit/ad7353a53362f53d08921ff6ff888a6c00a33253))

## [0.1.1](https://github.com/akbhuker/omni-doc-viewer/compare/omni-doc-viewer-v0.1.0...omni-doc-viewer-v0.1.1) (2026-06-10)


### Features

* initial public release of omni-doc-viewer ([5091d19](https://github.com/akbhuker/omni-doc-viewer/commit/5091d19cc7deb3c4fe12679abbf712ecc69e098b))


### Bug Fixes

* replace flaky bundlephobia badge and drop premature downloads badge ([8afdf5b](https://github.com/akbhuker/omni-doc-viewer/commit/8afdf5bd930947ddad8b061586c9e94d14def260))

## 0.1.0 (Unreleased)

Initial release.

### Features

- Unified `renderDocument()` core API for PDF, DOCX, XLSX and PPTX, fully
  client-side (no server, no Microsoft iframe, no API keys).
- Automatic format detection by extension and magic bytes (incl. OOXML
  container inspection and OLE legacy-format detection).
- `<DocViewer>` React component (`omni-doc-viewer/react`) with loading/error
  states and SSR safety.
- Per-format engines lazy-loaded via dynamic `import()` for minimal bundle size.
- Sources accepted: URL, `File`, `Blob`, `ArrayBuffer`, `Uint8Array`.
