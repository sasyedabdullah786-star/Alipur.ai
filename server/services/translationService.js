import { hasGeminiApiKey } from '../lib/geminiKeys.js'
import { callGeminiInteraction } from './geminiManager.js'
import { AppError } from '../lib/errors.js'
import {
  AUTHORITIES,
  LANGUAGES,
  SAFE_ID,
  TRANSLATION_LANGUAGES,
  TRANSLATION_REVIEW_STATUSES,
  oneOf,
  str,
} from '../lib/validate.js'


const LANGUAGE_LABELS = Object.freeze({
  en: 'English',
  kn: 'Kannada (ಕನ್ನಡ)',
  ur: 'Urdu script (اردو)',
  'roman-ur': 'Roman Urdu (Urdu written in Latin script)',
})

export const PROTECTED_RELIGIOUS_TERMS = Object.freeze([
  'wajib',
  'waajib',
  'haram',
  'haraam',
  'mustahab',
  'makruh',
  'mubah',
  'ihtiyat',
  'ihtiyat wajib',
  'taharah',
  'najis',
  'najasat',
  'ghusl',
  'wudu',
  'tayammum',
  'taqlid',
  'taqleed',
  'marja',
  'mujtahid',
  'ijtihad',
  'khums',
  'zakat',
  'ahkam',
  'fatwa',
  'risalah',
  'sistani',
  'khamenei',
  'makarem',
  'shirazi',
  'wahid',
  'ahlul bayt',
  'imam',
  'ashura',
  'karbala',
  'najaf',
  'qom',
  'alipur',
  'alipura',
])

export function extractProtectedTerms(text) {
  const raw = String(text || '')
  const lower = raw.toLowerCase()
  const found = []
  for (const term of PROTECTED_RELIGIOUS_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) {
      found.push(term)
    }
  }
  return found
}

export function detectUncertainTranslationFlags({
  sourceText = '',
  translatedText = '',
  targetLanguage = 'en',
  category = 'general',
  authority = null,
  preservedTerms = [],
} = {}) {
  const flags = []
  const srcLen = String(sourceText).trim().length
  const tgtLen = String(translatedText).trim().length

  if (category === 'marja' || (authority && AUTHORITIES.includes(authority))) {
    flags.push('marja_ruling_requires_human_verification')
  }
  if (srcLen > 0 && (tgtLen < srcLen * 0.25 || tgtLen > srcLen * 3.5)) {
    flags.push('length_mismatch_review_suggested')
  }
  if ((targetLanguage === 'en' || targetLanguage === 'roman-ur') && preservedTerms.length > 0) {
    const lowerTarget = String(translatedText).toLowerCase()
    const missing = preservedTerms.filter((t) => !lowerTarget.includes(t))
    if (missing.length > Math.floor(preservedTerms.length / 2)) {
      flags.push('protected_terms_transliteration_check')
    }
  }
  return flags
}

/**
 * Constructs a strictly separate translation entry without mutating the source text or original language.
 */
export function buildTranslationEntry({
  originalText,
  originalLanguage = null,
  targetLanguage,
  translatedText,
  model = null,
  category = 'general',
  authority = null,
  actorUid = 'system',
  now = new Date().toISOString(),
} = {}) {
  const lang = oneOf(targetLanguage, TRANSLATION_LANGUAGES, null)
  if (!lang) {
    throw new AppError(`Target translation language must be one of: ${TRANSLATION_LANGUAGES.join(', ')}.`, {
      status: 400,
      code: 'INVALID_TRANSLATION_LANGUAGE',
    })
  }
  const cleanTranslated = str(translatedText, { max: 12000 })
  if (!cleanTranslated) {
    throw new AppError('Translated text cannot be empty.', { status: 400, code: 'EMPTY_TRANSLATION' })
  }

  const origLang = originalLanguage ? oneOf(originalLanguage, LANGUAGES, str(originalLanguage, { max: 40 })) : null
  const preservedTerms = extractProtectedTerms(originalText)
  const uncertainFlags = detectUncertainTranslationFlags({
    sourceText: originalText,
    translatedText: cleanTranslated,
    targetLanguage: lang,
    category,
    authority,
    preservedTerms,
  })

  return {
    language: lang,
    text: cleanTranslated,
    original_language: origLang,
    is_machine_translated: true,
    review_status: 'needs_review',
    preserved_terms: preservedTerms,
    uncertain_flags: uncertainFlags,
    model: model ? str(model, { max: 120 }) : null,
    generated_by: SAFE_ID.test(actorUid) ? actorUid : 'system',
    generated_at: now,
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
  }
}

/**
 * Updates human review status (or manual correction) of a single language entry in `translations`.
 * Never alters the source chunk/document original content or original_language.
 */
