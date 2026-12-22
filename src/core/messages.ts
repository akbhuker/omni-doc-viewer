/**
 * Every user-visible string the core renderers and DOM widgets put on the page
 * (notices, accessible names, in-page fallbacks), for translation. Developer-
 * facing text (`Error` / `RenderError` messages, warnings) is not in here: it
 * stays English and stable.
 *
 * Functions receive the numbers/names to embed. Pass any subset through the
 * `messages` option; the rest keep the English {@link DEFAULT_MESSAGES}.
 */
export interface RenderMessages {
  /**
   * BCP 47 tag (e.g. `'de'`) handed to the number-formatting messages
   * (`rowsShown`), which format with `toLocaleString(locale)`. Omit for the
   * browser's locale.
   */
  locale?: string

  /** Accessible name of one page (PDF, TIFF, thumbnails, print). */
  pageLabel: (page: number) => string
  /** Accessible name of one page in a viewer that knows the page count ("Page 3 of 12"). */
  pageOfLabel: (page: number, total: number) => string
  /** Accessible name of one slide in a viewer that knows the slide count ("Slide 3 of 12"). */
  slideOfLabel: (slide: number, total: number) => string
  /** Accessible name of the page-thumbnail list. */
  thumbnailsLabel: string
  /** Accessible name of one EPUB section. */
  sectionLabel: (section: number) => string

  /** Notice under a table cut at its row cap. */
  rowsShown: (shown: number, total: number, locale?: string) => string
  /** Accessible name of a CSV table. */
  csvData: string
  /** Tooltip of a hidden sheet's tab (when `xlsx.showHiddenSheets` is on). */
  hiddenSheet: string

  /** Alt text of an image document. */
  imageAlt: string
  /** Accessible name of a video without a file name. */
  videoLabel: string
  /** Accessible name of an audio file without a file name. */
  audioLabel: string
  /** Title of the iframe that shows an HTML document. */
  htmlTitle: string

  /** Accessible name of a decoded TIFF page's image. */
  tiffPageImage: (page: number) => string
  /** Shown instead of a TIFF page that cannot be decoded. */
  tiffPageFailed: string
  tiffUnsupportedCompression: (compression: number) => string
  tiffUnsupportedSampleFormat: string
  tiffPlanar: string
  tiffTooLarge: string
  tiffNoData: string
  tiffInvalidTiles: string
  tiffOversizedTiles: string
  tiffMissingTiles: string
  tiffDataOutsideFile: string
  /** Printed in place of a TIFF page that cannot be decoded. */
  tiffPrintFailed: (page: number) => string

  /** Shown instead of an EPUB section that is too large or unreadable. */
  epubSectionUnreadable: string
  /** Shown instead of an EPUB section that cannot be parsed. */
  epubSectionUnparsable: string
  /** Shown instead of an EPUB section that fails while being built. */
  epubSectionFailed: string

  /** Shown for an RTF document without text. */
  rtfEmpty: string
  /** Note at the end of an RTF document that was cut for size. */
  rtfTruncated: string

  /** Accessible name of the outline tree. */
  outlineLabel: string
  /** Shown for an outline entry without a title. */
  outlineUntitled: string

  /** Accessible name of the small menu that appears over selected text. */
  annotateMenuLabel: string
  /** Menu button: highlight the selected text. */
  annotateHighlight: string
  /** Menu button: highlight the selected text and write a comment. */
  annotateComment: string
  /** Accessible name of the comment dialog. */
  annotateDialogLabel: string
  /** Label of the comment text box. */
  annotateCommentLabel: string
  annotateSave: string
  annotateCancel: string
  annotateEdit: string
  annotateDelete: string
  annotateClose: string
  /** Accessible name of a highlight's button: the highlighted text (when known) and whether it has a comment. */
  annotateHighlightLabel: (quote: string | undefined, hasComment: boolean) => string
  /** Accessible name of a note's marker (its comment, when it has one). */
  annotateNoteLabel: (comment: string | undefined) => string
  /** Shown in the comment dialog of an annotation without a comment. */
  annotateNoComment: string
}

