import { markCodeParagraphs, splitIntoTopics } from '@/lib/word-in-browser'

describe('Word: API calls as code', () => {
  it('turns paths, URLs, method lines and JSON into code', () => {
    const html = [
      '<p>Methode: GET</p>',
      '<p>/UserDisable/{orderer}/{orderedFor}</p>',
      '<p><a href="https://host/svc/UserDisable/a/b">https://host/svc/UserDisable/a/b</a></p>',
      '<p>GET /UserEnable/{orderer}</p>',
      '<p>{"a": 1}</p>',
      '<p>Siehe https://example.com für Details.</p>',
    ].join('')
    const out = markCodeParagraphs(html)
    expect(out).toContain('<p>Methode: GET</p>')
    expect(out).toContain('<pre>/UserDisable/{orderer}/{orderedFor}</pre>')
    expect(out).toContain('<pre>https://host/svc/UserDisable/a/b</pre>')
    expect(out).toContain('<pre class="language-http">GET /UserEnable/{orderer}</pre>')
    expect(out).toContain('<pre class="language-json">{\n  "a": 1\n}</pre>')
    expect(out).toContain('<p>Siehe https://example.com für Details.</p>')
  })
})

describe('Word: chapters become topics', () => {
  const html =
    '<p class="doc-title">API</p><p>Intro</p>' +
    '<h1>Benutzer</h1><p>Allgemein</p>' +
    '<h2><a id="_Toc1"></a>Deaktivierung</h2><p>Text</p><h3>Parameter</h3><p>x</p>' +
    '<h1>Produkte</h1><h2>Buchung</h2><p>siehe <a href="#_Toc1">Deaktivierung</a></p>' +
    '<table><tr><td><h1>in Tabelle</h1></td></tr></table>'

  const topics = splitIntoTopics(html, 'Datei')

  it('splits at the two highest heading levels', () => {
    expect(topics.map((t) => [t.title, t.depth, t.empty])).toEqual([
      ['API', 1, false],
      ['Benutzer', 1, false],
      ['Deaktivierung', 2, false],
      ['Produkte', 1, true],
      ['Buchung', 2, false],
    ])
  })

  it('shifts headings so that each topic starts with h1', () => {
    const t = topics.find((x) => x.title === 'Deaktivierung')!
    expect(t.html).toMatch(/^<h1>/)
    expect(t.html).toContain('<h2>Parameter</h2>')
  })

  it('points bookmark links to the topic that holds them', () => {
    const t = topics.find((x) => x.title === 'Buchung')!
    expect(t.html).toContain('href="deaktivierung.htm#_Toc1"')
    expect(t.html).toContain('in Tabelle')
  })
})
