import { ApiError } from './api'
import { firebaseDb } from '../lib/firebase'
import {
  clientAnalyzeQuality,
  clientApplyPreparedRestorePlan,
  clientArchiveSource,
  clientBulkReview,
  clientCleanupExpiredFeedback,
  clientCleanupExpiredTelemetry,
  clientCoverageReport,
  clientDeleteSource,
  clientDiagnose,
  clientGetBackupSnapshot,
  clientGetSourceHistory,
  clientKnowledgeStats,
  clientListAudit,
  clientListByStatus,
  clientListDocuments,
  clientListJobs,
  clientListSources,
  clientLoadPersistedFeedback,
  clientLoadPersistedTelemetry,
  clientPersistChunkTranslation,
  clientPersistPreparedIngestion,
  clientPersistQualityReview,
  clientPersistTranslationReview,
  clientReindex,
  clientResolveTelemetryQueueItem,
  clientSaveSource,
  clientSourcesIntelligence,
  clientSyncFeedback,
  clientSyncTelemetry,
  clientUpdateFeedbackStatus,
  clientUpdateReviewMetadata,
  getClientFirestoreStats,
  type PreparedIngestionBundle,
} from '../lib/clientKnowledge'

export type TranslationEntry = {
  language: string
  text: string
  original_language: string | null
  is_machine_translated: boolean
  review_status: 'needs_review' | 'approved' | 'rejected'
  preserved_terms: string[]
  uncertain_flags: string[]
  model?: string | null
  generated_by?: string
  generated_at?: string
  reviewed_by?: string | null
  reviewed_at?: string | null
  review_note?: string | null
  edited_by_reviewer?: boolean
}

export type QualityIssue = { code: string; severity: 'Good' | 'Needs Review' | 'Warning' | 'Failed' | string; reason: string }

export type Review = {
  id: string
  has_embedding: boolean
  document_id?: string
  source_id?: string
  source_type?: string
  section_heading?: string | null
  page_number?: number | null
  title: string
  content: string
  source_url: string | null
  source_name: string | null
  author?: string | null
  published_at?: string | null
  category: string
  authority: string | null
  language: string | null
  original_language?: string | null
  translations?: Record<string, TranslationEntry>
  source_hash: string
  chunk_index: number
  chunk_count: number
  ingested_at: string
  review_status: string
  extraction_status?: string
  quality_status?: 'Good' | 'Needs Review' | 'Warning' | 'Failed'
  quality_issues?: QualityIssue[] | string[]
  quality_reviewed_by?: string | null
  quality_reviewed_at?: string | null
  rights_basis?: string
  review_note?: string
  upstream_verification?: string
}

export type VerificationChecklist = {
  domain_ownership: boolean
  content_authenticity: boolean
  claimed_authority: boolean
  legal_indexability: boolean
  category_appropriateness: boolean
  notes?: string | null
}

export type SourceIntelligenceMetrics = {
  total_documents: number
  approved_documents: number
  pending_documents: number
  rejected_documents: number
  failed_documents: number
  total_chunks?: number
  published_chunks?: number
  pending_chunks?: number
  latest_job_status: string | null
  latest_job_at: string | null
  latest_job?: {
    job_id: string
    trigger: string
    run_mode?: 'test_ingest' | 'full_ingest'
    status: string
    urls_discovered: number
    urls_queued: number
    urls_fetched: number
    pages_extracted: number
    documents_created: number
    documents_skipped: number
    duplicate_documents: number
    failed_urls: number
    chunks_created: number
    chunks_skipped: number
  } | null
  latest_errors: Array<{ url?: string; code?: string; error?: string }>
  has_extraction_errors: boolean
  has_restricted_rights: boolean
  needs_reverification: boolean
  view_tags: string[]
}

export type SourceRecord = {
  source_id: string
  title: string
  base_url: string
  domain: string
  category: string
  subcategory: string | null
  source_type: string
  authority: string | null
  trust_tier: string
  verification_status: string
  crawl_policy: {
    max_pages: number
    max_depth: number
    respect_robots: boolean
    rate_limit_ms: number
    sitemap_url?: string
    feed_url?: string
  }
  enabled: boolean
  rights_basis: string | null
  rights_restriction?: 'none' | 'conditional' | 'restricted' | null
  verification_checklist?: VerificationChecklist | null
  verified_by?: string | null
  verified_at?: string | null
  reverify_after?: string | null
  last_error_at?: string | null
  last_error_code?: string | null
  last_error_message?: string | null
  last_crawled_at: string | null
  archived_at?: string
  created_at: string
  updated_at: string
  intelligence?: SourceIntelligenceMetrics
}

export type SourcesIntelligenceResponse = {
  count: number
  view_counts: Record<string, number>
  items: SourceRecord[]
}

export type QualityReportItem = {
  target_type: 'document' | 'chunk'
  id: string
  document_id?: string | null
  source_id?: string | null
  title: string
  category: string
  authority: string | null
  language: string | null
  review_status: string
  extraction_status?: string
  source_url?: string | null
  quality_status: 'Good' | 'Needs Review' | 'Warning' | 'Failed'
  issues: QualityIssue[]
  chunk_count?: number
  total_chars?: number
  reviewed: boolean
  quality_reviewed_by: string | null
  quality_reviewed_at: string | null
}

export type QualityReportResponse = {
  checked_at: string
  summary: {
    documents_total: number
    chunks_total: number
    documents_by_status: Record<string, number>
    chunks_by_status: Record<string, number>
    issue_counts: Record<string, number>
  }
  documents: QualityReportItem[]
  chunks: QualityReportItem[]
}

export type CoverageBucket = {
  key: string
  label: string
  sources_total: number
  verified_sources: number
  documents_total: number
  approved_documents: number
  pending_documents: number
  approved_chunks: number
  pending_chunks: number
  needs_review_count: number
}

