import type { PdfFormField, PdfFormFieldType, PdfFormOption, PdfFormValue } from '../../types'

/**
 * PDF forms: the field model behind `getFormFields()` / `getFormValues()` / `setFormValues()`.
 *
 * A form field is made of one or more WIDGETS (the boxes on the pages). pdf.js keeps what the reader
 * entered in its `annotationStorage`, a map from a widget's id to `{ value }`, and re-reads it every
 * time a page's annotation layer is drawn again; that is why values survive virtualization, zoom and
 * rotation. This file turns widget descriptions (from `page.getAnnotations()`) and that storage into
 * plain fields and values, and back. It holds no DOM and no pdf.js, so it can be tested on its own.
 *
 * Values only ever travel as strings, booleans and arrays: nothing here builds markup.
 */

/** The part of pdf.js's `AnnotationStorage` this module uses. */
export interface FormStorage {
  getRawValue(id: string): { value?: unknown } | undefined
  setValue(id: string, value: Record<string, unknown>): void
  readonly size: number
}

/** One widget (a box on a page) of a field. */
export interface FormWidget {
  /** pdf.js annotation id, the key into the storage. */
  id: string
  /** Full field name. */
  name: string
  kind: PdfFormFieldType
  /** 1-based page. */
  page: number
  /** The pdf.js annotation data the widget was read from. */
  data: any
}

/** The widgets of one page's annotations (`page.getAnnotations()`); push buttons, signatures and unnamed fields are left out. */
export function widgetsOf(annotations: readonly any[], page: number): FormWidget[] {
  const out: FormWidget[] = []
  for (const data of annotations) {
    if (data?.subtype !== 'Widget' || typeof data.fieldName !== 'string' || data.fieldName === '') continue
    let kind: PdfFormFieldType | undefined
    switch (data.fieldType) {
      case 'Tx':
        kind = data.multiLine ? 'multiline' : 'text'
        break
      case 'Btn':
        kind = data.checkBox ? 'checkbox' : data.radioButton ? 'radio' : undefined
        break
      case 'Ch':
        kind = data.combo ? 'combo' : 'list'
        break
    }
    if (kind) out.push({ id: String(data.id), name: data.fieldName, kind, page, data })
  }
  return out
}

/** Group widgets by field name, keeping the order they were given in. */
export function groupWidgets(widgets: readonly FormWidget[]): Map<string, FormWidget[]> {
  const groups = new Map<string, FormWidget[]>()
  for (const w of widgets) {
    const group = groups.get(w.name)
    if (group) group.push(w)
    else groups.set(w.name, [w])
  }
  return groups
}

const stored = (storage: Pick<FormStorage, 'getRawValue'>, id: string): unknown => storage.getRawValue(id)?.value

/** Is this checkbox / radio widget checked, according to the storage or else the file? */
function isChecked(w: FormWidget, storage: Pick<FormStorage, 'getRawValue'>): boolean {
  const v = stored(storage, w.id)
  if (typeof v === 'boolean') return v
  if (typeof v === 'string') return w.kind === 'radio' ? v === w.data.buttonValue : v !== 'Off'
  if (w.kind === 'radio') return w.data.buttonValue != null && w.data.fieldValue === w.data.buttonValue
  return w.data.exportValue != null && w.data.exportValue === w.data.fieldValue
}

/** The selected values of a choice field as an array (pdf.js stores a string, an array or null). */
function selectedOf(w: FormWidget, storage: Pick<FormStorage, 'getRawValue'>): string[] {
  let v = stored(storage, w.id)
  if (v === undefined) v = w.data.fieldValue
  return selectionOf(v)
}

/**
 * A choice value as an array of the selected option values. pdf.js stores a bare string when the reader picks an
 * option, and `''` when a form is reset; `''` and the hidden placeholder `' '` of an empty drop-down mean "nothing".
 */
export function selectionOf(v: unknown): string[] {
  if (typeof v === 'string') return v === '' || v === ' ' ? [] : [v]
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== ' ') : []
}

/**
 * Write every choice widget's storage as an array. pdf.js matches a stored string against its options by
 * substring when it draws the field again (picking "AB" of ["AB", "A"] would show "A"; an option whose value is `''`
 * always matches), so a bare string must never stay in the storage. Returns whether anything was rewritten.
 */
export function normaliseChoices(widgets: Iterable<FormWidget>, storage: FormStorage): boolean {
  let rewrote = false
  for (const w of widgets) {
    if (w.kind !== 'combo' && w.kind !== 'list') continue
    const raw = stored(storage, w.id)
    if (raw === undefined || Array.isArray(raw)) continue
    storage.setValue(w.id, { value: selectionOf(raw) })
    rewrote = true
  }
  return rewrote
}

