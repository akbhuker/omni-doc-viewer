import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createAnnotationManager, type AnnotationManager } from '../../src/core/annotate/manager'
import { createSelectionMenu, floatingParent } from '../../src/core/annotate/ui'
import { DEFAULT_MESSAGES } from '../../src/core/messages'
import type { Annotation, AnnotationChange } from '../../src/core/annotate/types'
import type { Rotation } from '../../src/core/annotate/model'

const XSS = '<img src=x onerror=alert(1)>'
const PAGE = { left: 100, top: 50, width: 600, height: 800 } // 1 css px per point

interface Setup {
  host: HTMLElement
  pages: HTMLElement[]
  m: AnnotationManager
  changes: Array<{ list: Annotation[]; change: AnnotationChange }>
  warnings: Array<{ code: string; message: string }>
  tools: string[]
  setRotation(r: Rotation): void
  /** A turn for one page only (a page with its own /Rotate), on top of nothing: it replaces the view rotation. */
  setPageTurn(page: number, r: Rotation): void
}

let current: Setup | undefined

function setup(options: { readOnly?: boolean; author?: string; color?: string } = {}, initial?: unknown): Setup {
  const host = document.createElement('div')
  const pages = [1, 2].map((n) => {
    const el = document.createElement('div')
    el.className = 'odv-pdf-page'
    el.dataset.odvPage = String(n)
    el.style.position = 'relative'
    el.getBoundingClientRect = () => {
      const top = PAGE.top + (n - 1) * 900
      const rot = rotation % 180
      const w = rot ? PAGE.height : PAGE.width
      const h = rot ? PAGE.width : PAGE.height
      return { left: PAGE.left, top, width: w, height: h, right: PAGE.left + w, bottom: top + h, x: PAGE.left, y: top, toJSON() {} } as DOMRect
    }
    host.appendChild(el)
    return el
  })
  document.body.appendChild(host)
  let rotation: Rotation = 0
  const turns = new Map<number, Rotation>()
  const changes: Setup['changes'] = []
  const warnings: Setup['warnings'] = []
  const tools: string[] = []
  const m = createAnnotationManager({
    host,
    pages: () => pages,
    pageCount: 2,
    pageSize: () => ({ width: 600, height: 800 }),
    rotation: (page) => turns.get(page) ?? rotation,
    options: { enabled: true, ...options },
    messages: DEFAULT_MESSAGES,
    initial,
    onChange: (list, change) => changes.push({ list, change }),
    onWarning: (w) => warnings.push(w),
    onToolChange: (t) => tools.push(t),
  })
  current = { host, pages, m, changes, warnings, tools, setRotation: (r) => (rotation = r), setPageTurn: (p, r) => void turns.set(p, r) }
  return current
}

/** Put a freshly built layer into page `n`, like the renderer does after rendering it. */
function mountLayer(s: Setup, page: number): HTMLElement {
  const layer = s.m.createLayer(page)
  s.pages[page - 1]!.replaceChildren(layer)
  s.m.commitLayer(page, layer)
  return layer
}

const highlight = (over: Partial<Annotation> = {}): Annotation => ({
  id: 'h1',
  type: 'highlight',
  page: 1,
  rects: [{ x: 60, y: 100, w: 200, h: 20 }],
  color: '#4ade80',
  quote: 'quoted text',
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

function click(target: Element, x: number, y: number): void {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }))
}

const dialog = (): HTMLElement | null => document.querySelector('.odv-annot-pop')

afterEach(() => {
  current?.m.destroy()
  current?.host.remove()
  current = undefined
  document.body.replaceChildren()
})

