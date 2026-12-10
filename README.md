# Alipur AI

Community AI assistant for Alipur, Karnataka. React 19 + TypeScript + Vite front end; Express API; Firebase Auth/Firestore; Gemini for answers and embeddings.

## Run
```bash
npm install
cp .env.example .env     # fill in values; never commit secrets
npm run dev              # front end on :5173 (proxies /api to :8787)
npm run server           # API on :8787
npm run build && npm start   # production: API serves dist/
npm test                 # server tests (node:test)
```

## What is in it
- **Home**: cinematic hero — a dotted rotating globe (2D canvas), a stylised golden domes-and-minarets centrepiece (original SVG, not a real landmark), gold/blue orbit rings, stars and pointer/scroll parallax. No three.js/WebGL/animation libraries. Tiers (`full` / `lite` / `static`) come from device hints and a frame-time governor; reduced motion gets a static scene. Ask box and four shortcut chips open the real chat; brand strip, knowledge cards and trust strip follow.
- **Look**: one glass system (`src/styles/glass.css`: `.glass`, `.glass-strong`, `.glass-pill`) used by nav, cards, chat, auth and dialogs. Light and dark themes (header switch, saved in `localStorage`, system preference on first visit, set before first paint). Light mode is its own palette, not an inversion.
- **Chat widget**: floating button on public pages; shows "Online" only when `/api/health` answers, otherwise Offline/Checking.
- **Chat**: citations with excerpts, "not a fatwa" notice, Marja clarification chips, stop/retry, offline notice, on-device history (30 chats). Answers arrive whole and are revealed progressively on the client — this is not token streaming.
- **Pages**: About Alipur (attributed facts only), Project, Knowledge (`/knowledge`), About ABDI (`/abdi`), About ABDI X CODE (`/abdi-x-code`), Sources (live approved list), FAQ, Contact, Privacy, Settings, Auth (with password reset), 404.
- **Admin** (`/admin`, admin UIDs only): overview, review queue (grouped, bulk approve with rights basis), import, approved library, search test, reindexing, users, activity (errors + audit log).
- **API**: `/api/chat`, `/api/sources` (public); `/api/admin/*` and `/api/knowledge/*` (verified Firebase token + `ALIPUR_ADMIN_UIDS`). Retrieval is hybrid (BM25 + Gemini embeddings, reciprocal-rank fusion), approved-only, Marja-separated; approved set is cached 60 s and top results are re-checked against Firestore before use.

## Security notes
- Notte research endpoints were previously open to anyone; they now require an admin.
- CSP ships in `report-only` mode. Watch the browser console, then set `CSP_MODE=enforce`.
- Rate limiting is per instance (in memory). Behind several instances, add a shared limiter.
- Deploy `firestore.rules` (all knowledge and audit data are server-only).

## Honest status
Tested here: server logic (23 tests incl. an in-memory Firestore approval flow), and a headless-Chromium pass (against a stub API) over every route at 320/390/768/1280 px in light and dark (no horizontal overflow, no page errors), chat prefill/send/error/retry/history, source card, reduced motion. There are currently no client unit tests.
**Not tested here:** theme persistence across reload, contrast measurement, a keyboard-navigation pass, `vite build` / `tsc -b` (dependencies could not be installed; the bundle was checked with esbuild and Firebase stubs), real Firebase sign-in, Firestore, Gemini answers and embeddings, Notte, the Express layer under a real server, real-device performance. Kannada, Urdu and Roman Urdu interface strings need native-speaker review.

## Brand assets
`src/assets`: `alipur-logo`, `abdi-logo` (ABDI — Abdullah's Intelligence), `abdi-x-code-lockup` / `-banner`, `abdi-agency-mark`. Logos are never merged or redrawn. In the original ZIP some files were mislabelled; this build remaps them.

## Notes on wording
The trust strip says "Reviewed Sources" and "Light & Phone-friendly" rather than "Trusted & Verified" / "Fast & Reliable", because those claims are not measured. The chat widget's "Online" only means the health endpoint responded.
