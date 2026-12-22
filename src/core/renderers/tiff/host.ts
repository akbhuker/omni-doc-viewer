/**
 * The TIFF engine: scans a file (with every safety limit) and decompresses its pages with utif2.
 *
 * It runs in a Web Worker (`tiff.worker.ts`) so that a big page never freezes the page, and on the page
 * itself when no worker can start (`engine.ts`). Nothing in here touches the DOM, and utif2 comes in
 * through `load` because the worker has to import it statically (see `tiff.worker.ts`).
 */
import { DEFAULT_MESSAGES } from '../../messages'
import { scanTiff, type PageInfo, type PageMeta, type Problem } from './scan'
import type { DecodeResult, HostApi } from './protocol'

export interface UtifApi {
  decodeImage(buffer: ArrayBuffer, ifd: Record<string, any>): void
  toRGBA8(ifd: Record<string, any>): Uint8Array
}

/**
 * utif2's module (CommonJS interop: the API is on `default` when it is there).
 *
 * utif2 looks at `window.UDOC` while it converts CMYK pages, and a worker has no `window`: it would fail with
 * "window is not defined" for every CMYK TIFF. So where there is none, `window` becomes the global scope (which has no `UDOC`).
 */
export const utifOf = (mod: any): UtifApi => {
  const scope = globalThis as { window?: unknown }
  if (typeof window === 'undefined') scope.window = globalThis
  return (mod.default ?? mod) as UtifApi
}

function exactBuffer(bytes: Uint8Array): ArrayBuffer {
  const b = bytes.buffer as ArrayBuffer
  return bytes.byteOffset === 0 && bytes.byteLength === b.byteLength ? b : (bytes.slice().buffer as ArrayBuffer)
}

const meta = ({ ifd: _ifd, ...rest }: PageInfo): PageMeta => rest

const failed = (reason: string, problem: Problem): DecodeResult => ({ ok: false, reason, problem })

export function createHost(load: () => Promise<UtifApi>): { api: HostApi; preload(): Promise<void> } {
  let UTIF: UtifApi | undefined
  let buffer: ArrayBuffer | undefined
  let pages: PageInfo[] = []

  const api: HostApi = {
    async open({ bytes }) {
      const scan = scanTiff(bytes) // throws TIFF_INVALID for files that are not readable TIFFs or declare absurd sizes
      UTIF ??= await load() // only for a file the scan accepted: on the page, utif2 is not even downloaded for a refused one
      buffer = exactBuffer(bytes)
      pages = scan.pages
      return { pages: pages.map(meta), skipped: scan.skipped, chainBroken: scan.chainBroken, tooMany: scan.tooMany }
    },
    async decode(index) {
      const info = pages[index]
      if (!info || !buffer || !UTIF) throw new Error(`tiff: no page ${index}`)
      if (info.error) return failed(info.error, info.problem!)
      const ifd = info.ifd
      try {
        UTIF.decodeImage(buffer, ifd)
        if (!ifd.data) return failed(DEFAULT_MESSAGES.tiffPageFailed, { key: 'tiffPageFailed' })
        const rgba = UTIF.toRGBA8(ifd)
        if (rgba.length < info.width * info.height * 4) return failed(DEFAULT_MESSAGES.tiffPageFailed, { key: 'tiffPageFailed' })
        return { ok: true, width: info.width, height: info.height, rgba: exactBuffer(rgba) }
      } catch (err) {
        // The decoder's own text when it has one, so the page says what went wrong.
        if (err instanceof Error && err.message) return failed(err.message, { key: 'text', text: err.message })
        return failed(DEFAULT_MESSAGES.tiffPageFailed, { key: 'tiffPageFailed' })
      } finally {
        // utif2 caches the decoded pixels on the IFD; drop them so memory stays bounded and a re-show decodes again.
        delete ifd.data
      }
    },
  }
  return {
    api,
    preload: async () => {
      UTIF ??= await load()
      // A CommonJS file that a dev server handed over as an empty module: better to say so now (the page then decodes itself) than to fail every page.
      if (typeof UTIF?.decodeImage !== 'function' || typeof UTIF.toRGBA8 !== 'function') throw new Error('utif2 did not load as expected')
    },
  }
}
