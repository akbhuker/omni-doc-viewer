import { describe, it, expect } from 'vitest'
import { parseRtf, type RtfBlock, type RtfDocument, type RtfParagraph, type RtfRun, type RtfTable } from '../../src/core/renderers/rtf/parser'

const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff)
const paragraphs = (d: RtfDocument): RtfParagraph[] => d.blocks.filter((b): b is RtfParagraph => b.kind === 'p')
const text = (p: RtfParagraph | RtfBlock | undefined): string =>
  !p || p.kind !== 'p' ? '' : p.runs.map((r) => (r.type === 'text' ? r.text : r.type === 'break' ? '\n' : '')).join('')
const textRuns = (p: RtfParagraph) => p.runs.filter((r): r is Extract<RtfRun, { type: 'text' }> => r.type === 'text')
const all = (d: RtfDocument) => paragraphs(d).map(text).join('|')

describe('rtf parser: text and formatting', () => {
  it('splits paragraphs on \\par and drops trailing empties', () => {
    const d = parseRtf('{\\rtf1\\ansi Hello\\par World\\par }')
    expect(d.hasHeader).toBe(true)
    expect(paragraphs(d).map(text)).toEqual(['Hello', 'World'])
  })

  it('applies bold/italic/underline/strike and scopes them to groups', () => {
    const d = parseRtf('{\\rtf1 a {\\b b}{\\i i}{\\ul u}{\\strike s} z}')
    const runs = textRuns(paragraphs(d)[0]!)
    const by = (t: string) => runs.find((r) => r.text === t)!.fmt
    expect(by('b').bold).toBe(true)
    expect(by('i').italic).toBe(true)
    expect(by('u').underline).toBe(true)
    expect(by('s').strike).toBe(true)
    expect(runs[0]!.fmt.bold).toBe(false)
    expect(runs[runs.length - 1]!.text).toBe(' z')
    expect(runs[runs.length - 1]!.fmt.bold).toBe(false)
  })

  it('handles toggles with a 0 parameter, \\ulnone and \\plain', () => {
    const d = parseRtf('{\\rtf1 \\b on\\b0  off \\ul u\\ulnone  n \\i\\b both\\plain  plain}')
    const runs = textRuns(paragraphs(d)[0]!)
    expect(runs.find((r) => r.text === 'on')!.fmt.bold).toBe(true)
    expect(runs.find((r) => r.text.includes('off'))!.fmt.bold).toBe(false)
    expect(runs.find((r) => r.text === 'u')!.fmt.underline).toBe(true)
    expect(runs.find((r) => r.text.includes(' n '))!.fmt.underline).toBe(false)
    const both = runs.find((r) => r.text === 'both')!.fmt
    expect(both.bold && both.italic).toBe(true)
    const plain = runs.find((r) => r.text.includes('plain'))!.fmt
    expect(plain.bold || plain.italic).toBe(false)
  })

  it('reads font size, colours and highlight from the tables', () => {
    const d = parseRtf(
      '{\\rtf1{\\colortbl;\\red255\\green0\\blue0;\\red0\\green128\\blue255;}\\fs40 big \\cf1 red \\highlight2 hl\\cf0\\highlight0  done}',
    )
    const runs = textRuns(paragraphs(d)[0]!)
    const big = runs[0]!.fmt
    expect(big.size).toBe(20)
    const red = runs.find((r) => r.text.includes('red'))!.fmt
    expect(red.color).toBe('#ff0000')
    const hl = runs.find((r) => r.text === 'hl')!.fmt
    expect(hl.background).toBe('#0080ff')
    expect(runs[runs.length - 1]!.fmt.color).toBeUndefined()
    expect(runs[runs.length - 1]!.fmt.background).toBeUndefined()
  })

  it('supports \\cb as a background and \\super / \\sub / \\nosupersub', () => {
    const d = parseRtf('{\\rtf1{\\colortbl;\\red1\\green2\\blue3;}x\\super 2\\nosupersub  y\\sub i\\nosupersub  \\cb1 bg}')
    const runs = textRuns(paragraphs(d)[0]!)
    expect(runs.find((r) => r.text === '2')!.fmt.sup).toBe(true)
    expect(runs.find((r) => r.text === 'i')!.fmt.sub).toBe(true)
    expect(runs.find((r) => r.text === 'bg')!.fmt.background).toBe('#010203')
  })

  it('maps the font table to safe family fallbacks', () => {
    const d = parseRtf(
      '{\\rtf1\\deff0{\\fonttbl{\\f0\\froman\\fcharset0 Times New Roman;}{\\f1\\fswiss Arial;}{\\f2\\fmodern Courier New;}{\\f3\\fnil Wingdings;}{\\f4\\fnil Evil"; background:url(x) Font;}}\\f1 sans\\f2 mono}',
    )
    expect(d.defaultFont).toBe(0)
    expect(d.fonts[0]).toBe('"Times New Roman", serif')
    expect(d.fonts[1]).toBe('"Arial", sans-serif')
    expect(d.fonts[2]).toMatch(/monospace$/)
    expect(d.fonts[3]).toBeUndefined() // glyph fonts are not text fonts
    expect(d.fonts[4]).not.toMatch(/[;:()"]\s*background/)
    expect(d.fonts[4]).not.toContain('url')
    const runs = textRuns(paragraphs(d)[0]!)
    expect(runs[0]!.fmt.font).toBe(1)
    expect(runs[1]!.fmt.font).toBe(2)
  })

  it('records alignment, indents and spacing, reset by \\pard', () => {
    const d = parseRtf('{\\rtf1\\pard\\qc\\li720\\ri360\\fi-360\\sb120\\sa240 centered\\par\\pard plain\\par}')
    const [a, b] = paragraphs(d)
    expect(a).toMatchObject({ align: 'center', leftIndent: 720, rightIndent: 360, firstIndent: -360, spaceBefore: 120, spaceAfter: 240 })
    expect(b!.align).toBeUndefined()
    expect(b!.leftIndent).toBeUndefined()
    expect(parseRtf('{\\rtf1\\qr r\\par\\qj j\\par\\ql l}').blocks.map((x) => (x as RtfParagraph).align)).toEqual(['right', 'justify', 'left'])
  })

  it('emits breaks and tabs', () => {
    const d = parseRtf('{\\rtf1 a\\line b\\tab c\\par}')
    const p = paragraphs(d)[0]!
    expect(p.runs.map((r) => r.type)).toEqual(['text', 'break', 'text'])
    expect(text(p)).toBe('a\nb\tc')
  })

  it('treats a backslash + newline as a paragraph end', () => {
    expect(paragraphs(parseRtf('{\\rtf1 one\\\ntwo}')).map(text)).toEqual(['one', 'two'])
  })

  it('ignores CR/LF inside text and keeps meaningful spaces', () => {
    expect(all(parseRtf('{\\rtf1 He\r\nllo  there}'))).toBe('Hello  there')
  })
})

describe('rtf parser: characters', () => {
  it('decodes \\\'hh with the declared codepage', () => {
    expect(all(parseRtf("{\\rtf1\\ansi\\ansicpg1252 caf\\'e9 \\'80}"))).toBe('café €')
    expect(all(parseRtf("{\\rtf1\\ansi\\ansicpg1251 \\'cf\\'f0\\'e8\\'e2\\'e5\\'f2}"))).toBe('Привет')
    expect(all(parseRtf("{\\rtf1\\ansi\\ansicpg936 \\'c4\\'e3\\'ba\\'c3}"))).toBe('你好') // multi-byte
    expect(all(parseRtf("{\\rtf1\\ansi\\ansicpg932 \\'93\\'fa\\'96\\'7b}"))).toBe('日本')
  })

  it('uses \\fcharset of the current font for non-ANSI fonts', () => {
    const d = parseRtf("{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0\\fcharset0 Arial;}{\\f1\\fcharset204 Arial;}}\\f0 caf\\'e9 \\f1 \\'cf\\'f0}")
    expect(all(d)).toBe('café Пр')
  })

  it('decodes raw high bytes with the codepage too', () => {
    const bytes = Uint8Array.from([...enc('{\\rtf1\\ansi\\ansicpg1252 caf'), 0xe9, ...enc('}')])
    expect(all(parseRtf(bytes))).toBe('café')
  })

  it('decodes \\uN, including negative values, and skips the \\uc fallback', () => {
    expect(all(parseRtf('{\\rtf1 \\u8364? and \\u233?e}'))).toBe('\u20ac and \u00e9e')
    expect(all(parseRtf('{\\rtf1 \\u-3913?x}'))).toBe('\uf0b7x') // -3913 + 65536
    expect(all(parseRtf("{\\rtf1\\uc2 \\u8364\\'80\\'80x}"))).toBe('\u20acx')
    expect(all(parseRtf('{\\rtf1\\uc0 \\u8364 x}'))).toBe('\u20acx')
    expect(all(parseRtf('{\\rtf1 \\u8364?? }'))).toBe('\u20ac? ') // only one fallback char skipped
  })

  it('combines surrogate pairs written as two \\u values', () => {
    expect(all(parseRtf('{\\rtf1 \\u-10179?\\u-8704?}'))).toBe('\u{1F600}')
  })

  it('never leaves a lone surrogate in the output', () => {
    const out = all(parseRtf('{\\rtf1 a\\u-10179?b}'))
    expect(out).toBe('a\ufffdb')
  })

  it('handles the special characters', () => {
    expect(all(parseRtf('{\\rtf1 a\\emdash b\\endash c\\bullet d\\lquote e\\rquote f\\ldblquote g\\rdblquote h\\~i\\_j\\-k}'))).toBe(
      'a\u2014b\u2013c\u2022d\u2018e\u2019f\u201cg\u201dh\u00a0i\u2011jk',
    )
    expect(all(parseRtf('{\\rtf1 \\\\ \\{ \\}}'))).toBe('\\ { }')
  })
})

describe('rtf parser: lists, tables, pictures, links', () => {
  it('captures list text as the paragraph marker', () => {
    const d = parseRtf("{\\rtf1{\\fonttbl{\\f1 Symbol;}}{\\pard{\\listtext\\f1\\'b7\\tab}item one\\par}{\\pard{\\pntext 1.\\tab}item two\\par}}")
    const [a, b] = paragraphs(d)
    expect(a!.marker).toBe('\u2022')
    expect(text(a)).toBe('item one')
    expect(b!.marker).toBe('1.')
    expect(text(b)).toBe('item two')
  })

  it('builds tables from \\trowd / \\cellx / \\cell / \\row', () => {
    const d = parseRtf(
      '{\\rtf1 before\\par\\trowd\\cellx3000\\cellx6000\\pard\\intbl A1\\cell B1\\cell\\row\\trowd\\cellx3000\\cellx6000\\pard\\intbl A2\\cell B2\\cell\\row\\pard after\\par}',
    )
    expect(d.blocks.map((b) => b.kind)).toEqual(['p', 'table', 'p'])
    const t = d.blocks[1] as RtfTable
    expect(t.rows).toHaveLength(2)
    expect(t.rows[0]!.map((c) => text(c.blocks[0]))).toEqual(['A1', 'B1'])
    expect(t.rows[1]!.map((c) => text(c.blocks[0]))).toEqual(['A2', 'B2'])
    expect(t.rows[0]![0]!.width).toBe(3000)
    expect(t.rows[0]![1]!.width).toBe(3000)
  })

  it('supports several paragraphs per cell and horizontal merges', () => {
    const d = parseRtf(
      '{\\rtf1\\trowd\\clmgf\\cellx2000\\clmrg\\cellx4000\\cellx6000\\pard\\intbl one\\par two\\cell \\cell three\\cell\\row}',
    )
    const t = d.blocks[0] as RtfTable
    expect(t.rows[0]).toHaveLength(2)
    expect(t.rows[0]![0]!.colSpan).toBe(2)
    expect(t.rows[0]![0]!.blocks.map(text)).toEqual(['one', 'two'])
    expect(text(t.rows[0]![1]!.blocks[0])).toBe('three')
  })

  it('flushes an unterminated row at the end of input', () => {
    const d = parseRtf('{\\rtf1\\trowd\\cellx1000\\pard\\intbl x\\cell')
    expect((d.blocks[0] as RtfTable).rows[0]![0]!.blocks.map(text)).toEqual(['x'])
  })

  it('extracts \\pngblip hex pictures and \\bin pictures, sized from the goal', () => {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]
    const hex = png.map((b) => b.toString(16).padStart(2, '0')).join('\n')
    const d = parseRtf(`{\\rtf1 {\\pict\\pngblip\\picw10\\pich10\\picwgoal1440\\pichgoal720\\picscalex50 ${hex}}\\par}`)
    const img = paragraphs(d)[0]!.runs[0]!
    expect(img.type).toBe('image')
    if (img.type === 'image') {
      expect(img.mime).toBe('image/png')
      expect([...img.bytes]).toEqual(png)
      expect(img.width).toBe(720)
      expect(img.height).toBe(720)
    }
    const jpg = [0xff, 0xd8, 0xff, 0xe0, 7, 7]
    const bin = parseRtf(enc(`{\\rtf1 {\\pict\\jpegblip\\bin6 `) as Uint8Array)
    expect(bin.blocks).toHaveLength(0) // truncated picture is dropped
    const raw = Uint8Array.from([...enc('{\\rtf1 {\\pict\\jpegblip\\bin6 '), ...jpg, ...enc('}}')])
    const d2 = parseRtf(raw)
    const r = paragraphs(d2)[0]!.runs[0]!
    expect(r.type === 'image' && r.mime).toBe('image/jpeg')
    if (r.type === 'image') expect([...r.bytes]).toEqual(jpg)
  })

  it('drops pictures whose bytes do not match their declared type and counts unsupported ones', () => {
    const d = parseRtf('{\\rtf1 {\\pict\\pngblip 00010203}{\\pict\\wmetafile8 0102}{\\pict\\emfblip 0102}x}')
    expect(paragraphs(d)[0]!.runs.filter((r) => r.type === 'image')).toHaveLength(0)
    expect(d.unsupportedPictures).toBe(2)
  })

  it('shows the shape picture and skips its non-shape duplicate', () => {
    const png = '89504e470d0a1a0a00'
    const d = parseRtf(`{\\rtf1 {\\*\\shppict{\\pict\\pngblip ${png}}}{\\nonshppict{\\pict\\pngblip ${png}}}\\par}`)
    expect(paragraphs(d)[0]!.runs.filter((r) => r.type === 'image')).toHaveLength(1)
  })

  it('keeps only http, https and mailto hyperlinks', () => {
    const link = (url: string) =>
      parseRtf(`{\\rtf1 {\\field{\\*\\fldinst{HYPERLINK "${url}"}}{\\fldrslt{\\ul link text}}} after}`)
    const ok = textRuns(paragraphs(link('https://example.com/a?b=1'))[0]!)
    expect(ok.find((r) => r.text === 'link text')!.href).toBe('https://example.com/a?b=1')
    expect(ok.find((r) => r.text.includes('after'))!.href).toBeUndefined()
    expect(textRuns(paragraphs(link('mailto:a@b.co'))[0]!)[0]!.href).toBe('mailto:a@b.co')
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'ftp://x', ' jav\\tascript:1', '//evil.com']) {
      const runs = textRuns(paragraphs(link(bad))[0]!)
      expect(runs.find((r) => r.text === 'link text')!.href, bad).toBeUndefined()
    }
    // Bookmark jumps and other field types are shown as plain text.
    const internal = parseRtf('{\\rtf1 {\\field{\\*\\fldinst{HYPERLINK \\\\l "mark"}}{\\fldrslt jump}}}')
    expect(textRuns(paragraphs(internal)[0]!)[0]!.href).toBeUndefined()
    const page = parseRtf('{\\rtf1 Page {\\field{\\*\\fldinst PAGE}{\\fldrslt 7}}}')
    expect(all(page)).toBe('Page 7')
  })

  it('skips unknown starred destinations, metadata and header/footer groups', () => {
    const d = parseRtf(
      '{\\rtf1{\\info{\\title Secret title}{\\author A}}{\\stylesheet{\\s1 Normal;}}{\\*\\generator Word}{\\*\\unknown stuff \\par more}{\\header head}{\\footer foot}{\\*\\listtable x}Body{\\footnote foot}\\par}',
    )
    expect(all(d)).toBe('Body')
  })
})

