import type { RenderMessages } from '../messages'
import { THEME_CSS } from '../theme'
import { ANNOTATION_LIMITS } from './model'
import { injectAnnotateStyles } from './layer'
import type { Annotation } from './types'

/**
 * The two small floating widgets of the annotation feature: the menu over selected text and the comment dialog.
 * Both are appended to `document.body` (or the fullscreen element while there is one) and positioned with `position: fixed` from an anchor rectangle: a page is
 * a `contain: paint` box (see `confine`), which would clip anything inside it, and the host may be CSS-zoomed.
 *
 * All text that comes from an annotation (comment, quote, author) is set with `textContent`.
 */

export interface AnchorRect {
  left: number
  top: number
  right: number
  bottom: number
}

export type Anchor = () => AnchorRect | null

const GAP = 6
const MARGIN = 8

/** Place a fixed box of its own size next to an anchor, keeping it inside the viewport. */
function place(el: HTMLElement, anchor: AnchorRect, preferAbove: boolean): void {
  const vw = document.documentElement.clientWidth || window.innerWidth
  const vh = document.documentElement.clientHeight || window.innerHeight
  const w = el.offsetWidth
  const h = el.offsetHeight
  const below = anchor.bottom + GAP
  const above = anchor.top - GAP - h
  let top = preferAbove ? (above >= MARGIN ? above : below) : below + h <= vh - MARGIN ? below : above
  top = Math.max(MARGIN, Math.min(top, vh - h - MARGIN))
  const left = Math.max(MARGIN, Math.min(anchor.left, vw - w - MARGIN))
  el.style.left = `${Math.round(left)}px`
  el.style.top = `${Math.round(top)}px`
}

/** Every design token the library defines (`--odv-bg`, ...). */
const TOKEN_NAMES = Array.from(new Set(THEME_CSS.match(/--odv-[a-z0-9-]+(?=\s*:)/g) ?? []))

/**
 * Give a floating widget the viewer's look. It lives outside the viewer (see the file header), so it cannot
 * inherit: copy the theme attribute and the computed value of every `--odv-*` custom property of the host, which
 * includes overrides the application set on the viewer or one of its parents.
 */
function copyTheme(to: HTMLElement, from: HTMLElement): void {
  const t = from.closest('[data-odv-theme]')?.getAttribute('data-odv-theme')
  if (t) to.setAttribute('data-odv-theme', t)
  const cs = getComputedStyle(from)
  const names = new Set(TOKEN_NAMES)
  for (let i = 0; i < cs.length; i++) {
    const n = cs.item(i)
    if (n.startsWith('--odv-')) names.add(n)
  }
  for (const n of names) {
    const v = cs.getPropertyValue(n).trim()
    if (v) to.style.setProperty(n, v)
  }
}

/** Where floating widgets go: the fullscreen element while there is one (anything else is invisible then), else the body. */
export function floatingParent(): HTMLElement {
  return (document.fullscreenElement as HTMLElement | null) ?? document.body
}

/** Put `el` into the right parent now and again whenever fullscreen starts or ends; returns the stop function. */
function mountFloating(el: HTMLElement): () => void {
  const place = (): void => {
    const target = floatingParent()
    if (el.parentElement === target) return
    const active = document.activeElement
    const hadFocus = active instanceof HTMLElement && el.contains(active) ? active : null
    target.appendChild(el)
    hadFocus?.focus({ preventScroll: true })
  }
  place()
  document.addEventListener('fullscreenchange', place)
  return () => document.removeEventListener('fullscreenchange', place)
}

function button(label: string, onClick: () => void, primary = false): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = label
  if (primary) b.className = 'odv-annot-primary'
  b.addEventListener('click', onClick)
  return b
}

// --- Selection menu ---------------------------------------------------------------------------------------------

export interface SelectionMenu {
  show(anchor: AnchorRect, actions: { highlight(): void; comment(): void }): void
  hide(): void
  reposition(anchor: AnchorRect | null): void
  isOpen(): boolean
  contains(node: Node | null): boolean
  destroy(): void
}

