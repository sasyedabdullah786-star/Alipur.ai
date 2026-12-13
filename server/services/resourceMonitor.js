import { hasGeminiApiKey, orderedGeminiKeys } from '../lib/geminiKeys.js'
import { recentErrors } from '../lib/logger.js'
import { getAnalyticsSummary } from './analyticsService.js'
import { getRulesIntegritySnapshot } from './backupService.js'
import { embeddingInfo, embeddingsConfigured, getEmbeddingCacheStats } from './embeddings.js'
import { isFirebaseConfigured } from './firebaseAdmin.js'
import { getGeminiMetrics, probeAvailableFreeModels, resolveFreeEmbeddingModel, resolveFreeTextModels } from './geminiManager.js'
import { getKnowledgePerformanceStats } from './knowledgeStore.js'
import { getLiveSearchStats } from './liveSearch.js'

const WINDOW_MS = 5 * 60_000
const MAX_API_SAMPLES = 1000
const apiSamples = []

export function recordApiSample({ status = 200, durationMs = 0, nowMs = Date.now() } = {}) {
  apiSamples.push({ ts: nowMs, status: Number(status) || 200, ms: Math.max(0, Number(durationMs) || 0) })
  if (apiSamples.length > MAX_API_SAMPLES) apiSamples.shift()
}

export function resetApiSamples() {
  apiSamples.length = 0
}

export function getApi5mStats(nowMs = Date.now()) {
  const cutoff = nowMs - WINDOW_MS
  let requests = 0
  let errors5xx = 0
  let errors4xx = 0
  let msTotal = 0

  for (let i = apiSamples.length - 1; i >= 0; i -= 1) {
    const s = apiSamples[i]
    if (s.ts < cutoff) break
    requests += 1
    msTotal += s.ms
    if (s.status >= 500) errors5xx += 1
    else if (s.status >= 400) errors4xx += 1
  }

  return {
    window_minutes: 5,
    requests,
    errors_5xx: errors5xx,
    errors_4xx: errors4xx,
    error_rate_5xx: requests ? Number((errors5xx / requests).toFixed(4)) : 0,
    avg_latency_ms: requests ? Math.round(msTotal / requests) : 0,
  }
}

export function buildPublicHealthSummary({ uptimeSeconds = 0 } = {}) {
  const knowledgePerf = getKnowledgePerformanceStats()
  const api5m = getApi5mStats()
  const geminiConfigured = hasGeminiApiKey()
  const firebaseConfigured = isFirebaseConfigured()

  return {
    ok: true,
    service: 'alipur-ai-api',
    version: process.env.npm_package_version || '0.11.0',
    uptime_s: uptimeSeconds,
    timestamp: new Date().toISOString(),
    status: api5m.error_rate_5xx > 0.25 && api5m.requests >= 10 ? 'degraded' : 'healthy',
    components: {
      gemini: { configured: geminiConfigured },
      embeddings: { configured: embeddingsConfigured(), model: resolveFreeEmbeddingModel() },
      firestore: {
        configured: firebaseConfigured || knowledgePerf.cache.approved_cache_source === 'firestore_rest',
        mode: firebaseConfigured ? 'admin_or_rest' : 'starter_client_or_rest',
      },
      retrieval_cache: {
        warm: knowledgePerf.cache.approved_chunks_cached > 0,
        approved_chunks_cached: knowledgePerf.cache.approved_chunks_cached,
        age_ms: knowledgePerf.cache.approved_cache_age_ms,
      },
    },
    api_5m: {
      requests: api5m.requests,
      errors: api5m.errors_5xx,
      error_rate: api5m.error_rate_5xx,
    },
    last_successful_indexing_at: knowledgePerf.retrieval.last_indexed_at,
  }
}

export async function buildAdminResourceReport({ probeModels = false } = {}) {
  const geminiMetrics = getGeminiMetrics()
  const knowledgePerf = getKnowledgePerformanceStats()
  const liveStats = getLiveSearchStats()
  const embeddingCache = getEmbeddingCacheStats()
  const analytics = await getAnalyticsSummary()
  const api5m = getApi5mStats()
  const rulesIntegrity = getRulesIntegritySnapshot()

  let modelProbe = null
  if (probeModels) {
    modelProbe = await probeAvailableFreeModels()
  }

  return {
    generated_at: new Date().toISOString(),
    plan_profile: {
      firebase_tier: 'Spark (Free Tier)',
      gemini_tier: 'Google AI Studio Free Tier',
      paid_upgrades_enabled: false,
      keys_configured_count: orderedGeminiKeys().length,
      active_text_models: resolveFreeTextModels(),
      active_embedding_model: embeddingInfo(),
    },
    actual_runtime_metrics: {
      gemini: geminiMetrics,
      embeddings_cache: embeddingCache,
      retrieval: knowledgePerf.retrieval,
      approved_cache: knowledgePerf.cache,
      live_search: liveStats,
      api_5m: api5m,
      recent_server_errors_count: recentErrors().length,
      telemetry_status: analytics.telemetry_status,
      analytics_window_events: analytics.totals.total_questions,
      open_low_confidence_queue: analytics.totals.open_queue_items,
    },
    estimated_metrics: {
      disclaimer: 'Estimated process-local resource indicators since server start — not official Google Cloud billing or Firestore quota counters.',
      firestore_rest_queries: knowledgePerf.firestore_estimated.rest_run_queries,
      firestore_rest_doc_gets: knowledgePerf.firestore_estimated.rest_doc_gets,
      firestore_rest_docs_read: knowledgePerf.firestore_estimated.rest_docs_read,
      firestore_rest_errors: knowledgePerf.firestore_estimated.rest_errors,
      firestore_admin_reads: knowledgePerf.firestore_estimated.admin_reads,
      firestore_admin_writes: knowledgePerf.firestore_estimated.admin_writes,
      approx_approved_cache_bytes: knowledgePerf.firestore_estimated.approx_cached_chunks_bytes,
    },
    free_tier_limits_and_disclosures: {
      firestore_reference_caps: {
        daily_reads_reference: '50,000 read units / day (Spark Enterprise free-tier reference)',
        daily_writes_reference: '40,000 write units / day (Spark Enterprise free-tier reference)',
        realtime_updates_reference: '50,000 update units / day',
        resets_at: 'Midnight Pacific Time',
      },
      limitations: [
        'Remaining Google AI Studio per-minute/daily quota cannot be queried via free APIs.',
        'Automated scheduled cloud backups require Blaze billing and are disabled; manual free JSON backup exports & non-destructive restores are available below.',
        'Firestore telemetry retention cleanup runs on admin action rather than paid Cloud Functions.',
      ],
    },
    security_and_rules_integrity: {
      anonymous_telemetry_writes_blocked: true,
      backup_secrets_and_pii_redacted: true,
      backup_restore_non_destructive: true,
      ...rulesIntegrity,
    },
    ...(modelProbe ? { live_model_probe: modelProbe } : {}),
  }
}
