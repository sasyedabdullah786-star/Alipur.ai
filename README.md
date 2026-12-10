# Alipur AI (Phase 11)

Community AI assistant for Alipur, Karnataka. React 19 + TypeScript + Vite front end; Express API; Firebase Auth/Firestore; Gemini for answers and embeddings.

## Run
```bash
npm install
cp .env.example .env     # fill in values; never commit secrets
npm run dev              # front end on :5173 (proxies /api to :8787)
npm run server           # API on :8787
npm run build && npm start   # production: API serves dist/
npm run test:all         # server (node:test) + client choreography tests
```

## What is in it
- **Home**: a scroll-driven story (Alipur AI → ABDI → ABDI X CODE → ask box). Plain CSS 3D + a small canvas particle field; no WebGL/animation libraries. Tiers (`full` / `lite` / `static`) are chosen from device hints and a frame-time governor; reduced motion gets a static page.
- **Chat**: citations with excerpts, "not a fatwa" notice, Marja clarification chips, stop/retry, offline notice, on-device history (30 chats). Answers arrive whole and are revealed progressively on the client — this is not token streaming.
- **Pages**: About Alipur (attributed facts only), Project (brand hierarchy), Features, Sources (live approved list), FAQ, Contact, Privacy, Settings, Auth (with password reset), 404.
- **Admin** (`/admin`, admin UIDs only): overview, review queue (grouped, bulk approve with rights basis), import, approved library, search test, reindexing, users, activity (errors + audit log).
- **API**: `/api/chat`, `/api/sources` (public); `/api/admin/*` and `/api/knowledge/*` (verified Firebase token + `ALIPUR_ADMIN_UIDS`). Retrieval is hybrid (BM25 + Gemini embeddings, reciprocal-rank fusion), approved-only, Marja-separated; approved set is cached 60 s and top results are re-checked against Firestore before use.

## Security notes
- Notte research endpoints were previously open to anyone; they now require an admin.
- CSP ships in `report-only` mode. Watch the browser console, then set `CSP_MODE=enforce`.
- Rate limiting is per instance (in memory). Behind several instances, add a shared limiter.
- Deploy `firestore.rules` (all knowledge and audit data are server-only).

## Honest status
Tested here: server logic (23 tests incl. an in-memory Firestore approval flow), choreography maths (10 tests), and a headless-Chromium pass over every page at 320/390/768/1280 px (no horizontal overflow, no page errors), the story at several scroll positions, chat send/error/retry/history, mobile menu, reduced motion, landscape phone.
**Not tested here:** `vite build` / `tsc -b` (dependencies could not be installed; the bundle was checked with esbuild and Firebase stubs), real Firebase sign-in, Firestore, Gemini answers and embeddings, Notte, the Express layer under a real server, real-device performance. Kannada, Urdu and Roman Urdu interface strings need native-speaker review.

## Brand assets
`src/assets`: `alipur-logo`, `abdi-logo` (ABDI — Abdullah's Intelligence), `abdi-x-code-lockup` / `-banner`, `abdi-agency-mark`. Logos are never merged or redrawn. In the original ZIP some files were mislabelled; this build remaps them.
