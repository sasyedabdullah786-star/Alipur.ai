import { computeCoverageReport } from './coverageService.js'
import { getAnalyticsSummary } from './analyticsService.js'
import { listCommunityFeedback } from './feedbackService.js'

function normalizeQuestionKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Pure aggregator building Community Insights and the Knowledge Gap Report
 * from existing Coverage, Retrieval Analytics, and Community Feedback.
 * Strictly read-only: recommends admin actions without modifying approved knowledge.
 */
export function buildCommunityInsightsReport({
  coverage = null,
  analytics = null,
  feedback = null,
  nowMs = Date.now(),
} = {}) {
  const cov = coverage || computeCoverageReport({})
  const ana = analytics || {
    totals: {},
    by_language: {},
    by_category: {},
    low_confidence_queue: [],
  }
  const fb = feedback || { retention_days: 90, feedback_status: {}, items: [] }
  const items = Array.isArray(fb.items) ? fb.items : []

  let helpfulCount = 0
  let notHelpfulCount = 0
  let unresolvedCount = 0
  const byReason = {
    helpful: 0,
    not_helpful: 0,
    incorrect_information: 0,
    missing_information: 0,
    wrong_language: 0,
    citation_problem: 0,
  }
  const byLanguage = {}
  const byCategory = {}
  const byAuthority = {}
  const sourceReports = new Map()

  for (const item of items) {
    if (item.rating === 'helpful') helpfulCount += 1
    else notHelpfulCount += 1
    if (item.status !== 'resolved') unresolvedCount += 1

    const reason = item.reason || (item.rating === 'helpful' ? 'helpful' : 'not_helpful')
    byReason[reason] = (byReason[reason] || 0) + 1

    const lang = item.language || 'en'
    if (!byLanguage[lang]) {
      byLanguage[lang] = {
        total: 0,
        helpful: 0,
        not_helpful: 0,
        wrong_language: 0,
        incorrect_information: 0,
        missing_information: 0,
        citation_problem: 0,
      }
    }
    byLanguage[lang].total += 1
    if (item.rating === 'helpful') byLanguage[lang].helpful += 1
    else byLanguage[lang].not_helpful += 1
    if (reason in byLanguage[lang] && reason !== 'helpful' && reason !== 'not_helpful') {
      byLanguage[lang][reason] += 1
    }

    const cat = item.category || 'general'
    byCategory[cat] = (byCategory[cat] || 0) + 1
    if (item.authority) byAuthority[item.authority] = (byAuthority[item.authority] || 0) + 1

    if (item.rating !== 'helpful') {
      for (const s of item.source_refs || []) {
        const key = s.source_id || s.source_name || s.title
        if (!key) continue
        const cur = sourceReports.get(key) || {
          source_id: s.source_id || null,
          source_name: s.source_name || s.title || 'Source',
          report_count: 0,
          reasons: {},
        }
        cur.report_count += 1
        cur.reasons[reason] = (cur.reasons[reason] || 0) + 1
        sourceReports.set(key, cur)
      }
    }
  }

  // Group repeated unanswered / low-confidence / missing-info questions without storing PII
  const unansweredMap = new Map()
  const addGapQuestion = ({ question, language, category, authority, source }) => {
    const key = normalizeQuestionKey(question)
    if (!key) return
    const cur = unansweredMap.get(key) || {
      question: String(question).slice(0, 200),
      occurrences: 0,
      languages: [],
      category: category || 'general',
      authority: authority || null,
      signals: new Set(),
    }
    cur.occurrences += 1
    if (language && !cur.languages.includes(language)) cur.languages.push(language)
    if (source) cur.signals.add(source)
    unansweredMap.set(key, cur)
  }

  for (const q of ana.low_confidence_queue || []) {
    addGapQuestion({
      question: q.question,
      language: q.language,
      category: q.category,
      authority: q.authority,
      source: q.insufficient_reason || 'low_confidence',
    })
  }
  for (const item of items) {
    if (item.reason === 'missing_information' || item.reason === 'incorrect_information' || item.reason === 'citation_problem') {
      if (item.question_summary) {
        addGapQuestion({
          question: item.question_summary,
          language: item.language,
          category: item.category,
          authority: item.authority,
          source: `feedback:${item.reason}`,
        })
      }
    }
  }

  const frequentUnanswered = [...unansweredMap.values()]
    .map((x) => ({
      question: x.question,
      occurrences: x.occurrences,
      languages: x.languages,
      category: x.category,
      authority: x.authority,
      signals: [...x.signals],
    }))
    .sort((a, b) => b.occurrences - a.occurrences)
    .slice(0, 20)

  const weakLanguages = []
  const allLangs = new Set([...Object.keys(ana.by_language || {}), ...Object.keys(byLanguage)])
  for (const lang of allLangs) {
    const fbLang = byLanguage[lang] || { total: 0, not_helpful: 0, wrong_language: 0 }
    const qLang = (ana.low_confidence_queue || []).filter((q) => (q.language || 'en') === lang).length
    const negativeRate = fbLang.total ? Math.round((fbLang.not_helpful / fbLang.total) * 100) : 0
    if (qLang > 0 || fbLang.not_helpful > 0 || fbLang.wrong_language > 0) {
      weakLanguages.push({
        language: lang,
        low_confidence_count: qLang,
        feedback_total: fbLang.total,
        unhelpful_count: fbLang.not_helpful,
        wrong_language_reports: fbLang.wrong_language,
        unhelpful_rate_pct: negativeRate,
      })
    }
  }
  weakLanguages.sort((a, b) => (b.unhelpful_count + b.low_confidence_count) - (a.unhelpful_count + a.low_confidence_count))

  const citationProblemItems = items
    .filter((i) => i.reason === 'citation_problem')
    .slice(0, 15)
    .map((i) => ({
      id: i.id,
      question_summary: i.question_summary,
      language: i.language,
      comment: i.comment,
      source_refs: i.source_refs || [],
      status: i.status,
      created_at: i.created_at,
    }))

  const recommendedActions = []
  const zeroLocal = (cov.sections?.local_alipur || []).filter((b) => b.approved_chunks === 0 && b.approved_documents === 0)
  if (zeroLocal.length > 0) {
    recommendedActions.push({
      action_type: 'add_source',
      target_tab: 'sources',
      suggested_category: 'alipur',
      suggested_authority: null,
      title: `Add verified local Alipur sources (${zeroLocal.map((z) => z.label).slice(0, 4).join(', ')})`,
      reason: `${zeroLocal.length} local Alipur topic bucket(s) currently have zero approved content.`,
      auto_applied: false,
    })
  }
  if ((ana.totals?.citation_failures || 0) > 0 || byReason.citation_problem > 0) {
    recommendedActions.push({
      action_type: 'inspect_citations',
      target_tab: 'quality',
      suggested_category: null,
      suggested_authority: null,
      title: 'Inspect citation formatting & source attribution quality',
      reason: `${(ana.totals?.citation_failures || 0) + byReason.citation_problem} citation problem(s) flagged across telemetry and feedback.`,
      auto_applied: false,
    })
  }
  if (frequentUnanswered.length > 0) {
    const topGap = frequentUnanswered[0]
    recommendedActions.push({
      action_type: 'add_source',
      target_tab: 'sources',
      suggested_category: topGap.category || 'alipur',
      suggested_authority: topGap.authority || null,
      title: `Register verified source for recurring gap: "${topGap.question.slice(0, 80)}"`,
      reason: `Asked or flagged ${topGap.occurrences} time(s) without sufficient approved evidence.`,
      auto_applied: false,
    })
  }
  for (const w of weakLanguages.filter((l) => l.wrong_language_reports > 0 || l.unhelpful_count >= 2)) {
    recommendedActions.push({
      action_type: 'review_translation',
      target_tab: 'review',
      suggested_category: null,
      suggested_authority: null,
      title: `Review ${w.language} language answers and translations`,
      reason: `${w.unhelpful_count} unhelpful and ${w.wrong_language_reports} wrong-language report(s) for ${w.language}.`,
      auto_applied: false,
    })
  }

  const totalFeedback = items.length
  return {
    generated_at: new Date(nowMs).toISOString(),
    governance_notice: 'Community feedback and knowledge gaps never automatically ingest, verify, or approve knowledge. Review and register sources explicitly in Source Manager.',
    retention_days: fb.retention_days || 90,
    feedback_status: fb.feedback_status,
    community_insights: {
      total_feedback: totalFeedback,
      helpful_count: helpfulCount,
      not_helpful_count: notHelpfulCount,
      helpful_rate_pct: totalFeedback ? Math.round((helpfulCount / totalFeedback) * 100) : null,
      unresolved_count: unresolvedCount,
      by_reason: byReason,
      by_language: byLanguage,
      by_category: byCategory,
      by_authority: byAuthority,
      reported_sources: [...sourceReports.values()].sort((a, b) => b.report_count - a.report_count).slice(0, 15),
      items: items.slice(0, 100),
    },
    knowledge_gaps: {
      insufficient_categories_count: (cov.insufficient_categories || []).length,
      insufficient_categories: cov.insufficient_categories || [],
      frequent_unanswered_questions: frequentUnanswered,
      citation_problems_total: (ana.totals?.citation_failures || 0) + byReason.citation_problem,
      citation_problem_reports: citationProblemItems,
      weak_languages: weakLanguages,
      recommended_actions: recommendedActions,
    },
  }
}

export async function getCommunityInsightsReport({
  snapshot = null,
  persistedEvents = [],
  persistedFeedback = [],
  dbOverride = null,
} = {}) {
  const { loadLibrarySnapshot } = await import('./knowledgeStore.js')
  const libSnapshot = snapshot || (await loadLibrarySnapshot().catch(() => ({ sources: [], documents: [], chunks: [], jobs: [] })))
  const [coverage, analytics, feedback] = await Promise.all([
    Promise.resolve(computeCoverageReport(libSnapshot)),
    getAnalyticsSummary({ persistedEvents }),
    listCommunityFeedback({ persistedItems: persistedFeedback, dbOverride }),
  ])
  return buildCommunityInsightsReport({ coverage, analytics, feedback })
}
