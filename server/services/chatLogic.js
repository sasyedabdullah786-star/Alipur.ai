/** Rules for the chat endpoint, kept pure so they can be tested. */
import { AUTHORITIES } from '../lib/validate.js'

const PATTERNS = {
  sistani: /\b(sistani|seestani|sayyid\s+ali\s+sistani)\b/i,
  makarem: /\b(makarem|makarim)\b/i,
  wahid: /\b(wahid\s+khorasani|wahid\s+khurasani|wahid)\b/i,
  khamenei: /\b(khamenei|khamenayi|khamnei|khameini)\b/i,
  shirazi: /\b(shirazi|sayed\s+shirazi)\b/i,
}
const RULING_TERMS = /\b(fatwa|ruling|marja|marja-e|haram|halal|wajib|mustahab|makruh|najis|taharah|prayer|salah|namaz|fasting|roza|khums|zakat)\b/i
const LOCAL_TERMS = /\b(alipur|alipura|allipura|alipuram|anjuman|jafaria|jafria|behisht|alipur\s+hospital|khomeini\s+hospital|village|panchayat|local|nearby|bus|school|college|mosque|masjid|imambargah|community)\b/i

const INTERROGATIVE_OR_COMMAND = /\b(who|what|where|when|why|how|which|whom|whose|is|are|was|were|can|could|would|should|do|does|did|will|tell|explain|describe|define|compare|list|give|find|show|meaning|history|ruling|fatwa|kya|kaun|kahan|kab|kaise|kyun|batao|bataiye|batayein|samjhao|yahan|wahan)\b/i
const FOLLOW_UP_CONNECTOR = /^(and|or|also|then|so|what about|how about|about|his|her|its|their|that|this|those|these|aur|phir|uska|uski|uske|unke|unka)\b/i

/** Every Marja named in the message. "Makarem Shirazi" counts as Makarem only. */
export function detectAuthorities(message) {
  const text = String(message || '').replace(/makarem\s+shirazi/gi, 'makarem')
  return AUTHORITIES.filter((id) => PATTERNS[id].test(text))
}
export const asksForRuling = (message) => RULING_TERMS.test(message)
export const mentionsLocalTopic = (message) => LOCAL_TERMS.test(message)

/**
 * Classifies standalone entity queries (e.g. "Ayatollah Khamenei", "Imam Khomeini",
 * "Alipur Hospital", "Anjuman-e-Jafaria") so the assistant provides a grounded introduction
 * or a helpful clarification question instead of failing on short noun-phrase inputs.
 */