export function applyTranslationReview(existingTranslations = {}, {
  targetLanguage,
  status,
  reviewerUid = 'admin',
  note = '',
  editedText = null,
  now = new Date().toISOString(),
} = {}) {
  const lang = oneOf(targetLanguage, TRANSLATION_LANGUAGES, null)
  if (!lang) {
    throw new AppError(`Translation language must be one of: ${TRANSLATION_LANGUAGES.join(', ')}.`, {
      status: 400,
      code: 'INVALID_TRANSLATION_LANGUAGE',
    })
  }
  const reviewStatus = oneOf(status, TRANSLATION_REVIEW_STATUSES, null)
  if (!reviewStatus) {
    throw new AppError(`Translation review status must be one of: ${TRANSLATION_REVIEW_STATUSES.join(', ')}.`, {
      status: 400,
      code: 'INVALID_TRANSLATION_REVIEW_STATUS',
    })
  }
  if (!SAFE_ID.test(reviewerUid)) {
    throw new AppError('Invalid reviewer identity.', { status: 401, code: 'INVALID_ACTOR' })
  }

  const currentMap = existingTranslations && typeof existingTranslations === 'object' ? { ...existingTranslations } : {}
  const existing = currentMap[lang]
  if (!existing && !editedText) {
    throw new AppError(`No translation exists for language "${lang}".`, { status: 404, code: 'TRANSLATION_NOT_FOUND' })
  }

  const nextText = editedText !== null && editedText !== undefined ? str(editedText, { max: 12000 }) : existing.text
  if (!nextText) {
    throw new AppError('Translated text cannot be empty.', { status: 400, code: 'EMPTY_TRANSLATION' })
  }

  currentMap[lang] = {
    ...(existing || {
      language: lang,
      is_machine_translated: true,
      preserved_terms: extractProtectedTerms(nextText),
      uncertain_flags: [],
      generated_by: reviewerUid,
      generated_at: now,
    }),
    text: nextText,
    review_status: reviewStatus,
    reviewed_by: reviewerUid,
    reviewed_at: now,
    review_note: str(note || '', { max: 500 }) || null,
    ...(editedText && existing && editedText !== existing.text ? { edited_by_reviewer: true } : {}),
  }

  return currentMap
}

async function callGeminiTranslation({ text, targetLanguage, originalLanguage, category, authority }) {
  if (!hasGeminiApiKey()) {
    throw new AppError('Gemini is not configured on the server. Add GEMINI_API_KEY to generate translations.', {
      status: 503,
      code: 'GEMINI_NOT_CONFIGURED',
    })
  }

  const targetLabel = LANGUAGE_LABELS[targetLanguage] || targetLanguage
  const sourceLangLabel = originalLanguage ? (LANGUAGE_LABELS[originalLanguage] || originalLanguage) : 'auto-detected source language'

  const systemInstruction = [
    `You are an accurate, faithful translator for Alipur AI. Translate the source text into ${targetLabel}.`,
    'STRICT TRANSLATION GOVERNANCE RULES:',
    '1. Translate strictly and faithfully from the supplied text. Do NOT add new facts, commentary, citations, or outside information.',
    '2. Preserve all religious and jurisprudential terms carefully (e.g., Wajib, Haram, Mustahab, Makruh, Ihtiyat Wajib, Taharah, Najis, Taqlid, Marja, Khums, Zakat, Ahkam).',
    category === 'marja' || authority
      ? `3. This is Marja-specific content (${authority || 'religious ruling'}). NEVER soften, change, broaden, or reinterpret the ruling; preserve legal qualifiers exactly.`
      : '3. Maintain neutral, respectful, plain community language.',
    '4. Output ONLY the translated text without preamble or markdown wrappers.',
  ].join('\n')

  const cleanSource = str(text, { max: 10000 })
  const input = `SOURCE LANGUAGE: ${sourceLangLabel}\nTARGET LANGUAGE: ${targetLabel}\n\nSOURCE TEXT:\n${cleanSource}`

  const res = await callGeminiInteraction({
    operation: 'translation',
    input,
    systemInstruction,
    maxOutputTokens: 1400,
    cacheKeyPayload: {
      text: cleanSource.slice(0, 1200),
      len: cleanSource.length,
      targetLanguage,
      category: category || 'general',
      authority: authority || null,
    },
  })

  return { translatedText: res.answer, model: res.model }
}

/**
 * Generates a machine translation entry via configured server-side Gemini or injected generator.
 * Always marks `is_machine_translated: true` and `review_status: 'needs_review'`.
 */
export async function generateMachineTranslation({
  text,
  targetLanguage,
  originalLanguage = null,
  category = 'general',
  authority = null,
  actorUid = 'admin',
  generateFn = callGeminiTranslation,
} = {}) {
  const sourceText = str(text, { max: 12000 })
  if (!sourceText) throw new AppError('Source text is required for translation.', { status: 400, code: 'SOURCE_TEXT_REQUIRED' })

  const lang = oneOf(targetLanguage, TRANSLATION_LANGUAGES, null)
  if (!lang) {
    throw new AppError(`Target translation language must be one of: ${TRANSLATION_LANGUAGES.join(', ')}.`, {
      status: 400,
      code: 'INVALID_TRANSLATION_LANGUAGE',
    })
  }

  const generated = await generateFn({
    text: sourceText,
    targetLanguage: lang,
    originalLanguage,
    category,
    authority,
  })

  return buildTranslationEntry({
    originalText: sourceText,
    originalLanguage,
    targetLanguage: lang,
    translatedText: generated.translatedText,
    model: generated.model,
    category,
    authority,
    actorUid,
  })
}
