export { renderDocument } from './render'
export { DEFAULT_MESSAGES, resolveMessages, type RenderMessages } from './messages'
export { createViewer } from './viewer/controller'
export type {
  ViewerController,
  ViewerOptions,
  ViewerState,
  ViewerCapabilities,
  ViewerSearchState,
  ViewMode,
  Rotation,
  LoadOverrides,
  LoadProgress,
  DocumentSelection,
  SelectionRect,
} from './viewer/types'
export {
  mountViewer,
  createViewerApi,
  DEFAULT_MOUNT_LABELS,
  type MountOptions,
  type MountLabels,
  type ViewerMount,
  type ViewerApi,
} from './viewer/mount'
export {
  eventCallbacks,
  DOC_VIEWER_EVENTS,
  type DocViewerEvent,
  type DocViewerEventName,
  type DocViewerEventDetail,
} from './viewer/events'
export { downloadDocument, resolveDocumentUrl } from './viewer/download'
export { printDocument } from './viewer/print'
export {
  createVirtualTable,
  type VirtualTable,
  type TableSource,
  type VirtualTableOptions,
  type CellInfo,
  type CellTextStyle,
  type CellLink,
  type CellPos,
  type CellRange,
} from './table/VirtualTable'
export { createTableSearchProvider } from './table/search'
export { parseDelimited, parseRows, sniffDelimiter } from './renderers/csv/parser'
export { createThumbnailStrip, type ThumbnailStrip, type ThumbnailStripOptions } from './viewer/thumbnails'
export { createOutlineTree, type OutlineTree, type OutlineTreeOptions, type OutlineTreeLabels } from './viewer/outline'
export { createDomSearchProvider, type DomSearchOptions } from './search/dom'
export { createHighlighter, type Highlighter } from './search/highlight'
export { buildIndex, findMatches, type TextIndex, type IndexMatch } from './search/text-index'
export { detect, detectFromExtension, detectFromBytes } from './detect'
export { registerRenderer, unregisterRenderer, getRegisteredRenderers } from './registry'
export { normalizeSource, decodeDataUrl, type NormalizeOptions, type NormalizedSource, type RangeRequest } from './source'
export { docTypeFromMime } from './mime'
export { ensureStyles, setStyleNonce, getInjectedCss } from './styles'
export { applyTheme, THEME_CSS, type Theme } from './theme'
export { setPdfWorkerSrc } from './renderers/pdf/worker'
export {
  parseAnnotation,
  parseAnnotationList,
  rectToDisplay,
  rectFromDisplay,
  pageRectToCss,
  cssRectToPage,
  cssPointToPage,
  ANNOTATION_LIMITS,
  DEFAULT_ANNOTATION_COLOR,
  type PageSize,
} from './annotate/model'
export type {
  Annotation,
  AnnotationType,
  AnnotationRect,
  AnnotationPatch,
  AnnotationChange,
  AnnotationTool,
  AnnotationLoadResult,
  AnnotateOptions,
  NewAnnotation,
} from './annotate/types'
export { inspectPptx, type PptxInspection, type PptxProblem } from './renderers/pptx/inspect'

export {
  UnsupportedFormatError,
  FormatDetectionError,
  RenderError,
  type RenderWarning,
  type SearchProvider,
  type SearchOptions,
  type SearchMatch,
  type SearchResult,
  type ThumbnailProvider,
  type OutlineItem,
  type OutlineProvider,
  type DocType,
  type AnyDocType,
  type DocSource,
  type Renderer,
  type RendererInput,
  type RendererLoader,
  type RendererRegistration,
  type HtmlTuning,
  type CodeTuning,
  type ArchiveLimits,
  type Base64Source,
  type FetchOptions,
  type ProgressCallback,
  type DocxTuning,
  type CsvTuning,
  type XlsxTuning,
  type TiffTuning,
  type PdfTuning,
  type PdfRangeLoading,
  type RangeSource,
  type PdfPasswordProvider,
  type PdfFormField,
  type PdfFormFieldType,
  type PdfFormOption,
  type PdfFormValue,
  type PdfPasswordReason,
  type RenderOptions,
  type RenderTuning,
  type RenderResult,
  type RenderMeta,
  type WatermarkOptions,
} from './types'
