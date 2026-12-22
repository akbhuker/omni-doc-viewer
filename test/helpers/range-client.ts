/** Browser-side helpers for the range-loading tests: build URLs for test/helpers/range-server.ts and read what it served. */
import type { RangeLogEntry } from './range-server'

export type { RangeLogEntry }

let counter = 0

/** A same-origin URL on the test file server. Every call is unique (`?t=`), so tests never share cached responses or log lines. */
export function rangeUrl(mode: string, file: string, query = '', tail = ''): string {
  return `/__range/${mode}/${file}${tail}?t=${Date.now()}-${counter++}${query ? `&${query}` : ''}`
}

/** The same file from another origin (another port), as an absolute URL. */
export async function crossUrl(mode: string, file: string, query = ''): Promise<string> {
  const { cross } = (await (await fetch('/__range/info')).json()) as { cross: string }
  return `${cross}/${mode}/${file}?t=${Date.now()}-${counter++}${query ? `&${query}` : ''}`
}

/** Everything the server has served for URLs containing `key` (the `t=` value of the URL under test). */
export async function served(url: string): Promise<RangeLogEntry[]> {
  const key = /t=([\d-]+)/.exec(url)![1]!
  const all = (await (await fetch('/__range/log')).json()) as RangeLogEntry[]
  return all.filter((e) => e.url.includes(key))
}

export async function fixtureSize(file: string): Promise<number> {
  return Number(await (await fetch(`/__range/size?file=${file}`)).text())
}

export async function breakLaterRanges(url: string): Promise<void> {
  await fetch(`/__range/break?key=${/t=([\d-]+)/.exec(url)![1]}`)
}

/** First byte of the range a logged request asked for (0 for no Range header). */
export const rangeBegin = (e: RangeLogEntry): number => Number(/bytes=(\d+)-/.exec(e.range ?? '')?.[1] ?? 0)

export async function until(cond: () => boolean | Promise<boolean>, timeout = 15_000, what = 'condition'): Promise<void> {
  const start = performance.now()
  while (!(await cond())) {
    if (performance.now() - start > timeout) throw new Error(`timeout waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}