export function classifyQueryIntent(message) {
  const cleaned = String(message || '').replace(/\s+/g, ' ').trim()
  const entityText = cleaned.replace(/^[“"'`(\[]+|[”"'`)\].,;:!]+$/g, '').trim()
  const tokens = entityText ? entityText.split(/\s+/).filter(Boolean) : []
  const hasQuestionMark = /[?؟]/.test(cleaned)
  const hasVerbOrInterrogative = INTERROGATIVE_OR_COMMAND.test(entityText)
  const startsAsFollowUp = FOLLOW_UP_CONNECTOR.test(entityText)
  const authorities = detectAuthorities(entityText)

  const isEntityOnly = Boolean(
    entityText &&
    tokens.length >= 1 &&
    tokens.length <= 6 &&
    !hasQuestionMark &&
    !hasVerbOrInterrogative &&
    !startsAsFollowUp &&
    !asksForRuling(entityText),
  )

  const looksLikePerson = /\b(ayatollah|ayatullah|imam|allama|maulana|molana|moulana|sayyid|sayed|syed|sheikh|shaikh|ustad|agha|hujjatul|marja)\b/i.test(entityText) || authorities.length > 0
  const looksLikeInstitution = /\b(hospital|clinic|school|college|madrasa|mosque|masjid|imambargah|anjuman|trust|association|foundation|center|centre|library|graveyard|qabristan|portal|council|office)\b/i.test(entityText)

  return {
    kind: isEntityOnly ? 'entity_only' : 'question',
    is_entity_only: isEntityOnly,
    entity: isEntityOnly ? entityText : null,
    entity_type: !isEntityOnly
      ? null
      : looksLikePerson
        ? 'person'
        : looksLikeInstitution
          ? 'institution'
          : 'topic_or_entity',
    authority: authorities.length === 1 ? authorities[0] : null,
  }
}

export const CLARIFICATIONS = {
  ask: {
    en: 'I can help look for a source, but religious rulings can differ between Marjas. Which Marja do you follow (for example, Sistani, Shirazi, Khamenei, Makarem, or Wahid)?',
    kn: 'ಧಾರ್ಮಿಕ ನಿಯಮಗಳು ಮರ್ಜಾಗಳ ಪ್ರಕಾರ ಬದಲಾಗಬಹುದು. ನೀವು ಯಾವ ಮರ್ಜಾ ಅವರನ್ನು ಅನುಸರಿಸುತ್ತೀರಿ?',
    ur: 'شرعی احکام مراجع کے مطابق مختلف ہو سکتے ہیں۔ آپ کس مرجع کی تقلید کرتے ہیں؟',
    'roman-ur': 'Deeni ahkaam Marja ke mutabiq mukhtalif ho sakte hain. Aap kis Marja ki taqleed karte hain?',
  },
  multiple: {
    en: 'To keep rulings from being mixed up, I answer for one Marja at a time. Which one should I use for this question?',
    kn: 'ತೀರ್ಪುಗಳು ಬೆರೆತುಹೋಗದಿರಲು, ನಾನು ಒಮ್ಮೆಗೆ ಒಬ್ಬ ಮರ್ಜಾ ಅವರ ಬಗ್ಗೆ ಮಾತ್ರ ಉತ್ತರಿಸುತ್ತೇನೆ. ಈ ಪ್ರಶ್ನೆಗೆ ಯಾರನ್ನು ಬಳಸಲಿ?',
    ur: 'احکام آپس میں خلط ملط نہ ہوں، اس لیے میں ایک وقت میں ایک مرجع کے مطابق جواب دیتا ہوں۔ اس سوال کے لیے کون سا مرجع لوں؟',
    'roman-ur': 'Ahkaam aapas mein mix na hon, isliye main ek waqt mein ek Marja ke mutabiq jawab deta hoon. Is sawal ke liye kaun sa Marja loon?',
  },
}

/** Keep the last few turns as plain text for follow-up questions. Anything malformed is dropped. */
export function sanitizeHistory(raw, { maxTurns = 6, maxChars = 700 } = {}) {
  if (!Array.isArray(raw)) return []
  const turns = []
  for (const item of raw.slice(-maxTurns)) {
    if (!item || (item.role !== 'user' && item.role !== 'assistant') || typeof item.text !== 'string') continue
    const text = item.text.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, maxChars)
    if (text) turns.push({ role: item.role, text })
  }
  return turns
}

/** Short follow-ups ("what about his father?") are searched together with the previous question; standalone entities search directly. */
export function buildRetrievalQuery(message, history, { intent = null } = {}) {
  const cleaned = String(message || '').trim()
  const detectedIntent = intent || classifyQueryIntent(cleaned)
  if (detectedIntent.is_entity_only) return cleaned
  const words = cleaned.split(/\s+/).length
  if (words >= 6) return cleaned
  const previous = [...(history || [])].reverse().find((turn) => turn.role === 'user')
  return previous ? `${previous.text} ${cleaned}`.slice(0, 1000) : cleaned
}

/**
 * Guarantees Alipur AI never returns a blank or unusable response when the upstream model
 * returns empty/malformed text. Strictly grounds any cited claims in retrieved approved sources.
 */
export function buildSafeFallbackAnswer({
  question,
  language = 'en',
  sources = [],
  authority = null,
  intent = null,
} = {}) {
  const entityName = intent?.entity || String(question || '').trim().slice(0, 140)
  const isEntity = Boolean(intent?.is_entity_only)

  if (Array.isArray(sources) && sources.length > 0) {
    const top = sources.slice(0, 2)
    const lines = top.map((src, idx) => {
      const refId = `S${idx + 1}`
      const locParts = [
        src.title || 'Verified source',
        src.section_heading ? `Section: ${src.section_heading}` : null,
        src.page_number != null ? `Page ${src.page_number}` : null,
      ].filter(Boolean).join(' · ')
      const snippet = String(src.excerpt || '').replace(/\s+/g, ' ').trim().slice(0, 320)
      return `- **${locParts}** [${refId}]: ${snippet}${snippet.length >= 320 ? '…' : ''}`
    })

    const intro = {
      en: isEntity
        ? `Here is what the approved sources available to me say about **${entityName}**:`
        : 'Here is what I found in the approved sources available to me:',
      kn: isEntity
        ? `**${entityName}** ಕುರಿತು ಲಭ್ಯವಿರುವ ಅನುಮೋದಿತ ಮೂಲಗಳಲ್ಲಿ ಕಂಡುಬಂದ ಮಾಹಿತಿ:`
        : 'ಲಭ್ಯವಿರುವ ಅನುಮೋದಿತ ಮೂಲಗಳಲ್ಲಿ ಕಂಡುಬಂದ ಮಾಹಿತಿ:',
      ur: isEntity
        ? `**${entityName}** کے بارے میں دستیاب منظور شدہ مآخذ سے درج ذیل معلومات ملی ہیں:`
        : 'دستیاب منظور شدہ مآخذ سے درج ذیل معلومات ملی ہیں:',
      'roman-ur': isEntity
        ? `**${entityName}** ke baare mein dastiyab manzoor-shuda makhaz se yeh maloomat mili hain:`
        : 'Dastiyab manzoor-shuda makhaz se yeh maloomat mili hain:',
    }[language] || `Here is what the approved sources available to me say about **${entityName}**:`

    const followUp = {
      en: isEntity
        ? 'Would you like to know something more specific about this topic (such as history, role, or a specific ruling)?'
        : 'If you need more specific details, please ask a narrower follow-up question.',
      kn: isEntity
        ? 'ಈ ವಿಷಯದ ಬಗ್ಗೆ ಇನ್ನಷ್ಟು ನಿರ್ದಿಷ್ಟ ಮಾಹಿತಿ (ಉದಾಹರಣೆಗೆ ಇತಿಹಾಸ, ಪಾತ್ರ, ಅಥವಾ ನಿರ್ದಿಷ್ಟ ನಿಯಮ) ಬೇಕೇ?'
        : 'ನಿಮಗೆ ಇನ್ನಷ್ಟು ನಿರ್ದಿಷ್ಟ ವಿವರಗಳು ಬೇಕಾದರೆ ದಯವಿಟ್ಟು ಪ್ರಶ್ನೆಯನ್ನು ಸ್ಪಷ್ಟಪಡಿಸಿ.',
      ur: isEntity
        ? 'کیا آپ اس بارے میں کوئی خاص تفصیل جاننا چاہتے ہیں (جیسے تعارف، تاریخ، یا کوئی شرعی مسئلہ)؟'
        : 'اگر آپ کو مزید مخصوص تفصیل چاہیے تو براہِ کرم سوال واضح کریں۔',
      'roman-ur': isEntity
        ? 'Kya aap iske baare mein koi khaas tafseel jaanna chahte hain (jaise taaruf, tareekh, ya koi masla)?'
        : 'Agar aapko mazeed makhsoos tafseel chahiye to barah-e-karam apna sawal wazeh karein.',
    }[language] || 'Would you like to ask a more specific follow-up question?'

    return `${intro}\n\n${lines.join('\n')}\n\n${followUp}`
  }

  if (isEntity) {
    if (authority) {
      return ({
        en: `I do not have verified details from the office of **${entityName}** in the approved library for this query yet. Could you share what you would like to know about **${entityName}** — for example, a brief introduction or a specific religious question?`,
        kn: `**${entityName}** ಅವರ ಕಚೇರಿಯಿಂದ ಪರಿಶೀಲಿಸಿದ ವಿವರಗಳು ಇನ್ನೂ ಅನುಮೋದಿತ ಸಂಗ್ರಹದಲ್ಲಿಲ್ಲ. ನಿಮಗೆ **${entityName}** ಅವರ ಪರಿಚಯ ಬೇಕೇ ಅಥವಾ ನಿರ್ದಿಷ್ಟ ಧಾರ್ಮಿಕ ಪ್ರಶ್ನೆ ಇದೆಯೇ?`,
        ur: `اس وقت منظور شدہ لائبریری میں **${entityName}** کے دفتر سے تصدیق شدہ تفصیلات موجود نہیں ہیں۔ کیا آپ **${entityName}** کا تعارف چاہتے ہیں یا ان کے مطابق کوئی خاص شرعی مسئلہ پوچھنا چاہتے ہیں؟`,
        'roman-ur': `Is waqt manzoor-shuda library mein **${entityName}** ke daftar se tasdeeq-shuda tafseelat maujood nahi hain. Kya aap **${entityName}** ka taaruf chahte hain ya unke mutabiq koi khaas masla poochna chahte hain?`,
      }[language]) || `I do not have verified details for **${entityName}** yet. Could you clarify whether you want a biographical overview or a specific religious question?`
    }

    return ({
      en: `I couldn't find a verified entry for **${entityName}** in the approved sources available to me right now. Could you share a little more context about what you are looking for (for example, a brief introduction, location/services in Alipur, or historical background)?`,
      kn: `ಲಭ್ಯವಿರುವ ಅನುಮೋದಿತ ಮೂಲಗಳಲ್ಲಿ **${entityName}** ಕುರಿತು ಪರಿಶೀಲಿಸಿದ ಮಾಹಿತಿ ಸದ್ಯಕ್ಕೆ ಸಿಗಲಿಲ್ಲ. ನಿಮಗೆ ಯಾವ ವಿವರ ಬೇಕು (ಪರಿಚಯ, ಸ್ಥಳ/ಸೇವೆಗಳು, ಅಥವಾ ಇತಿಹಾಸ) ಎಂದು ತಿಳಿಸುವಿರಾ?`,
      ur: `اس وقت دستیاب منظور شدہ مآخذ میں **${entityName}** کے بارے میں تصدیق شدہ معلومات نہیں مل سکیں۔ کیا آپ واضح کر سکتے ہیں کہ آپ کس قسم کی معلومات چاہتے ہیں (تعارف، مقام/خدمات، یا تاریخی پس منظر)؟`,
      'roman-ur': `Is waqt dastiyab manzoor-shuda makhaz mein **${entityName}** ke baare mein tasdeeq-shuda maloomat nahi mil sakin. Kya aap bata sakte hain ke aap kya jaanna chahte hain (taaruf, jagah/khidmat, ya tareekh)?`,
    }[language]) || `I couldn't find a verified entry for **${entityName}** right now. Could you clarify what specific information you would like?`
  }

  return ({
    en: "I couldn't verify this from the approved sources available to me right now. Could you rephrase your question or mention the specific person, place, or Marja you are asking about?",
    kn: 'ಲಭ್ಯವಿರುವ ಅನುಮೋದಿತ ಮೂಲಗಳಿಂದ ಇದನ್ನು ಸದ್ಯಕ್ಕೆ ಪರಿಶೀಲಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ನಿಮ್ಮ ಪ್ರಶ್ನೆಯನ್ನು ಸ್ಪಷ್ಟಪಡಿಸಿ ಅಥವಾ ನಿರ್ದಿಷ್ಟ ವ್ಯಕ್ತಿ, ಸ್ಥಳ ಅಥವಾ ಮರ್ಜಾ ಅವರನ್ನು ತಿಳಿಸಿ.',
    ur: 'اس وقت دستیاب منظور شدہ مآخذ سے اس کی تصدیق نہیں ہو سکی۔ براہِ کرم اپنا سوال واضح کریں یا متعلقہ شخصیت، مقام یا مرجع کا نام لکھیں۔',
    'roman-ur': 'Is waqt dastiyab manzoor-shuda makhaz se iski tasdeeq nahi ho saki. Barah-e-karam apna sawal wazeh karein ya mutalliqah shakhsiyat, jagah ya Marja ka naam likhein.',
  }[language]) || "I couldn't verify this from the approved sources available to me right now. Could you clarify your question?"
}

export function noticeFor({ sources, authority, ruling }) {
  const religious = ruling || Boolean(authority) || sources.some((s) => s.category === 'marja' || s.category === 'islamic_reference')
  return religious ? 'not_a_fatwa' : null
}

export function toPublicSources(sources, selectedLanguage = 'en') {
  return sources.map((source, index) => {
    const srcLang = source.language || null
    const translationEntry = srcLang && selectedLanguage && source.translations?.[selectedLanguage]
    const isMachineTranslated = Boolean(
      translationEntry?.is_machine_translated ||
      (srcLang && selectedLanguage && srcLang !== selectedLanguage && !['ar', 'fa'].includes(selectedLanguage)),
    )
    return {
      id: `S${index + 1}`,
      title: source.title || 'Knowledge source',
      url: source.source_url || null,
      publisher: source.source_name || null,
      category: source.category || 'general',
      authority: source.authority || null,
      language: srcLang,
      original_language: source.original_language || srcLang,
      machine_translated: isMachineTranslated,
      excerpt: String(source.excerpt || '').replace(/\s+/g, ' ').trim().slice(0, 360),
      ...(source.document_id ? { document_id: source.document_id } : {}),
      ...(source.source_id ? { source_id: source.source_id } : {}),
      ...(source.published_at ? { published_at: source.published_at } : {}),
      ...(source.trust_tier ? { trust_tier: source.trust_tier } : {}),
      ...(source.upstream_verification ? { upstream_verification: source.upstream_verification } : {}),
      ...(source.page_number != null ? { page_number: source.page_number } : {}),
      ...(source.section_heading ? { section_heading: source.section_heading } : {}),
      ...(source.live ? { live: true } : {}),
      ...(source.google_search ? { google_search: true } : {}),
    }
  })
}

const NOISE_STOPWORDS = new Set(
  'a an and are as at be by for from has have how i in is it of on or that the their this to was what when where which who why with about into tell explain describe give find show please hai hain kya kaun kahan kab kaise kyun imam sayyid sayed syed ayatollah ayatullah shaykh sheikh shaikh maulana molana moulana'.split(' '),
)

const ENTITY_EQUIVALENTS = {
  khamenei: ['khamenei', 'khamenayi', 'khamnei', 'khameini'],
  khomeini: ['khomeini', 'khomaini'],
  jafaria: ['jafaria', 'jafria', 'jafariya'],
  alipur: ['alipur', 'alipura', 'allipura', 'alipuram'],
}

/**
 * Returns false when weak/low-confidence retrieved chunks do not actually mention
 * any distinguishing term from the query (e.g., noisy semantic fallback matching an unrelated page),
 * allowing chatHandler to switch cleanly to Google AI / Google Search fallback.
 */
export function hasRelevantApprovedCoverage(sources = [], query = '', intent = null, confidence = null) {
  if (!Array.isArray(sources) || sources.length === 0) return false
  if (confidence?.level !== 'low') return true
  if (typeof confidence?.term_coverage === 'number' && confidence.term_coverage > 0) return true

  const focus = String(intent?.entity || query || '').toLowerCase()
  const rawTokens = focus.replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/).filter((t) => t.length >= 3 && !NOISE_STOPWORDS.has(t))
  if (rawTokens.length === 0) return true

  const corpus = sources
    .map((s) => `${s.title || ''} ${s.section_heading || ''} ${s.excerpt || ''}`.toLowerCase())
    .join(' ')

  return rawTokens.some((tok) => {
    const alts = ENTITY_EQUIVALENTS[tok] || [tok]
    return alts.some((variant) => corpus.includes(variant))
  })
}

