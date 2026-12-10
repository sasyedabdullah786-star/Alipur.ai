import { ApiError } from './api'

export type Review = { id: string; has_embedding: boolean; title: string; content: string; source_url: string | null; source_name: string | null; category: string; authority: string | null; language: string | null; source_hash: string; chunk_index: number; chunk_count: number; ingested_at: string; review_status: string; rights_basis?: string; review_note?: string; upstream_verification?: string }
export type Stats = {
  config: { firebase_admin: boolean; admins_configured: number; gemini: boolean; embeddings: boolean; notte: boolean; csp_mode: string }
  knowledge: null | { counts: { pending: number; approved: number; rejected: number }; approved_by_category: Record<string, number>; sources_approved: number; embeddings: { configured: boolean; model: string; dimensions: number; approved_with_current_embedding: number; approved_missing_embedding: number }; cache_age_ms: number | null }
  knowledge_error: string | null
}
export type Diagnosis = { method: string; approved_loaded: number; considered: number; excluded: Record<string, number>; matched: number; embedding: { configured: boolean; query_embedded: boolean; error: string | null; chunks_with_embedding: number }; results: Array<{ id: string; title: string; category: string; authority: string | null; source_url: string | null; excerpt: string; scores: Record<string, number | null> }> }
export type AdminUser = { uid: string; email: string | null; provider: string; disabled: boolean; created_at: string | null; last_sign_in: string | null; is_admin: boolean }

/** Thin typed client for /api/admin. The caller supplies a fresh Firebase ID token. */
export function createAdminApi(getToken: () => Promise<string | null>) {
  async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const token = await getToken()
    if (!token) throw new ApiError('Please sign in again.', 401, 'UNAUTHENTICATED')
    let response: Response
    try {
      response = await fetch(path, { method: init.method || 'GET', headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined })
    } catch { throw new ApiError('Could not reach the server.', 0, 'NETWORK') }
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new ApiError(data.error || 'The request failed.', response.status, data.code || 'ERROR')
    return data as T
  }
  return {
    me: () => call<{ uid: string; email: string | null }>('/api/admin/me'),
    stats: () => call<Stats>('/api/admin/stats'),
    review: (status: string, params: { category?: string; authority?: string } = {}) => {
      const q = new URLSearchParams({ status, limit: '80', ...(params.category ? { category: params.category } : {}), ...(params.authority ? { authority: params.authority } : {}) })
      return call<{ items: Review[] }>(`/api/admin/review?${q}`)
    },
    setStatus: (id: string, status: string, rights_basis?: string, note?: string) => call(`/api/admin/review/${id}`, { method: 'PATCH', body: { status, rights_basis, note } }),
    bulk: (ids: string[], status: string, rights_basis?: string, note?: string) => call<{ updated: number; failed: Array<{ id: string; error: string }> }>('/api/admin/review/bulk', { method: 'POST', body: { ids, status, rights_basis, note } }),
    reindex: (force = false) => call<{ approved_total: number; embedded: number; skipped_current: number; failed_count: number; model: string }>('/api/admin/reindex', { method: 'POST', body: { force } }),
    diagnose: (query: string, authority?: string) => call<Diagnosis>('/api/admin/diagnose', { method: 'POST', body: { query, authority } }),
    users: (pageToken?: string) => call<{ users: AdminUser[]; next_page_token: string | null }>(`/api/admin/users${pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : ''}`),
    setDisabled: (uid: string, disabled: boolean) => call(`/api/admin/users/${uid}`, { method: 'PATCH', body: { disabled } }),
    errors: () => call<{ note: string; errors: Array<{ id?: string; at?: string; method?: string; path?: string; status?: number; code?: string; message?: string }> }>('/api/admin/errors'),
    audit: () => call<{ events: Array<{ id: string; actor: string; action: string; target: string | null; at: string }> }>('/api/admin/audit'),
    ingest: (body: Record<string, unknown>) => call<{ ingestion: { received: number; chunks_written: number; chunks_skipped_existing: number; message: string } }>('/api/knowledge/ingest', { method: 'POST', body }),
  }
}
