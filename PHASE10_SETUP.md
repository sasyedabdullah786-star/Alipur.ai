# ALIPUR AI — Phase 10 setup

Phase 10 adds the private Knowledge Library dashboard at `/admin`.

## Required server settings

```env
FIREBASE_PROJECT_ID=your_firebase_project_id
ALIPUR_ADMIN_UIDS=your_firebase_auth_uid
```

Keep Firebase Admin credentials on the server. Do not add them to Vite variables or browser code. The web app also needs its existing Firebase client configuration (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, and `VITE_FIREBASE_APP_ID`). Ingestion uses the independent SSRF-safe backend engine without Notte keys.

## Give an account administrator access

1. Enable the desired sign-in provider in Firebase Authentication.
2. Sign in to the deployed app using the account that should manage sources.
3. Copy that account's Firebase Authentication UID from the Firebase console.
4. Add the UID to the server's `ALIPUR_ADMIN_UIDS` environment variable. Multiple UIDs may be comma-separated.
5. Restart/redeploy the server so the allowlist is loaded.
6. Open `/admin` and sign in with that account.

The server checks the Firebase ID token and allowlist on every protected admin request. Hiding the dashboard URL is not treated as access control.

## Dashboard workflow

- Choose a source type and enter the requested query, public HTTPS URL, video ID/URL, or Marja authority.
- Imported records are stored with `review_status: pending` and are not included in normal assistant retrieval.
- Open the original source and inspect the extracted content, publisher, language, category and authority.
- Reject content that is inaccurate, irrelevant, incomplete, or not suitable for inclusion.
- Approve only after checking the factual quality and the legal basis for the intended reuse. Approval requires one reviewer-declared basis: `public_domain`, `license_allows_rag`, `written_permission`, or `user_owned_content`.
- For Marja material, confirm the exact authority is correctly assigned. Different authorities must not be merged.

The rights selector records an administrator's declaration; it is not legal advice or an automated copyright assessment. Publicly accessible content is not automatically licensed for reuse.

## Endpoints added

- `GET /api/knowledge/admin/check` — verifies the signed-in user is an allow-listed administrator.
- `GET /api/knowledge/review/pending?limit=100` — retrieves pending review items.

Existing endpoints used by the dashboard:

- `POST /api/knowledge/ingest`
- `PATCH /api/knowledge/review/:id`

## Current limitations

- The dashboard manages pending chunks; it is not a full editorial CMS or audit-history viewer.
- It does not provide a bulk approve action. Each chunk must be reviewed individually.
- The knowledge search remains `lexical_v1`; this phase does not add vector search or multilingual embeddings.
- Firebase, Firestore and Notte must be configured separately. No live cloud connection is claimed by this source package.
- The front-end production build could not be run in this environment because project npm dependencies are not installed. TSX transpilation and backend tests are checked separately.
