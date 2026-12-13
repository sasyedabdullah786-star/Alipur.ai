import { extractText, getDocumentProxy, getMeta } from 'unpdf'
import { safeFetch } from '../../lib/safeFetch.js'
import { normalizeTextBlock } from './htmlExtractor.js'

function parsePdfDate(raw) {
  if (typeof raw !== 'string') return null
  const m = raw.match(/^D:(\d{4})(\d{2})?(\d{2})?/)
  if (!m) return raw.slice(0, 64)
  return `${m[1]}-${m[2] || '01'}-${m[3] || '01'}`
}

function titleFromUrl(url) {
  try {
    const pathname = new URL(url).pathname
    const last = decodeURIComponent(pathname.split('/').filter(Boolean).pop() || '')
    return last.replace(/\.pdf$/i, '').replace(/[-_]+/g, ' ').trim()
  } catch {
    return ''
  }
}

/**
 * Extract page-by-page normalized text and metadata from a PDF buffer.
 * Preserves 1-based page numbers so downstream chunking and citations cite exact PDF pages.
 */
export async function extractPdfBuffer(buffer, sourceUrl = null) {
  const bytes = buffer instanceof Uint8Array ? new Uint8Array(buffer) : new Uint8Array(Buffer.from(buffer))
  const pdf = await getDocumentProxy(bytes)
  const [{ totalPages, text: rawPages }, meta] = await Promise.all([
    extractText(pdf, { mergePages: false }),
    getMeta(pdf).catch(() => ({ info: {}, metadata: null })),
  ])

  const pages = (Array.isArray(rawPages) ? rawPages : [])
    .map((pageText, index) => ({
      page: index + 1,
      text: normalizeTextBlock(pageText),
    }))
    .filter((p) => p.text.length > 0)

  const info = meta?.info || {}
  const firstLine = pages[0]?.text.split('\n').find((line) => line.trim().length >= 4)?.trim() || ''
  const metaTitle = typeof info.Title === 'string' ? normalizeTextBlock(info.Title) : ''
  const title = (metaTitle && !/^(untitled|microsoft word|document\d*)$/i.test(metaTitle)
    ? metaTitle
    : firstLine || titleFromUrl(sourceUrl) || 'PDF document').slice(0, 500)

  return {
    kind: 'pdf',
    title,
    canonical_url: sourceUrl,
    source_url: sourceUrl,
    author: typeof info.Author === 'string' && info.Author.trim() ? info.Author.trim().slice(0, 300) : null,
    published_at: parsePdfDate(info.CreationDate || info.ModDate),
    page_count: totalPages || pages.length,
    pages,
    content: pages.map((p) => p.text).join('\n\n'),
    metadata: {
      subject: typeof info.Subject === 'string' && info.Subject.trim() ? info.Subject.trim() : null,
      keywords: typeof info.Keywords === 'string' && info.Keywords.trim() ? info.Keywords.trim() : null,
      creator: typeof info.Creator === 'string' && info.Creator.trim() ? info.Creator.trim() : null,
      producer: typeof info.Producer === 'string' && info.Producer.trim() ? info.Producer.trim() : null,
    },
  }
}

export async function fetchAndExtractPdf(url, fetchOptions = {}) {
  const res = await safeFetch(url, {
    ...fetchOptions,
    allowedTypes: ['application/pdf'],
    maxBytes: fetchOptions.maxBytes ?? 15 * 1024 * 1024,
    accept: 'application/pdf,*/*;q=0.1',
  })
  return extractPdfBuffer(res.buffer, res.url)
}
