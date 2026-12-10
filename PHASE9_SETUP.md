# ALIPUR AI — Phase 9 setup

Phase 9 connects the chat endpoint to Google's Gemini Interactions API and grounds answers in the approved Firestore knowledge library created in Phase 8.

## Server secrets

Set these on the backend/server runtime only:

```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-4-hydrogen
FIREBASE_PROJECT_ID=your_firebase_project_id
GOOGLE_APPLICATION_CREDENTIALS=/secure/path/to/service-identity.json
```

Keep `GEMINI_API_KEY` private. Never put it in a `VITE_` variable, browser code, GitHub, or a public `.env` file. Google recommends sending the key in the `x-goog-api-key` header and keeping it on the server. Restrict the key to the Gemini API in Google AI Studio / Google Cloud where supported.

The project uses the Gemini Interactions REST endpoint, so no extra npm package is required. It sends `store:false` for stateless requests, uses a 35-second timeout, caps output at 900 tokens, and reads the model from `GEMINI_MODEL`.

## Firebase / Firestore

The server needs Firebase Admin Application Default Credentials and Firestore read permission for `alipur_knowledge_chunks`. The chat endpoint is public for a low-friction community experience; it has a basic per-IP in-memory limit of 12 requests per minute. This is a starter safeguard, not production-grade abuse protection. Add a managed rate limiter / API gateway before high-traffic public launch.

Only records with `review_status: approved` are retrieved. Newly ingested records remain pending until an admin reviews source accuracy and rights basis. Do not approve content merely because it is publicly visible.

## Religious authority handling

If a question asks for a religious ruling but does not name a Marja, the chat asks the user which Marja they follow. If the question names a supported authority, retrieval is filtered to that exact authority. Current authority keys: `sistani`, `shirazi`, `khamenei`, `makarem`, `wahid`.

The assistant must not present generated answers as official fatwas. Personal rulings should be confirmed with the relevant Marja's official office. A source may be returned only if it was approved in the knowledge library.

## Language support

The chat request accepts `en`, `kn`, `ur`, and `roman-ur`. The model is instructed to answer in the selected language. Review real outputs with fluent speakers before public launch, especially religious terminology and Kannada/Urdu script quality.

## API

`POST /api/chat`

```json
{
  "message": "Tell me about Alipura",
  "language": "en"
}
```

Successful response:

```json
{
  "answer": "... [S1]",
  "sources": [
    { "id": "S1", "title": "Source title", "url": "https://example.org", "publisher": "Publisher", "category": "alipur" }
  ],
  "retrieval_method": "lexical_v1",
  "model": "gemini-4-hydrogen"
}
```

If a ruling question does not specify a Marja, the response contains `needs_authority: true` and asks for clarification. If Firestore is not configured, local and religious questions are not answered from guesses. General educational questions may still use Gemini's general knowledge, with the system instruction requiring uncertainty to be stated.

## Important limitations

- Retrieval is still `lexical_v1`, not vector/semantic search. Kannada and Urdu retrieval quality may be limited until multilingual embeddings are implemented and evaluated.
- The basic in-memory rate limit resets when the server restarts and is not shared across multiple server instances.
- The chat endpoint is not yet wired to persistent conversation history.
- The API key, Firebase, Firestore, and Notte live services must be configured by the project owner before end-to-end testing.
- Do not claim the chat is production-ready until multilingual, religious-source, security, cost, and load testing is completed.
