import { ensureStyles } from '../styles'
import { ACCENT_TEXT, FOCUS_RING } from '../accent'
import type { OutlineItem } from '../types'
import type { ViewerController } from './types'

export interface OutlineTreeLabels {
  /** Accessible name of the tree. Default: the controller's `outlineLabel` message ("Document outline"). */
  label?: string
  /** Shown for an entry without a title. Default: the controller's `outlineUntitled` message ("Untitled"). */
  untitled?: string
}

export interface OutlineTreeOptions {
  /** Element the tree renders into (its contents are replaced). */
  container: HTMLElement
  labels?: OutlineTreeLabels
}

export interface OutlineTree {
  /** Rebuild from the controller's current document. */
  refresh(): void
  /**
   * Move keyboard focus into the tree (the entry for the current page, else the first). When the entries are still
   * being read, focus moves as soon as they are there.
   */
  focus(): void
  destroy(): void
}

const OUTLINE_CSS = `
.odv-outline{display:block;box-sizing:border-box;overflow:auto;padding:8px 6px;
  background:var(--odv-bg,#f4f4f6);border-right:1px solid var(--odv-border,#ececef);
  font:500 12px/1.3 var(--odv-font,system-ui,sans-serif);color:var(--odv-fg,#1d1d1f)}
.odv-ol-tree{margin:0;padding:0}
.odv-ol-item{outline:none}
.odv-ol-group{margin:0;padding:0}
.odv-ol-group[hidden]{display:none}
.odv-ol-row{display:flex;align-items:center;gap:2px;min-height:28px;box-sizing:border-box;border-radius:6px;cursor:pointer;
  padding:2px 6px 2px calc(2px + (var(--odv-ol-level,1) - 1) * 14px);color:var(--odv-fg-muted,#48484a)}
.odv-ol-row:hover{background:var(--odv-toolbar-hover,#ececef);color:var(--odv-fg,#1d1d1f)}
.odv-ol-item:focus-visible>.odv-ol-row{outline:2px solid ${FOCUS_RING};outline-offset:-2px}
.odv-ol-item[aria-current]>.odv-ol-row{background:var(--odv-accent-ring,rgba(59,130,246,.18));color:${ACCENT_TEXT};font-weight:650}
.odv-ol-item.is-label>.odv-ol-row{cursor:default}
.odv-ol-toggle{flex:0 0 16px;display:inline-flex;align-items:center;justify-content:center;height:20px;border-radius:4px;
  color:var(--odv-fg-muted,#6b6b70)}
.odv-ol-toggle.has-children::before{content:"";width:5px;height:5px;border-right:1.6px solid currentColor;
  border-bottom:1.6px solid currentColor;transform:rotate(-45deg);transition:transform .12s ease}
.odv-ol-item[aria-expanded="true"]>.odv-ol-row>.odv-ol-toggle::before{transform:rotate(45deg)}
.odv-ol-toggle.has-children:hover{background:var(--odv-toolbar-active,#e0e0e4)}
.odv-ol-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.odv-ol-item[data-odv-url]>.odv-ol-row>.odv-ol-title::after{content:" \\2197";opacity:.6}
@media (prefers-reduced-motion:reduce){.odv-outline,.odv-outline *{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
@media (forced-colors:active){
  .odv-ol-item[aria-current]>.odv-ol-row{outline:2px solid Highlight;outline-offset:-2px}
  .odv-ol-item:focus-visible>.odv-ol-row{outline:2px solid CanvasText;outline-offset:-2px;text-decoration:underline}
}
`

/** Expand every node of outlines up to this size; larger ones open only their top level. */
const EXPAND_ALL_UP_TO = 60

interface Node {
  item: OutlineItem
  el: HTMLElement
  row: HTMLElement
  group?: HTMLElement
  children: Node[]
  parent?: Node
  expanded: boolean
  actionable: boolean
}

/**
 * An accessible outline (table of contents) tree bound to a viewer controller:
 * collapsible entries, the entry for the current page highlighted
 * (`aria-current`) and kept in view, and arrow-key navigation (WAI-ARIA tree
 * pattern). Choosing an entry calls `controller.goToOutlineItem()`.
 */
