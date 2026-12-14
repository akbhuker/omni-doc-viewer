import { describe, it, expect } from 'vitest'
import {
  classifyLink,
  cleanCssText,
  cleanDeclarations,
  describeCounts,
  emptyCounts,
  guardImageSources,
  sanitizeOfficeDom,
  totalCount,
} from '../../src/core/office-sanitize'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

function clean(html: string, opts = {}) {
  // Never attached to the document, so happy-dom doesn't start loading frames or stylesheets.
  const root = document.createElement('div')
  root.innerHTML = html
  const counts = sanitizeOfficeDom(root, opts)
  return { root, counts }
}

describe('cleanDeclarations', () => {
  it('keeps ordinary formatting untouched', () => {
    const css = 'font-family:"Times New Roman",serif;color:#112233;font-size:12pt;margin:0 auto;background:rgba(0,0,0,.5);transform:rotate(3deg) scale(1.2)'
    expect(cleanDeclarations(css)).toEqual({ css, removed: 0 })
  })

  it.each([
    ['remote url', 'background:url(https://evil.test/x.png)'],
    ['quoted remote url', 'background-image:url("https://evil.test/x.png")'],
    ['relative url', 'background:url(null)'],
    ['protocol relative', 'background:url(//evil.test/x)'],
    ['data html', 'background:url(data:text/html,<b>x</b>)'],
    ['escaped url', 'background:\\75rl(https://evil.test/x)'],
    ['comment split', 'background:ur/**/l(https://evil.test/x)'],
    ['uppercase', 'BACKGROUND:URL(HTTPS://EVIL.TEST/X)'],
    ['image-set', 'background:image-set("https://evil.test/x.png" 1x)'],
    ['-webkit-image-set', 'background:-webkit-image-set(url(https://evil.test/x.png) 1x)'],
    ['expression', 'width:expression(alert(1))'],
    ['javascript', 'background:url(javascript:alert(1))'],
    ['behavior', 'behavior:url(x.htc)'],
    ['binding', '-moz-binding:url(x.xml#a)'],
    ['import', 'content:"x";@import url(x.css)'],
  ])('drops %s', (_name, css) => {
    const r = cleanDeclarations(css)
    expect(r.removed).toBeGreaterThan(0)
    expect(r.css).not.toMatch(/evil|javascript|expression|behavior|binding|image-set|null|@import/i)
  })

  it('allows inline images, blob: urls and #fragment references', () => {
    expect(cleanDeclarations(`background:url(${PNG})`).removed).toBe(0)
    expect(cleanDeclarations('background:url("blob:http://localhost/abc")').removed).toBe(0)
    expect(cleanDeclarations('filter:url(#blur)').removed).toBe(0)
    expect(cleanDeclarations('background:url(data:image/svg+xml;base64,AAAA)').removed).toBe(0)
  })

  it('removes only the bad declaration, keeping its neighbours', () => {
    const r = cleanDeclarations('color:red;background:url(https://evil.test/a);font-size:10pt')
    expect(r).toEqual({ css: 'color:red;font-size:10pt', removed: 1 })
  })

  it('does not treat a ; inside a string or url() as a separator', () => {
    expect(cleanDeclarations('content:"a;b";color:red').css).toBe('content:"a;b";color:red')
    const r = cleanDeclarations('background:url("https://evil.test/a;b.png");color:red')
    expect(r.css).toBe('color:red')
  })
})