export type CoverageResponse = {
  generated_at: string
  coverage_note: string
  marja_isolation_enforced: boolean
  unassigned_marja_blocked: number
  totals: {
    sources_total: number
    verified_sources: number
    enabled_sources: number
    documents_total: number
    approved_documents: number
    pending_documents: number
    rejected_documents: number
    approved_chunks: number
    pending_chunks: number
    indexed_chunks: number
    documents_needing_review: number
    last_successful_indexing_at: string | null
  }
  sections: {
    local_alipur: CoverageBucket[]
    islamic_reference: CoverageBucket[]
    marja_isolated: CoverageBucket[]
    other_knowledge: CoverageBucket[]
  }
  insufficient_categories: Array<CoverageBucket & { group: string }>
}

export type LowConfidenceQueueItem = {
  id: string
  question: string
  language: string
  category: string
  authority: string | null
  confidence: string
  insufficient_reason: string
  live_search_used: boolean
  retrieval_failed: boolean
  citation_valid: boolean
  status: 'open' | 'reviewed' | 'resolved'
  reviewed_by: string | null
  reviewed_at: string | null
  note: string | null
  created_at: string
  expires_at: string
}

export type TelemetryStatus = {
  mode: string
  memory_only_events: number
  firestore_synced_events: number
  unsynced_events: number
  anonymous_firestore_writes_blocked: boolean
  note: string
}

export type AnalyticsResponse = {
  retention_days: number
  privacy_notice: string
  generated_at: string
  telemetry_status?: TelemetryStatus
  totals: {
    total_questions: number
    stored_answers: number
    live_search_answers: number
    live_search_attempts: number
    low_confidence_questions: number
    insufficient_evidence_answers: number
    failed_retrievals: number
    citation_failures: number
    open_queue_items: number
  }
  by_language: Record<string, number>
  by_category: Record<string, number>
  top_documents: Array<{ document_id: string; title: string; count: number }>
  top_sources: Array<{ source_id: string; source_name: string; domain: string | null; count: number }>
  low_confidence_queue: LowConfidenceQueueItem[]
}

export type FeedbackSourceRef = {
  source_id: string | null
  source_name: string
  document_id: string | null
  title: string
}

export type FeedbackItem = {
  id: string
  rating: 'helpful' | 'not_helpful'
  reason: string
  comment: string | null
  question_summary: string | null
  answer_excerpt: string | null
  language: string
  detected_language: string | null
  category: string
  authority: string | null
  confidence: string
  evidence_level: string | null
  source_refs: FeedbackSourceRef[]
  status: 'open' | 'reviewed' | 'resolved'
  reviewed_by: string | null
  reviewed_at: string | null
  review_note: string | null
  created_at: string
  expires_at: string
  synced_to_firestore?: boolean
  storage_source?: string
}

export type FeedbackStorageStatus = {
  mode: string
  memory_only_items: number
  firestore_synced_items: number
  unsynced_items: number
  overflow_discarded_unsynced: number
  anonymous_firestore_writes_blocked: boolean
  note: string
}

export type RecommendedAction = {
  action_type: string
  target_tab: 'sources' | 'quality' | 'review'
  suggested_category: string | null
  suggested_authority: string | null
  title: string
  reason: string
  auto_applied: boolean
}

export type CommunityInsightsResponse = {
  generated_at: string
  governance_notice: string
  retention_days: number
  feedback_status: FeedbackStorageStatus
  community_insights: {
    total_feedback: number
    helpful_count: number
    not_helpful_count: number
    helpful_rate_pct: number | null
    unresolved_count: number
    by_reason: Record<string, number>
    by_language: Record<string, {
      total: number
      helpful: number
      not_helpful: number
      wrong_language: number
      incorrect_information: number
      missing_information: number
      citation_problem: number
    }>
    by_category: Record<string, number>
    by_authority: Record<string, number>
    reported_sources: Array<{
      source_id: string | null
      source_name: string
      report_count: number
      reasons: Record<string, number>
    }>
    items: FeedbackItem[]
  }
  knowledge_gaps: {
    insufficient_categories_count: number
    insufficient_categories: Array<CoverageBucket & { group: string }>
    frequent_unanswered_questions: Array<{
      question: string
      occurrences: number
      languages: string[]
      category: string
      authority: string | null
      signals: string[]
    }>
    citation_problems_total: number
    citation_problem_reports: Array<{
      id: string
      question_summary: string | null
      language: string
      comment: string | null
      source_refs: FeedbackSourceRef[]
      status: string
      created_at: string
    }>
    weak_languages: Array<{
      language: string
      low_confidence_count: number
      feedback_total: number
      unhelpful_count: number
      wrong_language_reports: number
      unhelpful_rate_pct: number
    }>
    recommended_actions: RecommendedAction[]
  }
}

export type BackupBundle = {
  format: string
  exported_at: string
  app_version: string
  pii_and_secrets_redacted: boolean
  embeddings_included: boolean
  schema_info: {
    note: string
    rules_sha256: string | null
    baseline_rules_sha256: string | null
  }
  counts: { sources: number; documents: number; chunks: number; jobs_observed: number }
  data: { sources: SourceRecord[]; documents: DocumentRecord[]; chunks: Array<Record<string, unknown>> }
}

export type BackupDryRunBucket = {
  total_in_backup: number
  new_to_insert: number
  skipped_existing: number
  skipped_protected_reviewed: number
  invalid_rejected: number
}

export type BackupDryRunResult = {
  dry_run: boolean
  valid: boolean
  non_destructive_guarantee: string
  security_guarantee: string
  restored_chunk_policy: string
  preview: {
    sources: BackupDryRunBucket
    documents: BackupDryRunBucket
    chunks: BackupDryRunBucket
  }
  total_to_insert: number
  warnings: Array<{ collection: string; id: string | null; reason: string }>
  plan?: {
    sources_to_create: SourceRecord[]
    documents_to_create: DocumentRecord[]
    chunks_to_create: Array<{ id: string; record: Record<string, unknown> }>
  }
}