export function createOutlineTree(controller: ViewerController, opts: OutlineTreeOptions): OutlineTree {
  const { container } = opts
  const messages = controller.getMessages()
  const label = opts.labels?.label ?? messages.outlineLabel
  const untitled = opts.labels?.untitled ?? messages.outlineUntitled
  ensureStyles('odv-outline-styles', OUTLINE_CSS)
  container.classList.add('odv-outline')

  let generation = 0
  let roots: Node[] = []
  let all: Node[] = []
  let tabStop: Node | undefined
  let active: Node | undefined
  let current: Node | undefined
  let pendingFocus = false
  const nodeOf = new WeakMap<Element, Node>()

  const tree = document.createElement('div')
  tree.className = 'odv-ol-tree'
  tree.setAttribute('role', 'tree')
  tree.setAttribute('aria-label', label)

  // --- Structure ------------------------------------------------------------

  function make(item: OutlineItem, depth: number, setSize: number, pos: number, parent: Node | undefined, expandDepth: number): Node {
    const title = item.title || untitled
    const el = document.createElement('div')
    el.className = 'odv-ol-item'
    el.setAttribute('role', 'treeitem')
    el.setAttribute('aria-level', String(depth))
    el.setAttribute('aria-setsize', String(setSize))
    el.setAttribute('aria-posinset', String(pos))
    el.setAttribute('aria-label', title)
    el.tabIndex = -1
    el.style.setProperty('--odv-ol-level', String(depth))
    const actionable = item.page !== undefined || !!item.url
    if (!actionable) el.classList.add('is-label')
    if (item.url) el.dataset.odvUrl = item.url

    const row = document.createElement('div')
    row.className = 'odv-ol-row'
    const toggle = document.createElement('span')
    toggle.className = 'odv-ol-toggle'
    toggle.setAttribute('aria-hidden', 'true')
    const text = document.createElement('span')
    text.className = 'odv-ol-title'
    text.textContent = title
    text.title = title
    row.append(toggle, text)
    el.appendChild(row)

    const node: Node = { item, el, row, children: [], parent, expanded: false, actionable }
    nodeOf.set(el, node)
    all.push(node)

    if (item.children.length > 0) {
      toggle.classList.add('has-children')
      node.expanded = depth <= expandDepth
      el.setAttribute('aria-expanded', String(node.expanded))
      const group = document.createElement('div')
      group.className = 'odv-ol-group'
      group.setAttribute('role', 'group')
      group.hidden = !node.expanded
      item.children.forEach((child, i) => {
        const c = make(child, depth + 1, item.children.length, i + 1, node, expandDepth)
        node.children.push(c)
        group.appendChild(c.el)
      })
      node.group = group
      el.appendChild(group)
    }
    return node
  }

  function countItems(items: OutlineItem[]): number {
    return items.reduce((n, i) => n + 1 + countItems(i.children), 0)
  }

  function render(items: OutlineItem[]): void {
    all = []
    tabStop = undefined
    active = undefined
    current = undefined
    tree.replaceChildren()
    const expandDepth = countItems(items) <= EXPAND_ALL_UP_TO ? Infinity : 1
    roots = items.map((item, i) => make(item, 1, items.length, i + 1, undefined, expandDepth))
    for (const r of roots) tree.appendChild(r.el)
    markCurrent()
    if (!tabStop && roots[0]) setTabStop(roots[0])
    if (pendingFocus && tabStop) {
      pendingFocus = false
      focusNode(tabStop)
    }
  }

  function build(): void {
    const gen = ++generation
    roots = []
    all = []
    tabStop = undefined
    active = undefined
    current = undefined
    tree.replaceChildren()
    if (!controller.getResult()?.outline) return
    controller.getOutline().then(
      (items) => {
        if (gen === generation) render(items)
      },
      () => {},
    )
  }

  // --- State ----------------------------------------------------------------

  function setTabStop(node: Node): void {
    if (tabStop === node) return
    if (tabStop) tabStop.el.tabIndex = -1
    tabStop = node
    node.el.tabIndex = 0
  }

  function focusNode(node: Node): void {
    setTabStop(node)
    node.el.focus()
    try {
      node.row.scrollIntoView({ block: 'nearest' })
    } catch {
      /* ignore */
    }
  }

  function visibleNodes(): Node[] {
    const out: Node[] = []
    const walk = (list: Node[]): void => {
      for (const n of list) {
        out.push(n)
        if (n.expanded) walk(n.children)
      }
    }
    walk(roots)
    return out
  }

  function setExpanded(node: Node, expanded: boolean): void {
    if (node.children.length === 0 || node.expanded === expanded) return
    node.expanded = expanded
    node.el.setAttribute('aria-expanded', String(expanded))
    if (node.group) node.group.hidden = !expanded
    // Never leave the tab stop inside a closed branch.
    if (!expanded && tabStop) {
      for (let p = tabStop.parent; p; p = p.parent) {
        if (p === node) {
          const hadFocus = tree.contains(document.activeElement)
          setTabStop(node)
          if (hadFocus) node.el.focus()
          break
        }
      }
    }
  }

  /** The entry that stands for the viewer's current position. */
  function pickCurrent(): Node | undefined {
    const page = controller.getPage()
    if (active && active.item.page === page) return active
    // Single-flow documents have no page to follow: only an explicit choice counts.
    if (controller.getPageCount() <= 1) return undefined
    const here = all.find((n) => n.item.page === page)
    if (here) return here
    let before: Node | undefined
    for (const n of all) if (n.item.page !== undefined && n.item.page < page) before = n
    return before
  }

  function markCurrent(): void {
    const next = pickCurrent()
    if (next === current) return
    current?.el.removeAttribute('aria-current')
    current = next
    if (!next) return
    next.el.setAttribute('aria-current', 'page')
    for (let p = next.parent; p; p = p.parent) setExpanded(p, true)
    if (!tree.contains(document.activeElement)) setTabStop(next)
    try {
      next.row.scrollIntoView({ block: 'nearest' })
    } catch {
      /* ignore */
    }
  }

  function activate(node: Node): void {
    if (node.actionable) {
      if (node.item.page !== undefined) active = node
      void controller.goToOutlineItem(node.item)
      markCurrent()
    } else if (node.children.length > 0) {
      setExpanded(node, !node.expanded)
    }
  }

  // --- Events ---------------------------------------------------------------

  const rowNode = (target: EventTarget | null): Node | undefined => {
    const row = (target as Element | null)?.closest?.('.odv-ol-row')
    return row?.parentElement ? nodeOf.get(row.parentElement) : undefined
  }

  const onClick = (e: MouseEvent): void => {
    const node = rowNode(e.target)
    if (!node) return
    setTabStop(node)
    if ((e.target as Element).closest('.odv-ol-toggle.has-children')) setExpanded(node, !node.expanded)
    else activate(node)
  }

  const onFocusIn = (e: FocusEvent): void => {
    const node = (e.target as Element).closest?.('[role="treeitem"]')
    const rec = node ? nodeOf.get(node) : undefined
    if (rec) setTabStop(rec)
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const node = nodeOf.get(e.target as Element)
    if (!node) return
    const visible = visibleNodes()
    const at = visible.indexOf(node)
    let handled = true
    switch (e.key) {
      case 'ArrowDown':
        if (visible[at + 1]) focusNode(visible[at + 1]!)
        break
      case 'ArrowUp':
        if (at > 0) focusNode(visible[at - 1]!)
        break
      case 'Home':
        if (visible[0]) focusNode(visible[0])
        break
      case 'End':
        if (visible.length) focusNode(visible[visible.length - 1]!)
        break
      case 'ArrowRight':
        if (node.children.length > 0) {
          if (!node.expanded) setExpanded(node, true)
          else focusNode(node.children[0]!)
        }
        break
      case 'ArrowLeft':
        if (node.children.length > 0 && node.expanded) setExpanded(node, false)
        else if (node.parent) focusNode(node.parent)
        break
      case 'Enter':
      case ' ':
        activate(node)
        break
      default:
        handled = false
    }
    if (handled) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  tree.addEventListener('click', onClick)
  tree.addEventListener('focusin', onFocusIn)
  tree.addEventListener('keydown', onKeyDown)
  container.replaceChildren(tree)

  let lastResult = controller.getResult()
  let lastPage = controller.getPage()
  const unsubscribe = controller.subscribe((s) => {
    const r = controller.getResult()
    if (r !== lastResult) {
      lastResult = r
      lastPage = s.page
      build()
      return
    }
    if (s.page !== lastPage) {
      lastPage = s.page
      markCurrent()
    }
  })

  build()

  return {
    refresh: build,
    focus() {
      if (tabStop) focusNode(tabStop)
      else pendingFocus = true
    },
    destroy() {
      unsubscribe()
      generation++
      tree.removeEventListener('click', onClick)
      tree.removeEventListener('focusin', onFocusIn)
      tree.removeEventListener('keydown', onKeyDown)
      container.replaceChildren()
      container.classList.remove('odv-outline')
    },
  }
}