describe('annotation layer', () => {
  it('draws one rect per line as percentages of the page and a button per annotation', () => {
    const s = setup({}, [highlight(), highlight({ id: 'n1', type: 'note', rects: [{ x: 300, y: 400, w: 0, h: 0 }], comment: 'hi' })])
    const layer = mountLayer(s, 1)
    const rects = layer.querySelectorAll<HTMLElement>('.odv-annot-rect')
    expect(rects).toHaveLength(1)
    expect(rects[0]!.style.left).toBe('10%') // 60 / 600
    expect(rects[0]!.style.top).toBe('12.5%') // 100 / 800
    expect(parseFloat(rects[0]!.style.width)).toBeCloseTo((200 / 600) * 100, 3)
    expect(rects[0]!.style.height).toBe('2.5%')
    expect(layer.querySelector('.odv-annot-fills')!.getAttribute('aria-hidden')).toBe('true')
    const buttons = layer.querySelectorAll('button')
    expect(buttons).toHaveLength(2)
    const note = layer.querySelector<HTMLElement>('.odv-annot-note')!
    expect(note.style.left).toBe('50%')
    expect(note.style.top).toBe('50%')
    expect(note.getAttribute('aria-label')).toBe('Note: hi')
    expect(layer.querySelector('.odv-annot-badge')!.getAttribute('aria-label')).toBe('Highlight: quoted text')
  })

  it('has no layer for a page without one and nothing but its own page in a layer', () => {
    const s = setup({}, [highlight({ id: 'p2', page: 2 })])
    expect(mountLayer(s, 1).querySelectorAll('.odv-annot-rect')).toHaveLength(0)
    expect(mountLayer(s, 2).querySelectorAll('.odv-annot-rect')).toHaveLength(1)
  })

  it('follows the view rotation when the layer is rebuilt', () => {
    const s = setup({}, [highlight()])
    s.setRotation(90)
    const rect = mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-rect')!
    // 90 clockwise on a 600 x 800 page: displayed 800 x 600, x' = H - y - h = 680, y' = x = 60.
    expect(parseFloat(rect.style.left)).toBeCloseTo((680 / 800) * 100, 3)
    expect(parseFloat(rect.style.top)).toBeCloseTo((60 / 600) * 100, 3)
    expect(parseFloat(rect.style.width)).toBeCloseTo((20 / 800) * 100, 3)
    expect(parseFloat(rect.style.height)).toBeCloseTo((200 / 600) * 100, 3)
  })

  it('turns each page by its own amount (a page with its own /Rotate), the same stored rectangle on both', () => {
    const s = setup({}, [highlight(), highlight({ id: 'h2', page: 2 })])
    s.setPageTurn(2, 90) // page 2 carries /Rotate 90; page 1 is upright
    const upright = mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-rect')!
    const turned = mountLayer(s, 2).querySelector<HTMLElement>('.odv-annot-rect')!
    expect(parseFloat(upright.style.left)).toBeCloseTo((60 / 600) * 100, 3)
    expect(parseFloat(upright.style.top)).toBeCloseTo((100 / 800) * 100, 3)
    expect(parseFloat(turned.style.left)).toBeCloseTo((680 / 800) * 100, 3)
    expect(parseFloat(turned.style.top)).toBeCloseTo((60 / 600) * 100, 3)
  })

  it('redraws a live layer when the list changes, and only that page', () => {
    const s = setup()
    const l1 = mountLayer(s, 1)
    const l2 = mountLayer(s, 2)
    const a = s.m.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 1, y: 1, w: 10, h: 10 }] })
    expect(l1.querySelectorAll('.odv-annot-rect')).toHaveLength(1)
    expect(l2.querySelectorAll('.odv-annot-rect')).toHaveLength(0)
    s.m.updateAnnotation(a.id, { page: 2 })
    expect(l1.querySelectorAll('.odv-annot-rect')).toHaveLength(0)
    expect(l2.querySelectorAll('.odv-annot-rect')).toHaveLength(1)
    s.m.removeAnnotation(a.id)
    expect(l2.querySelectorAll('.odv-annot-rect')).toHaveLength(0)
  })

  it('does not keep drawing into a page whose layer was disposed', () => {
    const s = setup()
    const l1 = mountLayer(s, 1)
    s.m.disposeLayer(1)
    s.m.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 1, y: 1, w: 10, h: 10 }] })
    expect(l1.querySelectorAll('.odv-annot-rect')).toHaveLength(0)
  })

  it('takes no pointer events on the fills, so text selection is not blocked', () => {
    const s = setup({}, [highlight()])
    const layer = mountLayer(s, 1)
    // Only the buttons are interactive; the stylesheet (see layer.ts) sets pointer-events:none on layer and fills.
    expect(layer.querySelector('.odv-annot-fills')!.querySelectorAll('button')).toHaveLength(0)
  })
})