function optionsOf(kind: PdfFormFieldType, widgets: readonly FormWidget[]): PdfFormOption[] | undefined {
  if (kind === 'radio') {
    const seen = new Set<string>()
    const out: PdfFormOption[] = []
    for (const w of widgets) {
      const v = w.data.buttonValue
      if (typeof v === 'string' && !seen.has(v)) {
        seen.add(v)
        out.push({ value: v, label: v })
      }
    }
    return out
  }
  if (kind === 'combo' || kind === 'list') {
    const raw = widgets[0]!.data.options
    if (!Array.isArray(raw)) return []
    return raw
      .filter((o: any) => typeof o?.exportValue === 'string')
      .map((o: any) => ({ value: o.exportValue as string, label: typeof o.displayValue === 'string' ? o.displayValue : o.exportValue }))
  }
  return undefined
}

/** The value of one field, read from the storage (what the reader entered) or else from the file. */
export function valueOf(widgets: readonly FormWidget[], storage: Pick<FormStorage, 'getRawValue'>): PdfFormValue {
  const first = widgets[0]!
  switch (first.kind) {
    case 'text':
    case 'multiline': {
      const v = stored(storage, first.id)
      if (typeof v === 'string') return v
      return typeof first.data.fieldValue === 'string' ? first.data.fieldValue : ''
    }
    case 'checkbox':
      return widgets.some((w) => isChecked(w, storage))
    case 'radio': {
      const on = widgets.find((w) => isChecked(w, storage))
      return typeof on?.data.buttonValue === 'string' ? on.data.buttonValue : null
    }
    case 'combo':
    case 'list': {
      const selected = selectedOf(first, storage)
      return first.kind === 'list' && first.data.multiSelect ? selected : (selected[0] ?? null)
    }
  }
}

/** Every field of the form, in page order, with its current value. */
export function fieldsOf(groups: ReadonlyMap<string, readonly FormWidget[]>, storage: Pick<FormStorage, 'getRawValue'>): PdfFormField[] {
  const fields: PdfFormField[] = []
  for (const [name, widgets] of groups) {
    const first = widgets[0]!
    const field: PdfFormField = {
      name,
      type: first.kind,
      value: valueOf(widgets, storage),
      readOnly: widgets.every((w) => !!w.data.readOnly),
      required: widgets.some((w) => !!w.data.required),
      page: Math.min(...widgets.map((w) => w.page)),
    }
    const options = optionsOf(first.kind, widgets)
    if (options) field.options = options
    if (first.kind === 'list' && first.data.multiSelect) field.multiple = true
    fields.push(field)
  }
  fields.sort((a, b) => a.page - b.page)
  return fields
}

/**
 * Write `values` into the storage. Returns the names that were applied; unknown names and values that do not
 * fit the field are skipped (a string for a checkbox, an option the field does not have, ...).
 */
export function applyValues(
  groups: ReadonlyMap<string, readonly FormWidget[]>,
  values: Record<string, PdfFormValue>,
  storage: Pick<FormStorage, 'setValue'>,
): string[] {
  // pdf.js writes a radio group's selection only when a button is on, so a saved file could not say "nothing
  // selected" (the old value would stay in the group's /V). Refuse before anything is written.
  for (const name of Object.keys(values)) {
    if (values[name] === null && groups.get(name)?.[0]?.kind === 'radio') {
      throw new TypeError(
        `setFormValues: the radio group "${name}" cannot be cleared (a PDF written by pdf.js cannot store "no button selected"); give one of its options instead.`,
      )
    }
  }
  const applied: string[] = []
  for (const name of Object.keys(values)) {
    const widgets = groups.get(name)
    if (!widgets) continue
    const first = widgets[0]!
    const v = values[name]
    switch (first.kind) {
      case 'text':
      case 'multiline': {
        if (v !== null && typeof v !== 'string' && typeof v !== 'number') continue
        let text = v === null ? '' : String(v)
        const max = Number(first.data.maxLen)
        if (max > 0) text = text.slice(0, max)
        for (const w of widgets) storage.setValue(w.id, { value: text })
        break
      }
      case 'checkbox': {
        if (typeof v !== 'boolean') continue
        // Widgets that share a name but not an export value are alternatives (pdf.js unchecks the others).
        const on = first.data.exportValue
        for (const w of widgets) storage.setValue(w.id, { value: v && w.data.exportValue === on })
        break
      }
      case 'radio': {
        if (typeof v !== 'string' || !widgets.some((w) => w.data.buttonValue === v)) continue
        for (const w of widgets) storage.setValue(w.id, { value: w.data.buttonValue === v })
        break
      }
      case 'combo':
      case 'list': {
        const known = new Set((optionsOf(first.kind, widgets) ?? []).map((o) => o.value))
        const multiple = first.kind === 'list' && !!first.data.multiSelect
        let picked: string[]
        if (v === null) picked = []
        else if (typeof v === 'string') picked = [v]
        else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) picked = v
        else continue
        if (picked.some((x) => !known.has(x))) continue
        if (!multiple) picked = picked.slice(0, 1)
        // Always an array: a bare string makes pdf.js select every option it contains.
        for (const w of widgets) storage.setValue(w.id, { value: [...picked] })
        break
      }
    }
    applied.push(name)
  }
  return applied
}
