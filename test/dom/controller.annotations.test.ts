import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'
import { createAnnotationStore } from '../../src/core/annotate/store'
import type { RenderOptions, RenderResult } from '../../src/core/types'
import type { Annotation } from '../../src/core/annotate/types'

const printSpy = vi.hoisted(() => vi.fn())
vi.mock('../../src/core/viewer/print', () => ({ printDocument: printSpy }))

const fake = createFakeRenderDocument({ pages: 2 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { createViewer } from '../../src/core/viewer/controller'
import type { ViewerController } from '../../src/core/viewer/types'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
const rect = { x: 10, y: 20, w: 100, h: 12 }
const saved: Annotation = { id: 's1', type: 'highlight', page: 1, rects: [rect], color: '#4ade80', createdAt: 1, updatedAt: 1 }

let lastOptions: RenderOptions | undefined
let tool: ((t: 'select' | 'note') => void) | undefined

/** Make the fake renderer annotatable, the way the PDF renderer is, over a real store. */
function annotatable(): void {
  const base = fake.impl.getMockImplementation()!
  fake.impl.mockImplementation(async (options: RenderOptions) => {
    lastOptions = options
    const r: RenderResult = await base(options)
    if (!options.annotate?.enabled) return r
    const store = createAnnotationStore({ pageCount: 2, options: options.annotate })
    store.set(options.annotations ?? [])
    store.subscribe((e) => {
      if (e.kind !== 'set') options.onAnnotationsChange?.(store.list(), { type: e.kind, annotation: e.annotation, source: e.source })
    })
    tool = (t) => options.onAnnotationToolChange?.(t)
    return Object.assign(r, {
      getAnnotations: () => store.list(),
      setAnnotations: (list: readonly Annotation[]) => store.set(list),
      addAnnotation: (a: never) => store.add(a),
      updateAnnotation: (id: string, p: never) => store.update(id, p),
      removeAnnotation: (id: string) => store.remove(id),
      setAnnotationTool: (t: 'select' | 'note') => options.onAnnotationToolChange?.(t),
    })
  })
}

let viewer: ViewerController | undefined
const original = fake.impl.getMockImplementation()
beforeEach(() => {
  fake.impl.mockReset()
  fake.impl.mockImplementation(original!)
  printSpy.mockClear()
  lastOptions = undefined
})
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
})

function make(extra: Partial<Parameters<typeof createViewer>[0]> = {}): ViewerController {
  const host = document.createElement('div')
  document.body.appendChild(host)
  viewer = createViewer({ host, annotate: { enabled: true }, ...extra })
  return viewer
}

