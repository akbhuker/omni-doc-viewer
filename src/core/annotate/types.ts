/**
 * Annotations (highlights and notes). Plain JSON a host application can store and load again.
 *
 * Coordinates are PDF points (1/72 in) on the UNROTATED page, measured from its top-left corner with y growing
 * downward. They do not depend on zoom, on the view rotation, on the screen size or on whether the page is
 * currently rendered, so a saved annotation lands on the same text everywhere.
 */

export type AnnotationType = 'highlight' | 'note'

/** A rectangle in PDF points on the unrotated page (`x`, `y` = top-left corner). */
export interface AnnotationRect {
  x: number
  y: number
  w: number
  h: number
}

export interface Annotation {
  /** Unique within the document. */
  id: string
  type: AnnotationType
  /** 1-based page number. */
  page: number
  /** One rectangle per highlighted line; a note has a single zero-size rectangle (its anchor point). */
  rects: AnnotationRect[]
  /** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. */
  color: string
  /** Plain text. Never interpreted as HTML. */
  comment?: string
  /** The text a highlight covers. */
  quote?: string
  /** Plain text. Never interpreted as HTML. */
  author?: string
  /** Milliseconds since the epoch. */
  createdAt: number
  updatedAt: number
}

/** What `addAnnotation` takes: everything but `type`, `page` and `rects` is optional and filled in. */
export type NewAnnotation = Pick<Annotation, 'type' | 'page' | 'rects'> &
  Partial<Pick<Annotation, 'id' | 'color' | 'comment' | 'quote' | 'author' | 'createdAt' | 'updatedAt'>>

/** What `updateAnnotation` may change. `comment: ''` removes the comment. */
export type AnnotationPatch = Partial<Pick<Annotation, 'page' | 'rects' | 'color' | 'comment' | 'quote' | 'author'>>

export interface AnnotateOptions {
  /** Turn annotations on (PDF documents). Default `false`. */
  enabled?: boolean
  /** Show annotations but offer no way to create, edit or delete them. Default `false`. */
  readOnly?: boolean
  /** Colour of new highlights (see {@link Annotation.color}). Default `'#4ade80'`. */
  color?: string
  /** Author stored on annotations created by the user (and by `addAnnotation` without one). */
  author?: string
}

/** What a user or an API call did to the list. */
export interface AnnotationChange {
  type: 'add' | 'update' | 'remove'
  /** The annotation after the change (for `remove`: the one that was removed). */
  annotation: Annotation
  /** For `update`: the annotation before the change. */
  previous?: Annotation
  /** Where the change came from. */
  source: 'user' | 'api'
}

/** Tool for placing annotations with the pointer: `'note'` turns every click on a page into a new note. */
export type AnnotationTool = 'select' | 'note'

/** Outcome of loading a list: entries that failed validation are skipped, not thrown. */
export interface AnnotationLoadResult {
  loaded: number
  skipped: number
}
