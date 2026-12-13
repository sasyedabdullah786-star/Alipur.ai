const cooldownUntil = new Map()
const COOLDOWN_MS = 60_000

function splitKeys(raw) {
  if (typeof raw !== 'string') return []
  return raw.split(/[\s,]+/).map((k) => k.trim()).filter(Boolean)
}

/**
 * Collect Gemini API keys from server environment secrets.
 * Supports GEMINI_API_KEY (single or comma-separated), GEMINI_API_KEYS,
 * and numbered secrets GEMINI_API_KEY_1..GEMINI_API_KEY_5.
 */
export function getGeminiApiKeys() {
  const seen = new Set()
  const ordered = []
  const add = (value) => {
    for (const key of splitKeys(value)) {
      if (!seen.has(key)) {
        seen.add(key)
        ordered.push(key)
      }
    }
  }
  add(process.env.GEMINI_API_KEY)
  add(process.env.GEMINI_API_KEYS)
  for (let i = 1; i <= 10; i += 1) add(process.env[`GEMINI_API_KEY_${i}`])
  add(process.env.GEMINI_FREE_API_KEY)
  add(process.env.GOOGLE_API_KEY)
  return ordered
}

export const hasGeminiApiKey = () => getGeminiApiKeys().length > 0

/** Order keys so non-cooled-down keys are tried first, while still keeping cooled-down keys as fallback. */
export function orderedGeminiKeys() {
  const keys = getGeminiApiKeys()
  const now = Date.now()
  const ready = []
  const cooling = []
  for (const key of keys) {
    const until = cooldownUntil.get(key) || 0
    if (until > now) cooling.push(key)
    else ready.push(key)
  }
  return [...ready, ...cooling]
}

export function markGeminiKeyLimited(key) {
  cooldownUntil.set(key, Date.now() + COOLDOWN_MS)
}

const modelCooldownUntil = new Map()
const MODEL_COOLDOWN_MS = 120_000

/** Order models so healthy models are tried first while keeping temporarily unavailable ones as last-resort fallback. */
export function orderedGeminiModels(models) {
  const now = Date.now()
  const ready = []
  const cooling = []
  for (const model of models) {
    const until = modelCooldownUntil.get(model) || 0
    if (until > now) cooling.push(model)
    else ready.push(model)
  }
  return [...ready, ...cooling]
}

export function markGeminiModelUnavailable(model) {
  modelCooldownUntil.set(model, Date.now() + MODEL_COOLDOWN_MS)
}

export function clearGeminiKeyCooldowns() {
  cooldownUntil.clear()
  modelCooldownUntil.clear()
}