describe('events and the API', () => {
  it('reports add / update / remove with the whole list and the source, but not setAnnotations', () => {
    const s = setup({ author: 'Ann' })
    const out = s.m.setAnnotations([highlight()])
    expect(out).toEqual({ loaded: 1, skipped: 0 })
    expect(s.changes).toHaveLength(0)
    const a = s.m.addAnnotation({ type: 'note', page: 1, rects: [{ x: 5, y: 5, w: 0, h: 0 }], comment: 'c' })
    expect(a.author).toBe('Ann')
    s.m.updateAnnotation(a.id, { comment: 'd' })
    s.m.removeAnnotation(a.id)
    expect(s.changes.map((c) => c.change.type)).toEqual(['add', 'update', 'remove'])
    expect(s.changes.every((c) => c.change.source === 'api')).toBe(true)
    expect(s.changes[0]!.list).toHaveLength(2)
    expect(s.changes[1]!.change.previous?.comment).toBe('c')
    expect(s.changes[1]!.change.annotation.comment).toBe('d')
    expect(s.changes[2]!.list).toHaveLength(1)
  })

  it('warns once about skipped entries and keeps the valid ones', () => {
    const s = setup({}, [highlight(), { bad: true }])
    expect(s.m.getAnnotations().map((a) => a.id)).toEqual(['h1'])
    expect(s.warnings).toHaveLength(1)
    expect(s.warnings[0]!.code).toBe('annotations/invalid')
    s.m.setAnnotations([{ also: 'bad' }])
    expect(s.warnings).toHaveLength(2)
    expect(s.m.getAnnotations()).toEqual([])
  })

  it('round-trips through JSON', () => {
    const s = setup()
    s.m.addAnnotation({ type: 'highlight', page: 2, rects: [{ x: 1.5, y: 2.5, w: 30, h: 12 }], quote: 'q', comment: 'c' })
    const saved = JSON.parse(JSON.stringify(s.m.getAnnotations()))
    const other = createAnnotationManager({
      host: s.host,
      pages: () => s.pages,
      pageCount: 2,
      pageSize: () => ({ width: 600, height: 800 }),
      rotation: () => 0,
      options: { enabled: true },
      messages: DEFAULT_MESSAGES,
    })
    expect(other.setAnnotations(saved)).toEqual({ loaded: 1, skipped: 0 })
    expect(other.getAnnotations()).toEqual(s.m.getAnnotations())
    other.destroy()
  })
})

