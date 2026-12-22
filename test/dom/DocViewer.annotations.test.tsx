import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createRef } from 'react'
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react'
import { createFakeRenderDocument } from '../helpers/fake-render'
import { createAnnotationStore } from '../../src/core/annotate/store'
import type { RenderOptions, RenderResult } from '../../src/core/types'
import type { Annotation } from '../../src/core/annotate/types'

const fake = createFakeRenderDocument({ pages: 2 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { DocViewer, type ViewerHandle } from '../../src/react/DocViewer'

const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
const rect = { x: 10, y: 20, w: 100, h: 12 }
const saved = (id: string): Annotation => ({ id, type: 'highlight', page: 1, rects: [rect], color: '#4ade80', createdAt: 1, updatedAt: 1 })
const original = fake.impl.getMockImplementation()!
let seen: RenderOptions[] = []
const toolCalls: string[] = []

beforeEach(() => {
  seen = []
  toolCalls.length = 0
  fake.impl.mockReset()
  fake.impl.mockImplementation(async (options: RenderOptions) => {
    seen.push(options)
    const r: RenderResult = await original(options)
    if (!options.annotate?.enabled) return r
    const store = createAnnotationStore({ pageCount: 2, options: options.annotate })
    store.set(options.annotations ?? [])
    store.subscribe((e) => {
      if (e.kind !== 'set') options.onAnnotationsChange?.(store.list(), { type: e.kind, annotation: e.annotation, source: e.source })
    })
    return Object.assign(r, {
      getAnnotations: () => store.list(),
      setAnnotations: (list: readonly Annotation[]) => store.set(list),
      addAnnotation: (a: never) => store.add(a),
      updateAnnotation: (id: string, p: never) => store.update(id, p),
      removeAnnotation: (id: string) => store.remove(id),
      setAnnotationTool: (t: 'select' | 'note') => {
        toolCalls.push(t)
        options.onAnnotationToolChange?.(t)
      },
    })
  })
})

describe('<DocViewer> annotations', () => {
  it('passes annotate / annotations / onAnnotationsChange through and exposes the API on the handle', async () => {
    const ref = createRef<ViewerHandle>()
    const onAnnotationsChange = vi.fn()
    render(
      <DocViewer ref={ref} source={bytes} type="pdf" pagination annotate={{ enabled: true, author: 'Ann' }} annotations={[saved('a')]} onAnnotationsChange={onAnnotationsChange} />,
    )
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    expect(seen.at(-1)!.annotate).toEqual({ enabled: true, author: 'Ann' })
    expect(ref.current!.getAnnotations().map((a) => a.id)).toEqual(['a'])
    const added = ref.current!.addAnnotation({ type: 'highlight', page: 2, rects: [rect] })!
    expect(added.author).toBe('Ann')
    expect(onAnnotationsChange).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ id: added.id })]), expect.objectContaining({ type: 'add' }))
    expect(ref.current!.updateAnnotation(added.id, { comment: 'x' })?.comment).toBe('x')
    expect(ref.current!.removeAnnotation(added.id)).toBe(true)
  })

  it('is safe before the document loaded', () => {
    const ref = createRef<ViewerHandle>()
    fake.impl.mockImplementationOnce(() => new Promise(() => {}))
    render(<DocViewer ref={ref} source={bytes} type="pdf" pagination annotate={{ enabled: true }} />)
    expect(ref.current!.getAnnotations()).toEqual([])
    expect(ref.current!.addAnnotation({ type: 'highlight', page: 1, rects: [rect] })).toBeNull()
    expect(ref.current!.removeAnnotation('x')).toBe(false)
    expect(ref.current!.setAnnotations([saved('a')])).toEqual({ loaded: 1, skipped: 0 })
    expect(() => ref.current!.setAnnotationTool('note')).not.toThrow()
  })

  it('takes a new `annotations` list over, and ignores an equal one fed back from onAnnotationsChange', async () => {
    const ref = createRef<ViewerHandle>()
    const ui = (list: Annotation[]) => <DocViewer ref={ref} source={bytes} type="pdf" pagination annotate={{ enabled: true }} annotations={list} />
    const { rerender } = render(ui([saved('a')]))
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    const loads = fake.impl.mock.calls.length
    rerender(ui([saved('a'), saved('b')]))
    await waitFor(() => expect(ref.current!.getAnnotations().map((a) => a.id)).toEqual(['a', 'b']))
    // The same content in a new array: nothing happens (no reload either).
    rerender(ui([saved('a'), saved('b')]))
    expect(ref.current!.getAnnotations().map((a) => a.id)).toEqual(['a', 'b'])
    expect(fake.impl.mock.calls.length).toBe(loads)
  })

  it('keeps the annotations when the annotate options change and the document reloads', async () => {
    const ref = createRef<ViewerHandle>()
    const ui = (readOnly: boolean) => <DocViewer ref={ref} source={bytes} type="pdf" pagination annotate={{ enabled: true, readOnly }} />
    const { rerender } = render(ui(false))
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    const a = ref.current!.addAnnotation({ type: 'highlight', page: 1, rects: [rect] })!
    rerender(ui(true))
    await waitFor(() => expect(seen.at(-1)!.annotate?.readOnly).toBe(true))
    await waitFor(() => expect(ref.current!.getState().status).toBe('loaded'))
    expect(ref.current!.getAnnotations().map((x) => x.id)).toEqual([a.id])
  })

  it('shows an "Add note" toolbar button that toggles the note tool, hidden when read only', async () => {
    const ref = createRef<ViewerHandle>()
    const { rerender } = render(<DocViewer ref={ref} source={bytes} type="pdf" pagination annotate={{ enabled: true }} />)
    const button = await screen.findByRole('button', { name: 'Add note' })
    expect(button.getAttribute('aria-pressed')).toBe('false')
    act(() => fireEvent.click(button))
    expect(toolCalls).toEqual(['note'])
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add note' }).getAttribute('aria-pressed')).toBe('true'))
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Add note' })))
    expect(toolCalls).toEqual(['note', 'select'])
    rerender(<DocViewer ref={ref} source={bytes} type="pdf" pagination annotate={{ enabled: true, readOnly: true }} />)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add note' })).toBeNull())
  })

  it('has no annotation UI by default', async () => {
    const ref = createRef<ViewerHandle>()
    render(<DocViewer ref={ref} source={bytes} type="pdf" pagination />)
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    expect(screen.queryByRole('button', { name: 'Add note' })).toBeNull()
    expect(ref.current!.getState().capabilities.annotate).toBe(false)
  })

  it('applies the prop when its content changes, not whenever the viewer differs from it (inline stale lists keep the user\'s edits)', async () => {
    const ref = createRef<ViewerHandle>()
    const ui = () => <DocViewer ref={ref} source={bytes} type="pdf" pagination annotate={{ enabled: true }} annotations={[saved('a')]} />
    const { rerender } = render(ui())
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    ref.current!.addAnnotation({ type: 'highlight', page: 2, rects: [rect], id: 'mine' })
    rerender(ui()) // a new array with the same content, and no feedback loop
    rerender(ui())
    expect(ref.current!.getAnnotations().map((a) => a.id)).toEqual(['a', 'mine'])
  })

  it('re-applies the prop for a new source, and keeps the edits over a reload for another reason', async () => {
    const ref = createRef<ViewerHandle>()
    const other = new Uint8Array([0x25, 0x50, 0x44, 0x46, 2])
    const ui = (source: Uint8Array, annotate: object = { enabled: true }) => (
      <DocViewer ref={ref} source={source} type="pdf" pagination annotate={annotate} annotations={[saved('a')]} />
    )
    const { rerender } = render(ui(bytes))
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    ref.current!.addAnnotation({ type: 'highlight', page: 2, rects: [rect], id: 'mine' })
    rerender(ui(bytes, { enabled: true, author: 'Ann' })) // reloads the same source
    await waitFor(() => expect(seen.at(-1)!.annotate?.author).toBe('Ann'))
    await waitFor(() => expect(ref.current!.getState().status).toBe('loaded'))
    expect(ref.current!.getAnnotations().map((a) => a.id)).toEqual(['a', 'mine'])
    rerender(ui(other, { enabled: true, author: 'Ann' }))
    await waitFor(() => expect(seen.at(-1)!.annotations?.map((a) => a.id)).toEqual(['a']))
    await waitFor(() => expect(ref.current!.getState().status).toBe('loaded'))
    expect(ref.current!.getAnnotations().map((a) => a.id)).toEqual(['a'])
  })

  it('does not hand a document\'s annotations to the next one when `source` and `pagination` change in the same render', async () => {
    const ref = createRef<ViewerHandle>()
    const other = new Uint8Array([0x25, 0x50, 0x44, 0x46, 3])
    const ui = (source: Uint8Array, pagination: boolean) => (
      <DocViewer ref={ref} source={source} type="pdf" pagination={pagination} annotate={{ enabled: true }} />
    )
    const { rerender } = render(ui(bytes, true))
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    ref.current!.addAnnotation({ type: 'highlight', page: 1, rects: [rect], id: 'of-a' })
    expect(ref.current!.getAnnotations()).toHaveLength(1)
    rerender(ui(other, false)) // a new controller AND a new document
    await waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(2))
    await waitFor(() => expect(ref.current!.getState().status).toBe('loaded'))
    expect(seen.at(-1)!.annotations ?? []).toEqual([])
    expect(ref.current!.getAnnotations()).toEqual([])
  })

  it('warns once for invalid entries, however often it re-renders, and survives a value that is not a list', async () => {
    const ref = createRef<ViewerHandle>()
    const onWarning = vi.fn()
    const ui = (list: unknown) => <DocViewer ref={ref} source={bytes} type="pdf" pagination annotate={{ enabled: true }} annotations={list as never} onWarning={onWarning} />
    const { rerender } = render(ui([saved('a'), { bad: true }]))
    await waitFor(() => expect(ref.current?.getState().status).toBe('loaded'))
    rerender(ui([saved('a'), { bad: true }]))
    rerender(ui([saved('a'), { bad: true }]))
    expect(onWarning.mock.calls.filter((c) => c[0].code === 'annotations/invalid')).toHaveLength(1)
    expect(() => rerender(ui({ not: 'a list' }))).not.toThrow()
    await waitFor(() => expect(ref.current!.getAnnotations()).toEqual([]))
    expect(onWarning.mock.calls.filter((c) => c[0].code === 'annotations/invalid')).toHaveLength(2)
  })
})
