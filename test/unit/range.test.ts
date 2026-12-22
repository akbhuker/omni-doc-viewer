import { describe, it, expect } from 'vitest'
import { DEFAULT_RANGE_CHUNK, parseContentRange, resolveRangeLoading } from '../../src/core/range'

describe('parseContentRange', () => {
  it('reads start, inclusive end and total', () => {
    expect(parseContentRange('bytes 0-1023/4096')).toEqual({ start: 0, end: 1023, total: 4096 })
    expect(parseContentRange('  Bytes 5-5/6 ')).toEqual({ start: 5, end: 5, total: 6 })
  })
  it('keeps an unknown total as undefined', () => {
    expect(parseContentRange('bytes 0-9/*')).toEqual({ start: 0, end: 9, total: undefined })
  })
  it.each([
    [null],
    [''],
    ['bytes */4096'], // an unsatisfied range, not a piece
    ['items 0-9/10'],
    ['bytes 9-0/10'], // reversed
    ['bytes 0-10/10'], // ends past the total
    ['bytes 0-9/abc'],
    ['bytes -5-9/10'],
    ['bytes 0-9007199254740993/9007199254740994'], // not safe integers
    ['bytes 0-9, 20-29/100'], // several ranges
  ])('rejects %j', (header) => {
    expect(parseContentRange(header)).toBeUndefined()
  })
})

describe('resolveRangeLoading', () => {
  it('is on by default with a 256 KiB first piece and no background download', () => {
    expect(resolveRangeLoading(undefined)).toEqual({ chunkSize: DEFAULT_RANGE_CHUNK, autoFetch: false })
    expect(resolveRangeLoading({})).toEqual({ chunkSize: 262144, autoFetch: false })
    expect(resolveRangeLoading({ rangeLoading: true })).toEqual({ chunkSize: 262144, autoFetch: false })
  })
  it('false switches it off', () => {
    expect(resolveRangeLoading({ rangeLoading: false })).toBeUndefined()
  })
  it('takes chunkSize and autoFetch, keeping the size in a sane range', () => {
    expect(resolveRangeLoading({ rangeLoading: { chunkSize: 1_000_000, autoFetch: true } })).toEqual({ chunkSize: 1_000_000, autoFetch: true })
    expect(resolveRangeLoading({ rangeLoading: { chunkSize: 10 } })?.chunkSize).toBe(16 * 1024)
    expect(resolveRangeLoading({ rangeLoading: { chunkSize: 1e12 } })?.chunkSize).toBe(16 * 1024 * 1024)
    expect(resolveRangeLoading({ rangeLoading: { chunkSize: NaN } })?.chunkSize).toBe(DEFAULT_RANGE_CHUNK)
    expect(resolveRangeLoading({ rangeLoading: { chunkSize: 100000.9 } })?.chunkSize).toBe(100000)
  })
})