describe('opening an annotation', () => {
  it('opens the dialog from a click on the marker button and shows the comment as text', () => {
    const s = setup({}, [highlight({ comment: XSS, author: XSS, quote: XSS })])
    const layer = mountLayer(s, 1)
    layer.querySelector<HTMLElement>('.odv-annot-badge')!.click()
    const d = dialog()!
    expect(d.getAttribute('role')).toBe('dialog')
    expect(d.querySelector('img')).toBeNull()
    expect(d.textContent).toContain(XSS)
    expect(d.querySelector('.odv-annot-pop-comment')!.textContent).toBe(XSS)
    expect(d.querySelector('.odv-annot-pop-quote')!.textContent).toBe(XSS)
    // The badge also carries it in an attribute, never as markup.
    expect(layer.querySelector('img')).toBeNull()
  })

  it('opens from a click on highlighted text (hit test) and ignores clicks elsewhere', () => {
    const s = setup({}, [highlight()])
    mountLayer(s, 1)
    const target = s.pages[0]!
    click(target, PAGE.left + 500, PAGE.top + 110) // right of the rect
    expect(dialog()).toBeNull()
    click(target, PAGE.left + 100, PAGE.top + 110) // inside
    expect(dialog()).not.toBeNull()
  })

  it('hit-tests in the rotated page', () => {
    const s = setup({}, [highlight()])
    s.setRotation(90)
    mountLayer(s, 1)
    // Displayed rect: x 680..700, y 60..260 on the 800 x 600 box.
    click(s.pages[0]!, PAGE.left + 690, PAGE.top + 100)
    expect(dialog()).not.toBeNull()
  })

  it('does not open while text is selected (the end of a drag)', () => {
    const s = setup({}, [highlight()])
    mountLayer(s, 1)
    const text = document.createElement('span')
    text.textContent = 'some selectable text'
    s.pages[0]!.appendChild(text)
    const range = document.createRange()
    range.selectNodeContents(text)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    click(s.pages[0]!, PAGE.left + 100, PAGE.top + 110)
    expect(dialog()).toBeNull()
    document.getSelection()!.removeAllRanges()
  })

  it('lets links keep their clicks', () => {
    const s = setup({}, [highlight()])
    mountLayer(s, 1)
    const link = document.createElement('a')
    link.href = '#x'
    s.pages[0]!.appendChild(link)
    click(link, PAGE.left + 100, PAGE.top + 110)
    expect(dialog()).toBeNull()
  })

  it('edits the comment: Enter saves, and the change is reported as a user change', () => {
    const s = setup({}, [highlight()])
    const layer = mountLayer(s, 1)
    layer.querySelector<HTMLElement>('.odv-annot-badge')!.click()
    const edit = Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Edit')!
    edit.click()
    const area = dialog()!.querySelector('textarea')!
    expect(document.activeElement).toBe(area)
    // The label is attached to the text box.
    const label = dialog()!.querySelector('label')!
    expect(label.htmlFor).toBe(area.id)
    area.value = 'new comment'
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(dialog()).toBeNull()
    expect(s.m.getAnnotations()[0]!.comment).toBe('new comment')
    expect(s.changes.at(-1)!.change.source).toBe('user')
    // Focus is back on the (rebuilt) marker in the page.
    expect(document.activeElement).toBe(s.pages[0]!.querySelector('.odv-annot-badge'))
  })

  it('Shift+Enter does not save and Escape cancels without changing anything', () => {
    const s = setup({}, [highlight({ comment: 'old' })])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Edit')!.click()
    const area = dialog()!.querySelector('textarea')!
    area.value = 'typed'
    const shiftEnter = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })
    area.dispatchEvent(shiftEnter)
    expect(shiftEnter.defaultPrevented).toBe(false)
    expect(dialog()).not.toBeNull()
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(dialog()).toBeNull()
    expect(s.m.getAnnotations()[0]!.comment).toBe('old')
    expect(s.changes).toHaveLength(0)
    expect(document.activeElement).toBe(s.pages[0]!.querySelector('.odv-annot-badge'))
  })

  it('deletes from the dialog', () => {
    const s = setup({}, [highlight({ comment: 'x' })])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Delete')!.click()
    expect(s.m.getAnnotations()).toEqual([])
    expect(s.changes.at(-1)!.change).toMatchObject({ type: 'remove', source: 'user' })
    expect(dialog()).toBeNull()
  })

  it('an empty comment removes the comment', () => {
    const s = setup({}, [highlight({ comment: 'x' })])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    Array.from(dialog()!.querySelectorAll('button')).find((b) => b.textContent === 'Edit')!.click()
    const area = dialog()!.querySelector('textarea')!
    area.value = '   '
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(s.m.getAnnotations()[0]!.comment).toBeUndefined()
  })

  it('closes on a press outside, and keeps focus where the user put it', () => {
    const s = setup({}, [highlight()])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    expect(dialog()).not.toBeNull()
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(dialog()).toBeNull()
  })

  it('keeps Tab inside the dialog', () => {
    const s = setup({}, [highlight()])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    const buttons = dialog()!.querySelectorAll('button')
    const last = buttons[buttons.length - 1]!
    last.focus()
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    last.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(buttons[0])
  })
})

