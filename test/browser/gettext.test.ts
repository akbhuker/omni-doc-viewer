/**
 * getText() with the real engines (pdf.js, docx-preview, SheetJS, pptx-preview).
 */
import { describe, it, expect, afterEach } from 'vitest'
import { createViewer } from '../../src/core'
import type { ViewerController } from '../../src/core'
import sampleUrl from '../../demo/public/samples/sample.pdf?url'
import manyUrl from '../fixtures/generated/many-pages.pdf?url'
import docxUrl from '../../demo/public/samples/sample.docx?url'
import pptxUrl from '../../demo/public/samples/sample.pptx?url'
import xlsxUrl from '../../demo/public/samples/sample.xlsx?url'
import csvUrl from '../../demo/public/samples/sample.csv?url'
import htmlUrl from '../../demo/public/samples/sample.html?url'
import mdUrl from '../../demo/public/samples/sample.md?url'
import jsonUrl from '../../demo/public/samples/sample.json?url'
import svgUrl from '../../demo/public/samples/sample.svg?url'

let viewer: ViewerController | undefined
let root: HTMLDivElement | undefined
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  root?.remove()
  root = undefined
})

async function open(url: string, type?: string): Promise<ViewerController> {
  viewer?.destroy()
  root?.remove()
  root = document.createElement('div')
  root.innerHTML = '<div id="stage" style="width:800px;height:600px;overflow:auto"><div id="host"></div></div>'
  document.body.appendChild(root)
  viewer = createViewer({
    host: root.querySelector<HTMLElement>('#host')!,
    scrollElement: root.querySelector<HTMLElement>('#stage')!,
    pagination: true,
    initialViewMode: 'paged',
  })
  await viewer.load(url, type ? { type } : undefined)
  return viewer
}

describe('getText (real engines)', () => {
  it('pdf: lines and words from pdf.js', async () => {
    const v = await open(sampleUrl)
    expect(await v.getText()).toBe(
      'omni-doc-viewer\nA sample PDF rendered 100% client-side.\nNo server. No Microsoft iframe. No API keys.',
    )
  })

  it('pdf: pages that were never rendered (virtualized) are readable, whole doc joins pages with a blank line', async () => {
    const v = await open(manyUrl)
    const pages = v.getResult()!.pages!
    expect(pages).toHaveLength(200)
    expect(pages[149]!.querySelector('canvas')).toBeNull() // far off screen: not rasterized
    expect(await v.getText({ page: 150 })).toBe('Page 150 of 200')
    expect(await v.getText({ page: 201 })).toBe('')
    const all = await v.getText()
    expect(all.startsWith('Page 1 of 200\n\nPage 2 of 200\n\nPage 3 of 200')).toBe(true)
    expect(all.split('\n\n')).toHaveLength(200)
    expect(all.endsWith('Page 200 of 200')).toBe(true)
  })

  it('pdf: an abort stops a whole-document read', async () => {
    const v = await open(manyUrl)
    const ac = new AbortController()
    const p = v.getText({ signal: ac.signal })
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('docx: paragraphs on lines (DOM fallback)', async () => {
    const v = await open(docxUrl)
    const t = await v.getText()
    expect(t.startsWith('omni-doc-viewer\nA sample Word document rendered entirely in the browser.')).toBe(true)
    expect(t).toContain('Drop your own .docx onto the demo to try it.')
  })

  it('pptx: a slide per page, even for the slide that is display:none', async () => {
    const v = await open(pptxUrl)
    expect(v.getResult()!.pages![1]!.style.display).toBe('none')
    expect(await v.getText({ page: 2 })).toBe('Supported formats\n■PDF\n■Word (.docx)\n■Excel (.xlsx / .xls)\n■PowerPoint (.pptx)')
    expect((await v.getText()).split('\n\n')).toHaveLength(2)
  })

  it('xlsx: TSV per sheet, and the whole workbook under sheet names', async () => {
    const v = await open(xlsxUrl)
    expect(await v.getText({ page: 2 })).toBe(
      'Name\tRole\tStart\nAda\tEngineer\t2021-03-01\nLinus\tMaintainer\t2019-08-15\nGrace\tArchitect\t2020-01-10',
    )
    const all = await v.getText()
    expect(all.startsWith('Sales\nRegion\tQ1\tQ2\tQ3\tQ4\tTotal\nNorth\t120')).toBe(true)
    expect(all).toContain('\n\nTeam\nName\tRole\tStart')
  })

  it('csv, html, markdown, json: the displayed text', async () => {
    expect(await (await open(csvUrl)).getText()).toBe(
      'Name\tRole\tFormat\tClient-side\nAlice\tEngineer\tPDF\tyes\nBob\tDesigner\tWord, Excel\tyes\nCarol\tPM\tPowerPoint\tyes\nDan\tAnalyst\tCSV, Markdown\tyes',
    )
    expect(await (await open(htmlUrl)).getText()).toBe(
      'HTML, sandboxed\nThis page is sanitized with DOMPurify and shown in an <iframe sandbox>.',
    )
    const md = await (await open(mdUrl)).getText()
    expect(md.startsWith('omni-doc-viewer\nA drop-in document viewer')).toBe(true)
    expect(md).toContain('Format\tEngine\nPDF\tpdf.js')
    const json = await (await open(jsonUrl)).getText()
    expect(JSON.parse(json)).toMatchObject({ name: 'omni-doc-viewer', stars: 4 })
    expect(json).toContain('\n  "formats": [\n    "pdf",')
  })

  it('images have no text', async () => {
    expect(await (await open(svgUrl)).getText()).toBe('')
  })
})
