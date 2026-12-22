/**
 * The field model behind getFormFields / getFormValues / setFormValues: pdf.js widget data in, plain fields and
 * values out, and values written back into the annotation storage. No DOM and no pdf.js: the storage is a Map.
 */
import { describe, it, expect } from 'vitest'
import { applyValues, fieldsOf, groupWidgets, normaliseChoices, selectionOf, valueOf, widgetsOf, type FormStorage } from '../../src/core/renderers/pdf/forms'

/** The slice of pdf.js's AnnotationStorage the model uses: id -> `{ value }`, merged on every write like the real one. */
function memoryStorage(initial: Record<string, unknown> = {}): FormStorage {
  const map = new Map<string, Record<string, unknown>>(Object.entries(initial).map(([k, v]) => [k, { value: v }]))
  return {
    getRawValue: (id) => map.get(id),
    setValue(id, value) {
      map.set(id, { ...map.get(id), ...value })
    },
    get size() {
      return map.size
    },
  }
}

const widget = (over: Record<string, unknown>) => ({ subtype: 'Widget', readOnly: false, required: false, ...over })

const ANNOTATIONS = [
  widget({ id: '1R', fieldName: 'name', fieldType: 'Tx', fieldValue: 'Ada', maxLen: 5 }),
  widget({ id: '2R', fieldName: 'bio', fieldType: 'Tx', multiLine: true, fieldValue: '', required: true }),
  widget({ id: '3R', fieldName: 'news', fieldType: 'Btn', checkBox: true, exportValue: 'Yes', fieldValue: 'Yes' }),
  widget({ id: '4R', fieldName: 'plan', fieldType: 'Btn', radioButton: true, buttonValue: 'free', fieldValue: 'pro' }),
  widget({ id: '5R', fieldName: 'plan', fieldType: 'Btn', radioButton: true, buttonValue: 'pro', fieldValue: 'pro' }),
  widget({
    id: '6R',
    fieldName: 'country',
    fieldType: 'Ch',
    combo: true,
    fieldValue: [],
    options: [
      { exportValue: 'at', displayValue: 'Austria' },
      { exportValue: 'be', displayValue: 'Belgium' },
    ],
  }),
  widget({
    id: '7R',
    fieldName: 'tags',
    fieldType: 'Ch',
    multiSelect: true,
    fieldValue: ['a'],
    options: [
      { exportValue: 'a', displayValue: 'A' },
      { exportValue: 'b', displayValue: 'B' },
      { exportValue: 'c', displayValue: 'C' },
    ],
  }),
  widget({ id: '8R', fieldName: 'ref', fieldType: 'Tx', fieldValue: 'REF', readOnly: true }),
  // Not fields the viewer fills in:
  widget({ id: '9R', fieldName: 'go', fieldType: 'Btn', pushButton: true }),
  widget({ id: '10R', fieldName: 'sig', fieldType: 'Sig' }),
  widget({ id: '11R', fieldName: '', fieldType: 'Tx' }),
  { subtype: 'Link', id: '12R' },
]

const model = (storage = memoryStorage()) => {
  const groups = groupWidgets(widgetsOf(ANNOTATIONS, 1))
  return { groups, storage, fields: () => fieldsOf(groups, storage) }
}

describe('pdf forms: reading widgets', () => {
  it('lists fillable fields only (no push buttons, signatures, unnamed or non-widget annotations)', () => {
    const names = widgetsOf(ANNOTATIONS, 1).map((w) => w.name)
    expect(names).toEqual(['name', 'bio', 'news', 'plan', 'plan', 'country', 'tags', 'ref'])
  })

  it('maps pdf.js widgets to field types, groups a radio group into one field and carries page, readOnly and required', () => {
    const fields = model().fields()
    expect(fields.map((f) => [f.name, f.type])).toEqual([
      ['name', 'text'],
      ['bio', 'multiline'],
      ['news', 'checkbox'],
      ['plan', 'radio'],
      ['country', 'combo'],
      ['tags', 'list'],
      ['ref', 'text'],
    ])
    const byName = Object.fromEntries(fields.map((f) => [f.name, f]))
    expect(byName.bio).toMatchObject({ required: true, readOnly: false, page: 1 })
    expect(byName.ref).toMatchObject({ readOnly: true, required: false })
    expect(byName.plan!.options).toEqual([
      { value: 'free', label: 'free' },
      { value: 'pro', label: 'pro' },
    ])
    expect(byName.country!.options).toEqual([
      { value: 'at', label: 'Austria' },
      { value: 'be', label: 'Belgium' },
    ])
    expect(byName.tags).toMatchObject({ multiple: true })
    expect(byName.name!.options).toBeUndefined()
  })

  it('reads values from the file when nothing was entered', () => {
    const { groups, storage } = model()
    const get = (n: string) => valueOf(groups.get(n)!, storage)
    expect(get('name')).toBe('Ada')
    expect(get('bio')).toBe('')
    expect(get('news')).toBe(true)
    expect(get('plan')).toBe('pro')
    expect(get('country')).toBeNull()
    expect(get('tags')).toEqual(['a'])
  })

  it('reads what the reader entered from the storage, whatever shape pdf.js wrote', () => {
    const storage = memoryStorage({ '1R': 'Grace', '3R': false, '4R': true, '5R': false, '6R': 'be', '7R': ['b', 'c'] })
    const { groups } = model(storage)
    const get = (n: string) => valueOf(groups.get(n)!, storage)
    expect(get('name')).toBe('Grace')
    expect(get('news')).toBe(false)
    expect(get('plan')).toBe('free')
    expect(get('country')).toBe('be') // a drop-down writes a plain string
    expect(get('tags')).toEqual(['b', 'c'])
  })

  it('ignores the hidden placeholder entry of an empty drop-down', () => {
    const storage = memoryStorage({ '6R': ' ' })
    const { groups } = model(storage)
    expect(valueOf(groups.get('country')!, storage)).toBeNull()
  })
})

