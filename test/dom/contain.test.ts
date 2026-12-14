import { describe, it, expect } from 'vitest'
import { confine, releaseConfinement, CONFINED_ATTR } from '../../src/core/contain'

const prio = (el: HTMLElement, prop: string) => el.style.getPropertyPriority(prop)

describe('confine', () => {
  it('writes paint containment inline with !important, so no rule of the document can undo it', () => {
    const el = document.createElement('div')
    confine(el)
    expect(el.style.getPropertyValue('contain')).toBe('paint')
    expect(prio(el, 'contain')).toBe('important')
    expect(el.style.getPropertyValue('transform')).toMatch(/^translate\(0(px)?, 0(px)?\)$/)
    expect(prio(el, 'transform')).toBe('important')
    expect(el.hasAttribute(CONFINED_ATTR)).toBe(true)
    // nothing else unless asked
    expect(el.style.getPropertyValue('overflow-x')).toBe('')
    expect(el.style.getPropertyValue('width')).toBe('')
  })

  it('scrollX lets a wide child scroll sideways without adding a vertical scrollbar', () => {
    const el = document.createElement('article')
    confine(el, { scrollX: true })
    expect(el.style.getPropertyValue('overflow-x')).toBe('auto')
    expect(el.style.getPropertyValue('overflow-y')).toBe('hidden')
  })

  it('fitPages grows the box to its widest page, capped only while the viewer fits pages to its width', () => {
    const el = document.createElement('div')
    confine(el, { fitPages: true })
    expect(el.style.getPropertyValue('width')).toBe('max-content')
    expect(el.style.getPropertyValue('min-width')).toBe('100%')
    expect(el.style.getPropertyValue('max-width')).toBe('var(--odv-page-max-width, 100%)')
  })
})

describe('releaseConfinement', () => {
  it('takes it off a copy, leaves other inline styles alone, and drops an empty style attribute', () => {
    const root = document.createElement('div')
    root.innerHTML = '<article id="a"></article><div id="b" style="color: red"></div>'
    const a = root.querySelector<HTMLElement>('#a')!
    const b = root.querySelector<HTMLElement>('#b')!
    confine(a, { scrollX: true })
    confine(b, { fitPages: true })
    releaseConfinement(root)
    expect(a.hasAttribute('style')).toBe(false)
    expect(a.hasAttribute(CONFINED_ATTR)).toBe(false)
    expect(b.getAttribute('style')).toBe('color: red;')
  })
})
