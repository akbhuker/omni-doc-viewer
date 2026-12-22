const TEXT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton'])

/** True for an element the user types into: a form field, editable content, or a custom text widget by role. */
export function isEditableElement(el: Element | null | undefined): boolean {
  if (!el) return false
  const h = el as HTMLElement
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return true
  if (h.isContentEditable || h.contentEditable === 'true') return true
  if (el.closest?.('[contenteditable]:not([contenteditable="false"])')) return true
  const role = el.getAttribute('role')
  return !!role && TEXT_ROLES.has(role)
}

/**
 * Whether a key event comes from where text is typed. It looks at the real origin of the event
 * (`composedPath()[0]`, which sees through open shadow roots, where `event.target` is the shadow host), and looks up
 * from there so a `<span>` inside an editable region or a `role="textbox"` counts too.
 */
export function isTypingEvent(e: Event): boolean {
  const origin = (typeof e.composedPath === 'function' ? e.composedPath()[0] : undefined) ?? e.target
  let el: Element | null = origin instanceof Element ? origin : origin instanceof Node ? origin.parentElement : null
  if (isEditableElement(el)) return true
  // A role-based text widget may wrap the origin (`<div role="textbox"><span>`): look up the tree.
  for (el = el?.parentElement ?? null; el; el = el.parentElement) {
    const role = el.getAttribute('role')
    if (role && TEXT_ROLES.has(role)) return true
  }
  return false
}

/** An IME is composing text: Enter / Escape / letters then belong to the composition. */
export function isComposingEvent(e: KeyboardEvent): boolean {
  return e.isComposing || e.keyCode === 229
}
