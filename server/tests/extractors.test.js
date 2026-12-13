import test from 'node:test'
import assert from 'node:assert/strict'
import { extractHtmlDocument } from '../services/extractors/htmlExtractor.js'
import { discoverFeedEntries, discoverSitemapUrls, parseFeedXml, parseSitemapXml } from '../services/extractors/feedDiscovery.js'
import { extractPdfBuffer } from '../services/extractors/pdfExtractor.js'
import { chunkStructuredDocument, toFirestoreCompatibleChunk } from '../services/chunker.js'
import { clearSafeFetchCaches } from '../lib/safeFetch.js'

/** Build a valid minimal multi-page PDF buffer with exact text per page for real unpdf parsing. */
function buildTestPdfBuffer({ title = 'Alipur Records', author = 'Community Archive', pages = [] }) {
  const objects = []
  const addObj = (body) => {
    objects.push(body)
    return objects.length
  }

  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const pageIds = []
  const pagesPlaceholderIdx = objects.length
  objects.push('') // Pages catalog filled after creating pages

  for (const text of pages) {
    const safeText = String(text).replace(/[()\\]/g, (m) => `\\${m}`)
    const stream = `BT /F1 12 Tf 72 720 Td (${safeText}) Tj ET`
    const contentId = addObj(`<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`)
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesPlaceholderIdx + 1} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    )
    pageIds.push(pageId)
  }

  objects[pagesPlaceholderIdx] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholderIdx + 1} 0 R >>`)
  const infoId = addObj(`<< /Title (${title}) /Author (${author}) /CreationDate (D:20250115100000Z) >>`)

  let pdf = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((body, idx) => {
    offsets.push(Buffer.byteLength(pdf, 'utf8'))
    pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`
  })
  const xrefStart = Buffer.byteLength(pdf, 'utf8')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  return Buffer.from(pdf, 'utf8')
}

test('HTML extraction captures title, canonical URL, author, organization, date, language, headings, and sections', () => {
  const html = `<!doctype html>
  <html lang="en-IN">
    <head>
      <title>Alipur History Overview</title>
      <link rel="canonical" href="https://alipur.example/history" />
      <meta name="author" content="Dr. Ali Raza" />
      <meta property="og:site_name" content="Alipur Archive" />
      <meta property="article:published_time" content="2025-02-10T09:00:00Z" />
      <meta name="description" content="History of Alipur village in Karnataka." />
      <meta name="keywords" content="Alipur, Karnataka, History" />
    </head>
    <body>
      <nav><a href="/home">Ignore Navigation Link</a></nav>
      <main>
        <article>
          <h1>Alipur History Overview</h1>
          <p>Alipur is located in Chikkaballapur district of Karnataka along State Highway 94.</p>
          <h2>Early Settlement</h2>
          <p>Local accounts describe early families settling in the village and establishing community institutions.</p>
          <h2>Community Education</h2>
          <p>Schools and libraries serve residents across Kannada and Urdu traditions.</p>
        </article>
      </main>
      <footer>Copyright 2025</footer>
    </body>
  </html>`

  const doc = extractHtmlDocument(html, 'https://alipur.example/history?utm_source=test')
  assert.equal(doc.title, 'Alipur History Overview')
  assert.equal(doc.canonical_url, 'https://alipur.example/history')
  assert.equal(doc.author, 'Dr. Ali Raza')
  assert.equal(doc.organization, 'Alipur Archive')
  assert.equal(doc.published_at, '2025-02-10T09:00:00Z')
  assert.equal(doc.language, 'en')
  assert.ok(doc.headings.some((h) => h.text === 'Early Settlement' && h.level === 2))
  assert.ok(doc.sections.some((s) => s.heading === 'Early Settlement'))
  assert.match(doc.content, /Chikkaballapur district/)
  assert.doesNotMatch(doc.content, /Ignore Navigation Link/)
  assert.equal(doc.metadata.description, 'History of Alipur village in Karnataka.')
  assert.deepEqual(doc.metadata.keywords, ['Alipur', 'Karnataka', 'History'])
})