describe('readOnly', () => {
  it('shows the comment but offers no edit or delete, and no menu, shortcut or note tool', () => {
    const s = setup({ readOnly: true }, [highlight({ comment: 'c' })])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    const labels = Array.from(dialog()!.querySelectorAll('button')).map((b) => b.textContent)
    expect(labels).toEqual(['Close'])
    expect(dialog()!.querySelector('textarea')).toBeNull()
    s.m.setTool('note')
    expect(s.m.getTool()).toBe('select')
    expect(s.tools).toEqual([])
    click(s.pages[0]!, PAGE.left + 400, PAGE.top + 400)
    expect(s.m.getAnnotations()).toHaveLength(1)
    // The host application itself may still change the list.
    expect(s.m.removeAnnotation('h1')).toBe(true)
  })
})

describe('note tool', () => {
  it('places a note with a click, saves it with Enter, then returns to select', () => {
    const s = setup({ author: 'Ann' })
    mountLayer(s, 2)
    s.m.setTool('note')
    expect(s.host.classList.contains('odv-annot-tool-note')).toBe(true)
    click(s.pages[1]!, PAGE.left + 300, PAGE.top + 900 + 400)
    expect(s.m.getTool()).toBe('select')
    expect(s.tools).toEqual(['note', 'select'])
    expect(s.host.classList.contains('odv-annot-tool-note')).toBe(false)
    const area = dialog()!.querySelector('textarea')!
    area.value = 'a note'
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    const [note] = s.m.getAnnotations()
    expect(note).toMatchObject({ type: 'note', page: 2, comment: 'a note', author: 'Ann' })
    expect(note!.rects).toEqual([{ x: 300, y: 400, w: 0, h: 0 }])
    expect(s.changes.at(-1)!.change.source).toBe('user')
  })

  it('creates nothing when the note is left empty or cancelled', () => {
    const s = setup()
    s.m.setTool('note')
    click(s.pages[0]!, PAGE.left + 10, PAGE.top + 10)
    const area = dialog()!.querySelector('textarea')!
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(s.m.getAnnotations()).toEqual([])
    s.m.setTool('note')
    click(s.pages[0]!, PAGE.left + 10, PAGE.top + 10)
    dialog()!.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(dialog()).toBeNull()
    expect(s.m.getAnnotations()).toEqual([])
  })

  it('Escape leaves the tool', () => {
    const s = setup()
    s.m.setTool('note')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(s.m.getTool()).toBe('select')
  })

  it('stores a note placed on a rotated page in unrotated coordinates', () => {
    const s = setup()
    s.setRotation(90)
    s.m.setTool('note')
    // Displayed 800 x 600; a click at display (700, 60) is page point x = y' = 60, y = H - x' = 100.
    click(s.pages[0]!, PAGE.left + 700, PAGE.top + 60)
    dialog()!.querySelector('textarea')!.value = 'rot'
    dialog()!.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(s.m.getAnnotations()[0]!.rects[0]).toEqual({ x: 60, y: 100, w: 0, h: 0 })
  })
})

describe('destroy', () => {
  it('removes its widgets and listeners', () => {
    const s = setup({}, [highlight()])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    s.m.destroy()
    expect(dialog()).toBeNull()
    click(s.pages[0]!, PAGE.left + 100, PAGE.top + 110)
    expect(dialog()).toBeNull()
  })
})

beforeEach(() => {
  vi.useRealTimers()
})

const buttonNamed = (root: ParentNode, name: string): HTMLButtonElement => Array.from(root.querySelectorAll('button')).find((b) => b.textContent === name) as HTMLButtonElement
const press = (el: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  el.dispatchEvent(e)
  return e
}