describe('rtf parser: robustness', () => {
  it('returns an empty document for empty input and for non-RTF text', () => {
    expect(parseRtf('').blocks).toEqual([])
    const d = parseRtf('just some text')
    expect(d.hasHeader).toBe(false)
    expect(all(d)).toBe('just some text')
  })

  it('tolerates truncation at every position of a realistic document', () => {
    const full =
      "{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0\\fswiss Arial;}}{\\colortbl;\\red255\\green0\\blue0;}\\pard\\b Hi\\b0 \\'e9\\u8364? {\\field{\\*\\fldinst{HYPERLINK \"http://x.y\"}}{\\fldrslt z}}\\par\\trowd\\cellx1000\\intbl c\\cell\\row {\\pict\\pngblip 89504e470d0a1a0a}}"
    for (let cut = 0; cut <= full.length; cut++) {
      expect(() => parseRtf(full.slice(0, cut))).not.toThrow()
    }
  })

  it('survives unbalanced braces and stray control bytes', () => {
    expect(() => parseRtf('}}}}{{{{\\\\\\\'\\u\\*\\bin99999999999 x')).not.toThrow()
    expect(all(parseRtf('}}a{{b'))).toBe('ab')
    expect(() => parseRtf("\\'")).not.toThrow()
    expect(() => parseRtf('\\')).not.toThrow()
    expect(() => parseRtf('{\\rtf1 \\u')).not.toThrow()
    expect(() => parseRtf('{\\rtf1 \\bin')).not.toThrow()
    expect(() => parseRtf('{\\rtf1 \\ansicpg99999999 \\\'e9}')).not.toThrow()
  })

  it('does not throw on random bytes', () => {
    let seed = 12345
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const alphabet = '{}\\\'*;abfiuptrowdcell 0123456789-\r\n~_'
    for (let i = 0; i < 300; i++) {
      const len = Math.floor(rnd() * 400)
      let s = '{\\rtf1'
      for (let j = 0; j < len; j++) s += alphabet[Math.floor(rnd() * alphabet.length)]
      expect(() => parseRtf(s)).not.toThrow()
    }
    const bytes = new Uint8Array(4096).map((_, i) => (i * 131 + 7) & 0xff)
    expect(() => parseRtf(bytes)).not.toThrow()
  })

  it('handles very deep nesting without recursion (and in linear time)', () => {
    const depth = 300_000
    const t = Date.now()
    const d = parseRtf('{\\rtf1 start ' + '{\\b '.repeat(depth) + 'deep' + '}'.repeat(depth) + ' end}')
    expect(Date.now() - t).toBeLessThan(5000)
    expect(all(d)).toContain('start')
    expect(all(d)).toContain(' end')
    const unclosed = parseRtf('{'.repeat(depth) + 'x')
    expect(unclosed.blocks.length).toBeGreaterThanOrEqual(0)
  })

  it('stops at the configured limits and reports truncation', () => {
    const many = '{\\rtf1 ' + 'line\\par '.repeat(1000) + '}'
    const d = parseRtf(many, { maxBlocks: 10 })
    expect(d.truncated).toBe(true)
    expect(d.blocks.length).toBeLessThanOrEqual(10)
    const big = parseRtf('{\\rtf1 ' + 'x'.repeat(5000) + '}', { maxChars: 100 })
    expect(big.truncated).toBe(true)
  })

  it('caps picture size so a huge \\bin cannot exhaust memory', () => {
    const d = parseRtf('{\\rtf1 {\\pict\\pngblip\\bin2147483647 abc}}')
    expect(d.blocks.every((b) => b.kind !== 'p' || b.runs.every((r) => r.type !== 'image'))).toBe(true)
  })
})
