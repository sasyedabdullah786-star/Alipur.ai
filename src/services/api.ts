import type { Language } from '../lib/prefs'

export type Citation = { id: string; title: string; url: string | null; publisher: string | null; category: string; authority: string | null; language: string | null; excerpt?: string; published_at?: string | null }
export type ChatTurn = { role: 'user' | 'assistant'; text: string }
export type ChatReply = {
  kind: 'answer' | 'clarification'
  answer: string
  sources: Citation[]
  needs_authority?: boolean
  notice?: 'not_a_fatwa' | null
  retrieval_method?: string | null
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string, public retryAfter?: number) { super(message) }
}

export async function sendMessage(payload: { message: string; language: Language; history: ChatTurn[] }, signal?: AbortSignal): Promise<ChatReply> {
  let response: Response
  try {
    response = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal })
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

export type PublicSources = { available: boolean; total: number; by_category: Record<string, number>; sources: Array<{ title: string; publisher: string | null; url: string | null; category: string; authority: string | null; language: string | null; chunks: number }> }
export async function fetchPublicSources(signal?: AbortSignal): Promise<PublicSources> {
  const response = await fetch('/api/sources', { signal })
  if (!response.ok) throw new ApiError('Could not load the source list.', response.status, 'ERROR')
  return response.json()
}