describe('fullscreen and theme', () => {
  let fullscreen: HTMLElement | null = null
  beforeEach(() => {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreen })
  })
  afterEach(() => {
    fullscreen = null
    delete (document as { fullscreenElement?: unknown }).fullscreenElement
  })

  it('floats inside the fullscreen element (anything else is invisible), and moves when fullscreen starts or ends', () => {
    const s = setup({}, [highlight({ comment: 'c' })])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    expect(dialog()!.parentElement).toBe(document.body)
    const root = document.createElement('div')
    document.body.appendChild(root)
    fullscreen = root
    document.dispatchEvent(new Event('fullscreenchange'))
    expect(dialog()!.parentElement).toBe(root)
    expect(floatingParent()).toBe(root)
    fullscreen = null
    document.dispatchEvent(new Event('fullscreenchange'))
    expect(dialog()!.parentElement).toBe(document.body)
  })

  it('opens straight into the fullscreen element, and keeps the text box focused when it moves', () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    fullscreen = root
    const s = setup({}, [highlight()])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    expect(dialog()!.parentElement).toBe(root)
    buttonNamed(dialog()!, 'Edit').click()
    const area = dialog()!.querySelector('textarea')!
    expect(document.activeElement).toBe(area)
    fullscreen = null
    document.dispatchEvent(new Event('fullscreenchange'))
    expect(dialog()!.parentElement).toBe(document.body)
    expect(document.activeElement).toBe(area)
  })

  it('puts the selection menu in the fullscreen element too', () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    fullscreen = root
    const menu = createSelectionMenu(document.body, DEFAULT_MESSAGES)
    menu.show({ left: 10, top: 10, right: 20, bottom: 20 }, { highlight() {}, comment() {} })
    expect(root.querySelector('.odv-annot-menu')).not.toBeNull()
    fullscreen = null
    document.dispatchEvent(new Event('fullscreenchange'))
    expect(document.body.querySelector(':scope > .odv-annot-menu')).not.toBeNull()
    menu.hide()
    root.remove()
  })

  it('carries the viewer\'s --odv-* custom properties (and its theme) onto the dialog', () => {
    const s = setup({}, [highlight()])
    s.host.setAttribute('data-odv-theme', 'dark')
    s.host.style.setProperty('--odv-accent', '#123456')
    s.host.style.setProperty('--odv-custom-extra', '7px')
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    expect(dialog()!.getAttribute('data-odv-theme')).toBe('dark')
    expect(dialog()!.style.getPropertyValue('--odv-accent')).toBe('#123456')
    expect(dialog()!.style.getPropertyValue('--odv-custom-extra')).toBe('7px')
  })
})

describe('a draft in the dialog', () => {
  function openDraft(s: Setup): HTMLTextAreaElement {
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    buttonNamed(dialog()!, 'Edit').click()
    const area = dialog()!.querySelector('textarea')!
    area.value = 'half written'
    return area
  }

  it('survives a press outside, a scroll and a resize; an untouched box still closes on a press outside', async () => {
    const s = setup({}, [highlight({ comment: 'old' })])
    openDraft(s)
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('resize'))
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    expect(dialog()).not.toBeNull()
    expect(dialog()!.querySelector('textarea')!.value).toBe('half written')
    // A click on the page does not replace it either.
    click(s.pages[0]!, PAGE.left + 100, PAGE.top + 110)
    expect(dialog()!.querySelector('textarea')!.value).toBe('half written')
    // Saved, it is gone.
    press(dialog()!.querySelector('textarea')!, 'Enter')
    expect(dialog()).toBeNull()
    expect(s.m.getAnnotations()[0]!.comment).toBe('half written')
  })

  it('stays open when its anchor goes away (the page is hidden)', async () => {
    const s = setup({}, [highlight()])
    openDraft(s)
    s.pages[0]!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON() {} }) as DOMRect
    window.dispatchEvent(new Event('scroll'))
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    expect(dialog()).not.toBeNull()
  })

  it('Escape still cancels it', () => {
    const s = setup({}, [highlight({ comment: 'old' })])
    const area = openDraft(s)
    press(area, 'Escape')
    expect(dialog()).toBeNull()
    expect(s.m.getAnnotations()[0]!.comment).toBe('old')
  })

  it('saving what is already there changes nothing: no update, no event, same updatedAt', () => {
    const s = setup({}, [highlight({ comment: 'same', updatedAt: 5 })])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    buttonNamed(dialog()!, 'Edit').click()
    press(dialog()!.querySelector('textarea')!, 'Enter')
    expect(s.changes).toHaveLength(0)
    expect(s.m.getAnnotations()[0]!.updatedAt).toBe(5)
  })

  it('an API list that no longer has the annotation closes its dialog; one that still has it does not', () => {
    const s = setup({}, [highlight({ comment: 'c' })])
    mountLayer(s, 1).querySelector<HTMLElement>('.odv-annot-badge')!.click()
    s.m.setAnnotations([highlight({ comment: 'c' })])
    expect(dialog()).not.toBeNull()
    s.m.setAnnotations([])
    expect(dialog()).toBeNull()
  })
})

