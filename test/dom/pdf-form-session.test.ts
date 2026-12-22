/**
 * The form session against a fake pdf.js document: a failed read is retried, and what the reader picks in a choice
 * field is rewritten as an array and copied to the field's other widgets.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createFormSession, type FormSession } from '../../src/core/renderers/pdf/form-session'

type Entry = Record<string, unknown>
function fakeStorage() {
  const map = new Map<string, Entry>()
  return {
    map,
    getRawValue: (id: string) => map.get(id),
    setValue(id: string, value: Entry) {
      map.set(id, { ...map.get(id), ...value })
    },
    get size() {
      return map.size
    },
  }
}

const options = [
  { exportValue: 'AB', displayValue: 'AB' },
  { exportValue: 'A', displayValue: 'A' },
]
const widgets = [
  { subtype: 'Widget', id: '1R', fieldName: 'code', fieldType: 'Ch', combo: true, fieldValue: [], options },
  { subtype: 'Widget', id: '2R', fieldName: 'code', fieldType: 'Ch', combo: true, fieldValue: [], options },
  { subtype: 'Widget', id: '3R', fieldName: 'other', fieldType: 'Ch', combo: true, fieldValue: [], options },
]

function fakePdf(storage: ReturnType<typeof fakeStorage>, failures = 0) {
  let left = failures
  const getAnnotations = vi.fn(async () => widgets)
  return {
    annotationStorage: storage,
    getAnnotations,
    getPage: vi.fn(async () => {
      if (left-- > 0) throw new Error('worker hiccup')
      return { getAnnotations, cleanup() {} }
    }),
    saveDocument: vi.fn(async () => new Uint8Array([1, 2, 3])),
  }
}

let session: FormSession | undefined
let root: HTMLElement
afterEach(() => {
  session?.destroy()
  session = undefined
  root?.remove()
})

function start(pdf: ReturnType<typeof fakePdf>, onChange?: (v: Record<string, unknown>) => void) {
  root = document.createElement('div')
  root.innerHTML = `<div class="annotationLayer">
    <select data-element-id="1R"><option value="AB">AB</option><option value="A">A</option></select>
    <select data-element-id="2R"><option value="AB">AB</option><option value="A">A</option></select>
  </div>`
  document.body.appendChild(root)
  session = createFormSession({
    pdf,
    bytes: new Uint8Array([9]),
    fieldObjects: new Map([['code', [{ page: 0 }]]]),
    root,
    onChange: onChange as any,
    redraw: async () => undefined,
  })
  return root.querySelectorAll<HTMLSelectElement>('select')
}

describe('form session', () => {
  it('does not remember a failed read: the next call reads again', async () => {
    const pdf = fakePdf(fakeStorage(), 1)
    start(pdf)
    await expect(session!.fields()).rejects.toThrow('worker hiccup')
    const fields = await session!.fields()
    expect(fields.map((f) => f.name)).toEqual(['code', 'other'])
    expect(pdf.getPage).toHaveBeenCalledTimes(2)
  })

  it('rewrites a bare string pdf.js stored for a choice as an array, and copies the pick to the field\'s other widgets', async () => {
    const storage = fakeStorage()
    const changes: Record<string, unknown>[] = []
    const [first, second] = start(fakePdf(storage), (v) => changes.push(v))
    await session!.fields() // the model is loaded
    // What pdf.js's own handler does on a pick: a bare string for that widget only.
    storage.setValue('1R', { value: 'AB' })
    first!.value = 'AB'
    first!.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(changes).toHaveLength(1))
    expect(storage.getRawValue('1R')!.value).toEqual(['AB'])
    expect(storage.getRawValue('2R')!.value).toEqual(['AB'])
    expect(second!.value).toBe('AB') // the other widget on screen follows
    expect(changes[0]).toEqual({ code: 'AB', other: null })
    expect(session!.changed()).toBe(true)
  })

  it('also fixes values a reset left behind (an empty string), for every choice field', async () => {
    const storage = fakeStorage()
    const [first] = start(fakePdf(storage))
    await session!.fields()
    storage.setValue('3R', { value: '' })
    first!.dispatchEvent(new Event('resetform'))
    await vi.waitFor(() => expect(storage.getRawValue('3R')!.value).toEqual([]))
  })

  it('save() returns a copy of the loaded bytes while nothing changed, or the whole file for a PDF read in pieces', async () => {
    const pdf = fakePdf(fakeStorage())
    start(pdf)
    expect(await session!.save()).toEqual(new Uint8Array([9]))
    expect(pdf.saveDocument).not.toHaveBeenCalled()
    session!.destroy()
    const whole = vi.fn(async () => new Uint8Array([7, 7, 7]))
    session = createFormSession({
      pdf,
      bytes: new Uint8Array([9]), // only the first part
      wholeBytes: whole,
      fieldObjects: new Map(),
      root,
      redraw: async () => undefined,
    })
    const saved = await session.save()
    expect(saved).toEqual(new Uint8Array([7, 7, 7]))
    expect(whole).toHaveBeenCalledTimes(1)
    expect(pdf.saveDocument).not.toHaveBeenCalled()
  })
})
