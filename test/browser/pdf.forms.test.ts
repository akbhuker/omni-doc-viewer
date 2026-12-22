/**
 * Fillable PDF forms with real pdf.js: the fields are real inputs, what the reader enters survives page
 * virtualization, zoom and rotation, is saved by getFilledBytes() / download() / print(), a hostile value stays
 * text, a PDF without fields is untouched, and `pdf.forms: false` keeps the static look.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { userEvent } from 'vitest/browser'
import { createViewer } from '../../src/core'
import type { PdfFormValue, ViewerController } from '../../src/core'
import formUrl from '../fixtures/generated/form.pdf?url'
import sampleUrl from '../../demo/public/samples/sample.pdf?url'
import linksUrl from '../fixtures/generated/links.pdf?url'
import nonFillableUrl from '../fixtures/generated/non-fillable.pdf?url'

let viewer: ViewerController | undefined
let root: HTMLDivElement | undefined
const warnings: string[] = []

afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  root?.remove()
  root = undefined
  warnings.length = 0
  delete (window as any).__odvPwned
  document.querySelectorAll('iframe').forEach((f) => f.remove())
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/**
 * Let the browser finish what typing started. Firefox scrolls the caret of a field into view on a later frame, not
 * during the keystroke; a scroll the test makes before that lands is undone by it (the stage jumps back to the field,
 * which then stays within range and is never discarded).
 */
const afterTyping = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 50))))
async function until(cond: () => boolean, what = 'condition', timeout = 15_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error(`timeout waiting for ${what}`)
    await sleep(40)
  }
}

interface Opts {
  url?: string | Uint8Array
  mode?: 'paged' | 'continuous'
  forms?: boolean
  scale?: number
  watermark?: string
  onFormChange?: (values: Record<string, PdfFormValue>) => void
  height?: number
}
async function open(opts: Opts = {}): Promise<{ v: ViewerController; host: HTMLElement; stage: HTMLElement }> {
  viewer?.destroy()
  root?.remove()
  root = document.createElement('div')
  root.innerHTML = `<div id="stage" style="width:800px;height:${opts.height ?? 700}px;overflow:auto;scroll-behavior:auto"><div id="host"></div></div>`
  document.body.appendChild(root)
  const host = root.querySelector<HTMLElement>('#host')!
  const stage = root.querySelector<HTMLElement>('#stage')!
  viewer = createViewer({
    host,
    scrollElement: stage,
    pagination: true,
    initialViewMode: opts.mode ?? 'paged',
    initialZoom: 1,
    watermark: opts.watermark,
    onFormChange: opts.onFormChange,
    onWarning: (w) => warnings.push(w.code),
    pdf: { forms: opts.forms, scale: opts.scale },
  })
  await viewer.load(opts.url ?? formUrl)
  return { v: viewer, host, stage }
}

const field = <T extends HTMLElement = HTMLInputElement>(host: ParentNode, name: string): T =>
  host.querySelector<T>(`.annotationLayer [name="${name}"]`)!
const fieldsNamed = (host: ParentNode, name: string) => Array.from(host.querySelectorAll<HTMLInputElement>(`.annotationLayer [name="${name}"]`))
const hasField = (host: ParentNode, name: string) => () => host.querySelector(`.annotationLayer [name="${name}"]`) !== null

/** Every field of page 1 is on screen (page 1 is the first page of a paged viewer). */
const waitForPage1 = (host: ParentNode) => until(hasField(host, 'comments'), 'page 1 fields')

/** Open the filled bytes in a second viewer and read its values. */
async function reopen(bytes: Uint8Array): Promise<Record<string, PdfFormValue>> {
  const holder = document.createElement('div')
  document.body.appendChild(holder)
  const second = createViewer({ host: holder, pagination: false })
  try {
    await second.load(bytes)
    return await second.getFormValues()
  } finally {
    second.destroy()
    holder.remove()
  }
}