describe('layers and limits', () => {
  it('setAnnotations redraws only the pages whose annotations changed', () => {
    const s = setup({}, [highlight(), highlight({ id: 'p2', page: 2 })])
    const l1 = mountLayer(s, 1)
    const l2 = mountLayer(s, 2)
    const n1 = l1.querySelector('.odv-annot-fills')
    const n2 = l2.querySelector('.odv-annot-fills')
    s.m.setAnnotations([highlight(), highlight({ id: 'p2', page: 2, rects: [{ x: 1, y: 1, w: 9, h: 9 }] })])
    expect(l1.querySelector('.odv-annot-fills')).toBe(n1)
    expect(l2.querySelector('.odv-annot-fills')).not.toBe(n2)
  })

  it('a layer is kept up to date only once committed, and catches up when it is', () => {
    const s = setup()
    const layer = s.m.createLayer(1) // a render that has not landed (and may never)
    s.m.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 1, y: 1, w: 10, h: 10 }] })
    expect(layer.querySelectorAll('.odv-annot-rect')).toHaveLength(0)
    s.m.commitLayer(1, layer)
    expect(layer.querySelectorAll('.odv-annot-rect')).toHaveLength(1)
    s.m.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 2, y: 2, w: 10, h: 10 }] })
    expect(layer.querySelectorAll('.odv-annot-rect')).toHaveLength(2)
  })

  it('refuses to place a note over the limit with a warning, not an exception', () => {
    const many = Array.from({ length: 5000 }, (_, i) => highlight({ id: `n${i}`, type: 'note', rects: [{ x: 1, y: 1, w: 0, h: 0 }] }))
    const s = setup({}, many)
    expect(s.m.getAnnotations()).toHaveLength(5000)
    s.m.setTool('note')
    click(s.pages[0]!, PAGE.left + 10, PAGE.top + 10)
    expect(dialog()).toBeNull()
    expect(s.warnings.map((w) => w.code)).toContain('annotations/limit')
  })

  it('ignores an unusable author or colour option, with a warning', () => {
    const s = setup({ author: 'x'.repeat(300), color: 'red' })
    expect(s.warnings.map((w) => w.code)).toEqual(['annotations/option', 'annotations/option'])
    const a = s.m.addAnnotation({ type: 'highlight', page: 1, rects: [{ x: 1, y: 1, w: 5, h: 5 }] })
    expect(a.author).toBeUndefined()
    expect(a.color).toBe('#4ade80')
    s.m.setTool('note')
    click(s.pages[0]!, PAGE.left + 10, PAGE.top + 10)
    dialog()!.querySelector('textarea')!.value = 'fine'
    press(dialog()!.querySelector('textarea')!, 'Enter')
    expect(s.m.getAnnotations()).toHaveLength(2)
  })

  it('warns once for a starting list that is not a list, or has invalid entries', () => {
    const a = setup({}, 'nope')
    expect(a.warnings.map((w) => w.code)).toEqual(['annotations/invalid'])
    expect(a.m.getAnnotations()).toEqual([])
    const b = setup({}, [highlight(), { bad: 1 }, highlight({ id: 'late', page: 9 })])
    expect(b.warnings).toHaveLength(1)
    expect(b.m.getAnnotations().map((x) => x.id)).toEqual(['h1'])
  })
})

describe('keys', () => {
  it('Escape is only taken when there is something of ours to dismiss', () => {
    const s = setup()
    expect(press(document.body, 'Escape').defaultPrevented).toBe(false)
    s.m.setTool('note')
    expect(press(document.body, 'Escape').defaultPrevented).toBe(true)
    expect(s.m.getTool()).toBe('select')
    expect(press(document.body, 'Escape').defaultPrevented).toBe(false)
  })
})
