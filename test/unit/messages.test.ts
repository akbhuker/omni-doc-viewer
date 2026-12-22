import { describe, it, expect } from 'vitest'
import { DEFAULT_MESSAGES, resolveMessages, messagesKey } from '../../src/core/messages'
import * as core from '../../src/core'
import { DE } from '../helpers/messages'
import { scanTiff } from '../../src/core/renderers/tiff'
import { problemText } from '../../src/core/renderers/tiff/scan'
import { makeTiff } from '../helpers/tiff-fixtures'

describe('RenderMessages', () => {
  it('has the English defaults, exported from the core index', () => {
    expect(core.DEFAULT_MESSAGES).toBe(DEFAULT_MESSAGES)
    expect(core.resolveMessages).toBe(resolveMessages)
    expect(DEFAULT_MESSAGES.pageLabel(3)).toBe('Page 3')
    expect(DEFAULT_MESSAGES.sectionLabel(2)).toBe('Section 2')
    expect(DEFAULT_MESSAGES.rowsShown(1000, 2500, 'en-US')).toBe('Showing first 1,000 of 2,500 rows')
    expect(DEFAULT_MESSAGES.rowsShown(1000, 2500, 'de')).toBe('Showing first 1.000 of 2.500 rows')
    expect(DEFAULT_MESSAGES.tiffUnsupportedCompression(7)).toBe('Unsupported TIFF compression (7).')
  })

  it('merges overrides over the defaults and ignores undefined entries and unrelated keys', () => {
    const m = resolveMessages({ csvData: 'CSV-Daten', hiddenSheet: undefined }, { locale: 'de', toolbar: 'x' } as never)
    expect(m.csvData).toBe('CSV-Daten')
    expect(m.hiddenSheet).toBe('Hidden sheet')
    expect(m.locale).toBe('de')
    expect('toolbar' in m).toBe(false)
    expect(resolveMessages(undefined).imageAlt).toBe('Image document')
  })

  it('translates every key in the test translation', () => {
    for (const key of Object.keys(DEFAULT_MESSAGES) as (keyof typeof DEFAULT_MESSAGES)[]) {
      const v = DE[key]
      expect(typeof v === 'function' ? (v as (a: number, b: number) => string)(2, 3) : v, key).toContain('[de]')
    }
  })

  it('compares messages by value, including functions defined inline', () => {
    expect(messagesKey({ pageLabel: (p) => `Seite ${p}` })).toBe(messagesKey({ pageLabel: (p) => `Seite ${p}` }))
    expect(messagesKey({ pageLabel: (p) => `Seite ${p}` })).not.toBe(messagesKey({ pageLabel: (p) => `Page ${p}` }))
    expect(messagesKey({ csvData: 'a' })).not.toBe(messagesKey({ csvData: 'b' }))
    expect(messagesKey({ locale: 'de' })).not.toBe(messagesKey({}))
    expect(messagesKey({ rowsShown: (s, t, l) => `${s.toLocaleString(l)}/${t.toLocaleString(l)}` })).not.toBe(
      messagesKey({ rowsShown: (s, t) => `${s}/${t}` }),
    )
    expect(messagesKey(undefined)).toBe(messagesKey({}))
    expect(messagesKey({ pageLabel: undefined })).toBe(messagesKey({}))
    expect(() => messagesKey({ pageLabel: () => { throw new Error('x') } })).not.toThrow()
  })

  it('keeps TIFF page problems English for warnings and translatable for display', () => {
    const page = scanTiff(makeTiff([{ width: 10, height: 10, extra: [[284, 3, 1, 2]] }])).pages[0]!
    expect(page.error).toBe('Planar (separate-plane) TIFF is not supported.')
    expect(problemText(page.problem!, DE)).toBe('[de] Planar (separate-plane) TIFF is not supported.')
    const jpeg2000 = scanTiff(makeTiff([{ width: 10, height: 10, extra: [[259, 3, 1, 34712]] }])).pages[0]!
    expect(problemText(jpeg2000.problem!, DE)).toBe('[de] Unsupported TIFF compression (34712).')
  })
})