describe('pdf forms: the fields are real inputs', () => {
  it('draws a text input, a textarea, a checkbox, radio buttons, a drop-down and a list', async () => {
    const { v, host } = await open()
    await waitForPage1(host)
    expect(field(host, 'fullName').tagName).toBe('INPUT')
    expect(field(host, 'fullName').type).toBe('text')
    expect(field(host, 'email').type).toBe('text')
    expect(field<HTMLTextAreaElement>(host, 'comments').tagName).toBe('TEXTAREA')
    expect(field(host, 'subscribe').type).toBe('checkbox')
    expect(field(host, 'subscribe').checked).toBe(true)
    const radios = fieldsNamed(host, 'plan')
    expect(radios).toHaveLength(3)
    expect(radios.every((r) => r.type === 'radio')).toBe(true)
    expect(radios.map((r) => r.checked)).toEqual([false, true, false])
    // a check box and a radio button are drawn by pdf.js onto a canvas per state (checked / unchecked), placed in the layer
    expect(host.querySelectorAll('.annotationLayer [data-canvas-name]')).toHaveLength(8)

    await v.goToPage(2)
    await until(hasField(host, 'country'), 'page 2 fields')
    const country = field<HTMLSelectElement>(host, 'country')
    expect(country.tagName).toBe('SELECT')
    expect(country.multiple).toBe(false)
    expect(Array.from(country.options).map((o) => o.textContent)).toContain('Belgium')
    const interests = field<HTMLSelectElement>(host, 'interests')
    expect(interests.multiple).toBe(true)
    expect(field(host, 'reference').disabled).toBe(true)
    // the page canvas leaves the fields to the inputs, which sit inside the page
    const page = host.querySelector<HTMLElement>('[data-odv-page="2"]')!.getBoundingClientRect()
    const box = country.getBoundingClientRect()
    expect(box.width).toBeGreaterThan(50)
    expect(box.left).toBeGreaterThanOrEqual(page.left)
    expect(box.right).toBeLessThanOrEqual(page.right)
  })

  it('gives every input an accessible name', async () => {
    const { host } = await open()
    await waitForPage1(host)
    const inputs = Array.from(host.querySelectorAll<HTMLElement>('.annotationLayer [data-element-id]'))
    expect(inputs.length).toBe(7)
    for (const el of inputs) expect(el.getAttribute('aria-label')).toBeTruthy()
    expect(field(host, 'fullName').getAttribute('aria-label')).toBe('fullName')
    expect(fieldsNamed(host, 'plan').map((r) => r.getAttribute('aria-label'))).toEqual(['plan: free', 'plan: pro', 'plan: team'])
    expect(field(host, 'fullName').required).toBe(true)
  })

  it('lists the fields with name, type, value, options, readOnly, required and page', async () => {
    const { v } = await open()
    const fields = await v.getFormFields()
    expect(v.getState().capabilities.forms).toBe(true)
    expect(fields.map((f) => [f.name, f.type, f.page])).toEqual([
      ['fullName', 'text', 1],
      ['email', 'text', 1],
      ['subscribe', 'checkbox', 1],
      ['plan', 'radio', 1],
      ['comments', 'multiline', 1],
      ['country', 'combo', 2],
      ['interests', 'list', 2],
      ['agree', 'checkbox', 2],
      ['reference', 'text', 2],
      ['hostile', 'text', 2],
      ['code', 'combo', 2],
      ['size', 'combo', 2],
    ])
    const by = Object.fromEntries(fields.map((f) => [f.name, f]))
    expect(by.fullName).toMatchObject({ required: true, readOnly: false, value: '' })
    expect(by.subscribe!.value).toBe(true)
    expect(by.agree!.value).toBe(false)
    expect(by.plan).toMatchObject({ value: 'pro', options: [{ value: 'free' }, { value: 'pro' }, { value: 'team' }] })
    expect(by.country).toMatchObject({ value: null, options: [{ value: 'Austria', label: 'Austria' }, { value: 'Belgium' }, { value: 'Chile' }] })
    expect(by.interests).toMatchObject({ multiple: true, value: [] })
    expect(by.reference).toMatchObject({ readOnly: true, value: 'REF-001' })
    expect(await v.getFormValues()).toMatchObject({ fullName: '', subscribe: true, plan: 'pro', country: null, reference: 'REF-001' })
  })
})