export type BackupRestoreResult = {
  restored: {
    sources_inserted: number
    documents_inserted: number
    chunks_inserted: number
    skipped_existing: number
    skipped_protected_reviewed: number
    invalid_rejected: number
  }
  non_destructive_guarantee?: string
}

export type ResourceReport = {
  generated_at: string
  plan_profile: {
    firebase_tier: string
    gemini_tier: string
    paid_upgrades_enabled: boolean
    keys_configured_count: number
    active_text_models: string[]
    active_embedding_model: { model: string; dimensions: number; allowlisted: boolean }
  }
  actual_runtime_metrics: {
    gemini: {
      requests_total: number
      requests_ok: number
      quota_429_count: number
      upstream_503_count: number
      upstream_errors: number
      retries_total: number
      blocked_non_free_model_attempts: number
      in_flight_coalesced: number
      avg_latency_ms: number | null
      last_error_code: string | null
      last_error_at: string | null
      response_cache: { entries: number; max_entries: number; hits: number; misses: number; hit_rate: number }
    }
    embeddings_cache: { entries: number; max: number; hits: number; misses: number; coalesced_in_flight: number; hit_rate: number }
    retrieval: {
      retrievals_total: number
      avg_latency_ms: number
      query_cache_hits: number
      query_cache_misses: number
      query_cache_hit_rate: number
      last_retrieval_at: string | null
      last_indexed_at: string | null
    }
    approved_cache: {
      ttl_ms: number
      approved_chunks_cached: number
      approved_cache_source: string | null
      approved_cache_age_ms: number | null
      approved_hits: number
      approved_misses: number
      approved_hit_rate: number
      approved_in_flight_coalesced: number
    }
    live_search: { queries_total: number; cache_entries: number; hits: number; misses: number; hit_rate: number }
    api_5m: { window_minutes: number; requests: number; errors_5xx: number; errors_4xx: number; error_rate_5xx: number; avg_latency_ms: number }
    recent_server_errors_count: number
    telemetry_status: TelemetryStatus
    analytics_window_events: number
    open_low_confidence_queue: number
  }
  estimated_metrics: {
    disclaimer: string
    firestore_rest_queries: number
    firestore_rest_doc_gets: number
    firestore_rest_docs_read: number
    firestore_rest_errors: number
    firestore_admin_reads: number
    firestore_admin_writes: number
    approx_approved_cache_bytes: number
  }
  client_estimated_metrics?: ReturnType<typeof getClientFirestoreStats>
  free_tier_limits_and_disclosures: {
    firestore_reference_caps: Record<string, string>
    limitations: string[]
  }
  security_and_rules_integrity: {
    anonymous_telemetry_writes_blocked: boolean
    backup_secrets_and_pii_redacted: boolean
    backup_restore_non_destructive: boolean
    current_rules_sha256: string | null
    baseline_rules_sha256: string | null
    executable_rules_included_in_backups: boolean
  }
  live_model_probe?: {
    checked_at: string
    ok: boolean
    reason?: string
    active_free_text_models: string[]
    active_embedding_models: string[]
    unavailable_candidates: string[]
  }
}

export type CandidateSource = Omit<SourceRecord, 'created_at' | 'updated_at'>

export type DocumentRecord = {
  document_id: string
  source_id: string
  original_url: string
  canonical_url: string | null
  title: string
  author: string | null
  organization: string | null
  language: string | null
  publication_date: string | null
  category?: string
  authority?: string | null
  rights_basis?: string
  content_hash: string
  extraction_status: string
  review_status: string
  quality_status?: 'Good' | 'Needs Review' | 'Warning' | 'Failed'
  quality_issues?: QualityIssue[] | string[]
  quality_reviewed_by?: string | null
  quality_reviewed_at?: string | null
  document_metadata?: Record<string, unknown>
  archived_at?: string
  created_at: string
  updated_at: string
}

export type IngestionJob = {
  job_id: string
  source_id: string
  trigger: string
  run_mode?: 'test_ingest' | 'full_ingest'
  max_pages_limit?: number
  status: 'running' | 'completed' | 'partial' | 'failed'
  urls_discovered: number
  urls_queued?: number
  urls_fetched: number
  pages_extracted?: number
  documents_created: number
  documents_skipped?: number
  duplicate_documents?: number
  failed_urls?: number
  chunks_created: number
  chunks_skipped: number
  errors: Array<{ url?: string; code?: string; error?: string }>
  actor_uid: string
  started_at: string
  finished_at: string | null
}

export type PreviewResult = {
  success: boolean
  source_type: string
  discovered_count: number
  discovered_urls: string[]
  extracted_count: number
  items: Array<{
    title: string
    original_url: string
    canonical_url: string | null
    author: string | null
    organization: string | null
    language: string | null
    publication_date: string | null
    category: string
    authority: string | null
    content_preview: string
    content_length: number
    page_count: number | null
    section_count: number | null
    document_metadata: Record<string, unknown>
    chunk_count: number
    sample_chunks: Array<{ id: string; section_heading: string | null; page_number: number | null; content: string }>
  }>
  errors: Array<{ url?: string; code?: string; error?: string }>
}

export type Stats = {
  config: {
    firebase_admin: boolean
    admins_configured: number
    gemini: boolean
    embeddings: boolean
    independent_ingestion: boolean
    csp_mode: string
  }
  knowledge: null | {
    counts: { pending: number; approved: number; rejected: number; archived?: number }
    approved_by_category: Record<string, number>
    sources_approved: number
    embeddings: {
      configured: boolean
      model: string
      dimensions: number
      approved_with_current_embedding: number
      approved_missing_embedding: number
    }
    cache_age_ms: number | null
  }
  knowledge_error: string | null
}

export type Diagnosis = {
  method: string
  approved_loaded: number
  considered: number
  excluded: Record<string, number>
  matched: number
  embedding: { configured: boolean; query_embedded: boolean; error: string | null; chunks_with_embedding: number }
  results: Array<{
    id: string
    title: string
    category: string
    authority: string | null
    source_url: string | null
    excerpt: string
    scores: Record<string, number | null>
  }>
}

