import { firebaseAuth, firebaseDb } from '../lib/firebase'
import { fetchClientPublicSources } from '../lib/clientKnowledge'
import type { Language } from '../lib/prefs'

export type Citation = {
  id: string
  title: string
  url: string | null
  publisher: string | null
  category: string
  authority: string | null
  language: string | null
  original_language?: string | null
  machine_translated?: boolean
  excerpt?: string
  published_at?: string | null
  document_id?: string | null
  source_id?: string | null
  section_heading?: string | null
  page_number?: number | null
  trust_tier?: string | null
  upstream_verification?: string | null
  live?: boolean
  google_search?: boolean
}
export type AnswerTransparency = {
  evidence_level: 'verified_sources' | 'approved_sources' | 'limited_evidence' | 'insufficient_evidence' | 'general_knowledge'
  confidence: 'high' | 'medium' | 'low' | 'none'
  citation_valid: boolean
  official_source_used: boolean
  reviewed_source_used: boolean
  live_source_used: boolean
  google_search_grounded?: boolean
  powered_by?: string
  selected_language: string
  detected_input_language: string
  mixed_language_query: boolean
  unsupported_language_fallback?: string | null
  machine_translated_answer: boolean
  marja_isolated: string | null
  official_translation_warning: boolean
}
export type ChatTurn = { role: 'user' | 'assistant'; text: string }
export type ChatReply = {
  kind: 'answer' | 'clarification'
  answer: string
  sources: Citation[]
  needs_authority?: boolean
  notice?: 'not_a_fatwa' | null
  retrieval_method?: string | null
  confidence?: 'high' | 'medium' | 'low' | 'none'
  live_search_used?: boolean
  powered_by?: string
  category?: string
  authority?: string | null
  transparency?: AnswerTransparency
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string, public retryAfter?: number) { super(message) }
}

export async function sendMessage(payload: { message: string; language: Language; history: ChatTurn[] }, signal?: AbortSignal): Promise<ChatReply> {
  let response: Response
  try {
    const token = firebaseAuth?.currentUser ? await firebaseAuth.currentUser.getIdToken().catch(() => null) : null
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = `Bearer ${token}`
    response = await fetch('/api/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    })
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    throw new ApiError('Could not reach Alipur AI. Check your connection and try again.', 0, 'NETWORK')
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const fallback = response.status === 429 ? 'Too many questions in a short time. Please wait a minute.' : 'Alipur AI could not answer right now. Please try again.'
    throw new ApiError(data.error || fallback, response.status, data.code || 'ERROR', data.retry_after)
  }
  return data as ChatReply
}

export type FeedbackPayload = {
  rating: 'helpful' | 'not_helpful'
  reason?: 'helpful' | 'not_helpful' | 'incorrect_information' | 'missing_information' | 'wrong_language' | 'citation_problem'
  comment?: string
  question?: string
  answer_excerpt?: string
  language?: string
  detected_language?: string | null
  category?: string
  authority?: string | null
  confidence?: string
  evidence_level?: string | null
  source_refs?: Array<{ source_id?: string | null; source_name?: string | null; document_id?: string | null; title?: string | null; publisher?: string | null }>
}

export async function submitFeedback(payload: FeedbackPayload): Promise<{ success: boolean; id: string; message: string }> {
  let response: Response
  try {
    response = await fetch('/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    throw new ApiError('Could not send feedback right now. Check your connection.', 0, 'NETWORK')
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new ApiError(data.error || 'Feedback could not be submitted right now.', response.status, data.code || 'ERROR')
  }
  return data as { success: boolean; id: string; message: string }
}

export type PublicSources = { available: boolean; total: number; by_category: Record<string, number>; sources: Array<{ title: string; publisher: string | null; url: string | null; category: string; authority: string | null; language: string | null; chunks: number }> }
export async function fetchPublicSources(signal?: AbortSignal): Promise<PublicSources> {
  const response = await fetch('/api/sources', { signal })
  if (!response.ok) throw new ApiError('Could not load the source list.', response.status, 'ERROR')
  const serverData = (await response.json()) as PublicSources
  if (firebaseDb) {
    try {
      const clientData = await fetchClientPublicSources()
      if (clientData.sources.length) {
        const seen = new Set(clientData.sources.map((s) => `${s.title}|${s.url || ''}`))
        const merged = [...clientData.sources, ...serverData.sources.filter((s) => !seen.has(`${s.title}|${s.url || ''}`))]
        const byCategory: Record<string, number> = {}
        for (const s of merged) byCategory[s.category] = (byCategory[s.category] || 0) + 1
        return { available: true, total: merged.length, by_category: byCategory, sources: merged }
      }
    } catch {
      // Keep server baseline sources if client Firestore read fails
    }
  }
  return serverData
}