describe('pdf forms: what the reader enters is kept', () => {
  it('reports each edit through onFormChange, and the value survives paging away (virtualization) and back', async () => {
    const changes: Record<string, PdfFormValue>[] = []
    const { v, host } = await open({ onFormChange: (values) => changes.push(values) })
    await waitForPage1(host)
    expect(changes).toHaveLength(0) // drawing the page is not an edit

    const name = field(host, 'fullName')
    await userEvent.click(name)
    await userEvent.keyboard('Ada Lovelace')
    await until(() => changes.length > 0, 'onFormChange')
    await until(() => changes.at(-1)!.fullName === 'Ada Lovelace', 'the last keystroke')
    expect(changes.at(-1)).toMatchObject({ fullName: 'Ada Lovelace', subscribe: true, plan: 'pro' })
    expect(await v.getFormValues()).toMatchObject({ fullName: 'Ada Lovelace' })

    // Page 2 is shown, page 1 is emptied (its inputs are gone) ...
    v.goToPage(2)
    await until(hasField(host, 'country'), 'page 2')
    await until(() => !hasField(host, 'fullName')(), 'page 1 discarded')
    // ... and drawn again from the storage, not from the file.
    v.goToPage(1)
    await until(hasField(host, 'fullName'), 'page 1 again')
    expect(field(host, 'fullName')).not.toBe(name)
    expect(field(host, 'fullName').value).toBe('Ada Lovelace')
  })

  it('keeps an edit to a field that already has text in the file, even clearing it', async () => {
    const { v, host } = await open()
    await v.goToPage(2)
    await until(hasField(host, 'hostile'), 'page 2')
    await userEvent.fill(field(host, 'hostile'), 'changed')
    v.goToPage(1)
    await until(() => !hasField(host, 'hostile')(), 'page 2 discarded')
    v.goToPage(2)
    await until(hasField(host, 'hostile'), 'page 2 again')
    expect(field(host, 'hostile').value).toBe('changed') // not the text painted in the file
    await userEvent.clear(field(host, 'hostile'))
    v.goToPage(1)
    await until(() => !hasField(host, 'hostile')(), 'page 2 discarded again')
    v.goToPage(2)
    await until(hasField(host, 'hostile'), 'page 2 once more')
    expect(field(host, 'hostile').value).toBe('')
    expect(await v.getFormValues()).toMatchObject({ hostile: '' })
  })

  it('keeps every kind of value through virtualization: text, multiline, checkbox, radio, drop-down, list', async () => {
    const { v, host } = await open()
    await waitForPage1(host)
    await userEvent.click(field(host, 'email'))
    await userEvent.keyboard('ada@example.org')
    await userEvent.click(field<HTMLTextAreaElement>(host, 'comments'))
    await userEvent.keyboard('line one{Enter}line two')
    await userEvent.click(field(host, 'subscribe')) // unchecks
    await userEvent.click(fieldsNamed(host, 'plan')[2]!) // team
    v.goToPage(2)
    await until(hasField(host, 'country'), 'page 2')
    await userEvent.selectOptions(field<HTMLSelectElement>(host, 'country'), 'Belgium')
    await userEvent.selectOptions(field<HTMLSelectElement>(host, 'interests'), ['Music', 'Travel'])
    await userEvent.click(field(host, 'agree'))

    const expected = {
      email: 'ada@example.org',
      comments: 'line one\nline two',
      subscribe: false,
      plan: 'team',
      country: 'Belgium',
      interests: ['Music', 'Travel'],
      agree: true,
    }
    expect(await v.getFormValues()).toMatchObject(expected)

    // Out of view and back, both pages.
    v.goToPage(1)
    await until(hasField(host, 'comments'), 'page 1')
    expect(field(host, 'email').value).toBe('ada@example.org')
    expect(field<HTMLTextAreaElement>(host, 'comments').value).toBe('line one\nline two')
    expect(field(host, 'subscribe').checked).toBe(false)
    expect(fieldsNamed(host, 'plan').map((r) => r.checked)).toEqual([false, false, true])
    v.goToPage(2)
    await until(hasField(host, 'country'), 'page 2 again')
    expect(field<HTMLSelectElement>(host, 'country').value).toBe('Belgium')
    expect(Array.from(field<HTMLSelectElement>(host, 'interests').selectedOptions).map((o) => o.value)).toEqual(['Music', 'Travel'])
    expect(field(host, 'agree').checked).toBe(true)
    expect(await v.getFormValues()).toMatchObject(expected)
  })

  it('keeps the value when pages scroll out of range in a continuous viewer', async () => {
    const { host, stage } = await open({ mode: 'continuous', scale: 2.5, height: 400 })
    await waitForPage1(host)
    await userEvent.click(field(host, 'fullName'))
    await userEvent.keyboard('Grace')
    await afterTyping()
    const second = host.querySelector<HTMLElement>('[data-odv-page="2"]')!
    stage.scrollTop = second.offsetTop + second.offsetHeight - 300 // the end of page 2: page 1 is several screens away
    await until(() => !hasField(host, 'fullName')(), 'page 1 discarded')
    stage.scrollTop = 0
    await until(hasField(host, 'fullName'), 'page 1 drawn again')
    expect(field(host, 'fullName').value).toBe('Grace')
  })

  it('keeps the value through zoom and rotation', async () => {
    const { v, host } = await open()
    await waitForPage1(host)
    await userEvent.click(field(host, 'fullName'))
    await userEvent.keyboard('Linus')
    await userEvent.click(field(host, 'subscribe'))

    const widthBefore = field(host, 'fullName').getBoundingClientRect().width
    v.setZoom(1.5)
    await until(() => {
      const w = field(host, 'fullName')?.getBoundingClientRect().width ?? 0
      return w > widthBefore * 1.4 && host.querySelector<HTMLCanvasElement>('canvas')!.width > 1000
    }, 'zoomed raster')
    await sleep(300) // the debounced re-raster lands
    expect(field(host, 'fullName').value).toBe('Linus')
    expect(field(host, 'subscribe').checked).toBe(false)

    v.setRotation(90)
    await until(() => {
      const r = host.querySelector<HTMLElement>('[data-odv-page="1"]')!.getBoundingClientRect()
      return r.width > r.height && hasField(host, 'fullName')()
    }, 'rotated page')
    await sleep(300)
    expect(field(host, 'fullName').value).toBe('Linus')
    expect(field(host, 'subscribe').checked).toBe(false)
    expect(await v.getFormValues()).toMatchObject({ fullName: 'Linus', subscribe: false })
  })

  it('setFormValues fills fields on screen and on pages that are not drawn, and ignores what does not fit', async () => {
    const changes: unknown[] = []
    const { v, host } = await open({ onFormChange: (x) => changes.push(x) })
    await waitForPage1(host)
    await v.setFormValues({
      fullName: 'Set By Code',
      subscribe: false,
      plan: 'free',
      country: 'Chile', // page 2, not drawn
      interests: ['Sports'],
      nope: 'x', // unknown
      agree: 'yes' as unknown as boolean, // does not fit
    })
    await until(() => field(host, 'fullName')?.value === 'Set By Code', 'redrawn page 1')
    expect(field(host, 'subscribe').checked).toBe(false)
    expect(fieldsNamed(host, 'plan').map((r) => r.checked)).toEqual([true, false, false])
    expect(await v.getFormValues()).toMatchObject({ country: 'Chile', interests: ['Sports'], agree: false })
    v.goToPage(2)
    await until(hasField(host, 'country'), 'page 2')
    expect(field<HTMLSelectElement>(host, 'country').value).toBe('Chile')
    expect(Array.from(field<HTMLSelectElement>(host, 'interests').selectedOptions).map((o) => o.value)).toEqual(['Sports'])
    await sleep(100)
    expect(changes).toHaveLength(0) // setFormValues is not an edit by the reader
  })
})

