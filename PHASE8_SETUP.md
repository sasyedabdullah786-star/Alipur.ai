# ALIPUR AI — Phase 8 setup

## Required server environment

```env
FIREBASE_PROJECT_ID=your-firebase-project-id
ALIPUR_ADMIN_UIDS=your-firebase-auth-uid
```

Provide Firebase Admin Application Default Credentials through the hosting
platform's server identity. Do not upload a service-account private key into the
browser or commit it to the repository. Ingestion now runs through the independent
SSRF-safe backend engine without external Notte keys.

## Firestore

Create a Firestore database in the same Firebase project. Deploy the included
`firestore.rules`; the server accesses this collection using Firebase Admin,
while direct browser access is denied. The server identity needs the minimum
Firestore permissions required to read/write `alipur_knowledge_chunks`.

## First admin

1. Create/sign in to the admin user through Firebase Authentication.
2. Copy that user's Firebase Auth UID from the Firebase console.
3. Add the UID to `ALIPUR_ADMIN_UIDS` on the server (comma-separated if more
   than one) and redeploy.
4. Obtain a Firebase ID token after sign-in and send it as `Authorization:
   Bearer <ID_TOKEN>` for ingestion and review endpoints.

## Example ingestion request

```http
POST /api/knowledge/ingest
Authorization: Bearer <ID_TOKEN>
Content-Type: application/json

{"source_type":"alipur-search","query":"history of Alipur","page_size":5}
```

The import is pending review. Inspect it using `GET
/api/knowledge/review/pending`. Approve an individual chunk using:

```http
PATCH /api/knowledge/review/<chunk-id>
Authorization: Bearer <ID_TOKEN>
Content-Type: application/json

{"status":"approved","rights_basis":"written_permission","note":"Permission record checked; source and excerpt reviewed."}
```

Allowed rights-basis values: `public_domain`, `license_allows_rag`,
`written_permission`, `user_owned_content`. Choose one only when the reviewer
has actually checked the relevant basis. This field records a human declaration;
it is not legal advice or automatic rights verification. Approval also requires
a source URL. Marja-category chunks additionally require a specific authority.

## Retrieval request

```http
POST /api/knowledge/retrieve
Authorization: Bearer <ID_TOKEN>
Content-Type: application/json

{"query":"What is the history of Alipur?","limit":5}
```

For authority-specific material, set exactly one `authority` value:
`sistani`, `shirazi`, `khamenei`, `makarem`, or `wahid`. The default retrieval
excludes authority-tagged chunks. The current `lexical_v1` retriever is a
small-scale keyword-matching baseline, not semantic/vector search.