export function createSelectionMenu(host: HTMLElement, messages: RenderMessages): SelectionMenu {
  injectAnnotateStyles()
  let el: HTMLElement | null = null
  let unmount: (() => void) | undefined
  const hide = (): void => {
    unmount?.()
    unmount = undefined
    el?.remove()
    el = null
  }
  return {
    show(anchor, actions) {
      hide()
      const menu = document.createElement('div')
      menu.className = 'odv-annot-menu'
      menu.setAttribute('role', 'toolbar')
      menu.setAttribute('aria-label', messages.annotateMenuLabel)
      copyTheme(menu, host)
      // Pressing a button must not collapse the selection it acts on.
      menu.addEventListener('mousedown', (e) => e.preventDefault())
      menu.append(
        button(messages.annotateHighlight, actions.highlight),
        button(messages.annotateComment, actions.comment),
      )
      menu.style.visibility = 'hidden'
      unmount = mountFloating(menu)
      place(menu, anchor, false)
      menu.style.visibility = ''
      el = menu
    },
    hide,
    reposition(anchor) {
      if (!el) return
      if (!anchor) return hide()
      place(el, anchor, false)
    },
    isOpen: () => !!el,
    contains: (node) => !!el && !!node && el.contains(node),
    destroy: hide,
  }
}

// --- Comment dialog ---------------------------------------------------------------------------------------------

export type CloseReason = 'save' | 'cancel' | 'delete' | 'dismiss'

export interface DialogRequest {
  /** The annotation being shown or edited; absent for a new one. */
  annotation?: Annotation
  /** Start in the editor (always true for a new annotation). */
  edit: boolean
  /** No editing and no deleting. */
  readOnly: boolean
  /** Text to start the editor with (the existing comment). */
  comment?: string
  /** Where the dialog sits; called again on scroll and resize. Returning `null` keeps it where it was. */
  anchor: Anchor
  onSave(comment: string): void
  onDelete?(): void
  /** Called after any close, with why. The caller returns focus. */
  onClose(reason: CloseReason): void
}

export interface CommentDialog {
  open(req: DialogRequest): void
  close(reason?: CloseReason): void
  reposition(): void
  isOpen(): boolean
  /** The text box holds something the user typed (or changed) that is not saved. */
  isDirty(): boolean
  contains(node: Node | null): boolean
  destroy(): void
}

let dialogCounter = 0