/** Does the canvas hold a clearly red pixel (the fixture's sticky note is a red square)? */
function hasRed(canvas: HTMLCanvasElement): boolean {
  const c = canvas.getContext('2d')!
  const d = c.getImageData(0, 0, canvas.width, canvas.height).data
  for (let i = 0; i < d.length; i += 4) if (d[i]! > 200 && d[i + 1]! < 60 && d[i + 2]! < 60 && d[i + 3]! > 200) return true
  return false
}

describe('pdf forms: other annotations keep drawing', () => {
  it('a NoRotate sticky note (drawn by pdf.js on a canvas of its own) is still on the page, also after rotation', async () => {
    const { v, host } = await open()
    await waitForPage1(host)
    const own = () => host.querySelector<HTMLElement>('[data-odv-page="1"] .annotationLayer .odvOwnCanvas')
    await until(() => own() !== null, 'the note')
    const canvas = own()!.querySelector<HTMLCanvasElement>('canvas.annotationContent')!
    expect(canvas).not.toBeNull()
    expect(hasRed(canvas)).toBe(true)
    // only the picture: no icon image, no popup, and clicks go through to the page
    expect(own()!.querySelector(':scope > :not(canvas)')).toBeNull()
    expect(getComputedStyle(own()!).pointerEvents).toBe('none')
    expect(own()!.hasAttribute('tabindex')).toBe(false) // not a tab stop
    // it sits inside its page
    const page = host.querySelector<HTMLElement>('[data-odv-page="1"]')!.getBoundingClientRect()
    const box = canvas.getBoundingClientRect()
    expect(box.width).toBeGreaterThan(10)
    expect(box.left).toBeGreaterThanOrEqual(page.left)
    expect(box.right).toBeLessThanOrEqual(page.right)
    // not painted a second time onto the page canvas
    expect(hasRed(host.querySelector<HTMLCanvasElement>('[data-odv-page="1"] canvas.odv-pdf-canvas')!)).toBe(false)

    v.setRotation(90)
    await until(() => {
      const r = host.querySelector<HTMLElement>('[data-odv-page="1"]')!.getBoundingClientRect()
      return r.width > r.height && own() !== null
    }, 'rotated page')
    expect(hasRed(own()!.querySelector<HTMLCanvasElement>('canvas.annotationContent')!)).toBe(true)
  })
})

