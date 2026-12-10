const NOTTE_BASE_URL = 'https://api.notte.cc/functions'

export const NOTTE_FUNCTIONS = Object.freeze({
  page: '0256e532-4a16-4f30-ab92-e487d3e4e206',
  search: 'b61d9987-090d-488e-95ae-d13489ff2b95',
  sitemap: '97f96a5b-6047-404e-ba1a-6feb0e484800',
  youtubeChannels: 'de3e5f72-72b7-4770-ab41-789db7c31fac',
  youtubeVideo: 'fbd35055-8cca-4d96-bc6b-eb6bf010039d',
  islamicResources: 'd82694d6-0dde-4dc8-9f9d-5b19db9d0781',
  marjaResources: '5e38577f-cc5e-4f64-8162-a34f55a30fce',
  verify: 'dc9cebe7-1e08-4b44-a38f-1cee0675fa54',
  pdf: '9a61c7d9-ae39-49c7-8940-2e520e459e5b',
})

const MAX_TIMEOUT_MS = 120_000

export function isNotteConfigured() {
  return Boolean(process.env.NOTTE_API_KEY?.trim())
}

export async function runNotteFunction(functionId, variables = {}) {
  const apiKey = process.env.NOTTE_API_KEY?.trim()
  if (!apiKey) {
    const error = new Error('The Notte connection is not configured yet. Add NOTTE_API_KEY to the server environment.')
    error.code = 'NOTTE_NOT_CONFIGURED'
    error.status = 503
    throw error
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MAX_TIMEOUT_MS)
  try {
    const response = await fetch(`${NOTTE_BASE_URL}/${functionId}/runs/start`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'x-notte-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ function_id: functionId, variables, stream: false }),
      signal: controller.signal,
    })

    const raw = await response.text()
    let envelope
    try { envelope = raw ? JSON.parse(raw) : {} } catch {
      const error = new Error('The research service returned an unreadable response.')
      error.code = 'NOTTE_INVALID_RESPONSE'
      error.status = 502
      throw error
    }

    if (!response.ok) {
      const error = new Error(envelope?.error?.message || `Research service request failed (${response.status}).`)
      error.code = envelope?.error?.code || 'NOTTE_HTTP_ERROR'
      error.status = response.status >= 500 ? 502 : response.status
      throw error
    }

    // Notte wraps the function's typed result in the run envelope.
    const result = envelope?.result ?? envelope
    return {
      ...result,
      run: {
        function_id: envelope?.function_id || functionId,
        function_run_id: envelope?.function_run_id || null,
        status: envelope?.status || null,
      },
    }
  } catch (error) {
    if (error?.name === 'AbortError') {
      const timeout = new Error('The source is taking too long to respond. Please try again later.')
      timeout.code = 'NOTTE_TIMEOUT'
      timeout.status = 504
      throw timeout
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}