describe('cleanCssText', () => {
  const scope = 'odv-docx-content'

  it('returns the original text when there is nothing to remove', () => {
    const css = `.${scope} p { margin: 0pt; }\n.${scope} span { white-space: pre-wrap; }\n@font-face { font-family: F; src: url(data:application/font;base64,AAAA); }`
    expect(cleanCssText(css, { scopeClass: scope })).toEqual({ css, removed: 0 })
  })

  it('drops @import and remote @font-face sources', () => {
    const r = cleanCssText(`@import url(https://evil.test/x.css);\n@font-face{font-family:A;src:url(https://evil.test/f.woff)}\n.${scope} p{color:red}`, { scopeClass: scope })
    expect(r.css).toBe(`.${scope} p{color:red}`)
    expect(r.removed).toBeGreaterThanOrEqual(2)
  })

  it('keeps data: and blob: fonts', () => {
    const css = '@font-face{font-family:A;src:url(data:application/vnd.ms-fontobject;base64,AAAA)}@font-face{font-family:B;src:url(blob:http://x/1)}'
    expect(cleanCssText(css).removed).toBe(0)
  })

  it('stops a crafted value from closing its rule and adding page-wide rules', () => {
    const style = `p.${scope}_evil span {\n  font-family: Evil;}body{background:url(https://evil.test/css.png)}x{;\n  color: #00ff00;\n}`
    const r = cleanCssText(style, { scopeClass: scope })
    expect(r.removed).toBeGreaterThan(0)
    expect(r.css).not.toContain('evil.test')
    expect(r.css).not.toMatch(/body\s*\{/)
    expect(r.css).toContain(`p.${scope}_evil span{`)
  })

  it('does not let a quoted brace hide a breakout (newline ends a string)', () => {
    const style = `.${scope} p{content:"a\n}body{background:url(https://evil.test/x)}\n}`
    const r = cleanCssText(style, { scopeClass: scope })
    expect(r.css).not.toContain('evil.test')
  })

  it('does not let an unquoted url() hide a breakout', () => {
    const style = `.${scope} p{background:url(x}body{background:url(https://evil.test/z)}`
    const r = cleanCssText(style, { scopeClass: scope })
    expect(r.css).not.toContain('evil.test')
  })

  it('drops rules whose selectors escape the document scope', () => {
    const r = cleanCssText(`body{display:none}\n*{x:y}\n.${scope} a, body > a{color:red}\n.${scope} p{margin:0}`, { scopeClass: scope })
    expect(r.css).toBe(`.${scope} p{margin:0}`)
    expect(r.removed).toBe(3)
  })

  it('recurses into @media and drops unknown at-rules', () => {
    const r = cleanCssText(`@media print{.${scope} p{color:red;background:url(https://evil.test/p)}}\n@namespace x url(https://evil.test/ns);@unknown x{a:b}`, { scopeClass: scope })
    expect(r.css).toBe(`@media print{.${scope} p{color:red}}`)
  })

  it('handles unterminated input without hanging', () => {
    for (const css of ['.a{', '.a{color:"x', '@media{', 'x{url(', '/* open', '.a{background:url(', '}}}}', '{{{{']) {
      expect(() => cleanCssText(css)).not.toThrow()
    }
  })

  it('refuses text that could close the style element', () => {
    const r = cleanCssText(`.${scope} p{color:red}\n.${scope} </style><script>x</script>{a:b}`, { scopeClass: scope })
    expect(r.css).not.toContain('<')
  })
})

describe('cleanCssText: selector scope', () => {
  const scope = 'odv-docx-content'
  const kept = (sel: string) => cleanCssText(`${sel}{color:red}`, { scopeClass: scope }).removed === 0

  // Every selector docx-preview 0.4 emits for the samples, headings, a styled document, lists, tables,
  // tab stops and comments (collected from real output).
  it.each([
    '.odv-docx-content-wrapper',
    '.odv-docx-content-wrapper > section.odv-docx-content',
    '.odv-docx-content',
    'section.odv-docx-content',
    'section.odv-docx-content > article',
    'section.odv-docx-content > footer',
    '.odv-docx-content table',
    '.odv-docx-content table td, .odv-docx-content table th',
    '.odv-docx-content p',
    '.odv-docx-content span',
    '.odv-docx-content a',
    '.odv-docx-content svg',
    '.odv-docx-content-comment-ref',
    '.odv-docx-content-comment-popover',
    '.odv-docx-content-comment-ref:hover ~ .odv-docx-content-comment-popover',
    '.odv-docx-content-comment-author, .odv-docx-content-comment-date',
    'p.odv-docx-content_fancy span',
    'span.odv-docx-content_strong',
    'table.odv-docx-content_tablegrid td',
    'table.odv-docx-content_tablegrid tr.first-row td span',
    'p.odv-docx-content-num-1-0::before',
    'p.odv-docx-content-num-1-1',
    '.odv-docx-content p:hover',
    '.odv-docx-content td:nth-child(2n+1)',
  ])('keeps %s', (sel) => {
    expect(kept(sel)).toBe(true)
  })

  it.each([
    ':not(.odv-docx-content) body',
    ':not(.odv-docx-content)',
    '[class*="odv-docx-content"] ~ *',
    '[class^=odv-docx-content] + body',
    '.x:has(.odv-docx-content)',
    '.odv-docx-contentX body',
    '.odv-docx-contentX',
    'body .odv-docx-content',
    'body > .odv-docx-content p',
    '.odv-docx-content, body',
    '> .odv-docx-content p',
    '~ .odv-docx-content p',
    '+ .odv-docx-content',
    '.a:is(.odv-docx-content)',
    'body:where(.odv-docx-content)',
    'body:matches(.odv-docx-content)',
    ':is(body, .odv-docx-content) p',
    ':root .odv-docx-content',
    ':host .odv-docx-content',
    '.odv-docx-content:not(.x) p',
    '.odv-docx-content p:nth-child(2 of body)',
    '.odv\\2d docx-content body',
    '.odv-docx-content p, \\62 ody',
    '.odv-docx-content/**/body',
    '& .odv-docx-content',
    '*',
    'html',
    '#app .odv-docx-content',
    'img[src*="odv-docx-content"]',
    '[data-x=".odv-docx-content"] p',
  ])('drops %s', (sel) => {
    const r = cleanCssText(`${sel}{color:red}\n.${scope} p{margin:0}`, { scopeClass: scope })
    expect(r.removed).toBeGreaterThan(0)
    expect(r.css).toBe(`.${scope} p{margin:0}`)
  })

  it('applies the same rule inside @media', () => {
    const r = cleanCssText(`@media print{:not(.${scope}) body{display:none}.${scope} p{color:red}}`, { scopeClass: scope })
    expect(r.css).toBe(`@media print{.${scope} p{color:red}}`)
  })
})

describe('cleanCssText: the overlay of the viewer and cascade layers', () => {
  const scope = 'odv-docx-content'
  it.each([
    `.${scope} [data-odv-watermark]`,
    `.${scope} .odv-watermark`,
    `.${scope} section>.odv-watermark-print`,
    `.${scope} [DATA-ODV-WATERMARK]`,
  ])('drops a rule that names the watermark: %s', (sel) => {
    const r = cleanCssText(`${sel}{display:none!important}\n.${scope} p{margin:0}`, { scopeClass: scope })
    expect(r.css).toBe(`.${scope} p{margin:0}`)
    expect(r.removed).toBeGreaterThan(0)
  })

  it('drops it without a scope too (decks), also inside @media', () => {
    expect(cleanCssText(`@media print{.odv-watermark{opacity:0}p{margin:0}}`).css).toBe('@media print{p{margin:0}}')
  })

  it('drops @layer blocks: a document cannot open cascade layers of its own', () => {
    const r = cleanCssText(`@layer a{.${scope} p{display:none!important}}\n@layer b,c;\n.${scope} p{margin:0}`, { scopeClass: scope })
    expect(r.css).toBe(`.${scope} p{margin:0}`)
  })
})

describe('classifyLink', () => {
  it.each([
    ['https://example.com', 'external'],
    ['HTTP://example.com', 'external'],
    ['mailto:a@b.c', 'external'],
    ['#bm1', 'internal'],
    ['javascript:alert(1)', 'unsafe'],
    ['  JaVa\tScRiPt:alert(1)', 'unsafe'],
    ['java\nscript:alert(1)', 'unsafe'],
    ['\u0001javascript:alert(1)', 'unsafe'],
    ['vbscript:x', 'unsafe'],
    ['data:text/html,<b>', 'unsafe'],
    ['file:///etc/passwd', 'unsafe'],
    ['ftp://x', 'unsafe'],
    ['tel:123', 'unsafe'],
    ['ppaction://program', 'unsafe'],
    ['//evil.test/x', 'unsafe'],
    ['relative/path.html', 'unsafe'],
    ['', 'empty'],
    ['   ', 'empty'],
  ])('%s -> %s', (href, kind) => {
    expect(classifyLink(href)).toBe(kind)
  })
})

describe('sanitizeOfficeDom', () => {
  it('removes executable and embedding elements', () => {
    const { root, counts } = clean(
      `<p>keep</p><script>x</script><iframe src="https://evil.test"></iframe><object data="x"></object><embed src="x"><form action="x"><input name="q"><button>go</button></form><base href="https://evil.test/"><meta http-equiv="refresh" content="0;url=https://evil.test"><link rel="stylesheet" href="https://evil.test/a.css"><svg><use href="https://evil.test/a.svg#x"/><set attributeName="href" to="javascript:alert(1)"/><script>x</script></svg>`,
    )
    expect(root.innerHTML).toBe('<p>keep</p><svg></svg>')
    expect(counts.elements).toBeGreaterThanOrEqual(10)
  })

  it('removes every event-handler attribute and keeps the rest', () => {
    const { root, counts } = clean(`<p id="a" class="c" onclick="x()" onmouseover="y()" ONERROR="z()">t</p><svg onload="x()"><rect onfocus="y()" width="1"/></svg>`)
    expect(root.querySelector('p')!.getAttributeNames().sort()).toEqual(['class', 'id'])
    expect(root.innerHTML).not.toMatch(/\son[a-z]+=/i)
    expect(root.querySelector('rect')!.getAttribute('width')).toBe('1')
    expect(counts.attributes).toBe(5)
  })

  it('unlinks unsafe targets and hardens the kept ones', () => {
    const { root, counts } = clean(
      [
        '<a id="js" href="javascript:alert(1)">js</a>',
        '<a id="vb" href="vbscript:x">vb</a>',
        '<a id="data" href="data:text/html,x">data</a>',
        '<a id="file" href="file:///etc/passwd">file</a>',
        '<a id="obf" href=" \tjava&#10;script:alert(1)">obf</a>',
        '<a id="rel" href="notes.html">rel</a>',
        '<a id="web" href="https://example.com/x" target="_self" rel="opener">web</a>',
        '<a id="mail" href="mailto:a@b.c">mail</a>',
        '<a id="anchor" href="#bm1" target="_blank">anchor</a>',
        '<a id="empty" href="">empty</a>',
        '<svg><a id="svgjs" xlink:href="javascript:alert(1)"><text>t</text></a></svg>',
      ].join(''),
    )
    const get = (id: string) => root.querySelector(`#${id}`)!
    for (const id of ['js', 'vb', 'data', 'file', 'obf', 'rel', 'empty']) expect(get(id).hasAttribute('href')).toBe(false)
    expect(get('svgjs').getAttributeNames().join()).not.toMatch(/href/)
    expect(get('web').getAttribute('href')).toBe('https://example.com/x')
    expect(get('web').getAttribute('target')).toBe('_blank')
    expect(get('web').getAttribute('rel')).toBe('noopener noreferrer')
    expect(get('mail').getAttribute('href')).toBe('mailto:a@b.c')
    expect(get('mail').getAttribute('target')).toBe('_blank')
    expect(get('anchor').getAttribute('href')).toBe('#bm1')
    expect(get('anchor').hasAttribute('target')).toBe(false)
    // js, vb, data, file, obf, rel, svgjs are counted; the empty href (an engine default) is not
    expect(counts.links).toBe(7)
  })

  it('keeps only inline or blob images', () => {
    const { root, counts } = clean(
      `<img id="ok" src="${PNG}"><img id="blob" src="blob:http://localhost/1"><img id="remote" src="https://evil.test/a.png"><img id="rel" src="/track.gif"><img id="html" src="data:text/html,x"><img id="null" src="null"><img id="set" src="${PNG}" srcset="https://evil.test/a.png 2x"><svg><image id="svgremote" href="https://evil.test/i.png"/><image id="svgok" href="${PNG}"/></svg>`,
    )
    const has = (id: string) => root.querySelector(`#${id}`)!.hasAttribute('src') || root.querySelector(`#${id}`)!.hasAttribute('href')
    expect(has('ok')).toBe(true)
    expect(has('blob')).toBe(true)
    expect(has('svgok')).toBe(true)
    for (const id of ['remote', 'rel', 'html', 'null', 'svgremote']) expect(has(id)).toBe(false)
    expect(root.querySelector('#set')!.hasAttribute('srcset')).toBe(false)
    expect(root.innerHTML).not.toContain('evil.test')
    expect(counts.resources).toBe(4) // remote, rel, html, svgremote ("null" is an engine placeholder, not counted)
  })

  it('removes media that is not backed by blob:/data:, keeps local media', () => {
    const { root } = clean(
      `<video id="v1" src="https://evil.test/v.mp4" poster="https://evil.test/p.png"></video><video id="v2" src="blob:http://localhost/2" poster="https://evil.test/p.png" controls></video><audio id="a1" src="//evil.test/a.mp3"></audio><audio id="a2" src="blob:http://localhost/3"></audio><video id="v3"><source src="https://evil.test/v.mp4"></video>`,
    )
    expect(root.querySelector('#v1')).toBeNull()
    expect(root.querySelector('#a1')).toBeNull()
    expect(root.querySelector('#v2')!.hasAttribute('poster')).toBe(false)
    expect(root.querySelector('#v2')!.getAttribute('src')).toBe('blob:http://localhost/2')
    expect(root.querySelector('#a2')).not.toBeNull()
    expect(root.querySelector('#v3 source')).toBeNull()
    expect(root.innerHTML).not.toContain('evil.test')
  })

  it('cleans style attributes, SVG paint attributes and <style> elements', () => {
    const { root, counts } = clean(
      `<div id="d" style="color:red;background:url(https://evil.test/a.png);width:10pt"></div><svg><rect id="r1" fill="url(https://evil.test/a.svg#g)" stroke="url(#grad)" width="1"/><rect id="r2" style="background:url(//evil.test/x)"/></svg><style>@import url(https://evil.test/x.css);p{color:red}</style>`,
      { scopeClass: undefined },
    )
    expect(root.querySelector('#d')!.getAttribute('style')).toBe('color:red;width:10pt')
    expect(root.querySelector('#r1')!.hasAttribute('fill')).toBe(false)
    expect(root.querySelector('#r1')!.getAttribute('stroke')).toBe('url(#grad)')
    expect(root.querySelector('#r2')!.hasAttribute('style')).toBe(false)
    expect(root.querySelector('style')!.textContent).toBe('p{color:red}')
    expect(root.innerHTML).not.toContain('evil.test')
    expect(counts.styles).toBe(4)
  })

  it('leaves a harmless tree exactly as it was', () => {
    const html = `<div class="odv"><style>.a p { margin: 0pt; }</style><section style="padding: 72pt; width: 612pt;"><p class="x"><span style="font-size: 12pt;">hi</span> <a href="https://example.com/" target="_blank" rel="noopener noreferrer">l</a> <a href="#t">t</a><span id="t"></span></p><img src="${PNG}" style="width: 5pt"><svg width="10"><rect fill="red" stroke="url(#g)"></rect></svg></section></div>`
    const { root, counts } = clean(html)
    expect(root.innerHTML).toBe(html)
    expect(totalCount(counts)).toBe(0)
  })

  it('is idempotent and works on a detached fragment', () => {
    const frag = document.createDocumentFragment()
    const host = new DOMParser()
      .parseFromString('<body><div><a href="javascript:1" onclick="x">a</a><script>1</script><img src="https://evil.test/a.png"></div></body>', 'text/html')
      .body.firstElementChild as HTMLElement
    frag.appendChild(host)
    const first = sanitizeOfficeDom(frag)
    expect(totalCount(first)).toBeGreaterThan(0)
    const second = sanitizeOfficeDom(frag)
    expect(totalCount(second)).toBe(0)
    expect(host.innerHTML).toBe('<a>a</a><img>')
  })

  it('describes the counts for the warning message', () => {
    expect(describeCounts({ ...emptyCounts(), elements: 1, links: 2, styles: 3 })).toBe('1 element, 2 unsafe links, 3 style rules')
  })
})

describe('guardImageSources', () => {
  it('never assigns an img source that is not blob: or an inline image', () => {
    const img = guardImageSources(document.createElement('img'))
    for (const bad of ['null', 'undefined', 'https://evil.test/a.png', '//evil.test/a.png', '/relative.png', 'data:text/html,x', 'javascript:alert(1)']) {
      img.src = bad
      expect(img.hasAttribute('src'), bad).toBe(false)
    }
    img.src = PNG
    expect(img.getAttribute('src')).toBe(PNG)
    expect(img.src).toBe(PNG)
    img.src = 'blob:http://localhost/1'
    expect(img.getAttribute('src')).toBe('blob:http://localhost/1')
  })

  it('does the same for the href of an SVG image, and leaves other attributes alone', () => {
    const image = guardImageSources(document.createElementNS('http://www.w3.org/2000/svg', 'image'))
    image.setAttribute('href', 'null')
    image.setAttribute('href', 'https://evil.test/a.png')
    expect(image.hasAttribute('href')).toBe(false)
    image.setAttribute('width', '10')
    expect(image.getAttribute('width')).toBe('10')
    image.setAttribute('href', PNG)
    expect(image.getAttribute('href')).toBe(PNG)
  })

  it('returns other nodes untouched', () => {
    const p = document.createElement('p')
    expect(guardImageSources(p)).toBe(p)
    const text = document.createTextNode('x')
    expect(guardImageSources(text)).toBe(text)
  })
})

describe('idPrefix (DOM clobbering)', () => {
  const P = 'odv-docx-7-'
  const ns = (html: string) => clean(html, { idPrefix: P })

  it('prefixes ids, drops name attributes and rewrites #anchor links', () => {
    const { root } = ns('<span id="location"></span><span id="foo"></span><a name="legacy" id="x">t</a><a id="l1" href="#foo">go</a><a id="l2" href="#my%20mark">go</a><a id="l3" href="https://example.com/#foo">web</a>')
    expect(Array.from(root.querySelectorAll('[id]')).map((e) => e.id)).toEqual([`${P}location`, `${P}foo`, `${P}x`, `${P}l1`, `${P}l2`, `${P}l3`])
    expect(root.querySelector('[name]')).toBeNull()
    expect(root.querySelector(`#${P}l1`)!.getAttribute('href')).toBe(`#${P}foo`)
    expect(root.querySelector(`#${P}l2`)!.getAttribute('href')).toBe(`#${P}my%20mark`)
    expect(root.querySelector(`#${P}l3`)!.getAttribute('href')).toBe('https://example.com/#foo') // external: untouched
  })

  it('rewrites url(#id) in style attributes, <style> text and SVG paint attributes', () => {
    const { root } = ns(
      '<svg><defs><linearGradient id="g"></linearGradient><clipPath id="c"></clipPath><marker id="m"></marker></defs><rect id="r" fill="url(#g)" stroke="url(&quot;#g&quot;)" clip-path="url(#c)" marker-end="url(#m)" style="filter:url(#g);color:red"></rect><use id="u" href="#g"></use></svg><style>.a{fill:url(#g)}</style>',
    )
    const r = root.querySelector(`#${P}r`)!
    expect(r.getAttribute('fill')).toBe(`url(#${P}g)`)
    expect(r.getAttribute('stroke')).toBe(`url("#${P}g")`)
    expect(r.getAttribute('clip-path')).toBe(`url(#${P}c)`)
    expect(r.getAttribute('marker-end')).toBe(`url(#${P}m)`)
    expect(r.getAttribute('style')).toBe(`filter:url(#${P}g);color:red`)
    expect(root.querySelector(`#${P}u`)!.getAttribute('href')).toBe(`#${P}g`)
    expect(root.querySelector('style')!.textContent).toBe(`.a{fill:url(#${P}g)}`)
  })

  it('rewrites aria and label references', () => {
    const { root } = ns('<p id="a" aria-labelledby="t1 t2" aria-describedby="d"></p><label for="in">x</label><table><tbody><tr><td headers="h1 h2"></td></tr></tbody></table>')
    const p = root.querySelector(`#${P}a`)!
    expect(p.getAttribute('aria-labelledby')).toBe(`${P}t1 ${P}t2`)
    expect(p.getAttribute('aria-describedby')).toBe(`${P}d`)
    expect(root.querySelector('label')!.getAttribute('for')).toBe(`${P}in`)
    expect(root.querySelector('td')!.getAttribute('headers')).toBe(`${P}h1 ${P}h2`)
  })

  it('is applied once per element', () => {
    const { root } = ns('<span id="a"></span><a id="b" href="#a" style="fill:url(#a)">x</a>')
    sanitizeOfficeDom(root, { idPrefix: P })
    sanitizeOfficeDom(root, { idPrefix: P })
    expect(root.querySelector(`#${P}a`)).not.toBeNull()
    expect(root.querySelector(`#${P}b`)!.getAttribute('href')).toBe(`#${P}a`)
    expect(root.querySelector(`#${P}b`)!.getAttribute('style')).toBe(`fill:url(#${P}a)`)
  })

  it('leaves ids alone without a prefix', () => {
    const { root } = clean('<span id="foo"></span><a href="#foo">x</a>')
    expect(root.querySelector('#foo')).not.toBeNull()
    expect(root.querySelector('a')!.getAttribute('href')).toBe('#foo')
  })
})

describe('popovers', () => {
  it('drops the attributes that make or open a popover (it would be drawn in the top layer, outside any containment)', () => {
    const { root } = clean(
      '<div id="p" popover="manual">x</div><a href="#" interestfor="p" popovertarget="p" popovertargetaction="show" command="show-popover" commandfor="p">y</a><span style="color:red">z</span>',
    )
    for (const el of Array.from(root.querySelectorAll('*'))) {
      expect(el.getAttributeNames().filter((n) => /^(popover|interestfor|command)/.test(n)), el.tagName).toEqual([])
    }
    expect(root.querySelector('span')?.getAttribute('style')).toContain('color')
  })
})
