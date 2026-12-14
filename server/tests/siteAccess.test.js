import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { clearSiteAccessCache, renderPage, requireSiteAccess } from '../lib/siteAccess.js'
import { __setForTests } from '../services/firebaseAdmin.js'

const SAMPLE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta property="og:title" content="Alipur AI" />
    <meta property="og:description" content="Default description" />
    <meta property="og:image" content="/og-image.png" />
    <meta name="twitter:title" content="Alipur AI — Knowledge, closer to home" />
    <meta name="twitter:description" content="Default twitter description" />
    <meta name="twitter:image" content="/og-image.png" />
    <title>Alipur AI — Knowledge, closer to home</title>
  </head>
  <body><div id="root"></div></body>
</html>`

test('renderPage writes WhatsApp invite meta tags & title for active invites, and leaves reserved/inactive paths untouched', async () => {
  const oldFetch = globalThis.fetch
  clearSiteAccessCache()
  globalThis.fetch = async (url) => {
    if (String(url).includes('alipur_invites/example-alipur')) {
      return {
        ok: true,
        json: async () => ({
          fields: {
            slug: { stringValue: 'example-alipur' },
            name: { stringValue: 'Syed <Ali>' },
            active: { booleanValue: true },
          },
        }),
      }
    }
    if (String(url).includes('alipur_invites/disabled-invite')) {
      return {
        ok: true,
        json: async () => ({
          fields: {
            slug: { stringValue: 'disabled-invite' },
            name: { stringValue: 'Old Tester' },
            active: { booleanValue: false },
          },
        }),
      }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }

  try {
    const invitedHtml = await renderPage(SAMPLE_HTML, '/example-alipur', 'https://alipur.ai.studio')
    assert.match(invitedHtml, /<title>Syed &#60;Ali&#62;, you're invited to test Alipur AI<\/title>/)
    assert.match(invitedHtml, /<meta property="og:title" content="Syed &#60;Ali&#62;, you're invited to test Alipur AI" \/>/)
    assert.match(invitedHtml, /<meta property="og:description" content="Private preview\. Ask in English, Kannada, Urdu or Roman Urdu\." \/>/)
    assert.match(invitedHtml, /<meta property="og:image" content="https:\/\/alipur\.ai\.studio\/og-image\.png" \/>/)
    assert.match(invitedHtml, /<meta name="twitter:image" content="https:\/\/alipur\.ai\.studio\/og-image\.png" \/>/)
    assert.match(invitedHtml, /<meta property="og:url" content="https:\/\/alipur\.ai\.studio\/example-alipur" \/>/)
    assert.match(invitedHtml, /<meta name="robots" content="noindex" \/>/)

    const reservedHtml = await renderPage(SAMPLE_HTML, '/chat', 'https://alipur.ai.studio')
    assert.doesNotMatch(reservedHtml, /noindex/)
    assert.match(reservedHtml, /<title>Alipur AI — Knowledge, closer to home<\/title>/)
    assert.match(reservedHtml, /content="https:\/\/alipur\.ai\.studio\/og-image\.png"/)

    const disabledHtml = await renderPage(SAMPLE_HTML, '/disabled-invite', 'https://alipur.ai.studio')
    assert.doesNotMatch(disabledHtml, /noindex/)
    assert.match(disabledHtml, /<meta property="og:title" content="Alipur AI" \/>/)
  } finally {
    clearSiteAccessCache()
    globalThis.fetch = oldFetch
  }
})

test('requireSiteAccess enforces coming_soon gate while allowing active invite cookies and signed-in admins', async () => {
  const oldFetch = globalThis.fetch
  clearSiteAccessCache()
  let comingSoon = true

  globalThis.fetch = async (url) => {
    const s = String(url)
    if (s.includes('alipur_site/settings')) {
      return { ok: true, json: async () => ({ fields: { coming_soon: { booleanValue: comingSoon } } }) }
    }
    if (s.includes('alipur_invites/example-alipur')) {
      return { ok: true, json: async () => ({ fields: { active: { booleanValue: true } } }) }
    }
    if (s.includes('alipur_invites/expired-invite')) {
      return { ok: true, json: async () => ({ fields: { active: { booleanValue: false } } }) }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }

  __setForTests({
    auth: {
      verifyIdToken: async (token) => {
        if (token === 'admin-token') {
          return { uid: 'admin-1', email: 's.asyedabdullah786@gmail.com', email_verified: true }
        }
        if (token === 'user-token') {
          return { uid: 'user-1', email: 'visitor@example.com', email_verified: true }
        }
        throw new Error('invalid token')
      },
    },
  })

  const invoke = async (headers = {}) => {
    let nextCalled = false
    let statusCode = 200
    let body = null
    const res = {
      status(code) {
        statusCode = code
        return this
      },
      json(payload) {
        body = payload
        return this
      },
    }
    await requireSiteAccess({ headers }, res, () => { nextCalled = true })
    return { nextCalled, statusCode, body }
  }

  try {
    // 1. Blocked when coming_soon=true without cookie or admin token
    const anon = await invoke({})
    assert.equal(anon.nextCalled, false)
    assert.equal(anon.statusCode, 403)
    assert.equal(anon.body.code, 'INVITE_REQUIRED')

    // 2. Blocked when cookie points to inactive invite
    const inactive = await invoke({ cookie: 'alipur_invite=expired-invite' })
    assert.equal(inactive.nextCalled, false)
    assert.equal(inactive.statusCode, 403)

    // 3. Allowed when cookie points to active invite
    const invited = await invoke({ cookie: 'alipur_invite=example-alipur' })
    assert.equal(invited.nextCalled, true)

    // 4. Allowed for signed-in verified admin without invite cookie
    const admin = await invoke({ authorization: 'Bearer admin-token' })
    assert.equal(admin.nextCalled, true)

    // 5. Non-admin Bearer token remains blocked
    const nonAdmin = await invoke({ authorization: 'Bearer user-token' })
    assert.equal(nonAdmin.nextCalled, false)
    assert.equal(nonAdmin.statusCode, 403)

    // 6. Open to all when coming_soon=false
    comingSoon = false
    clearSiteAccessCache()
    const publicAccess = await invoke({})
    assert.equal(publicAccess.nextCalled, true)
  } finally {
    __setForTests(null)
    clearSiteAccessCache()
    globalThis.fetch = oldFetch
  }
})

test('firestore.rules and firebase-blueprint.json stay synchronized and hardened for alipur_site and alipur_invites', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8')
  const blueprint = JSON.parse(readFileSync(new URL('../../firebase-blueprint.json', import.meta.url), 'utf8'))

  assert.ok(blueprint.entities.SiteSettings)
  assert.ok(blueprint.entities.TesterInvite)
  assert.ok(blueprint.firestore['/alipur_site/{docId}'])
  assert.ok(blueprint.firestore['/alipur_invites/{slug}'])

  assert.match(rules, /match \/alipur_site\/\{docId\}/)
  assert.match(rules, /allow get: if isValidId\(docId\) && docId == 'settings';/)
  assert.match(rules, /match \/alipur_invites\/\{slug\}/)
  assert.match(rules, /allow list: if isAdmin\(\);/)
  assert.match(rules, /slug\.matches\('\^\[a-z0-9\]\[a-z0-9\\\\-\]\{2,59\}\$'\)/)
  assert.match(rules, /isValidSiteSettings/)
  assert.match(rules, /isValidInvite/)
})