describe('pdf forms: a layer that cannot be built', () => {
  it('draws the page as a static one (fields painted, no inputs), warns once, and still lists the fields', async () => {
    const pdfjs: any = await import('pdfjs-dist')
    const proto = pdfjs.AnnotationLayer.prototype
    const render = proto.render
    proto.render = function (this: unknown, params: { renderForms?: boolean }) {
      if (params.renderForms) return Promise.reject(new Error('layer broke'))
      return render.call(this, params)
    }
    try {
      const { v, host } = await open({ mode: 'continuous' })
      await until(() => host.querySelectorAll('canvas.odv-pdf-canvas').length === 2, 'both pages drawn')
      await sleep(300)
      expect(host.querySelector('.annotationLayer input, .annotationLayer select, .annotationLayer textarea')).toBeNull()
      expect(warnings.filter((c) => c === 'pdf/forms-layer-failed')).toHaveLength(1)
      // the file's own look is painted onto the canvas: the border of the "fullName" box (x 200pt, y 80..102pt)
      const canvas = host.querySelector<HTMLCanvasElement>('[data-odv-page="1"] canvas.odv-pdf-canvas')!
      const k = canvas.width / 612
      const strip = canvas.getContext('2d')!.getImageData(Math.floor(196 * k), Math.floor(84 * k), Math.ceil(10 * k), Math.ceil(14 * k)).data
      let dark = 0
      for (let i = 0; i < strip.length; i += 4) if (strip[i]! < 100 && strip[i + 3]! > 200) dark++
      expect(dark).toBeGreaterThan(0)
      expect((await v.getFormFields()).length).toBeGreaterThan(5) // the API does not depend on the layer
    } finally {
      proto.render = render
    }
  })
})

describe('pdf forms: choice values', () => {
  it('picking "AB" of ["AB", "A"] stays "AB" after the page is drawn again and after zoom', async () => {
    const { v, host } = await open()
    await v.goToPage(2)
    await until(hasField(host, 'code'), 'page 2')
    await userEvent.selectOptions(field<HTMLSelectElement>(host, 'code'), 'AB')
    expect(await v.getFormValues()).toMatchObject({ code: 'AB' })
    v.goToPage(1)
    await until(() => !hasField(host, 'code')(), 'page 2 discarded')
    v.goToPage(2)
    await until(hasField(host, 'code'), 'page 2 again')
    expect(field<HTMLSelectElement>(host, 'code').value).toBe('AB') // not "A", which "AB" also contains
    expect(Array.from(field<HTMLSelectElement>(host, 'code').selectedOptions).map((o) => o.value)).toEqual(['AB'])

    v.setZoom(1.4)
    await until(() => host.querySelector<HTMLCanvasElement>('[data-odv-page="2"] canvas')!.width > 1000, 'zoomed raster')
    await sleep(300)
    expect(field<HTMLSelectElement>(host, 'code').value).toBe('AB')
    expect(await v.getFormValues()).toMatchObject({ code: 'AB' })
    expect(await reopen(await v.getFilledBytes())).toMatchObject({ code: 'AB' })
  })

  it('a choice field with two widgets is one value: a pick in either shows in both, and is saved', async () => {
    const { v, host } = await open()
    await v.goToPage(2)
    await until(hasField(host, 'size'), 'page 2')
    const [a, b] = fieldsNamed(host, 'size') as unknown as HTMLSelectElement[]
    expect(a).not.toBe(b)
    await userEvent.selectOptions(a!, 'M')
    await until(() => b!.value === 'M', 'the second widget follows')
    expect(await v.getFormValues()).toMatchObject({ size: 'M' })
    await userEvent.selectOptions(b!, 'L')
    await until(() => a!.value === 'L', 'the first widget follows')
    expect(await v.getFormValues()).toMatchObject({ size: 'L' })
    // drawn again from the storage
    v.goToPage(1)
    await until(() => !hasField(host, 'size')(), 'page 2 discarded')
    v.goToPage(2)
    await until(hasField(host, 'size'), 'page 2 again')
    expect(fieldsNamed(host, 'size').map((el) => (el as unknown as HTMLSelectElement).value)).toEqual(['L', 'L'])
    expect(await reopen(await v.getFilledBytes())).toMatchObject({ size: 'L' })
  })
})