const ROMAN_URDU_MARKERS = /\b(kya|hai|hain|kaun|kahan|kaise|kyun|kyunki|batao|bataiye|baare|mein|parhna|namaz|roza|safar|jagah|zaroori|mukammal|sharait|hoga|hogi|nahi|nahin|chahiye|farz|wajib|masla|masail|aap|hum|mera|meri|mere|karna|hota|hoti|milega|pahunchein|ke|ki|ka)\b/i

/**
 * Detects user input script and Roman Urdu / mixed-language usage without overriding
 * explicit language selection.
 */
export function detectQueryLanguage(message) {
  const text = String(message || '')
  const hasKannada = /\p{Script=Kannada}/u.test(text)
  const hasArabicUrdu = /\p{Script=Arabic}/u.test(text)
  const hasLatin = /[A-Za-z]{2,}/.test(text)
  const hasRomanUrdu = ROMAN_URDU_MARKERS.test(text)

  const scriptsPresent = [hasKannada, hasArabicUrdu, hasLatin].filter(Boolean).length
  const mixedLanguage = scriptsPresent > 1 || (hasRomanUrdu && /\b(where|what|when|how|explain|which|tell)\b/i.test(text))

  let detected = 'en'
  if (hasKannada && !hasArabicUrdu) detected = 'kn'
  else if (hasArabicUrdu && !hasKannada) detected = 'ur'
  else if (hasKannada && hasArabicUrdu) detected = 'kn'
  else if (hasRomanUrdu) detected = 'roman-ur'

  return { detected_language: detected, mixed_language: mixedLanguage }
}