export type AdminUser = {
  uid: string
  email: string | null
  provider: string
  disabled: boolean
  created_at: string | null
  last_sign_in: string | null
  is_admin: boolean
}

function isServerDbUnavailable(message: string | null, code?: string) {
  if (code === 'FIRESTORE_NOT_CONFIGURED' || code === 'PERMISSION_DENIED') return true
  const msg = (message || '').toLowerCase()
  return (
    msg.includes('permission_denied') ||
    msg.includes('not configured') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('could not load the default credentials')
  )
}

/** Thin typed client for /api/admin & /api/knowledge with automatic client-Firestore fallback on Starter Tier. */
export function createAdminApi(getToken: () => Promise<string | null>) {
  let useClientDb = false

  async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const token = await getToken()
    if (!token) throw new ApiError('Please sign in again.', 401, 'UNAUTHENTICATED')
    let response: Response
    try {
      response = await fetch(path, {
        method: init.method || 'GET',
        headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
      })
    } catch {
      throw new ApiError('Could not reach the server.', 0, 'NETWORK')
    }
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new ApiError(data.error || 'The request failed.', response.status, data.code || 'ERROR')
    return data as T
  }

  const embedTexts = (texts: string[], taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' = 'RETRIEVAL_DOCUMENT') =>
    call<{ model: string; dimensions: number; vectors: number[][] }>('/api/admin/embed', {
      method: 'POST',
      body: { texts, task_type: taskType },
    })

  return {
    me: () => call<{ uid: string; email: string | null }>('/api/admin/me'),
    stats: async () => {
      const serverStats = await call<Stats>('/api/admin/stats')
      if (serverStats.knowledge) return serverStats
      if (firebaseDb && isServerDbUnavailable(serverStats.knowledge_error)) {
        useClientDb = true
        try {
          const knowledge = await clientKnowledgeStats({
            configured: serverStats.config.embeddings,
            model: 'gemini-embedding-001',
            dimensions: 768,
          })
          return { config: serverStats.config, knowledge, knowledge_error: null }
        } catch (error) {
          return { ...serverStats, knowledge_error: error instanceof Error ? error.message : serverStats.knowledge_error }
        }
      }
      return serverStats
    },
    review: async (
      status: string,
      params: {
        category?: string
        authority?: string
        language?: string
        source_id?: string
        extraction_status?: string
        quality_status?: string
        date_from?: string
        date_to?: string
      } = {},
    ) => {
      if (useClientDb && firebaseDb) return { items: await clientListByStatus(status, params) }
      try {
        const q = new URLSearchParams({
          status,
          limit: '80',
          ...(params.category ? { category: params.category } : {}),
          ...(params.authority ? { authority: params.authority } : {}),
          ...(params.language ? { language: params.language } : {}),
          ...(params.source_id ? { source_id: params.source_id } : {}),
          ...(params.extraction_status ? { extraction_status: params.extraction_status } : {}),
          ...(params.quality_status ? { quality_status: params.quality_status } : {}),
          ...(params.date_from ? { date_from: params.date_from } : {}),
          ...(params.date_to ? { date_to: params.date_to } : {}),
        })
        return await call<{ items: Review[] }>(`/api/admin/review?${q}`)
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return { items: await clientListByStatus(status, params) }
        }
        throw error
      }
    },
    setStatus: async (id: string, status: string, rights_basis?: string, note?: string) => {
      if (useClientDb && firebaseDb) return clientBulkReview([id], status, rights_basis, note)
      try {
        return await call(`/api/admin/review/${id}`, { method: 'PATCH', body: { status, rights_basis, note } })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientBulkReview([id], status, rights_basis, note)
        }
        throw error
      }
    },
    editReviewMetadata: async (
      id: string,
      metadata: {
        title?: string
        category?: string
        authority?: string | null
        language?: string | null
        source_name?: string | null
        rights_basis?: string
        review_note?: string
      },
    ) => {
      if (useClientDb && firebaseDb) return clientUpdateReviewMetadata(id, metadata)
      try {
        return await call(`/api/admin/review/${id}`, { method: 'PATCH', body: { metadata } })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientUpdateReviewMetadata(id, metadata)
        }
        throw error
      }
    },
    bulk: async (ids: string[], status: string, rights_basis?: string, note?: string) => {
      if (useClientDb && firebaseDb) return clientBulkReview(ids, status, rights_basis, note)
      try {
        return await call<{ updated: number; failed: Array<{ id: string; error: string }> }>('/api/admin/review/bulk', {
          method: 'POST',
          body: { ids, status, rights_basis, note },
        })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientBulkReview(ids, status, rights_basis, note)
        }
        throw error
      }
    },
    reindex: async (force = false) => {
      if (useClientDb && firebaseDb) return clientReindex(force, (texts) => embedTexts(texts, 'RETRIEVAL_DOCUMENT'))
      try {
        return await call<{ approved_total: number; embedded: number; skipped_current: number; failed_count: number; model: string }>('/api/admin/reindex', {
          method: 'POST',
          body: { force },
        })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientReindex(force, (texts) => embedTexts(texts, 'RETRIEVAL_DOCUMENT'))
        }
        throw error
      }
    },
    diagnose: async (query: string, authority?: string) => {
      if (useClientDb && firebaseDb) {
        return clientDiagnose(query, authority, async (text) => embedTexts([text], 'RETRIEVAL_QUERY').catch(() => null))
      }
      try {
        return await call<Diagnosis>('/api/admin/diagnose', { method: 'POST', body: { query, authority } })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientDiagnose(query, authority, async (text) => embedTexts([text], 'RETRIEVAL_QUERY').catch(() => null))
        }
        throw error
      }
    },
    users: async (pageToken?: string) => {
      try {
        return await call<{ supported?: boolean; note?: string; users: AdminUser[]; next_page_token: string | null }>(
          `/api/admin/users${pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : ''}`,
        )
      } catch (error) {
        if (error instanceof ApiError && error.status >= 500) {
          throw new ApiError(
            'User directory management requires a Firebase project with Admin IAM access (not available on Starter Tier).',
            error.status,
            error.code,
          )
        }
        throw error
      }
    },
    setDisabled: (uid: string, disabled: boolean) => call(`/api/admin/users/${uid}`, { method: 'PATCH', body: { disabled } }),
    errors: () => call<{ note: string; errors: Array<{ id?: string; at?: string; method?: string; path?: string; status?: number; code?: string; message?: string }> }>('/api/admin/errors'),
    audit: async () => {
      if (useClientDb && firebaseDb) return clientListAudit()
      try {
        return await call<{ events: Array<{ id: string; actor: string; action: string; target: string | null; at: string }> }>('/api/admin/audit')
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientListAudit()
        }
        throw error
      }
    },

    /* ── Phase 3: Independent Preview, Source Registry, Jobs & Documents ── */
    preview: (body: Record<string, unknown>) =>
      call<PreviewResult>('/api/knowledge/preview', { method: 'POST', body }),

    ingest: async (body: Record<string, unknown>) => {
      if (useClientDb && firebaseDb) {
        const prepared = await call<PreparedIngestionBundle>('/api/knowledge/ingest', {
          method: 'POST',
          body: { ...body, prepare_only: true },
        })
        const ingestion = await clientPersistPreparedIngestion(prepared)
        return { ingestion, job: prepared.job }
      }
      try {
        return await call<{
          ingestion: {
            received: number
            urls_discovered?: number
            urls_queued?: number
            urls_fetched?: number
            pages_extracted?: number
            documents_created?: number
            documents_skipped?: number
            duplicate_documents?: number
            failed_urls?: number
            chunks_written: number
            chunks_skipped_existing: number
            message: string
          }
          job?: IngestionJob
        }>('/api/knowledge/ingest', { method: 'POST', body })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const prepared = await call<PreparedIngestionBundle>('/api/knowledge/ingest', {
            method: 'POST',
            body: { ...body, prepare_only: true },
          })
          const ingestion = await clientPersistPreparedIngestion(prepared)
          return { ingestion, job: prepared.job }
        }
        throw error
      }
    },

    sources: async (includeArchived = false): Promise<{ items: SourceRecord[]; candidates: CandidateSource[] }> => {
      const candRes = await call<{ candidates: CandidateSource[] }>('/api/knowledge/sources/candidates')
      if (useClientDb && firebaseDb) {
        return { items: await clientListSources(includeArchived), candidates: candRes.candidates }
      }
      try {
        return await call<{ items: SourceRecord[]; candidates: CandidateSource[] }>(
          `/api/knowledge/sources${includeArchived ? '?includeArchived=true' : ''}`,
        )
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return { items: await clientListSources(includeArchived), candidates: candRes.candidates }
        }
        throw error
      }
    },

    createSource: async (input: Record<string, unknown>) => {
      if (useClientDb && firebaseDb) {
        const prepared = await call<{ source: SourceRecord }>('/api/knowledge/sources', {
          method: 'POST',
          body: { ...input, prepare_only: true },
        })
        return { source: await clientSaveSource(prepared.source, 'source_create') }
      }
      try {
        return await call<{ source: SourceRecord }>('/api/knowledge/sources', { method: 'POST', body: input })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const prepared = await call<{ source: SourceRecord }>('/api/knowledge/sources', {
            method: 'POST',
            body: { ...input, prepare_only: true },
          })
          return { source: await clientSaveSource(prepared.source, 'source_create') }
        }
        throw error
      }
    },

    updateSource: async (sourceId: string, patch: Record<string, unknown>, existing: SourceRecord) => {
      if (useClientDb && firebaseDb) {
        const prepared = await call<{ source: SourceRecord }>(`/api/knowledge/sources/${sourceId}`, {
          method: 'PATCH',
          body: { patch, existing, prepare_only: true },
        })
        return { source: await clientSaveSource(prepared.source, 'source_update') }
      }
      try {
        return await call<{ source: SourceRecord }>(`/api/knowledge/sources/${sourceId}`, { method: 'PATCH', body: patch })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const prepared = await call<{ source: SourceRecord }>(`/api/knowledge/sources/${sourceId}`, {
            method: 'PATCH',
            body: { patch, existing, prepare_only: true },
          })
          return { source: await clientSaveSource(prepared.source, 'source_update') }
        }
        throw error
      }
    },

    archiveSource: async (sourceId: string) => {
      if (useClientDb && firebaseDb) return { source: await clientArchiveSource(sourceId) }
      try {
        return await call<{ source: SourceRecord }>(`/api/knowledge/sources/${sourceId}/archive`, { method: 'POST' })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return { source: await clientArchiveSource(sourceId) }
        }
        throw error
      }
    },

    deleteSource: async (sourceId: string, force = false) => {
      if (useClientDb && firebaseDb) return clientDeleteSource(sourceId, force)
      try {
        return await call<{ deleted: boolean; source_id: string }>(
          `/api/knowledge/sources/${sourceId}${force ? '?force=true' : ''}`,
          { method: 'DELETE' },
        )
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientDeleteSource(sourceId, force)
        }
        throw error
      }
    },

    ingestSource: async (
      source: SourceRecord,
      opts: { test_ingest?: boolean; max_pages?: number } = {},
    ) => {
      if (useClientDb && firebaseDb) {
        const prepared = await call<PreparedIngestionBundle>(`/api/knowledge/sources/${source.source_id}/ingest`, {
          method: 'POST',
          body: { ...opts, source, prepare_only: true },
        })
        const ingestion = await clientPersistPreparedIngestion(prepared)
        return { ingestion, job: prepared.job }
      }
      try {
        return await call<{
          ingestion: {
            received: number
            urls_discovered?: number
            urls_queued?: number
            urls_fetched?: number
            pages_extracted?: number
            documents_created?: number
            documents_skipped?: number
            duplicate_documents?: number
            failed_urls?: number
            chunks_written: number
            chunks_skipped_existing: number
            message: string
          }
          job?: IngestionJob
        }>(`/api/knowledge/sources/${source.source_id}/ingest`, { method: 'POST', body: opts })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const prepared = await call<PreparedIngestionBundle>(`/api/knowledge/sources/${source.source_id}/ingest`, {
            method: 'POST',
            body: { ...opts, source, prepare_only: true },
          })
          const ingestion = await clientPersistPreparedIngestion(prepared)
          return { ingestion, job: prepared.job }
        }
        throw error
      }
    },

    sourceHistory: async (sourceId: string) => {
      if (useClientDb && firebaseDb) return clientGetSourceHistory(sourceId)
      try {
        return await call<{ source: SourceRecord; jobs: IngestionJob[]; documents: DocumentRecord[] }>(
          `/api/knowledge/sources/${sourceId}/history`,
        )
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientGetSourceHistory(sourceId)
        }
        throw error
      }
    },

    jobs: async (sourceId?: string) => {
      if (useClientDb && firebaseDb) return { jobs: await clientListJobs(sourceId) }
      try {
        return await call<{ jobs: IngestionJob[] }>(
          `/api/knowledge/jobs${sourceId ? `?source_id=${encodeURIComponent(sourceId)}` : ''}`,
        )
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return { jobs: await clientListJobs(sourceId) }
        }
        throw error
      }
    },

    documents: async (sourceId?: string) => {
      if (useClientDb && firebaseDb) return { documents: await clientListDocuments(sourceId) }
      try {
        return await call<{ documents: DocumentRecord[] }>(
          `/api/knowledge/documents${sourceId ? `?source_id=${encodeURIComponent(sourceId)}` : ''}`,
        )
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return { documents: await clientListDocuments(sourceId) }
        }
        throw error
      }
    },

    reprocessDocument: async (docId: string, existingDoc?: Partial<DocumentRecord>) => {
      if (useClientDb && firebaseDb) {
        const prepared = await call<PreparedIngestionBundle>(`/api/knowledge/documents/${docId}/reprocess`, {
          method: 'POST',
          body: { document: existingDoc, prepare_only: true },
        })
        const ingestion = await clientPersistPreparedIngestion(prepared)
        return { ingestion, job: prepared.job }
      }
      try {
        return await call<{
          ingestion: { received: number; documents_created?: number; chunks_written: number; chunks_skipped_existing: number; message: string }
          job?: IngestionJob
        }>(`/api/knowledge/documents/${docId}/reprocess`, { method: 'POST' })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const prepared = await call<PreparedIngestionBundle>(`/api/knowledge/documents/${docId}/reprocess`, {
            method: 'POST',
            body: { document: existingDoc, prepare_only: true },
          })
          const ingestion = await clientPersistPreparedIngestion(prepared)
          return { ingestion, job: prepared.job }
        }
        throw error
      }
    },

    /* ── Phase 5: Source Verification Intelligence, Quality, Translation, Coverage, Analytics ── */
    sourcesIntelligence: async (): Promise<SourcesIntelligenceResponse> => {
      if (useClientDb && firebaseDb) return clientSourcesIntelligence()
      try {
        return await call<SourcesIntelligenceResponse>('/api/knowledge/sources/intelligence')
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientSourcesIntelligence()
        }
        throw error
      }
    },

    verifySource: async (
      sourceId: string,
      payload: {
        verification_status: 'verified' | 'rejected' | 'unverified'
        trust_tier?: string
        rights_basis?: string | null
        rights_restriction?: 'none' | 'conditional' | 'restricted'
        enabled?: boolean
        reverify_after_days?: number
        verification_checklist?: VerificationChecklist
      },
      existing: SourceRecord,
    ) => {
      if (useClientDb && firebaseDb) {
        const prepared = await call<{ source: SourceRecord }>(`/api/knowledge/sources/${sourceId}/verify`, {
          method: 'POST',
          body: { ...payload, existing, prepare_only: true },
        })
        return { source: await clientSaveSource(prepared.source, `source_verify_${prepared.source.verification_status}`) }
      }
      try {
        return await call<{ source: SourceRecord }>(`/api/knowledge/sources/${sourceId}/verify`, { method: 'POST', body: payload })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const prepared = await call<{ source: SourceRecord }>(`/api/knowledge/sources/${sourceId}/verify`, {
            method: 'POST',
            body: { ...payload, existing, prepare_only: true },
          })
          return { source: await clientSaveSource(prepared.source, `source_verify_${prepared.source.verification_status}`) }
        }
        throw error
      }
    },

    qualityReport: async (): Promise<QualityReportResponse> => {
      if (useClientDb && firebaseDb) return clientAnalyzeQuality()
      try {
        return await call<QualityReportResponse>('/api/admin/quality')
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientAnalyzeQuality()
        }
        throw error
      }
    },

    markQualityReviewed: async (
      targetType: 'document' | 'chunk',
      id: string,
      qualityStatus: 'Good' | 'Needs Review' | 'Warning' | 'Failed',
      issues: QualityIssue[] = [],
      note = '',
    ) => {
      if (useClientDb && firebaseDb) {
        const prepared = await call<{ patch: Record<string, unknown> }>('/api/admin/quality/mark-reviewed', {
          method: 'POST',
          body: { target_type: targetType, id, quality_status: qualityStatus, issues, note, prepare_only: true },
        })
        return clientPersistQualityReview(targetType, id, prepared.patch)
      }
      try {
        return await call('/api/admin/quality/mark-reviewed', {
          method: 'POST',
          body: { target_type: targetType, id, quality_status: qualityStatus, issues, note },
        })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const prepared = await call<{ patch: Record<string, unknown> }>('/api/admin/quality/mark-reviewed', {
            method: 'POST',
            body: { target_type: targetType, id, quality_status: qualityStatus, issues, note, prepare_only: true },
          })
          return clientPersistQualityReview(targetType, id, prepared.patch)
        }
        throw error
      }
    },

    translateChunk: async (params: {
      id: string
      text: string
      target_language: 'en' | 'kn' | 'ur' | 'roman-ur'
      original_language?: string | null
      category?: string
      authority?: string | null
    }) => {
      if (useClientDb && firebaseDb) {
        const prepared = await call<{ original_language: string | null; translation: TranslationEntry }>('/api/admin/translate', {
          method: 'POST',
          body: { ...params, prepare_only: true },
        })
        return clientPersistChunkTranslation(params.id, prepared.original_language, prepared.translation)
      }
      try {
        return await call<{ id: string; original_language: string | null; translation: TranslationEntry; translations: Record<string, TranslationEntry> }>(
          '/api/admin/translate',
          { method: 'POST', body: params },
        )
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const prepared = await call<{ original_language: string | null; translation: TranslationEntry }>('/api/admin/translate', {
            method: 'POST',
            body: { ...params, prepare_only: true },
          })
          return clientPersistChunkTranslation(params.id, prepared.original_language, prepared.translation)
        }
        throw error
      }
    },

    reviewTranslation: async (
      id: string,
      payload: {
        target_language: 'en' | 'kn' | 'ur' | 'roman-ur'
        status: 'needs_review' | 'approved' | 'rejected'
        note?: string
        edited_text?: string
      },
      existingTranslations: Record<string, TranslationEntry> = {},
    ) => {
      if (useClientDb && firebaseDb) {
        const prepared = await call<{ translations: Record<string, TranslationEntry> }>(`/api/admin/translate/${id}`, {
          method: 'PATCH',
          body: { ...payload, existing_translations: existingTranslations, prepare_only: true },
        })
        return clientPersistTranslationReview(id, prepared.translations, payload.target_language, payload.status)
      }
      try {
        return await call<{ id: string; translations: Record<string, TranslationEntry> }>(`/api/admin/translate/${id}`, {
          method: 'PATCH',
          body: payload,
        })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const prepared = await call<{ translations: Record<string, TranslationEntry> }>(`/api/admin/translate/${id}`, {
            method: 'PATCH',
            body: { ...payload, existing_translations: existingTranslations, prepare_only: true },
          })
          return clientPersistTranslationReview(id, prepared.translations, payload.target_language, payload.status)
        }
        throw error
      }
    },

    coverage: async (): Promise<CoverageResponse> => {
      if (useClientDb && firebaseDb) return clientCoverageReport()
      try {
        return await call<CoverageResponse>('/api/admin/coverage')
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          return clientCoverageReport()
        }
        throw error
      }
    },

    analytics: async () => {
      if (firebaseDb) {
        const persisted = await clientLoadPersistedTelemetry().catch(() => [])
        if (persisted.length > 0) {
          return call<AnalyticsResponse>('/api/admin/analytics/summarize', {
            method: 'POST',
            body: { persisted_events: persisted },
          })
        }
      }
      return call<AnalyticsResponse>('/api/admin/analytics')
    },

    syncTelemetry: async () => {
      if (!firebaseDb) return { synced: 0 }
      const unsynced = await call<{ events: Array<Record<string, unknown>> }>('/api/admin/analytics/unsynced')
      if (!unsynced.events.length) return { synced: 0 }
      const syncedIds = await clientSyncTelemetry(unsynced.events)
      if (syncedIds.length) {
        await call('/api/admin/analytics/mark-synced', { method: 'POST', body: { event_ids: syncedIds } })
      }
      return { synced: syncedIds.length }
    },

    cleanupTelemetry: async () => {
      const serverRes = await call<{ cutoff_iso: string; memory_removed: number; firestore_deleted: number }>(
        '/api/admin/analytics/cleanup',
        { method: 'POST' },
      )
      if (firebaseDb && serverRes.firestore_deleted === 0) {
        const clientRes = await clientCleanupExpiredTelemetry()
        return {
          ...serverRes,
          firestore_deleted: clientRes.firestore_deleted,
        }
      }
      return serverRes
    },

    resolveAnalyticsQueue: async (queueId: string, status: 'open' | 'reviewed' | 'resolved', note = '') => {
      try {
        return await call<{ success: boolean; item: LowConfidenceQueueItem }>(`/api/admin/analytics/queue/${queueId}`, {
          method: 'PATCH',
          body: { status, note },
        })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && error.status === 404) {
          const item = (await clientResolveTelemetryQueueItem(queueId, status, note)) as LowConfidenceQueueItem
          return { success: true, item }
        }
        throw error
      }
    },

    insights: async (): Promise<CommunityInsightsResponse> => {
      if (firebaseDb) {
        const [snapshot, persistedEvents, persistedFeedback] = await Promise.all([
          clientGetBackupSnapshot().catch(() => null),
          clientLoadPersistedTelemetry().catch(() => []),
          clientLoadPersistedFeedback().catch(() => []),
        ])
        if (snapshot || persistedEvents.length || persistedFeedback.length) {
          return call<CommunityInsightsResponse>('/api/admin/insights/summarize', {
            method: 'POST',
            body: {
              ...(snapshot ? { snapshot } : {}),
              persisted_events: persistedEvents,
              persisted_feedback: persistedFeedback,
            },
          })
        }
      }
      return call<CommunityInsightsResponse>('/api/admin/insights')
    },

    syncFeedback: async () => {
      if (!firebaseDb) return { synced: 0 }
      const unsynced = await call<{ items: Array<Record<string, unknown>> }>('/api/admin/feedback/unsynced')
      if (!unsynced.items.length) return { synced: 0 }
      const syncedIds = await clientSyncFeedback(unsynced.items)
      if (syncedIds.length) {
        await call('/api/admin/feedback/mark-synced', { method: 'POST', body: { feedback_ids: syncedIds } })
      }
      return { synced: syncedIds.length }
    },

    cleanupFeedback: async () => {
      const serverRes = await call<{ cutoff_iso: string; memory_removed: number; firestore_deleted: number }>(
        '/api/admin/feedback/cleanup',
        { method: 'POST' },
      )
      if (firebaseDb && serverRes.firestore_deleted === 0) {
        const clientRes = await clientCleanupExpiredFeedback()
        return {
          ...serverRes,
          firestore_deleted: clientRes.firestore_deleted,
        }
      }
      return serverRes
    },

    updateFeedbackStatus: async (feedbackId: string, status: 'open' | 'reviewed' | 'resolved', note = '') => {
      try {
        return await call<{ success: boolean; item: FeedbackItem }>(`/api/admin/feedback/${feedbackId}`, {
          method: 'PATCH',
          body: { status, note },
        })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && error.status === 404) {
          const item = (await clientUpdateFeedbackStatus(feedbackId, status, note)) as FeedbackItem
          return { success: true, item }
        }
        throw error
      }
    },

    resources: async (probe = false): Promise<ResourceReport> => {
      const report = await call<ResourceReport>(`/api/admin/resources${probe ? '?probe=true' : ''}`)
      return {
        ...report,
        client_estimated_metrics: getClientFirestoreStats(),
      }
    },

    exportBackup: async (includeEmbeddings = false): Promise<{ bundle: BackupBundle }> => {
      if (useClientDb && firebaseDb) {
        const snap = await clientGetBackupSnapshot()
        return call<{ bundle: BackupBundle }>('/api/admin/backup/export', {
          method: 'POST',
          body: { ...snap, include_embeddings: includeEmbeddings },
        })
      }
      try {
        return await call<{ bundle: BackupBundle }>(`/api/admin/backup/export${includeEmbeddings ? '?include_embeddings=true' : ''}`)
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const snap = await clientGetBackupSnapshot()
          return call<{ bundle: BackupBundle }>('/api/admin/backup/export', {
            method: 'POST',
            body: { ...snap, include_embeddings: includeEmbeddings },
          })
        }
        throw error
      }
    },

    dryRunBackupRestore: async (bundle: unknown): Promise<BackupDryRunResult> => {
      if (useClientDb && firebaseDb) {
        const snap = await clientGetBackupSnapshot()
        return call<BackupDryRunResult>('/api/admin/backup/restore/dry-run', {
          method: 'POST',
          body: { bundle, existing: snap, include_plan: true },
        })
      }
      try {
        return await call<BackupDryRunResult>('/api/admin/backup/restore/dry-run', {
          method: 'POST',
          body: { bundle },
        })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const snap = await clientGetBackupSnapshot()
          return call<BackupDryRunResult>('/api/admin/backup/restore/dry-run', {
            method: 'POST',
            body: { bundle, existing: snap, include_plan: true },
          })
        }
        throw error
      }
    },

    restoreBackup: async (bundle: unknown): Promise<BackupRestoreResult> => {
      if (useClientDb && firebaseDb) {
        const snap = await clientGetBackupSnapshot()
        const dryRun = await call<BackupDryRunResult>('/api/admin/backup/restore/dry-run', {
          method: 'POST',
          body: { bundle, existing: snap, include_plan: true },
        })
        const inserted = await clientApplyPreparedRestorePlan(dryRun.plan || {})
        return {
          restored: {
            sources_inserted: inserted.sources_inserted,
            documents_inserted: inserted.documents_inserted,
            chunks_inserted: inserted.chunks_inserted,
            skipped_existing:
              dryRun.preview.sources.skipped_existing +
              dryRun.preview.documents.skipped_existing +
              dryRun.preview.chunks.skipped_existing,
            skipped_protected_reviewed:
              dryRun.preview.sources.skipped_protected_reviewed +
              dryRun.preview.documents.skipped_protected_reviewed +
              dryRun.preview.chunks.skipped_protected_reviewed,
            invalid_rejected:
              dryRun.preview.sources.invalid_rejected +
              dryRun.preview.documents.invalid_rejected +
              dryRun.preview.chunks.invalid_rejected,
          },
          non_destructive_guarantee: dryRun.non_destructive_guarantee,
        }
      }
      try {
        return await call<BackupRestoreResult>('/api/admin/backup/restore', {
          method: 'POST',
          body: { bundle, confirm_dry_run: true },
        })
      } catch (error) {
        if (firebaseDb && error instanceof ApiError && (error.status >= 500 || isServerDbUnavailable(error.message, error.code))) {
          useClientDb = true
          const snap = await clientGetBackupSnapshot()
          const dryRun = await call<BackupDryRunResult>('/api/admin/backup/restore/dry-run', {
            method: 'POST',
            body: { bundle, existing: snap, include_plan: true },
          })
          const inserted = await clientApplyPreparedRestorePlan(dryRun.plan || {})
          return {
            restored: {
              sources_inserted: inserted.sources_inserted,
              documents_inserted: inserted.documents_inserted,
              chunks_inserted: inserted.chunks_inserted,
              skipped_existing:
                dryRun.preview.sources.skipped_existing +
                dryRun.preview.documents.skipped_existing +
                dryRun.preview.chunks.skipped_existing,
              skipped_protected_reviewed:
                dryRun.preview.sources.skipped_protected_reviewed +
                dryRun.preview.documents.skipped_protected_reviewed +
                dryRun.preview.chunks.skipped_protected_reviewed,
              invalid_rejected:
                dryRun.preview.sources.invalid_rejected +
                dryRun.preview.documents.invalid_rejected +
                dryRun.preview.chunks.invalid_rejected,
            },
            non_destructive_guarantee: dryRun.non_destructive_guarantee,
          }
        }
        throw error
      }
    },
  }
}
