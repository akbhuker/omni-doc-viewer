import { type Renderer } from '../../types'
import { resolveMessages } from '../../messages'
import { createVirtualTable, scrollParent, type VirtualTable } from '../../table/VirtualTable'
import { tablePrintHtml } from '../../table/print'
import { joinPages } from '../../text-extract'
import { createPresenter } from './cellstyle'
import { createSurfaceColor } from './surface'
import { parseInternalRef } from './links'
import { createWorkbookSearch } from './search'
import { createEngine, type Engine } from './engine'
import { openRemoteSheet, type RemoteSheet } from './remote'
import type { SheetLayout } from './protocol'

export { MAX_SEARCH_MATCHES } from './search'

export const DEFAULT_MAX_ROWS = 200_000

/** Gives every workbook on a page its own element ids (tab / panel links). */
let xlsxInstances = 0

export const render: Renderer = async ({ container, bytes, options, warn, signal }) => {
  const maxRows = options.xlsx?.maxRows ?? DEFAULT_MAX_ROWS
  const m = resolveMessages(options.messages)
  const noticeText = (cut: { rows: number; total: number }): string => m.rowsShown(cut.rows, cut.total, m.locale)

  // The engine (a worker, or the page itself when none can start) checks the archive, then reads the workbook.
  const enginePromise = createEngine({ worker: options.xlsx?.worker, workerSrc: options.xlsx?.workerSrc, signal, warn })
  let engine: Engine
  let opened
  try {
    engine = await enginePromise
    opened = await engine.call('open', {
      bytes,
      limits: options.limits,
      maxRows,
      showHiddenSheets: options.xlsx?.showHiddenSheets === true,
      showHiddenCells: options.xlsx?.showHiddenCells === true,
    })
  } catch (e) {
    void enginePromise.then((en) => en.dispose(), () => undefined) // a refused or unreadable file must not leave a worker behind
    throw e
  }
  const sheets = opened.sheets

  const root = document.createElement('div')
  root.className = 'odv-xlsx'
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.height = '100%'

  // --- Sheet tab bar ---
  const tabs = document.createElement('div')
  tabs.className = 'odv-xlsx-tabs'
  tabs.setAttribute('role', 'tablist')
  const uid = `odv-xlsx-${++xlsxInstances}`
  tabs.style.display = 'flex'
  tabs.style.flexWrap = 'wrap'
  tabs.style.gap = '2px'
  tabs.style.borderBottom = '1px solid var(--odv-border, #d0d0d0)'
  tabs.style.padding = '4px 4px 0'
  tabs.style.flex = '0 0 auto'

  // --- Sheet content area ---
  const content = document.createElement('div')
  content.className = 'odv-xlsx-content'
  content.id = `${uid}-panel`
  content.setAttribute('role', 'tabpanel')
  // Never a scroll container itself: the table scrolls (when this box is bounded) or the viewer's
  // stage does, and the sticky header / frozen panes follow whichever it is. The notice stays below the table.
  content.style.display = 'flex'
  content.style.flexDirection = 'column'
  content.style.minHeight = '0'
  content.style.flex = '1 1 auto'
  content.style.padding = '8px'

  const buttons: HTMLButtonElement[] = []
  let table: VirtualTable | undefined
  let truncated = opened.truncated
  const warned = new Set<number>()
  const warnedHidden = new Set<number>()
  let active = -1
  let activeRemote: RemoteSheet | undefined
  let destroyed = false
  let showSeq = 0

  const sheetIndexByName = (name: string): number => {
    const lower = name.toLowerCase()
    return sheets.findIndex((s) => s.name.toLowerCase() === lower)
  }
  const surface = createSurfaceColor(content, () => table?.refresh())
  const presenter = createPresenter(surface.read)
  // Only links that land on a sheet we show are links; the rest stay text.
  const isInternalLink = (target: string): boolean => {
    const ref = parseInternalRef(target)
    return !!ref && (ref.sheet === undefined || sheetIndexByName(ref.sheet) >= 0)
  }

  // Layouts and row streams are asked for once per sheet (the search and text export reach sheets that are not shown).
  const layouts = new Map<number, Promise<SheetLayout>>()
  const layoutOf = (index: number): Promise<SheetLayout> => {
    let p = layouts.get(index)
    if (!p) layouts.set(index, (p = engine.call('layout', index)))
    return p
  }
  const remotes = new Map<number, Promise<RemoteSheet>>()
  const remoteOf = (index: number): Promise<RemoteSheet> => {
    let p = remotes.get(index)
    if (!p) {
      p = layoutOf(index).then((layout) => openRemoteSheet({ engine, sheet: index, layout, presenter, isInternalLink }))
      remotes.set(index, p)
    }
    return p
  }

  /** Follow a workbook-internal hyperlink: switch sheet, then select the cell. */
  async function followInternal(target: string): Promise<void> {
    const ref = parseInternalRef(target)
    if (!ref) return
    const index = ref.sheet === undefined ? active : sheetIndexByName(ref.sheet)
    if (index < 0) return
    if (index !== active) {
      await showSheet(index)
      options.onNavigate?.(index + 1)
    }
    const at = await engine.call('locate', index, ref.row ?? 0, ref.col ?? 0)
    if (at && index === active) table?.select({ row: at.row, col: at.col })
  }

  const workbookSearch = createWorkbookSearch({
    sheetCount: sheets.length,
    scan: (id, query, o, limit) => engine.call('scan', id, query, o, limit),
    cancel: (id) => void engine.call('cancel', id).catch(() => undefined),
    current: () => (table && active >= 0 ? { index: active, table } : undefined),
    async show(i) {
      await showSheet(i)
      options.onNavigate?.(i + 1)
    },
  })

  /**
   * Show sheet `index` once its layout and first rows have arrived (the old sheet stays up until then).
   * A newer call supersedes one still waiting. Only the first sheet's failure is thrown; later ones warn.
   */
  async function showSheet(index: number): Promise<void> {
    const sheet = sheets[index]
    if (!sheet || destroyed) return
    const seq = ++showSeq
    if (index === active) return
    let remote: RemoteSheet
    try {
      remote = await remoteOf(index)
    } catch (e) {
      if (seq !== showSeq || destroyed) return
      if (active < 0) throw e
      warn({ code: 'xlsx/sheet-failed', message: `Sheet "${sheet.name}" could not be read: ${e instanceof Error ? e.message : String(e)}`, details: { sheet: sheet.name } })
      return
    }
    if (seq !== showSeq || destroyed) return
    if (activeRemote) {
      activeRemote.onRows = undefined
      activeRemote.release()
    }
    active = index
    activeRemote = remote
    table?.destroy()
    content.replaceChildren()
    const { truncated: cut, hidden } = remote.layout
    const shownTable = createVirtualTable(content, remote.source, {
      ariaLabel: sheet.name,
      onInternalLink: (target) => void followInternal(target).catch(() => undefined),
    })
    table = shownTable
    // Rows that arrive while in view replace their placeholders.
    remote.onRows = (start, end) => {
      const [first, last] = shownTable.renderedRange()
      if (start < last && end > first) shownTable.refresh()
    }
    if (stage) shownTable.setStickyInset(tabs.offsetHeight)
    workbookSearch.sheetShown()
    remote.stream()
    if (hidden && !warnedHidden.has(index)) {
      warnedHidden.add(index)
      warn({
        code: 'xlsx/hidden-cells',
        message: `Sheet "${sheet.name}": ${hidden.rows} hidden row(s) and ${hidden.cols} hidden column(s) are not shown (xlsx.showHiddenCells).`,
        details: { sheet: sheet.name, ...hidden },
      })
    }
    if (cut) {
      truncated ??= cut
      const notice = document.createElement('div')
      notice.className = 'odv-table-notice'
      notice.setAttribute('role', 'note')
      notice.textContent = noticeText(cut)
      content.appendChild(notice)
      if (!warned.has(index)) {
        warned.add(index)
        warn({
          code: 'xlsx/truncated',
          message: `Sheet "${sheet.name}": showing the first ${cut.rows.toLocaleString()} of ${cut.total.toLocaleString()} rows (xlsx.maxRows).`,
          details: { sheet: sheet.name, ...cut },
        })
      }
    }
    buttons.forEach((b, i) => {
      const active = i === index
      b.setAttribute('aria-selected', String(active))
      // Roving tab index: the selected sheet is the one tab stop; arrow keys move between the tabs.
      b.tabIndex = active ? 0 : -1
      if (active) content.setAttribute('aria-labelledby', b.id)
      b.style.background = active ? 'var(--odv-surface, #fff)' : 'var(--odv-surface-alt, #ececec)'
      b.style.fontWeight = active ? '600' : '400'
      b.style.borderBottomColor = active ? 'var(--odv-surface, #fff)' : 'var(--odv-border, #d0d0d0)'
    })
  }

  sheets.forEach((sheet, i) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.setAttribute('role', 'tab')
    btn.id = `${uid}-tab-${i}`
    btn.setAttribute('aria-controls', content.id)
    btn.setAttribute('aria-selected', String(i === 0))
    btn.tabIndex = i === 0 ? 0 : -1
    btn.textContent = sheet.name
    if (sheet.hidden) btn.title = m.hiddenSheet
    btn.style.border = '1px solid var(--odv-border, #d0d0d0)'
    btn.style.color = 'var(--odv-fg, #1d1d1f)'
    btn.style.borderBottom = 'none'
    btn.style.borderRadius = '4px 4px 0 0'
    btn.style.padding = '4px 12px'
    btn.style.cursor = 'pointer'
    btn.style.background = 'var(--odv-surface-alt, #ececec)'
    btn.addEventListener('click', () => {
      void showSheet(i).then(() => options.onNavigate?.(i + 1))
    })
    buttons.push(btn)
    tabs.appendChild(btn)
  })

  // Tabs keyboard (WAI-ARIA tabs, manual activation): arrows / Home / End move focus, Enter / Space show the sheet.
  tabs.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const at = buttons.indexOf(e.target as HTMLButtonElement)
    if (at < 0) return
    let next: number
    if (e.key === 'ArrowRight') next = (at + 1) % buttons.length
    else if (e.key === 'ArrowLeft') next = (at - 1 + buttons.length) % buttons.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = buttons.length - 1
    else return
    e.preventDefault()
    e.stopPropagation()
    buttons.forEach((b, i) => (b.tabIndex = i === next ? 0 : -1))
    buttons[next]!.focus()
  })

  root.appendChild(tabs)
  root.appendChild(content)
  container.appendChild(root)

  // When the viewer's stage scrolls the sheet, keep the tab bar in view above the column header.
  const stage = scrollParent(content)
  let tabsObserver: ResizeObserver | undefined
  if (stage) {
    tabs.style.position = 'sticky'
    tabs.style.top = `${-(parseFloat(getComputedStyle(stage).paddingTop) || 0)}px`
    tabs.style.zIndex = '5'
    tabs.style.background = 'var(--odv-surface, #fff)'
    if (typeof ResizeObserver === 'function') {
      tabsObserver = new ResizeObserver(() => table?.setStickyInset(tabs.offsetHeight))
      tabsObserver.observe(tabs)
    }
  }

  const teardown = (): void => {
    destroyed = true
    showSeq++
    workbookSearch.provider.clear()
    workbookSearch.destroy()
    tabsObserver?.disconnect()
    surface.destroy()
    engine.dispose() // ends the worker: whatever it was still parsing or scanning stops with it
    table?.destroy()
    container.replaceChildren()
  }

  if (sheets.length > 0) {
    try {
      await showSheet(0)
    } catch (e) {
      teardown()
      throw e
    }
  }

  /** One sheet as TSV, from the data (not the virtualized DOM), honouring hidden rows/columns. */
  async function sheetText(index: number, signal?: AbortSignal): Promise<string> {
    if (!sheets[index]) return ''
    const { rowCount } = await layoutOf(index)
    const CHUNK = 2000
    const parts: string[] = []
    for (let start = 0; start < rowCount; start += CHUNK) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      parts.push(await engine.call('text', index, start, Math.min(rowCount, start + CHUNK)))
    }
    return parts.join('\n')
  }

  return {
    type: 'xlsx',
    meta: { type: 'xlsx', pageCount: sheets.length, truncated },
    search: workbookSearch.provider,
    // A page is a sheet; the whole workbook lists each sheet under its name.
    async getText(page, signal) {
      if (page !== undefined) return sheetText(page - 1, signal)
      const parts: string[] = []
      for (let i = 0; i < sheets.length; i++) parts.push(`${sheets[i]!.name}\n${await sheetText(i, signal)}`)
      return joinPages(parts)
    },
    goToPage: (n) => showSheet(n - 1),
    getPrintHtml() {
      const remote = activeRemote
      if (!remote) return ''
      return tablePrintHtml(remote.source, { notice: remote.layout.truncated ? noticeText(remote.layout.truncated) : undefined })
    },
    // Every row is needed: wait for the stream if it is still on its way.
    preparePrint: () => (activeRemote ? activeRemote.loadAll() : Promise.resolve()),
    destroy: teardown,
  }
}