describe('pdf forms: setFormValues rules', () => {
  it('refuses to clear a radio group, and nothing is written', async () => {
    const { v, host } = await open()
    await waitForPage1(host)
    await expect(v.setFormValues({ fullName: 'Not written', plan: null })).rejects.toThrow(/radio group "plan" cannot be cleared/)
    expect(await v.getFormValues()).toMatchObject({ fullName: '', plan: 'pro' })
    expect(v.getResult()!.hasFormChanges!()).toBe(false)
  })

  it('writes a read-only field set by the application, and saves it', async () => {
    const { v, host } = await open()
    await v.goToPage(2)
    await until(hasField(host, 'reference'), 'page 2')
    await v.setFormValues({ reference: 'REF-002' })
    await until(() => field(host, 'reference')?.value === 'REF-002', 'redrawn page')
    expect(field(host, 'reference').disabled).toBe(true) // the reader still cannot edit it
    expect(await reopen(await v.getFilledBytes())).toMatchObject({ reference: 'REF-002' })
  })
})

describe('pdf forms: keyboard and focus', () => {
  it('Tab visits the fields in page order and the focused one shows a visible ring', async () => {
    const { host } = await open()
    await waitForPage1(host)
    field(host, 'fullName').focus()
    const order: string[] = []
    for (let i = 0; i < 4; i++) {
      await userEvent.tab()
      order.push((document.activeElement as HTMLInputElement).name ?? `<${document.activeElement?.tagName} ${document.activeElement?.className}>`)
    }
    expect(order).toEqual(['email', 'subscribe', 'plan', 'comments'])
    await userEvent.tab({ shift: true })
    const active = document.activeElement as HTMLElement
    expect(active.getAttribute('name')).toBe('plan')
    const cs = getComputedStyle(active)
    expect(cs.outlineStyle).not.toBe('none')
    expect(parseFloat(cs.outlineWidth)).toBeGreaterThanOrEqual(2)
  })

  it('typing arrows, Home and Page keys in a field does not turn the page', async () => {
    const { v, host } = await open()
    await waitForPage1(host)
    const name = field(host, 'fullName')
    name.focus()
    for (const key of ['ArrowRight', 'ArrowLeft', 'PageDown', 'End', 'Home']) {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      name.dispatchEvent(e)
      expect(v.handleKeyDown(e)).toBe(false)
      expect(e.defaultPrevented).toBe(false)
    }
    expect(v.getPage()).toBe(1)
  })
})

describe('pdf forms: the filled PDF', () => {
  it('getFilledBytes() reopened shows the new values of every kind of field', async () => {
    const { v, host } = await open()
    await waitForPage1(host)
    await userEvent.click(field(host, 'fullName'))
    await userEvent.keyboard('Ada Lovelace')
    await userEvent.click(field<HTMLTextAreaElement>(host, 'comments'))
    await userEvent.keyboard('first{Enter}second')
    await userEvent.click(field(host, 'subscribe'))
    await userEvent.click(fieldsNamed(host, 'plan')[0]!)
    v.goToPage(2)
    await until(hasField(host, 'country'), 'page 2')
    await userEvent.selectOptions(field<HTMLSelectElement>(host, 'country'), 'Chile')
    await userEvent.selectOptions(field<HTMLSelectElement>(host, 'interests'), ['Sports', 'Travel'])
    await userEvent.click(field(host, 'agree'))

    const bytes = await v.getFilledBytes()
    expect(new TextDecoder('latin1').decode(bytes.subarray(0, 5))).toBe('%PDF-')
    expect(await reopen(bytes)).toMatchObject({
      fullName: 'Ada Lovelace',
      comments: 'first\nsecond',
      subscribe: false,
      plan: 'free',
      country: 'Chile',
      interests: ['Sports', 'Travel'],
      agree: true,
      reference: 'REF-001', // untouched fields keep theirs
    })
    // The viewer itself is unharmed by saving: the values are still there and it can save again.
    expect(await v.getFormValues()).toMatchObject({ fullName: 'Ada Lovelace', agree: true })
    expect((await v.getFilledBytes()).byteLength).toBeGreaterThan(1000)
  })

  it('getFilledBytes() is the original file until something is changed, and works after setFormValues', async () => {
    const { v } = await open()
    const original = new Uint8Array(await (await fetch(formUrl)).arrayBuffer())
    const before = await v.getFilledBytes()
    expect(before.byteLength).toBe(original.byteLength)
    expect(before).not.toBe(original)
    await v.setFormValues({ fullName: 'From Code', plan: 'team' })
    const after = await v.getFilledBytes()
    expect(after.byteLength).toBeGreaterThan(original.byteLength)
    expect(await reopen(after)).toMatchObject({ fullName: 'From Code', plan: 'team' })
  })

  /** Capture the Blob that download() hands to the browser, instead of saving a file. */
  function captureDownload(): { blobs: Blob[]; names: string[]; restore: () => void } {
    const blobs: Blob[] = []
    const names: string[] = []
    const create = URL.createObjectURL
    const click = HTMLAnchorElement.prototype.click
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      blobs.push(obj as Blob)
      return create.call(URL, obj)
    }
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      names.push(this.download)
    }
    return {
      blobs,
      names,
      restore() {
        URL.createObjectURL = create
        HTMLAnchorElement.prototype.click = click
      },
    }
  }

  it('download() saves the filled PDF once a field was changed, and the original before', async () => {
    const { v, host } = await open()
    await waitForPage1(host)
    const original = new Uint8Array(await (await fetch(formUrl)).arrayBuffer())
    const cap = captureDownload()
    try {
      v.download('plain.pdf')
      await until(() => cap.blobs.length === 1, 'the first download')
      expect(cap.blobs[0]!.size).toBe(original.byteLength)

      await userEvent.click(field(host, 'fullName'))
      await userEvent.keyboard('Download Me')
      v.download('filled.pdf')
      await until(() => cap.blobs.length === 2, 'the filled download')
      expect(cap.names).toEqual(['plain.pdf', 'filled.pdf'])
      expect(cap.blobs[1]!.type).toBe('application/pdf')
      expect(await reopen(new Uint8Array(await cap.blobs[1]!.arrayBuffer()))).toMatchObject({ fullName: 'Download Me' })
    } finally {
      cap.restore()
    }
  })

  it('print() prints the filled PDF once a field was changed', async () => {
    const { v, host } = await open()
    await waitForPage1(host)
    await userEvent.click(field(host, 'email'))
    await userEvent.keyboard('print@example.org')
    // Take the print frame before it loads, so no print dialog opens; read the PDF it would print.
    const frames: HTMLIFrameElement[] = []
    const append = document.body.appendChild
    document.body.appendChild = function <T extends Node>(this: HTMLElement, node: T): T {
      if (node instanceof HTMLIFrameElement) {
        frames.push(node)
        return node
      }
      return append.call(this, node) as T
    }
    try {
      v.print()
      await until(() => frames.length === 1, 'the print frame')
    } finally {
      document.body.appendChild = append
    }
    const bytes = new Uint8Array(await (await fetch(frames[0]!.src)).arrayBuffer())
    expect(await reopen(bytes)).toMatchObject({ email: 'print@example.org' })
  })
})

