import {
  buildAnnotation,
  cloneAnnotation,
  parseAnnotationList,
  patchAnnotation,
  ANNOTATION_LIMITS,
  DEFAULT_ANNOTATION_COLOR,
  isValidColor,
} from './model'
import type { Annotation, AnnotateOptions, AnnotationLoadResult, AnnotationPatch, NewAnnotation } from './types'

export type StoreEvent =
  /** The list was replaced; `pages` are the pages whose annotations are not the same as before. */
  | { kind: 'set'; pages: number[] }
  | { kind: 'add'; annotation: Annotation; source: 'user' | 'api' }
  | { kind: 'update'; annotation: Annotation; previous: Annotation; source: 'user' | 'api' }
  | { kind: 'remove'; annotation: Annotation; source: 'user' | 'api' }

export interface AnnotationStore {
  /** Copies, in the order they were added. */
  list(): Annotation[]
  /** The stored objects themselves (read only), for drawing. */
  onPage(page: number): readonly Annotation[]
  get(id: string): Annotation | undefined
  /** Replace the whole list. Invalid entries are skipped, not thrown. */
  set(list: unknown, reasonsOut?: string[]): AnnotationLoadResult
  add(input: NewAnnotation, source?: 'user' | 'api'): Annotation
  update(id: string, patch: AnnotationPatch, source?: 'user' | 'api'): Annotation | null
  remove(id: string, source?: 'user' | 'api'): boolean
  /** Whether annotations with these rectangle counts would all fit within the document limits. */
  canAdd(rectCounts: readonly number[]): boolean
  subscribe(listener: (event: StoreEvent) => void): () => void
}

export interface StoreInput {
  pageCount?: number
  options?: AnnotateOptions
  now?: () => number
}

/** The in-memory annotation list of one document. Stored objects are never mutated, only replaced. */
export function createAnnotationStore(input: StoreInput = {}): AnnotationStore {
  const now = input.now ?? Date.now
  let items: Annotation[] = []
  const listeners = new Set<(e: StoreEvent) => void>()
  const color = (): string => (isValidColor(input.options?.color) ? input.options!.color! : DEFAULT_ANNOTATION_COLOR)
  const emit = (e: StoreEvent): void => {
    for (const l of [...listeners]) l(e)
  }
  const ctx = () => ({ pageCount: input.pageCount, now: now() })
  const totalRects = (): number => items.reduce((n, a) => n + a.rects.length, 0)
  const pageKeys = (list: readonly Annotation[]): Map<number, string> => {
    const by = new Map<number, Annotation[]>()
    for (const a of list) by.set(a.page, [...(by.get(a.page) ?? []), a])
    return new Map([...by].map(([page, as]) => [page, JSON.stringify(as)]))
  }

  return {
    list: () => items.map(cloneAnnotation),
    onPage: (page) => items.filter((a) => a.page === page),
    get: (id) => items.find((a) => a.id === id),
    set(list, reasonsOut) {
      const parsed = parseAnnotationList(list, { pageCount: input.pageCount })
      const before = pageKeys(items)
      const after = pageKeys(parsed.annotations)
      const pages = [...new Set([...before.keys(), ...after.keys()])].filter((p) => before.get(p) !== after.get(p))
      items = parsed.annotations
      reasonsOut?.push(...parsed.reasons)
      emit({ kind: 'set', pages })
      return { loaded: parsed.annotations.length, skipped: parsed.skipped }
    },
    add(inputAnnotation, source = 'api') {
      if (items.length >= ANNOTATION_LIMITS.maxAnnotations) throw new RangeError('Too many annotations.')
      const a = buildAnnotation(inputAnnotation, {
        ...ctx(),
        color: color(),
        author: input.options?.author,
        isTaken: (id) => items.some((x) => x.id === id),
      })
      if (totalRects() + a.rects.length > ANNOTATION_LIMITS.maxTotalRects) throw new RangeError('Too many rectangles in the document.')
      items = [...items, a]
      emit({ kind: 'add', annotation: a, source })
      return cloneAnnotation(a)
    },
    update(id, patch, source = 'api') {
      const i = items.findIndex((a) => a.id === id)
      if (i < 0) return null
      const previous = items[i]!
      const next = patchAnnotation(previous, patch, ctx())
      // A patch that changes nothing is not an update: no new `updatedAt`, no event.
      if (JSON.stringify({ ...next, updatedAt: 0 }) === JSON.stringify({ ...previous, updatedAt: 0 })) return cloneAnnotation(previous)
      if (totalRects() - previous.rects.length + next.rects.length > ANNOTATION_LIMITS.maxTotalRects) throw new RangeError('Too many rectangles in the document.')
      items = items.map((a, j) => (j === i ? next : a))
      emit({ kind: 'update', annotation: next, previous, source })
      return cloneAnnotation(next)
    },
    remove(id, source = 'api') {
      const found = items.find((a) => a.id === id)
      if (!found) return false
      items = items.filter((a) => a !== found)
      emit({ kind: 'remove', annotation: found, source })
      return true
    },
    canAdd: (rectCounts) =>
      items.length + rectCounts.length <= ANNOTATION_LIMITS.maxAnnotations &&
      totalRects() + rectCounts.reduce((a, b) => a + b, 0) <= ANNOTATION_LIMITS.maxTotalRects,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