describe('controller annotations', () => {
  it('holds a validated list before any document is loaded', () => {
    const v = make({ annotations: [saved, { nope: 1 } as never] })
    expect(v.getAnnotations()).toEqual([saved])
    expect(v.setAnnotations([{ ...saved, id: 'b' }, { junk: true } as never])).toEqual({ loaded: 1, skipped: 1 })
    expect(v.getAnnotations().map((a) => a.id)).toEqual(['b'])
    expect(v.addAnnotation({ type: 'highlight', page: 1, rects: [rect] })).toBeNull()
    expect(v.updateAnnotation('b', { comment: 'x' })).toBeNull()
    expect(v.removeAnnotation('b')).toBe(false)
    expect(v.getState().annotationTool).toBe('select')
    expect(v.getState().capabilities.annotate).toBe(false)
  })

  it('passes the options and the list to the renderer and reports the capability', async () => {
    annotatable()
    const v = make({ annotations: [saved], annotate: { enabled: true, color: '#112233', author: 'Ann' } })
    await v.load(bytes, { type: 'pdf' })
    expect(lastOptions!.annotate).toEqual({ enabled: true, color: '#112233', author: 'Ann' })
    expect(lastOptions!.annotations).toEqual([saved])
    expect(v.getState().capabilities.annotate).toBe(true)
    expect(v.getAnnotations()).toEqual([saved])
  })

  it('keeps a list set with setAnnotations() while the document is still loading', async () => {
    annotatable()
    const slow = fake.impl.getMockImplementation()!
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    fake.impl.mockImplementation(async (options: RenderOptions) => {
      await gate
      return slow(options)
    })
    const v = make({ annotations: [saved] })
    const loading = v.load(bytes, { type: 'pdf' })
    const mine = { ...saved, id: 'mine' }
    expect(v.setAnnotations([mine])).toEqual({ loaded: 1, skipped: 0 }) // no document yet: it is held
    release()
    await loading
    expect(v.getAnnotations().map((a) => a.id)).toEqual(['mine'])
  })

  it('drops a list set during a load when a different source is loaded afterwards', async () => {
    annotatable()
    const v = make()
    const other = new Uint8Array([0x25, 0x50, 0x44, 0x46, 9])
    await v.load(bytes, { type: 'pdf' })
    const slow = fake.impl.getMockImplementation()!
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    fake.impl.mockImplementation(async (options: RenderOptions) => {
      await gate
      return slow(options)
    })
    const first = v.load(bytes, { type: 'pdf' }).catch(() => undefined)
    v.setAnnotations([{ ...saved, id: 'late' }])
    const second = v.load(other, { type: 'pdf' })
    release()
    await first
    await second
    expect(v.getAnnotations()).toEqual([])
  })

  it('lets a load override the annotate options', async () => {
    annotatable()
    const v = make()
    await v.load(bytes, { type: 'pdf', annotate: { enabled: true, readOnly: true } })
    expect(lastOptions!.annotate).toEqual({ enabled: true, readOnly: true })
  })

  it('is off unless enabled', async () => {
    annotatable()
    const host = document.createElement('div')
    viewer = createViewer({ host })
    await viewer.load(bytes, { type: 'pdf' })
    expect(viewer.getState().capabilities.annotate).toBe(false)
    expect(viewer.addAnnotation({ type: 'highlight', page: 1, rects: [rect] })).toBeNull()
  })

  it('delegates to the renderer and forwards changes to onAnnotationsChange', async () => {
    annotatable()
    const onAnnotationsChange = vi.fn()
    const v = make({ onAnnotationsChange })
    await v.load(bytes, { type: 'pdf' })
    const a = v.addAnnotation({ type: 'highlight', page: 2, rects: [rect], comment: 'hi' })!
    expect(a.page).toBe(2)
    expect(onAnnotationsChange).toHaveBeenLastCalledWith([a], expect.objectContaining({ type: 'add', source: 'api' }))
    expect(v.updateAnnotation(a.id, { comment: 'yo' })?.comment).toBe('yo')
    expect(v.removeAnnotation(a.id)).toBe(true)
    expect(onAnnotationsChange).toHaveBeenCalledTimes(3)
    // setAnnotations is you loading a list: no callback.
    v.setAnnotations([saved])
    expect(onAnnotationsChange).toHaveBeenCalledTimes(3)
    expect(v.getAnnotations()).toEqual([saved])
  })

  it('keeps the list over a reload of the same source and drops it for a new one', async () => {
    annotatable()
    const v = make()
    await v.load(bytes, { type: 'pdf' })
    v.addAnnotation({ type: 'highlight', page: 1, rects: [rect], id: 'keep' })
    await v.reload()
    expect(lastOptions!.annotations!.map((a) => a.id)).toEqual(['keep'])
    expect(v.getAnnotations().map((a) => a.id)).toEqual(['keep'])
    await v.load(new Uint8Array([0x25, 0x50, 0x44, 0x46, 1]), { type: 'pdf' })
    expect(v.getAnnotations()).toEqual([])
  })

  it('mirrors the pointer tool in the state and resets it on load', async () => {
    annotatable()
    const v = make()
    await v.load(bytes, { type: 'pdf' })
    v.setAnnotationTool('note')
    expect(v.getState().annotationTool).toBe('note')
    tool!('select')
    expect(v.getState().annotationTool).toBe('select')
    v.setAnnotationTool('note')
    await v.reload()
    expect(v.getState().annotationTool).toBe('select')
  })

  it('tells print there are highlights (they are painted into page images)', async () => {
    annotatable()
    const v = make()
    await v.load(bytes, { type: 'pdf' })
    v.print()
    expect(printSpy.mock.calls.at(-1)![0].annotated).toBe(false)
    v.addAnnotation({ type: 'note', page: 1, rects: [{ x: 1, y: 1, w: 0, h: 0 }], comment: 'n' })
    v.print()
    expect(printSpy.mock.calls.at(-1)![0].annotated).toBe(false) // a note alone is not printed
    v.addAnnotation({ type: 'highlight', page: 1, rects: [rect] })
    v.print()
    expect(printSpy.mock.calls.at(-1)![0].annotated).toBe(true)
  })

  it('warns once for an invalid starting list, and treats a value that is not a list as empty (no throw)', () => {
    const onWarning = vi.fn()
    const v = make({ annotations: [saved, { nope: 1 } as never], onWarning })
    expect(onWarning).toHaveBeenCalledTimes(1)
    expect(onWarning.mock.calls[0]![0]).toMatchObject({ code: 'annotations/invalid', details: { skipped: 1 } })
    expect(v.getAnnotations()).toEqual([saved])
    viewer?.destroy()
    const w2 = vi.fn()
    expect(() => make({ annotations: 'nope' as never, onWarning: w2 })).not.toThrow()
    expect(w2).toHaveBeenCalledTimes(1)
    expect(viewer!.getAnnotations()).toEqual([])
    // Loading a list before a document exists warns the same way.
    viewer!.setAnnotations([{ junk: true } as never])
    expect(w2).toHaveBeenCalledTimes(2)
  })

  it('keeps its own copy of the list it hands to onAnnotationsChange', async () => {
    annotatable()
    let handed: Annotation[] = []
    const v = make({ onAnnotationsChange: (list) => (handed = list) })
    await v.load(bytes, { type: 'pdf' })
    v.addAnnotation({ type: 'highlight', page: 1, rects: [rect], id: 'x' })
    handed[0]!.rects[0]!.x = 999
    handed.length = 0
    await v.reload()
    expect(lastOptions!.annotations).toHaveLength(1)
    expect(lastOptions!.annotations![0]!.rects[0]!.x).toBe(10)
  })

  it('a load can bring its own list (the React prop), which replaces what was kept', async () => {
    annotatable()
    const v = make()
    await v.load(bytes, { type: 'pdf' })
    v.addAnnotation({ type: 'highlight', page: 1, rects: [rect], id: 'mine' })
    await v.load(bytes, { type: 'pdf', annotations: [saved] })
    expect(v.getAnnotations().map((a) => a.id)).toEqual(['s1'])
  })
})