test('Sitemap and sitemap index discovery extracts and deduplicates canonical URLs', async () => {
  const indexXml = `<?xml version="1.0" encoding="UTF-8"?>
  <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <sitemap><loc>https://alipur.example/sitemap-posts.xml</loc></sitemap>
    <sitemap><loc>https://alipur.example/sitemap-posts.xml</loc></sitemap>
  </sitemapindex>`

  const postsXml = `<?xml version="1.0" encoding="UTF-8"?>
  <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
    <url><loc>https://alipur.example/page-1?utm_source=abc#section</loc><lastmod>2025-01-01</lastmod></url>
    <url><loc>https://alipur.example/page-1</loc><lastmod>2025-01-01</lastmod></url>
    <url><loc>https://alipur.example/page-2</loc></url>
  </urlset>`

  const parsedIndex = parseSitemapXml(indexXml, 'https://alipur.example/sitemap.xml')
  assert.equal(parsedIndex.kind, 'sitemapindex')
  assert.equal(parsedIndex.sitemaps.length, 1)

  clearSafeFetchCaches()
  const discovered = await discoverSitemapUrls('https://alipur.example/sitemap.xml', {
    fetchOptions: {
      respectRobots: false,
      minDelayMs: 0,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async (url) => ({
        status: 200,
        headers: { 'content-type': 'application/xml' },
        buffer: Buffer.from(url.endsWith('sitemap.xml') ? indexXml : postsXml),
      }),
    },
  })
  assert.equal(discovered.sitemaps_processed, 2)
  assert.deepEqual(discovered.urls.map((u) => u.url), ['https://alipur.example/page-1', 'https://alipur.example/page-2'])
})

test('RSS 2.0 and Atom feed discovery parses and deduplicates entries', async () => {
  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0"><channel>
    <title>Alipur Community Updates</title>
    <item>
      <title>Community Notice</title>
      <link>https://alipur.example/news/1?utm_medium=rss</link>
      <description>&lt;p&gt;Important local update.&lt;/p&gt;</description>
      <pubDate>Mon, 10 Feb 2025 10:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Community Notice Duplicate</title>
      <link>https://alipur.example/news/1</link>
      <description>Duplicate entry should be skipped.</description>
    </item>
  </channel></rss>`

  const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <title>Research Feed</title>
    <entry>
      <title>Seminary Paper</title>
      <link rel="alternate" href="https://alipur.example/research/a" />
      <published>2025-02-11T00:00:00Z</published>
      <author><name>Research Desk</name></author>
      <summary>Summary of publication.</summary>
    </entry>
  </feed>`

  const rssParsed = parseFeedXml(rssXml, 'https://alipur.example/rss.xml')
  assert.equal(rssParsed.kind, 'rss')
  assert.equal(rssParsed.entries.length, 1)
  assert.equal(rssParsed.entries[0].url, 'https://alipur.example/news/1')
  assert.equal(rssParsed.entries[0].content, 'Important local update.')

  clearSafeFetchCaches()
  const atomRes = await discoverFeedEntries('https://alipur.example/atom.xml', {
    fetchOptions: {
      respectRobots: false,
      minDelayMs: 0,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async () => ({ status: 200, headers: { 'content-type': 'application/atom+xml' }, buffer: Buffer.from(atomXml) }),
    },
  })
  assert.equal(atomRes.kind, 'atom')
  assert.equal(atomRes.entries[0].author, 'Research Desk')
})

test('PDF extraction preserves metadata, page numbers, and structure-aware chunking starts pending', async () => {
  const pdfBuffer = buildTestPdfBuffer({
    title: 'Alipur Annual Report',
    author: 'Trust Office',
    pages: [
      'Page one summarizes village education initiatives in Alipur.',
      'Page two lists scholarship dates and local library hours.',
    ],
  })

  const extracted = await extractPdfBuffer(pdfBuffer, 'https://alipur.example/report.pdf')
  assert.equal(extracted.title, 'Alipur Annual Report')
  assert.equal(extracted.author, 'Trust Office')
  assert.equal(extracted.published_at, '2025-01-15')
  assert.equal(extracted.page_count, 2)
  assert.equal(extracted.pages.length, 2)
  assert.equal(extracted.pages[0].page, 1)
  assert.match(extracted.pages[0].text, /Page one summarizes/)
  assert.equal(extracted.pages[1].page, 2)
  assert.match(extracted.pages[1].text, /Page two lists/)

  const chunks = chunkStructuredDocument(extracted, { category: 'alipur', language: 'en' })
  assert.equal(chunks.length, 2)
  assert.equal(chunks[0].page_number, 1)
  assert.equal(chunks[1].page_number, 2)
  assert.match(chunks[0].content, /\[Page 1\]/)
  assert.match(chunks[1].content, /\[Page 2\]/)
  assert.equal(chunks[0].review_status, 'pending')
  assert.equal(chunks[0].rights_status, 'unverified')
  assert.equal(chunks[0].document_id.length, 64)
  assert.equal(chunks[0].source_url, 'https://alipur.example/report.pdf')

  const fsDoc = toFirestoreCompatibleChunk(chunks[0])
  assert.equal(fsDoc.review_status, 'pending')
  assert.equal(fsDoc.document_id, chunks[0].document_id)
  assert.equal(fsDoc.page_number, 1)
})