describe('pdf forms: writing values', () => {
  it('writes every kind of value into the storage of all of the field\'s widgets', () => {
    const { groups, storage } = model()
    const applied = applyValues(
      groups,
      { name: 'Grace', bio: 'a\nb', news: false, plan: 'free', country: 'at', tags: ['b', 'c'] },
      storage,
    )
    expect(applied).toEqual(['name', 'bio', 'news', 'plan', 'country', 'tags'])
    const get = (n: string) => valueOf(groups.get(n)!, storage)
    expect(get('name')).toBe('Grace')
    expect(get('bio')).toBe('a\nb')
    expect(get('news')).toBe(false)
    expect(get('plan')).toBe('free')
    expect(storage.getRawValue('4R')!.value).toBe(true)
    expect(storage.getRawValue('5R')!.value).toBe(false) // the other radio buttons are unchecked
    expect(get('country')).toBe('at')
    expect(get('tags')).toEqual(['b', 'c'])
  })

  it('stores a choice as an array, never a bare string (pdf.js selects every option contained in a string)', () => {
    const { groups, storage } = model()
    applyValues(groups, { country: 'be' }, storage)
    expect(storage.getRawValue('6R')!.value).toEqual(['be'])
  })

  it('clears a drop-down and a text field with null', () => {
    const { groups, storage } = model()
    applyValues(groups, { country: null, name: null }, storage)
    const get = (n: string) => valueOf(groups.get(n)!, storage)
    expect(get('country')).toBeNull()
    expect(get('name')).toBe('')
  })

  it('refuses to clear a radio group, and writes nothing at all then (pdf.js cannot save "none selected")', () => {
    const { groups, storage } = model()
    expect(() => applyValues(groups, { name: 'Grace', plan: null }, storage)).toThrow(/radio group "plan" cannot be cleared/)
    expect(storage.size).toBe(0)
  })

  it('writes read-only fields too: it is the application\'s prefill', () => {
    const { groups, storage } = model()
    expect(applyValues(groups, { ref: 'REF-2' }, storage)).toEqual(['ref'])
    expect(valueOf(groups.get('ref')!, storage)).toBe('REF-2')
  })

  it('cuts a text value at the field\'s character limit and accepts numbers as text', () => {
    const { groups, storage } = model()
    applyValues(groups, { name: 'Grace Hopper' }, storage)
    expect(valueOf(groups.get('name')!, storage)).toBe('Grace') // maxLen 5
    applyValues(groups, { bio: 42 as unknown as string }, storage)
    expect(valueOf(groups.get('bio')!, storage)).toBe('42')
  })

  it('skips unknown names and values that do not fit, and reports only what it applied', () => {
    const { groups, storage } = model()
    const applied = applyValues(
      groups,
      {
        nope: 'x',
        news: 'yes' as unknown as boolean, // a string for a checkbox
        plan: 'enterprise', // not a button of the group
        country: 'zz', // not an option
        tags: ['a', 'zz'], // one option is unknown: the whole value is refused
        name: true as unknown as string,
      },
      storage,
    )
    expect(applied).toEqual([])
    expect(storage.size).toBe(0)
  })

  it('keeps one selection in a single-choice field and allows several in a multi-select list', () => {
    const { groups, storage } = model()
    applyValues(groups, { country: ['at', 'be'], tags: ['a', 'b'] }, storage)
    expect(valueOf(groups.get('country')!, storage)).toBe('at')
    expect(valueOf(groups.get('tags')!, storage)).toEqual(['a', 'b'])
  })

  it('treats a value that looks like markup as plain text (it is only ever stored, never parsed)', () => {
    const { groups, storage } = model()
    const evil = '<img src=x onerror="window.__pwned=1">'
    applyValues(groups, { bio: evil }, storage)
    expect(valueOf(groups.get('bio')!, storage)).toBe(evil)
  })
})

describe('pdf forms: choice values in the storage', () => {
  it('selectionOf: a string is one pick, \'\' and the placeholder are none', () => {
    expect(selectionOf('AB')).toEqual(['AB'])
    expect(selectionOf('')).toEqual([])
    expect(selectionOf(' ')).toEqual([])
    expect(selectionOf(['a', ' ', 'b'])).toEqual(['a', 'b'])
    expect(selectionOf(null)).toEqual([])
    expect(selectionOf(undefined)).toEqual([])
  })

  it('normaliseChoices turns bare strings into arrays, leaves arrays and other kinds alone', () => {
    const storage = memoryStorage({ '1R': 'Grace', '6R': 'be', '7R': ['b'], '2R': '' })
    const { groups } = model(storage)
    const all = [...groups.values()].flat()
    expect(normaliseChoices(all, storage)).toBe(true)
    expect(storage.getRawValue('6R')!.value).toEqual(['be'])
    expect(storage.getRawValue('7R')!.value).toEqual(['b'])
    expect(storage.getRawValue('1R')!.value).toBe('Grace') // a text field
    expect(normaliseChoices(all, storage)).toBe(false) // nothing left to do
  })

  it('an option whose value contains another is read exactly (AB is not A)', () => {
    const storage = memoryStorage({ '6R': 'AB' })
    const { groups } = model(storage)
    normaliseChoices([...groups.values()].flat(), storage)
    expect(storage.getRawValue('6R')!.value).toEqual(['AB']) // an array: pdf.js matches arrays exactly
  })
})