/**
 * Validates that [S#] citations actually point to supplied source indexes (1..sources.length)
 * and never accepts out-of-range fabricated citations.
 */
export function validateCitations(answer, sources = []) {
  const text = String(answer || '')
  const matches = [...text.matchAll(/\[S(\d{1,2})\]/g)].map((m) => Number(m[1]))
  if (!sources.length) {
    return { valid: matches.length === 0, cited_indices: [], invalid_indices: matches }
  }
  const cited = [...new Set(matches.filter((n) => n >= 1 && n <= sources.length))]
  const invalid = [...new Set(matches.filter((n) => n < 1 || n > sources.length))]
  return {
    valid: cited.length > 0 && invalid.length === 0,
    cited_indices: cited,
    invalid_indices: invalid,
  }
}

/**
 * Computes honest answer transparency & calibrated confidence based on actual evidence quality,
 * never simply the presence of citation markers.
 */
export function evaluateEvidenceTransparency({
  sources = [],
  retrievalConfidence = { level: 'none' },
  citationValidation = { valid: true, cited_indices: [], invalid_indices: [] },
  selectedLanguage = 'en',
  detectedLanguage = 'en',
  mixedLanguage = false,
  unsupportedLanguageRequested = null,
  liveSearchUsed = false,
  googleSearchGrounded = false,
  poweredBy = 'ABD"I',
  authority = null,
  ruling = false,
  mentionsLocal = false,
} = {}) {
  const rawLevel = retrievalConfidence?.level || (sources.length ? 'medium' : 'none')
  const citationValid = Boolean(citationValidation?.valid)

  const officialUsed = sources.some((s) => s.trust_tier === 'official')
  const reviewedUsed = sources.some((s) => s.trust_tier === 'reviewed' || s.upstream_verification === 'REVIEWED_BASELINE')
  const onlyCandidateSources = sources.length > 0 && sources.every((s) => !officialUsed && !reviewedUsed && !s.live && !s.google_search)
  const crossLanguageOrMachineTranslated = sources.some(
    (s) => s.translations?.[selectedLanguage]?.is_machine_translated || (s.language && s.language !== selectedLanguage),
  )

  let effectiveConfidence = rawLevel
  if (sources.length === 0) {
    effectiveConfidence = 'none'
  } else if (!citationValid || rawLevel === 'low' || rawLevel === 'none' || onlyCandidateSources) {
    effectiveConfidence = 'low'
  }

  let evidenceLevel = 'general_knowledge'
  if (sources.length === 0 || poweredBy === 'Google') {
    evidenceLevel = (ruling || mentionsLocal || (Boolean(authority) && googleSearchGrounded === false && poweredBy !== 'Google')) && sources.length === 0
      ? 'insufficient_evidence'
      : 'general_knowledge'
  } else if (!citationValid || effectiveConfidence === 'low' || effectiveConfidence === 'none') {
    evidenceLevel = 'limited_evidence'
  } else if (effectiveConfidence === 'high' && (officialUsed || reviewedUsed || liveSearchUsed)) {
    evidenceLevel = 'verified_sources'
  } else {
    evidenceLevel = 'approved_sources'
  }

  return {
    effective_confidence: effectiveConfidence,
    transparency: {
      evidence_level: evidenceLevel,
      confidence: effectiveConfidence,
      citation_valid: citationValid,
      official_source_used: officialUsed,
      reviewed_source_used: reviewedUsed,
      live_source_used: Boolean(liveSearchUsed),
      google_search_grounded: Boolean(googleSearchGrounded),
      powered_by: poweredBy,
      selected_language: selectedLanguage,
      detected_input_language: detectedLanguage,
      mixed_language_query: Boolean(mixedLanguage),
      unsupported_language_fallback: unsupportedLanguageRequested || null,
      machine_translated_answer: Boolean(sources.length > 0 && crossLanguageOrMachineTranslated),
      marja_isolated: authority || null,
      official_translation_warning: Boolean((ruling || authority) && crossLanguageOrMachineTranslated),
    },
  }
}

