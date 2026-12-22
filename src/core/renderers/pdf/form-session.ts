import type { PdfFormField, PdfFormValue } from '../../types'
import { applyValues, fieldsOf, groupWidgets, normaliseChoices, selectionOf, valueOf, widgetsOf, type FormWidget } from './forms'

/**
 * The form of one open PDF: reads its fields from pdf.js, answers `getFormFields()` / `getFormValues()`,
 * writes `setFormValues()` into pdf.js's `annotationStorage`, tells the app when the reader edits a field and
 * saves the filled PDF. Created by the PDF renderer only when the document has AcroForm fields.
 */
export interface FormSession {
  fields(): Promise<PdfFormField[]>
  values(): Promise<Record<string, PdfFormValue>>
  set(values: Record<string, PdfFormValue>): Promise<void>
  /** The PDF with the entered values (the original bytes when nothing changed). */
  save(): Promise<Uint8Array>
  changed(): boolean
  destroy(): void
}

export interface FormSessionOptions {
  /** The pdf.js document proxy. */
  pdf: any
  /** The bytes that were loaded: returned by `save()` while nothing was changed. */
  bytes: Uint8Array
  /** For a PDF read in pieces, `bytes` is only its first part: this fetches the whole file instead. */
  wholeBytes?: () => Promise<Uint8Array>
  /** `pdf.getFieldObjects()`: field name to its widgets; only used to know which pages have fields. */
  fieldObjects: ReadonlyMap<string, readonly { page?: number }[]>
  /** Element that contains the pages; field events are heard here. */
  root: HTMLElement
  /** Called (not synchronously) after the reader changed a field. */
  onChange?: (values: Record<string, PdfFormValue>) => void
  /** Draw the pages that are on screen again, so they show values written by `set()`. */
  redraw: () => Promise<void>
}

/** Pages are read this many at a time. */
const BATCH = 8

export function createFormSession(options: FormSessionOptions): FormSession {
  const { pdf, root } = options
  const storage = pdf.annotationStorage
  let destroyed = false
  let changed = false
  let model: Promise<Map<string, FormWidget[]>> | undefined

  /** Read every page that has a field once, and group the widgets by field name. */
  const load = (): Promise<Map<string, FormWidget[]>> => {
    if (model) return model
    const loading = (async () => {
      const pages = new Set<number>()
      for (const list of options.fieldObjects.values()) {
        for (const f of list) if (typeof f.page === 'number' && f.page >= 0) pages.add(f.page)
      }
      const order = [...pages].sort((a, b) => a - b)
      const widgets: FormWidget[] = []
      for (let i = 0; i < order.length; i += BATCH) {
        const batch = order.slice(i, i + BATCH)
        const read = await Promise.all(
          batch.map(async (index) => {
            const page = await pdf.getPage(index + 1)
            try {
              return widgetsOf(await page.getAnnotations({ intent: 'any' }), index + 1)
            } finally {
              page.cleanup()
            }
          }),
        )
        for (const list of read) widgets.push(...list)
      }
      return groupWidgets(widgets)
    })()
    // A failed read is not remembered: the next call tries again.
    loading.catch(() => {
      if (model === loading) model = undefined
    })
    return (model = loading)
  }

  const values = async (): Promise<Record<string, PdfFormValue>> => {
    const groups = await load()
    const out: Record<string, PdfFormValue> = {}
    // defineProperty: a field called `__proto__` must become a key, not change the object's prototype.
    for (const [name, widgets] of groups) {
      Object.defineProperty(out, name, { value: valueOf(widgets, storage), enumerable: true, writable: true, configurable: true })
    }
    return out
  }

  /** Make the storage the single truth for choice fields (arrays, and the same in every widget of a field). */
  const settle = async (changedId: string | null): Promise<void> => {
    const groups = await load()
    for (const widgets of groups.values()) normaliseChoices(widgets, storage)
    if (changedId === null) return
    for (const widgets of groups.values()) {
      const source = widgets.find((w) => w.id === changedId)
      if (!source || (source.kind !== 'combo' && source.kind !== 'list') || widgets.length < 2) continue
      // pdf.js keeps widgets of one choice field apart: copy what the reader picked to the others.
      const picked = selectionOf(storage.getRawValue(source.id)?.value)
      for (const w of widgets) {
        if (w === source) continue
        storage.setValue(w.id, { value: [...picked] })
        for (const el of root.querySelectorAll<HTMLSelectElement>(`select[data-element-id="${w.id}"]`)) {
          for (const option of el.options) option.selected = picked.includes(option.value)
        }
      }
    }
  }

  // A change is heard on the way down (capture): pdf.js's own handlers sit on the inputs and run after this,
  // so the storage is read in a later task, once they have written the new value into it.
  let pending = false
  let lastChoice: string | null = null
  const heard = (event: Event): void => {
    const target = event.target
    if (!(target instanceof Element) || !target.hasAttribute('data-element-id') || !target.closest('.annotationLayer')) return
    changed = true
    if (target instanceof HTMLSelectElement) lastChoice = target.getAttribute('data-element-id')
    if (pending) return
    pending = true
    setTimeout(() => {
      pending = false
      const id = lastChoice
      lastChoice = null
      if (destroyed) return
      settle(id)
        .then(() => (options.onChange && !destroyed ? values() : undefined))
        .then(
          (v) => {
            if (v && !destroyed) options.onChange?.(v)
          },
          () => undefined,
        )
    }, 0)
  }
  const events = ['input', 'change', 'resetform']
  for (const name of events) root.addEventListener(name, heard, true)

  return {
    async fields() {
      return fieldsOf(await load(), storage)
    },
    values,
    async set(next) {
      const groups = await load()
      // Writing is allowed for read-only fields too: it is the application's prefill; only the reader is kept out.
      if (applyValues(groups, next, storage).length === 0) return
      changed = true
      await options.redraw()
    },
    async save() {
      if (!changed) return options.wholeBytes ? (await options.wholeBytes()).slice() : options.bytes.slice()
      const saved: Uint8Array = await pdf.saveDocument()
      return saved
    },
    changed: () => changed,
    destroy() {
      destroyed = true
      for (const name of events) root.removeEventListener(name, heard, true)
    },
  }
}

/**
 * Give every input of an annotation layer an accessible name: pdf.js leaves them unnamed. The field's
 * tooltip (`TU`) when it has one, else its name; a radio button adds its own value. Set as attributes, never
 * as markup.
 */
export function nameFormInputs(layer: HTMLElement, annotations: readonly any[]): void {
  const byId = new Map<string, any>()
  for (const a of annotations) if (a?.subtype === 'Widget') byId.set(String(a.id), a)
  for (const el of layer.querySelectorAll<HTMLElement>('[data-element-id]')) {
    const a = byId.get(el.getAttribute('data-element-id') ?? '')
    if (!a || el.hasAttribute('aria-label')) continue
    const base = typeof a.alternativeText === 'string' && a.alternativeText ? a.alternativeText : String(a.fieldName ?? '')
    el.setAttribute('aria-label', a.radioButton && typeof a.buttonValue === 'string' ? `${base}: ${a.buttonValue}` : base)
  }
}