export const DEFAULT_MESSAGES: RenderMessages = {
  pageLabel: (page) => `Page ${page}`,
  pageOfLabel: (page, total) => `Page ${page} of ${total}`,
  slideOfLabel: (slide, total) => `Slide ${slide} of ${total}`,
  thumbnailsLabel: 'Page thumbnails',
  sectionLabel: (section) => `Section ${section}`,

  rowsShown: (shown, total, locale) => `Showing first ${shown.toLocaleString(locale)} of ${total.toLocaleString(locale)} rows`,
  csvData: 'CSV data',
  hiddenSheet: 'Hidden sheet',

  imageAlt: 'Image document',
  videoLabel: 'Video',
  audioLabel: 'Audio',
  htmlTitle: 'HTML document',

  tiffPageImage: (page) => `TIFF page ${page}`,
  tiffPageFailed: 'This TIFF page could not be decoded.',
  tiffUnsupportedCompression: (compression) => `Unsupported TIFF compression (${compression}).`,
  tiffUnsupportedSampleFormat: 'Unsupported TIFF sample format.',
  tiffPlanar: 'Planar (separate-plane) TIFF is not supported.',
  tiffTooLarge: 'This TIFF page needs too much memory to decode.',
  tiffNoData: 'This TIFF page has no image data.',
  tiffInvalidTiles: 'This TIFF page has invalid tiles.',
  tiffOversizedTiles: 'This TIFF page has oversized tiles.',
  tiffMissingTiles: 'This TIFF page is missing tiles.',
  tiffDataOutsideFile: 'The image data of this TIFF page lies outside the file (is it truncated?).',
  tiffPrintFailed: (page) => `Page ${page} could not be decoded.`,

  epubSectionUnreadable: 'This section is too large or could not be read.',
  epubSectionUnparsable: 'This section could not be parsed.',
  epubSectionFailed: 'This section could not be displayed.',

  rtfEmpty: 'This document has no readable text.',
  rtfTruncated: 'The rest of this very large document is not shown.',

  outlineLabel: 'Document outline',
  outlineUntitled: 'Untitled',

  annotateMenuLabel: 'Annotate the selected text',
  annotateHighlight: 'Highlight',
  annotateComment: 'Comment',
  annotateDialogLabel: 'Annotation',
  annotateCommentLabel: 'Comment',
  annotateSave: 'Save',
  annotateCancel: 'Cancel',
  annotateEdit: 'Edit',
  annotateDelete: 'Delete',
  annotateClose: 'Close',
  annotateHighlightLabel: (quote, hasComment) =>
    `${hasComment ? 'Highlight with comment' : 'Highlight'}${quote ? `: ${String(quote).slice(0, 80)}` : ''}`,
  annotateNoteLabel: (comment) => `Note${comment ? `: ${String(comment).slice(0, 80)}` : ''}`,
  annotateNoComment: 'No comment',
}

/**
 * The effective messages: {@link DEFAULT_MESSAGES} overlaid with each partial
 * in order (later wins). `undefined` entries and keys that are not messages
 * (so a React `labels` object can be passed whole) are ignored.
 */
export function resolveMessages(...overrides: (Partial<RenderMessages> | undefined)[]): RenderMessages {
  const out: Record<string, unknown> = { ...DEFAULT_MESSAGES }
  for (const o of overrides) {
    if (!o) continue
    for (const key of [...Object.keys(DEFAULT_MESSAGES), 'locale']) {
      const v = (o as Record<string, unknown>)[key]
      if (v !== undefined) out[key] = v
    }
  }
  return out as unknown as RenderMessages
}

/**
 * A string that is equal for two message sets exactly when they render the
 * same text, so callers can compare by VALUE (functions defined inline change
 * identity on every render). Functions are called with sample numbers.
 */
export function messagesKey(messages: Partial<RenderMessages> | undefined): string {
  const m = resolveMessages(messages) as unknown as Record<string, unknown>
  const samples: number[][] = [[1, 2], [1234567, 7654321]]
  return JSON.stringify(
    Object.keys(m)
      .sort()
      .map((k) => {
        const v = m[k]
        if (typeof v !== 'function') return [k, v]
        return [
          k,
          samples.map((args) => {
            try {
              return String((v as (...a: unknown[]) => unknown)(...args, m.locale))
            } catch {
              return null
            }
          }),
        ]
      }),
  )
}