/**
 * Merges stored approved sources with freshly fetched verified live sources.
 * Strictly preserves Marja isolation and replaces stale stored entries when a fresher live
 * extraction from the same canonical URL exists.
 */
export function mergeLiveSources(storedSources = [], liveSources = [], { authority = null, limit = 5 } = {}) {
  const isAuthoritySafe = (s) => {
    if (!s) return false
    if (authority) return s.authority === authority
    return !s.authority && s.category !== 'marja'
  }

  const liveByUrl = new Map()
  const safeLive = []
  for (const s of liveSources) {
    if (!isAuthoritySafe(s)) continue
    safeLive.push(s)
    if (s.source_url) liveByUrl.set(s.source_url, s)
  }

  const merged = []
  const seen = new Set()

  // Live results take precedence over same-URL stale stored entries
  for (const s of safeLive) {
    const key = `${s.source_url || s.id}|${s.chunk_index ?? s.section_heading ?? s.page_number ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(s)
  }

  for (const s of storedSources) {
    if (!isAuthoritySafe(s)) continue
    if (s.source_url && liveByUrl.has(s.source_url)) continue
    const key = `${s.source_url || s.id}|${s.chunk_index ?? s.section_heading ?? s.page_number ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(s)
  }

  merged.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
  return merged.slice(0, limit)
}
