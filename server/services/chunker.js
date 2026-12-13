import { createHash } from 'node:crypto'
import { normalizeTextBlock } from './extractors/htmlExtractor.js'

const sha = (value) => createHash('sha256').update(String(value)).digest('hex')

const DEFAULT_CHUNK_SIZE = 1400
const DEFAULT_OVERLAP = 180
const MAX_CHUNKS_PER_DOC = 350

function splitLongText(input, { maxChars = DEFAULT_CHUNK_SIZE, overlap = DEFAULT_OVERLAP } = {}) {
  const text = normalizeTextBlock(input).slice(0, 120_000)
  if (!text) return []
  const parts = []
  let start = 0
  while (start < text.length && parts.length < MAX_CHUNKS_PER_DOC) {
    let end = Math.min(text.length, start + maxChars)
    if (end < text.length) {
      const paragraphBreak = text.lastIndexOf('\n\n', end)
      const sentenceBreak = text.lastIndexOf('. ', end)
      const wordBreak = text.lastIndexOf(' ', end)
      if (paragraphBreak > start + maxChars * 0.55) end = paragraphBreak
      else if (sentenceBreak > start + maxChars * 0.6) end = sentenceBreak + 1
      else if (wordBreak > start + maxChars * 0.55) end = wordBreak
    }
    const piece = text.slice(start, end).trim()
    if (piece) parts.push(piece)
    if (end >= text.length) break
    start = Math.max(start + 1, end - overlap)
  }
  return parts
}

/**
 * Structure-aware chunker that preserves document identity, source ID, source URL, section headings,
 * PDF page numbers, language, category, and Marja authority.
 * Always produces chunks with `review_status: 'pending'` and `rights_status: 'unverified'`.
 */
export function chunkStructuredDocument(doc, options = {}) {
  const maxChars = options.maxChars || DEFAULT_CHUNK_SIZE
  const overlap = options.overlap || DEFAULT_OVERLAP
  const title = normalizeTextBlock(doc?.title || 'Untitled source').slice(0, 500)
  const sourceUrl = doc?.canonical_url || doc?.source_url || doc?.original_url || null
  const category = options.category || doc?.category || 'general'
  const authority = category === 'marja' ? (options.authority ?? doc?.authority ?? null) : null
  const language = options.language || doc?.language || null
  const sourceName = options.source_name || doc?.source_name || doc?.organization || null
  const sourceId = options.source_id || doc?.source_id || null
  const sourceType = options.source_type || doc?.source_type || doc?.kind || null
  const now = options.ingested_at || new Date().toISOString()

  const units = []
  if (Array.isArray(doc?.pages) && doc.pages.length > 0) {
    for (const p of doc.pages) {
      const text = normalizeTextBlock(p?.text)
      if (!text) continue
      units.push({
        heading: p.heading || null,
        pageNumber: Number.isInteger(p.page) ? p.page : null,
        text,
      })
    }
  } else if (Array.isArray(doc?.sections) && doc.sections.length > 0) {
    for (const s of doc.sections) {
      const text = normalizeTextBlock(s?.text)
      if (!text) continue
      units.push({
        heading: s.heading ? normalizeTextBlock(s.heading).slice(0, 240) : null,
        pageNumber: null,
        text,
      })
    }
  } else if (typeof doc?.content === 'string' && doc.content.trim()) {
    units.push({ heading: null, pageNumber: null, text: normalizeTextBlock(doc.content) })
  }

  const rawBodyForHash = units.map((u) => u.text).join('\n\n')
  if (!rawBodyForHash) return []

  const sourceHash = sha(`${sourceUrl || ''}|${title}|${rawBodyForHash}`)
  const documentId = options.document_id || doc?.document_id || sha(sourceUrl || `${title}|${sourceHash}`)

  const rawChunks = []
  for (const unit of units) {
    const prefixParts = []
    if (unit.pageNumber != null) prefixParts.push(`[Page ${unit.pageNumber}]`)
    if (unit.heading && unit.heading !== title) prefixParts.push(`[Section: ${unit.heading}]`)
    const prefix = prefixParts.length ? `${prefixParts.join(' ')}\n` : ''
    const budget = Math.max(400, maxChars - prefix.length - Math.min(200, title.length + 4))
    const segments = splitLongText(unit.text, { maxChars: budget, overlap })
    for (const seg of segments) {
      if (rawChunks.length >= MAX_CHUNKS_PER_DOC) break
      rawChunks.push({
        heading: unit.heading,
        page_number: unit.pageNumber,
        content: `${title}\n${prefix}${seg}`.trim().slice(0, 12000),
      })
    }
    if (rawChunks.length >= MAX_CHUNKS_PER_DOC) break
  }

  const total = rawChunks.length
  return rawChunks.map((item, index) => ({
    id: sha(`${sourceHash}|${index}`),
    document_id: documentId,
    source_id: sourceId,
    source_type: sourceType,
    title,
    content: item.content,
    source_url: sourceUrl,
    source_name: sourceName,
    author: doc?.author || null,
    published_at: doc?.published_at || null,
    language,
    category,
    authority,
    section_heading: item.heading,
    page_number: item.page_number,
    source_hash: sourceHash,
    chunk_index: index,
    chunk_count: total,
    upstream_verification: 'PENDING_HUMAN_REVIEW',
    review_status: 'pending',
    rights_status: 'unverified',
    ingested_at: now,
  }))
}

/**
 * Formats a chunk for Firestore storage matching the Phase 3 `alipur_knowledge_chunks` schema.
 */
export function toFirestoreCompatibleChunk(chunk) {
  const out = {
    title: chunk.title,
    content: chunk.content,
    source_url: chunk.source_url ?? null,
    source_name: chunk.source_name ?? null,
    author: chunk.author ?? null,
    published_at: chunk.published_at ?? null,
    language: chunk.language ?? null,
    category: chunk.category || 'general',
    authority: chunk.authority ?? null,
    source_hash: chunk.source_hash,
    chunk_index: chunk.chunk_index,
    chunk_count: chunk.chunk_count,
    upstream_verification: chunk.upstream_verification || 'PENDING_HUMAN_REVIEW',
    review_status: 'pending',
    rights_status: 'unverified',
    ingested_at: chunk.ingested_at,
  }
  if (chunk.document_id) out.document_id = String(chunk.document_id).slice(0, 128)
  if (chunk.source_id) out.source_id = String(chunk.source_id).slice(0, 128)
  if (chunk.source_type) out.source_type = String(chunk.source_type).slice(0, 60)
  if (chunk.section_heading) out.section_heading = String(chunk.section_heading).slice(0, 300)
  if (Number.isInteger(chunk.page_number)) out.page_number = chunk.page_number
  return out
}
