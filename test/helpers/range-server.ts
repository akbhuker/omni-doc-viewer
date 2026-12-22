/**
 * A small file server for the browser tests of range loading, run by the Vite server that serves the tests.
 *
 * Vitest's browser mode cannot change response headers per test, and range loading is all about headers, so this
 * plugin serves the generated fixtures (test/fixtures/generated) itself, in several flavours chosen by the URL:
 *
 *   /__range/<mode>/<file>[/anything][?delay=<ms>&bps=<bytes per second>]   same origin as the test page
 *   <cross origin from /__range/info>/<mode>/<file>                   another port, i.e. really cross-origin
 *
 * Modes (every one answers `HEAD`/`GET`; "later" means a range that does not start at byte 0):
 *   ranged        Accept-Ranges, 206 + Content-Range, 416 past the end. A well-behaved server.
 *   no-range      Ignores `Range`: always 200 with the whole file.
 *   later-200     The first range is honoured; later ones get the whole file as a 200.
 *   later-500     The first range is honoured; later ones fail with 500.
 *   wrong-range   Later ranges are answered with the bytes of a different range (Content-Range says so).
 *   wrong-body    Later ranges have the right Content-Range but the body is one byte short.
 *   long-body     Later ranges have the right Content-Range but the body is one byte too long.
 *   total-big     Says the file is 1 MiB bigger than it is (in every Content-Range).
 *   total-small   Says the file is 4 KiB smaller than it is (the end of the file, with its index, is cut off).
 *   changing      Later ranges report another ETag (the file "changed").
 * Cross-origin only (headers a browser hides from another origin unless the server lists them):
 *   expose        ranged + CORS with Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length
 *   hidden        ranged + CORS but without exposing Content-Range (the usual misconfiguration)
 *
 * `?delay=<ms>` slows every request, `?laterDelay=<ms>` only the ones that do not start at byte 0, `?bps=` throttles
 * the body. `/__range/break?key=<text>` makes later ranges of URLs containing <text> fail with 500 from then on.
 * Every request is logged (`/__range/log`, cleared by `/__range/reset`) with the bytes actually written and whether
 * the client hung up before the end, so tests can assert what was fetched and that cancelling closed the connection.
 */