describe('pdf forms: a value is text, never markup', () => {
  const EVIL = '<img src=x onerror="window.__odvPwned=1">'

  it('shows the file\'s own markup-like value as text', async () => {
    const { v, host } = await open()
    await v.goToPage(2)
    await until(hasField(host, 'hostile'), 'page 2')
    expect(field(host, 'hostile').value).toBe(EVIL)
    expect(host.querySelector('.annotationLayer img')).toBeNull()
    await sleep(200)
    expect((window as any).__odvPwned).toBeUndefined()
  })

  it('shows a markup-like value typed or set by the app as text, also after saving it', async () => {
    const { v, host } = await open()
    await waitForPage1(host)
    const evil = '<img src=x onerror="window.__odvPwned=2"><script>window.__odvPwned=3</script>'
    await userEvent.click(field<HTMLTextAreaElement>(host, 'comments'))
    await userEvent.keyboard('{Shift>}<{/Shift}img')
    await v.setFormValues({ fullName: evil, email: evil, comments: evil })
    await until(() => field(host, 'fullName')?.value === evil, 'redrawn page')
    expect(field<HTMLTextAreaElement>(host, 'comments').value).toBe(evil)
    expect(host.querySelector('.annotationLayer img, .annotationLayer script')).toBeNull()
    expect(host.querySelector('[onerror]')).toBeNull()
    const reopened = await reopen(await v.getFilledBytes())
    expect(reopened).toMatchObject({ fullName: evil, comments: evil })
    await sleep(200)
    expect((window as any).__odvPwned).toBeUndefined()
  })

  it('does not run PDF JavaScript (scripting stays off)', async () => {
    const { host } = await open()
    await waitForPage1(host)
    // pdf.js builds the sandbox iframe/worker only with scripting enabled; the field events carry no JS actions.
    expect(document.querySelector('iframe')).toBeNull()
    expect(host.querySelector('.annotationLayer [data-element-id]')).not.toBeNull()
    expect(warnings).not.toContain('pdf/forms-save-failed')
  })
})

