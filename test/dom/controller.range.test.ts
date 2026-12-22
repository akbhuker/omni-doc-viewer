/**
 * Download and print for a document that is not held in memory (a PDF read in pieces): `result.bytes` is unset, so
 * the viewer links to a same-origin URL when that is enough and otherwise asks the renderer for the whole file.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeRenderDocument } from '../helpers/fake-render'

const printSpy = vi.hoisted(() => vi.fn())
vi.mock('../../src/core/viewer/print', () => ({ printDocument: printSpy }))

const fake = createFakeRenderDocument({ pages: 3 })
vi.mock('../../src/core/render', () => ({
  renderDocument: (...args: unknown[]) => (fake.impl as any)(...args),
}))

import { createViewer } from '../../src/core/viewer/controller'
import type { ViewerController } from '../../src/core/viewer/types'

const whole = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])
const getBytes = vi.fn(async () => whole)

function mount() {
  const scroller = document.createElement('div')
  const host = document.createElement('div')
  scroller.appendChild(host)
  document.body.appendChild(scroller)
  return { scroller, host }
}

/** Like the real renderer for a range-loaded PDF: no `bytes`, but `getBytes()`. */
function inPieces() {
  fake.impl.mockImplementationOnce(async (options) => {
    const r = await fake.impl.getMockImplementation()!(options)
    return { ...r, bytes: undefined, getBytes }
  })
}

let viewer: ViewerController | undefined
let clicks: string[]
beforeEach(() => {
  ;(window as any).happyDOM.setURL('https://app.example.com/viewer')
  fake.impl.mockClear()
  getBytes.mockClear()
  printSpy.mockClear()
  clicks = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clicks.push(`${this.getAttribute('download')}|${this.href}`)
  })
})
afterEach(() => {
  viewer?.destroy()
  viewer = undefined
  vi.restoreAllMocks()
})

describe('download of a PDF read in pieces', () => {
  it('links to a same-origin URL (the browser streams it to disk; nothing is read into the page)', async () => {
    const { host, scroller } = mount()
    inPieces()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load('https://app.example.com/files/report.pdf')
    viewer.download()
    expect(clicks).toEqual(['report.pdf|https://app.example.com/files/report.pdf'])
    expect(getBytes).not.toHaveBeenCalled()
  })

  it('fetches the rest and offers a Blob when the URL is cross-origin (a link would navigate away)', async () => {
    const { host, scroller } = mount()
    inPieces()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load('https://cdn.example.com/files/report.pdf')
    viewer.download('mine.pdf')
    await vi.waitFor(() => expect(clicks).toHaveLength(1))
    expect(clicks[0]).toMatch(/^mine\.pdf\|blob:/)
    expect(getBytes).toHaveBeenCalledTimes(1)
  })

  it('does the same for a same-origin URL that needs fetchOptions (a link cannot send headers)', async () => {
    const { host, scroller } = mount()
    inPieces()
    viewer = createViewer({ host, scrollElement: scroller, fetchOptions: { headers: { Authorization: 'Bearer x' } } })
    await viewer.load('https://app.example.com/files/report.pdf')
    viewer.download()
    await vi.waitFor(() => expect(clicks).toHaveLength(1))
    expect(clicks[0]).toMatch(/^report\.pdf\|blob:/)
  })

  it('says so through onWarning when the rest cannot be fetched', async () => {
    const { host, scroller } = mount()
    const onWarning = vi.fn()
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, bytes: undefined, getBytes: async () => Promise.reject(new Error('offline')) }
    })
    viewer = createViewer({ host, scrollElement: scroller, onWarning })
    await viewer.load('https://cdn.example.com/files/report.pdf')
    viewer.download()
    await vi.waitFor(() => expect(onWarning).toHaveBeenCalled())
    expect(onWarning.mock.calls[0]![0]).toMatchObject({ code: 'download/fetch-failed', format: 'pdf' })
    expect(onWarning.mock.calls[0]![0].message).toContain('offline')
    expect(clicks).toEqual([])
  })

  it('a document that holds its bytes is downloaded as before (a Blob), whatever the URL', async () => {
    const { host, scroller } = mount()
    viewer = createViewer({ host, scrollElement: scroller })
    await viewer.load('https://app.example.com/files/report.pdf')
    viewer.download()
    expect(clicks[0]).toMatch(/^report\.pdf\|blob:/)
  })
})

describe('print of a PDF read in pieces', () => {
  it('prints from the whole file once it has been fetched', async () => {
    const { host, scroller } = mount()
    inPieces()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load('https://app.example.com/files/report.pdf')
    viewer.print()
    expect(printSpy).not.toHaveBeenCalled() // still fetching
    await vi.waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1))
    expect(printSpy.mock.calls[0]![0].bytes).toBe(whole)
  })

  it('does not fetch the file for a watermarked print (it prints page images)', async () => {
    const { host, scroller } = mount()
    inPieces()
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, watermark: 'DRAFT' })
    await viewer.load('https://app.example.com/files/report.pdf')
    viewer.print()
    expect(getBytes).not.toHaveBeenCalled()
    expect(printSpy).toHaveBeenCalledTimes(1)
  })

  it('does not print a document that was replaced while its file was being fetched', async () => {
    const { host, scroller } = mount()
    let release!: (b: Uint8Array) => void
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, bytes: undefined, getBytes: () => new Promise<Uint8Array>((res) => (release = res)) }
    })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true })
    await viewer.load('https://app.example.com/files/a.pdf')
    viewer.print()
    await viewer.load('https://app.example.com/files/b.pdf')
    release(whole)
    await new Promise((r) => setTimeout(r, 10))
    expect(printSpy).not.toHaveBeenCalled()
  })

  it('reports print/fetch-failed when the file cannot be fetched', async () => {
    const { host, scroller } = mount()
    const onWarning = vi.fn()
    fake.impl.mockImplementationOnce(async (options) => {
      const r = await fake.impl.getMockImplementation()!(options)
      return { ...r, bytes: undefined, getBytes: async () => Promise.reject(new Error('offline')) }
    })
    viewer = createViewer({ host, scrollElement: scroller, pagination: true, onWarning })
    await viewer.load('https://app.example.com/files/report.pdf')
    viewer.print()
    await vi.waitFor(() => expect(onWarning).toHaveBeenCalled())
    expect(onWarning.mock.calls[0]![0]).toMatchObject({ code: 'print/fetch-failed' })
    expect(printSpy).not.toHaveBeenCalled()
  })
})
