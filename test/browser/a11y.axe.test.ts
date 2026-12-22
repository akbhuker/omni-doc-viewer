/**
 * Accessibility audit with axe-core: the React viewer (toolbar, search bar and a sidebar open) is checked for every
 * format. Real engines are needed for colour contrast and layout-dependent rules.
 */
import { describe, it, expect, afterEach, afterAll } from 'vitest'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { DocViewer, type ViewerHandle } from '../../src/react'
import { runAxe, blocking, type AxeFinding } from '../helpers/axe'
import { PNG_1X1 } from '../helpers/epub-fixtures'
import pdfUrl from '../../demo/public/samples/sample.pdf?url'
import outlinePdfUrl from '../fixtures/generated/outline.pdf?url'
import docxUrl from '../fixtures/generated/headings.docx?url'
import xlsxUrl from '../../demo/public/samples/sample.xlsx?url'
import pptxUrl from '../fixtures/generated/titled.pptx?url'
import mdUrl from '../../demo/public/samples/sample.md?url'
import epubUrl from '../../demo/public/samples/sample.epub?url'
import csvUrl from '../../demo/public/samples/sample.csv?url'
import tiffUrl from '../../demo/public/samples/sample.tiff?url'

interface Case {
  name: string
  source: string | File
  type?: string
  outlineSource?: string
}

const CASES: Case[] = [
  { name: 'pdf', source: pdfUrl, type: 'pdf', outlineSource: outlinePdfUrl },
  { name: 'docx', source: docxUrl, type: 'docx' },
  { name: 'xlsx', source: xlsxUrl, type: 'xlsx' },
  { name: 'pptx', source: pptxUrl, type: 'pptx' },
  { name: 'image', source: new File([PNG_1X1 as BlobPart], 'photo.png', { type: 'image/png' }), type: 'image' },
  { name: 'markdown', source: mdUrl, type: 'markdown' },
  { name: 'epub', source: epubUrl, type: 'epub' },
  { name: 'csv', source: csvUrl, type: 'csv' },
  { name: 'tiff', source: tiffUrl, type: 'tiff' },
]

let root: Root | undefined
let host: HTMLDivElement | undefined
afterEach(() => {
  root?.unmount()
  host?.remove()
  root = host = undefined
})

async function until(cond: () => boolean, timeout = 20_000): Promise<void> {
  const start = performance.now()
  while (!cond()) {
    if (performance.now() - start > timeout) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 50))
  }
}

const tick = (ms = 150) => new Promise((r) => setTimeout(r, ms))

/** Mount, wait until loaded, open search and the requested sidebar, and let the sidebar fill. */
async function mount(source: string | File, type: string | undefined, sidebar: 'thumbnails' | 'outline'): Promise<HTMLElement> {
  host = document.createElement('div')
  host.style.width = '900px'
  document.body.appendChild(host)
  root = createRoot(host)
  let handle: ViewerHandle | null = null
  root.render(
    createElement(DocViewer, {
      ref: (h: ViewerHandle | null) => (handle = h),
      source,
      type: type as never,
      pagination: true,
      height: 500,
      thumbnails: { defaultOpen: sidebar === 'thumbnails' },
      outline: { defaultOpen: sidebar === 'outline' },
    }),
  )
  await until(() => handle?.getState().status === 'loaded')
  await tick(400)
  const el = handle!.getElement()!
  el.querySelector<HTMLButtonElement>('button[aria-label="Search"]')?.click()
  if (sidebar === 'outline') {
    const btn = el.querySelector<HTMLButtonElement>('button[aria-label="Outline"]')
    if (btn && btn.getAttribute('aria-pressed') !== 'true') btn.click()
  } else {
    const btn = el.querySelector<HTMLButtonElement>('button[aria-label="Thumbnails"]')
    if (btn && btn.getAttribute('aria-pressed') !== 'true') btn.click()
  }
  await tick(600)
  return el
}

const summary: Record<string, AxeFinding[]> = {}

describe('axe: the viewer has no serious or critical violations', () => {
  for (const c of CASES) {
    for (const sidebar of ['thumbnails', 'outline'] as const) {
      it(`${c.name} (search + ${sidebar} open)`, async () => {
        const src = sidebar === 'outline' && c.outlineSource ? c.outlineSource : c.source
        const el = await mount(src, c.type, sidebar)
        const findings = await runAxe(el)
        summary[`${c.name}/${sidebar}`] = findings
        if (findings.length) console.log(`AXE ${c.name}/${sidebar}\n` + JSON.stringify(findings, null, 1))
        expect(blocking(findings)).toEqual([])
        // Nothing of lesser impact either, at the time of writing.
        expect(findings).toEqual([])
      })
    }
  }
})

afterAll(() => {
  // One line per run so the before/after counts are easy to compare (`AXE-SUMMARY`).
  const rows = Object.entries(summary).map(([k, f]) => `${k}: ${f.map((x) => `${x.id}(${x.impact})x${x.count}`).join(', ') || 'clean'}`)
  const nodes = Object.values(summary).flat().reduce((n, f) => n + f.count, 0)
  console.log(`AXE-SUMMARY nodes=${nodes}\n${rows.join('\n')}`)
})
