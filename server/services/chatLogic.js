/** Rules for the chat endpoint, kept pure so they can be tested. */
import { AUTHORITIES } from '../lib/validate.js'

const PATTERNS = {
  sistani: /\b(sistani|seestani|sayyid\s+ali\s+sistani)\b/i,
  makarem: /\b(makarem|makarim)\b/i,
  wahid: /\b(wahid\s+khorasani|wahid\s+khurasani|wahid)\b/i,
  khamenei: /\b(khamenei|khamenayi|khamnei)\b/i,
  shirazi: /\b(shirazi|sayed\s+shirazi)\b/i,
}
const RULING_TERMS = /\b(fatwa|ruling|marja|marja-e|haram|halal|wajib|mustahab|makruh|najis|taharah|prayer|salah|namaz|fasting|roza|khums|zakat)\b/i
const LOCAL_TERMS = /\b(alipur|alipura|allipura|alipuram|village|panchayat|local|nearby|bus|school|college|mosque|masjid|imambargah|community)\b/i

/** Every Marja named in the message. "Makarem Shirazi" counts as Makarem only. */
export function detectAuthorities(message) {
  const text = String(message || '').replace(/makarem\s+shirazi/gi, 'makarem')
  return AUTHORITIES.filter((id) => PATTERNS[id].test(text))
}
export const asksForRuling = (message) => RULING_TERMS.test(message)
export const mentionsLocalTopic = (message) => LOCAL_TERMS.test(message)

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

/** Short follow-ups ("what about his father?") are searched together with the previous question. */
export function buildRetrievalQuery(message, history) {
  const words = message.trim().split(/\s+/).length
  if (words >= 6) return message
  const previous = [...history].reverse().find((turn) => turn.role === 'user')
  return previous ? `${previous.text} ${message}`.slice(0, 1000) : message
}

export function noticeFor({ sources, authority, ruling }) {
  const religious = ruling || Boolean(authority) || sources.some((s) => s.category === 'marja' || s.category === 'islamic_reference')
  return religious ? 'not_a_fatwa' : null
}

export function toPublicSources(sources) {
  return sources.map((source, index) => ({
    id: `S${index + 1}`,
    title: source.title || 'Knowledge source',
    url: source.source_url || null,
    publisher: source.source_name || null,
    category: source.category || 'general',
    authority: source.authority || null,
    language: source.language || null,
    excerpt: String(source.excerpt || '').replace(/\s+/g, ' ').trim().slice(0, 360),
  }))
}