export function createCommentDialog(host: HTMLElement, messages: RenderMessages): CommentDialog {
  injectAnnotateStyles()
  let el: HTMLElement | null = null
  let current: DialogRequest | null = null
  let unmount: (() => void) | undefined
  /** The editor's text box and what it started with, to tell a draft from an untouched box. */
  let draft: { area: HTMLTextAreaElement; initial: string } | null = null
  let lastAnchor: AnchorRect | null = null

  const teardown = (): void => {
    unmount?.()
    unmount = undefined
    el?.remove()
    el = null
    current = null
    draft = null
  }

  const close = (reason: CloseReason = 'dismiss'): void => {
    if (!el || !current) return
    const req = current
    teardown()
    req.onClose(reason)
  }

  /** Follow the anchor. When it is gone (scrolled far away, page hidden) the dialog stays where it was: a draft is never dropped by scrolling. */
  const reposition = (): void => {
    if (!el || !current) return
    const a = current.anchor() ?? lastAnchor
    if (!a) return
    lastAnchor = a
    place(el, a, false)
  }

  function renderView(req: DialogRequest, box: HTMLElement): void {
    const a = req.annotation
    box.replaceChildren()
    const meta = document.createElement('div')
    meta.className = 'odv-annot-pop-meta'
    const who = document.createElement('span')
    who.textContent = a?.author ?? ''
    const when = document.createElement('span')
    when.textContent = a ? new Date(a.updatedAt).toLocaleString(messages.locale) : ''
    meta.append(who, when)
    box.appendChild(meta)
    if (a?.quote) {
      const q = document.createElement('blockquote')
      q.className = 'odv-annot-pop-quote'
      q.textContent = a.quote
      box.appendChild(q)
    }
    const c = document.createElement('p')
    c.className = `odv-annot-pop-comment${a?.comment ? '' : ' odv-annot-empty'}`
    c.textContent = a?.comment ?? messages.annotateNoComment
    box.appendChild(c)
    const actions = document.createElement('div')
    actions.className = 'odv-annot-pop-actions'
    if (!req.readOnly) {
      actions.append(
        button(messages.annotateEdit, () => {
          renderEdit({ ...req, comment: a?.comment }, box)
          reposition()
          focusIn(box)
        }, true),
        button(messages.annotateDelete, () => {
          req.onDelete?.()
          close('delete')
        }),
      )
    }
    actions.appendChild(button(messages.annotateClose, () => close('cancel')))
    box.appendChild(actions)
  }

  /** Focus the text box of the editor, else the first button. (Not while the box is still hidden.) */
  function focusIn(box: HTMLElement): void {
    const area = box.querySelector('textarea')
    if (area) {
      area.focus()
      area.setSelectionRange(area.value.length, area.value.length)
    } else box.querySelector('button')?.focus()
  }

  function renderEdit(req: DialogRequest, box: HTMLElement): void {
    const id = `odv-annot-comment-${++dialogCounter}`
    box.replaceChildren()
    draft = null
    const label = document.createElement('label')
    label.htmlFor = id
    label.textContent = messages.annotateCommentLabel
    const area = document.createElement('textarea')
    area.id = id
    area.maxLength = ANNOTATION_LIMITS.maxComment
    area.value = req.comment ?? ''
    area.rows = 4
    draft = { area, initial: area.value }
    const save = (): void => {
      req.onSave(area.value.trim())
      close('save')
    }
    area.addEventListener('keydown', (e) => {
      // Enter saves, Shift+Enter adds a line. Not while an input method is composing.
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        save()
      }
    })
    const actions = document.createElement('div')
    actions.className = 'odv-annot-pop-actions'
    actions.append(button(messages.annotateSave, save, true), button(messages.annotateCancel, () => close('cancel')))
    if (req.annotation && !req.readOnly) {
      actions.insertBefore(
        button(messages.annotateDelete, () => {
          req.onDelete?.()
          close('delete')
        }),
        actions.lastElementChild,
      )
    }
    box.append(label, area, actions)
  }

  return {
    open(req) {
      close('dismiss')
      const box = document.createElement('div')
      box.className = 'odv-annot-pop'
      box.setAttribute('role', 'dialog')
      box.setAttribute('aria-label', messages.annotateDialogLabel)
      copyTheme(box, host)
      box.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          close('cancel')
          return
        }
        if (e.key === 'Tab') {
          // A small focus loop: Tab never leaves the dialog while it is open.
          const items = Array.from(box.querySelectorAll<HTMLElement>('button, textarea')).filter((n) => !n.hasAttribute('disabled'))
          const first = items[0]
          const last = items[items.length - 1]
          if (!first || !last) return
          const active = document.activeElement
          if (e.shiftKey && active === first) {
            e.preventDefault()
            last.focus()
          } else if (!e.shiftKey && active === last) {
            e.preventDefault()
            first.focus()
          }
        }
      })
      el = box
      current = req
      lastAnchor = null
      box.style.visibility = 'hidden'
      unmount = mountFloating(box)
      if (req.edit && !req.readOnly) renderEdit(req, box)
      else renderView(req, box)
      lastAnchor = req.anchor()
      if (lastAnchor) place(box, lastAnchor, false)
      box.style.visibility = ''
      focusIn(box)
    },
    close,
    reposition,
    isOpen: () => !!el,
    isDirty: () => !!draft && draft.area.value !== draft.initial,
    contains: (node) => !!el && !!node && el.contains(node),
    destroy: teardown,
  }
}