import { createReadStream, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vitest/config'

export interface RangeLogEntry {
  /** Path and query as requested, e.g. `/ranged/range-big.pdf?t=1`. */
  url: string
  origin: 'same' | 'cross'
  range: string | null
  /** The `X-Token` request header (tests send it through `fetchOptions` to prove it reaches every request). */
  token: string | null
  status: number
  /** Body bytes written to the connection. */
  sent: number
  /** The client closed the connection before the response was complete. */
  aborted: boolean
  /** The connection is closed (answered in full or not). False while the request is still being served. */
  closed: boolean
}

const FILES = resolve(process.cwd(), 'test', 'fixtures', 'generated')
const SLACK = 1024 * 1024

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function rangeServer(): Plugin {
  const log: RangeLogEntry[] = []
  /** Requests for a URL containing one of these (and not starting at byte 0) fail with 500; see `/__range/break`. */
  const breakKeys: string[] = []
  let cross: Server | undefined
  let crossOrigin = ''

  async function handle(req: IncomingMessage, res: ServerResponse, origin: 'same' | 'cross'): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x')
    const [, mode = '', name = ''] = url.pathname.split('/')
    const entry: RangeLogEntry = { url: req.url ?? '', origin, range: null, token: null, status: 0, sent: 0, aborted: false, closed: false }
    const cors = origin === 'cross'
    if (cors) {
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Headers', '*')
      if (mode === 'expose') res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length, ETag')
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end()
      return
    }
    let file: string
    let size: number
    try {
      if (!/^[\w.-]+$/.test(name)) throw new Error('bad name')
      file = join(FILES, name)
      size = statSync(file).size
    } catch {
      res.writeHead(404).end('not found')
      return
    }

    const header = req.headers.range ?? null
    entry.range = header
    entry.token = (req.headers['x-token'] as string | undefined) ?? null
    log.push(entry) // logged on arrival, so a test can see a request that is still being served
    res.on('close', () => {
      entry.closed = true
      if (!res.writableFinished) entry.aborted = true
    })
    const m = header ? /^bytes=(\d+)-(\d*)$/.exec(header) : null
    const honours = mode !== 'no-range'
    let begin = 0
    let end = size // exclusive
    let status = 200
    const headers: Record<string, string | number> = {
      'Content-Type': name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
      ETag: '"v1"',
    }
    if (honours) headers['Accept-Ranges'] = 'bytes'
    const later = !!m && Number(m[1]) > 0
    if (later && breakKeys.some((k) => entry.url.includes(k))) {
      res.writeHead((entry.status = 500)).end('broken on request')
      return
    }

    if (m && honours) {
      begin = Number(m[1])
      end = Math.min(size, m[2] === '' ? size : Number(m[2]) + 1)
      if (begin >= size) {
        res.writeHead((entry.status = 416), { 'Content-Range': `bytes */${size}` }).end()
        return
      }
      status = 206
      const shown = mode === 'total-big' ? size + SLACK : mode === 'total-small' ? size - 4096 : size
      headers['Content-Range'] = `bytes ${begin}-${end - 1}/${shown}`
      if (mode === 'later-200' && later) {
        status = 200
        begin = 0
        end = size
        delete headers['Content-Range']
      } else if (mode === 'later-500' && later) {
        res.writeHead((entry.status = 500)).end('boom')
        return
      } else if (mode === 'wrong-range' && later) {
        // Another range of the same length: forwards when there is room, else backwards (the last piece ends at EOF).
        const shift = size - end >= 65536 ? 65536 : -Math.min(65536, begin)
        begin += shift
        end += shift
        headers['Content-Range'] = `bytes ${begin}-${end - 1}/${size}`
      } else if (mode === 'wrong-body' && later) {
        end -= 1
      } else if (mode === 'changing' && later) {
        headers.ETag = '"v2"'
      }
    }
    // The body can lie about its length separately from the header (wrong-body, long-body).
    const bodyEnd = end
    let bodyBegin = begin
    if (mode === 'long-body' && later && status === 206) bodyBegin = begin - 1
    headers['Content-Length'] = bodyEnd - bodyBegin

    entry.status = status
    res.writeHead(status, headers)
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    const delay = Number(url.searchParams.get(later ? 'laterDelay' : 'delay') ?? url.searchParams.get('delay') ?? 0)
    const bps = Number(url.searchParams.get('bps') ?? 0)
    if (delay > 0) await sleep(delay)
    if (res.destroyed) return
    const stream = createReadStream(file, { start: bodyBegin, end: bodyEnd - 1, highWaterMark: 256 * 1024 })
    const closed = new Promise<void>((r) => res.once('close', r))
    void closed.then(() => stream.destroy())
    try {
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        if (res.destroyed) break
        entry.sent += chunk.length
        if (!res.write(chunk)) await Promise.race([new Promise<void>((r) => res.once('drain', r)), closed])
        if (bps > 0) await sleep((chunk.length / bps) * 1000)
      }
    } catch {
      /* the client went away */
    }
    if (!res.destroyed) res.end()
  }

  return {
    name: 'odv-range-server',
    configureServer(server) {
      cross = createServer((req, res) => void handle(req, res, 'cross'))
      cross.unref() // never keep the test process alive
      cross.listen(0, '127.0.0.1', () => {
        crossOrigin = `http://127.0.0.1:${(cross!.address() as AddressInfo).port}`
      })
      server.httpServer?.once('close', () => {
        cross?.closeAllConnections()
        cross?.close()
      })
      server.middlewares.use('/__range', (req, res, next) => {
        const path = (req.url ?? '').split('?')[0]
        if (path === '/info') {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ cross: crossOrigin }))
        } else if (path === '/log') {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(log))
        } else if (path === '/reset') {
          log.length = 0
          breakKeys.length = 0
          res.end('ok')
        } else if (path === '/break') {
          breakKeys.push(new URL(req.url ?? '', 'http://x').searchParams.get('key') ?? '')
          res.end('ok')
        } else if (path === '/size') {
          const name = new URL(req.url ?? '', 'http://x').searchParams.get('file') ?? ''
          res.end(String(/^[\w.-]+$/.test(name) ? statSync(join(FILES, name)).size : 0))
        } else {
          // Same-origin files: /__range/<mode>/<file> is handled with the mode as first path segment.
          void handle(req, res, 'same').catch(() => next())
        }
      })
    },
  }
}