describe('pdf forms: the watermark and the page boundary', () => {
  it('the watermark stays on top of the page and the inputs under it can still be clicked and typed into', async () => {
    const { host } = await open({ watermark: 'CONFIDENTIAL' })
    await waitForPage1(host)
    const page = host.querySelector<HTMLElement>('[data-odv-page="1"]')!
    const mark = page.querySelector<HTMLElement>(':scope > [data-odv-watermark]')!
    expect(mark).not.toBeNull()
    expect(page.lastElementChild).toBe(mark)
    expect(getComputedStyle(mark).pointerEvents).toBe('none')
    // the overlay covers the input, yet a click lands on the input
    const name = field(host, 'fullName')
    const r = name.getBoundingClientRect()
    expect(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)).toBe(name)
    const m = mark.getBoundingClientRect()
    expect(m.left).toBeLessThanOrEqual(r.left)
    expect(m.right).toBeGreaterThanOrEqual(r.right)
    await userEvent.click(name)
    await userEvent.keyboard('Typed under the watermark')
    expect(name.value).toBe('Typed under the watermark')
    expect(host.querySelectorAll('[data-odv-watermark]').length).toBeGreaterThan(0)
  })

  it('a field cannot be drawn or clicked outside its page', async () => {
    const { host } = await open()
    await waitForPage1(host)
    const page = host.querySelector<HTMLElement>('[data-odv-page="1"]')!
    expect(page.getAttribute('data-odv-confined')).not.toBeNull()
    expect(getComputedStyle(page).contain).toContain('paint')
    expect(getComputedStyle(host.querySelector('.annotationLayer')!).position).toBe('absolute')
  })
})

describe('pdf forms: off, and documents without a form', () => {
  it('pdf.forms: false keeps the static look: no inputs, no form API', async () => {
    const { v, host } = await open({ forms: false })
    await until(() => host.querySelector('canvas') !== null, 'canvas')
    await sleep(500)
    expect(host.querySelector('.annotationLayer input, .annotationLayer select, .annotationLayer textarea')).toBeNull()
    expect(v.getState().capabilities.forms).toBe(false)
    expect(await v.getFormFields()).toEqual([])
    expect(await v.getFormValues()).toEqual({})
    await v.setFormValues({ fullName: 'x' }) // nothing to set
    const original = new Uint8Array(await (await fetch(formUrl)).arrayBuffer())
    expect((await v.getFilledBytes()).byteLength).toBe(original.byteLength)
  })

  it('a PDF whose only fields are a push button and a signature is not a form: old render path', async () => {
    const { v, host } = await open({ url: nonFillableUrl })
    await until(() => host.querySelector('canvas') !== null, 'canvas')
    await sleep(500)
    expect(v.getState().capabilities.forms).toBe(false)
    expect(v.getResult()!.getFormFields).toBeUndefined()
    expect(host.querySelector('.annotationLayer input, .annotationLayer select, .annotationLayer textarea')).toBeNull()
    expect(await v.getFormFields()).toEqual([])
  })

  it('a PDF without fields behaves as before: links only, no form API, the original bytes', async () => {
    const { v, host } = await open({ url: linksUrl, mode: 'continuous' })
    await until(() => host.querySelector('.annotationLayer a[href="https://example.com/"]') !== null, 'link')
    expect(host.querySelector('.annotationLayer input, .annotationLayer select, .annotationLayer textarea')).toBeNull()
    expect(host.querySelectorAll('.annotationLayer .linkAnnotation').length).toBeGreaterThan(0)
    expect(v.getState().capabilities.forms).toBe(false)
    expect(v.getResult()!.getFormFields).toBeUndefined()
    expect(await v.getFormFields()).toEqual([])
    expect(await v.getFormValues()).toEqual({})

    const original = new Uint8Array(await (await fetch(linksUrl)).arrayBuffer())
    const bytes = await v.getFilledBytes()
    expect(bytes.byteLength).toBe(original.byteLength)
    expect(bytes).toEqual(original)
  })

  it('a plain one-page PDF renders and downloads exactly as before', async () => {
    const { v, host } = await open({ url: sampleUrl })
    await until(() => host.querySelectorAll('.textLayer span').length > 0, 'text layer')
    expect(v.getState().capabilities.forms).toBe(false)
    const cap: Blob[] = []
    const create = URL.createObjectURL
    const click = HTMLAnchorElement.prototype.click
    URL.createObjectURL = (o: Blob | MediaSource) => (cap.push(o as Blob), create.call(URL, o))
    HTMLAnchorElement.prototype.click = () => undefined
    try {
      v.download('x.pdf')
      expect(cap).toHaveLength(1) // synchronous, as before
      const original = new Uint8Array(await (await fetch(sampleUrl)).arrayBuffer())
      expect(cap[0]!.size).toBe(original.byteLength)
    } finally {
      URL.createObjectURL = create
      HTMLAnchorElement.prototype.click = click
    }
  })
})
