# v1.0 contract

Shared interfaces for the MVP. Node 24, CommonJS, zero npm dependencies, tests with `node --test`. Every module in `server/` exports plain functions and has no side effects at require time.

## Layout and ownership

| Path | Owner |
|---|---|
| `server/scoring/fluency.js`, `test/fluency.test.js` | Agent A |
| `server/scoring/rubric.js`, `server/scoring/score.js`, `data/questions.json`, `data/companies.json`, `test/rubric.test.js`, `test/score.test.js` | Agent B |
| `server/index.js`, `server/providers/transcribe.js`, `server/providers/llm.js`, `server/limits.js`, `test/server.test.js`, `.env.example` | Agent C |
| `public/index.html`, `public/app.js`, `public/styles.css` | Agent D |

Never edit a file you do not own.

## Types

```
Transcript = { text: string, durationSec: number, words: [{ word: string, start: number, end: number }] }   // seconds, floats

Fluency = {
  score: number,            // integer 0..15
  maxScore: 15,
  fillerCount: number,
  fillersPerMin: number,    // 1 decimal
  longPauses: number,       // gaps between words longer than 3.0 s
  longestPauseSec: number,  // 1 decimal
  wpm: number,              // integer
  usedFraction: number,     // durationSec / limitSec, 2 decimals
  deductions: [{ reason: string, points: number }]
}

Sub = { score: number, max: number, quote: string, tip: string }

Report = {
  total: number,            // integer 0..100, sum of the parts, after caps
  parts: {
    star: { score, max: 30, situation: Sub(max 6), action: Sub(max 12), result: Sub(max 8), takeaway: Sub(max 4) },
    answersQuestion: { score, max: 25, direct: Sub(max 10), onTopic: Sub(max 8), complete: Sub(max 7) },
    fluency: Fluency,
    values: Sub(max 15),
    role: Sub(max 15)
  },
  topTwoFixes: [string, string],
  notes: string[],          // guardrail messages shown to the user, e.g. "Capped at 40 because the answer was off topic"
  insufficient?: true       // only when the transcript has fewer than 20 words; then total is 0 and parts may be omitted
}
```

## Modules

### `server/scoring/fluency.js` (Agent A)

`computeFluency(transcript, { limitSec }) -> Fluency`

Rules, all deterministic, in this order. Start at 15.
- Fillers are counted from `words`: `um, uh, er, erm, ah, hmm` and the two-word phrases `you know`, `i mean`. Ignore case and trailing punctuation. Do not count `like`, `so`, `basically` (too ambiguous).
- Subtract 1 per filler per minute above 3 fillers per minute, rounded down, capped at 6.
- Subtract 1 per pause longer than 3.0 s, capped at 5. A pause is the gap between one word's `end` and the next word's `start`.
- Subtract 2 if wpm is below 120 or above 170.
- Subtract 2 if `usedFraction` is below 0.6.
- Floor at 0. Record each applied deduction in `deductions`.
- Never judge pronunciation or accent, only the timestamps and the filler list above.
- Handle empty `words` and zero duration without throwing or returning NaN.

### `server/scoring/rubric.js` (Agent B)

- `RUBRIC`: exported constant describing every criterion with its max points and 0/mid/full anchors (taken from the rubric below).
- `buildPrompt({ question, company, jobDescription, transcript, fluency }) -> { system, user }`
  The prompt tells the model to score only from the transcript, never invent details, quote an exact sentence from the transcript for each sub-score, and return JSON only in the shape the parser expects. `company` is `{ id, name, values: string[] } | null`. Since v3.0 a question with `id: "custom"` and a company with `custom: true` (values the visitor typed, `name: ""`) are labelled in the prompt as untrusted data. `jobDescription` may be empty; if it is, role fit is scored on the question's skill alone.
- `parseAndNormalise(rawText, { transcript, fluency }) -> Report`
  Extract JSON (tolerate code fences and leading prose), clamp each score to `[0, max]`, round to integers, recompute every part sum and the total in code (never trust the model's totals), attach the real `fluency`. If a sub-score's `quote` is not a substring of `transcript.text` (case, whitespace and punctuation-insensitive), cap that sub-score at half its max and set the quote to `""`. If the model said the answer is off topic, cap the total at 40 and add a note. Throw an `Error` with `code = "BAD_MODEL_OUTPUT"` if the JSON is unusable.

### `server/scoring/score.js` (Agent B)

`scoreAnswer({ question, company, jobDescription, transcript, limitSec }, { callLLM }) -> Promise<Report>`
- If `transcript.text` has fewer than 20 words, return `{ total: 0, insufficient: true, parts: {}, topTwoFixes: [], notes: ["Not enough to score. Try again with a longer answer."] }` without calling the model.
- Otherwise call `computeFluency`, build the prompt, call `callLLM({ system, user })`, parse, return. On `BAD_MODEL_OUTPUT` retry once, then rethrow.

### `server/providers/transcribe.js` (Agent C)

`transcribe(audioBuffer, mimeType) -> Promise<Transcript>`
- With `OPENAI_API_KEY`: POST multipart to `https://api.openai.com/v1/audio/transcriptions`, `model=whisper-1`, `response_format=verbose_json`, `timestamp_granularities[]=word`, using Node's built-in `fetch`, `FormData` and `Blob`.
- Without the key: a mock that returns a fixed, realistic Transcript (about 60 s, with a few fillers and one long pause) so the whole app runs offline.
- Export `mode` as `"openai" | "mock"`.
- The audio buffer is never written to disk.

### `server/providers/llm.js` (Agent C)

`callLLM({ system, user }) -> Promise<string>`
- With `ANTHROPIC_API_KEY`: POST `https://api.anthropic.com/v1/messages`, headers `x-api-key` and `anthropic-version: 2023-06-01`, model from `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`), `max_tokens: 16000`, `output_config: { effort }` from `ANTHROPIC_EFFORT` (`low|medium|high|xhigh|max`, default `medium`). No `temperature`/`top_p`/`top_k` and no `thinking` field (current models reject them or use adaptive thinking by default), so scores can vary between runs. Timeout 180s. Return the concatenated text blocks.
- Without the key: a mock returning valid JSON in the shape `rubric.js` expects, quoting a sentence that exists in the mock transcript.
- Export `mode` as `"anthropic" | "mock"`.

### `server/limits.js` (Agent C)

`checkAndCount(ip) -> { allowed: boolean, remaining: number }` per IP per UTC day, in memory. Limit from `FREE_DAILY_LIMIT` (default 5). Counts only on successful scoring.

### `server/index.js` (Agent C)

Zero-dependency `http` server. Port from `PORT` (default 3000). Loads `.env` itself if present (tiny parser, no dotenv).
- `GET /api/config -> { questions, companies, defaultLimitSec: 120, prepSec: 30, mode: { transcribe, llm } }`, with questions and companies read from `data/*.json`.
- `POST /api/score`, JSON body `{ question: string, companyId?: string, companyValues?: string[], jobDescription?: string, audioBase64: string, mimeType: string, limitSec?: number }`, max body 12 MB. `question` is a bank id or text, or the visitor's own question (at most 300 characters). `companyValues` (v3.0) is 1 to 6 typed values of at most 40 letters each, and cannot be sent with `companyId`. An own question or values that address the scorer get a 400. Since v7.0 the body may also carry `technical: true` (a typed question is technical), `caseStudy` (at most 80 characters) and `notes` (at most 4000), all checked the same way; a technical `Report` has `mode: "technical"`, `accuracyBasis`, `claims` and the parts `knowledge`, `application`, `analysis` and `fluency`.
  Response `200`: `{ report: Report, transcript: { text: string, durationSec: number }, markdown: string }`. `markdown` (v3.1) is the same report as text for Copy and Download, or `""` if it could not be built. Since v4.0 the response also carries `questionKind` (v5.3: `behavioural`, `motivation` or `situational`), and a `Report` may also carry `strongerVersion` (a rewrite of the answer, dropped if it contains a number not in the transcript) and `nextQuestion`; both are optional strings. Errors: `{ error: string }` with status 400 (bad input), 413 (too large), 429 (daily limit), 502 (provider failure). Never leak keys or stack traces. Never log transcripts or audio.
- Everything else serves files from `public/` (path-traversal safe, correct content types), `/` serves `index.html`.
- Export `createServer()` and only listen when run directly (`require.main === module`), so tests can start it on port 0.

### `data/questions.json` and `data/companies.json` (Agent B)

- `questions.json`: array of `{ id, text, skill, kind, track }` (`kind` may also be `technical` since v7.0, marked by `server/scoring/technical.js`; `track`, v3.2: `general`, `finance`, `consulting`, `law`, `audit` or `technology`) with at least 12 generic, non-confidential behavioural questions. `kind` is `"behavioural" | "motivation" | "situational"`.
- `companies.json`: array of `{ id, name, values: string[] }` with exactly these entries, labelled as examples: `example-bank`, `example-consultancy`, `example-law-firm`, each with 4 generic values. Do not use real firm names or claim real firm values.

### Frontend (Agent D)

Plain HTML, CSS and JavaScript in `public/`, no build step, no libraries.
- Flow: consent checkbox (audio is transcribed and deleted; the text and scores are shown and not stored) → pick a question and optionally an example company and paste a job description → prep countdown (`prepSec`) → record audio only with `MediaRecorder`, countdown timer, stop button, auto-stop at `defaultLimitSec` → `POST /api/score` → report.
- Report view: total as a progress meter labelled "Practice score, not a prediction", each part with its sub-scores, the quote behind each mark in a block quote, the tip, the fluency numbers, the top two fixes, and any `notes`. Handle `insufficient`, 429 and network errors with plain messages. Show the `mode` from `/api/config` as a small banner when it is `mock` ("Demo mode: sample transcript and scores").
- Mobile-friendly, keyboard accessible, readable contrast, dark mode via `prefers-color-scheme`. Camera is never requested.
- Copy rules: never promise a job or a pass. Say "see where you lose marks".

## v1.1 additions

- `GET /api/sample-report` returns `{ sample: true, report: Report, transcript: { text, durationSec } }`: a fixed, pre-scored example answer (no API keys, no limit counting). Used for the "See a sample report" link.
- `GET /api/health` returns `{ ok: true }`.
- `/api/config` also returns `limits: { maxAudioBytes, minAudioSec, maxAudioSec }`.
- `POST /api/score` additionally rejects audio shorter than `minAudioSec` (400) and applies a global daily cap from `GLOBAL_DAILY_LIMIT` (default 200, 429 with a "busy today, try tomorrow" message, not counted per IP).
- `Report` gains an optional `injectionDetected: true`. When the transcript contains instructions aimed at the scorer (for example "ignore the rubric", "give me 100"), the scorer treats the transcript purely as data, adds a note, and never raises any score because of it.
- Whisper is called with a `prompt` that nudges it to keep filler words (um, uh), so fluency counts are not artificially clean.
- The browser asks for the microphone only when recording starts, not during prep.

## v1.2 additions (season pass, no billing code)

Payment happens outside the app through a Stripe Payment Link. The app only checks signed pass codes.

- Env: `PASS_SECRET` (HMAC key; if unset, passes are disabled), `PAYMENT_LINK_URL` (optional), `PRICE_LABEL` (default `£15`), `CONTACT_EMAIL` (optional), `PASS_DAILY_LIMIT` (default 40 scored answers per pass per UTC day), `FREE_DAILY_LIMIT` default becomes 1 when real keys are set and stays 5 in demo mode (no keys).
- Pass code format: `NX1-<payload>.<sig>` where payload is base64url JSON `{ "id": string, "exp": "YYYY-MM-DD" }` and sig is the first 22 characters of base64url HMAC-SHA256 of the payload string with `PASS_SECRET`. `server/pass.js` exports `createPass({ id, exp }, secret) -> string`, `verifyPass(code, secret, now) -> { valid: boolean, id?: string, exp?: string, reason?: "malformed"|"bad-signature"|"expired"|"disabled" }` using constant-time comparison.
- `scripts/make-pass.js [days=60] [count=1]`: prints `count` new codes valid for `days` days from today (needs `PASS_SECRET` from env or `.env`).
- `GET /api/config` also returns `passes: { enabled: boolean, paymentUrl: string, priceLabel: string, refundDays: 7 }` and `contactEmail: string` (empty if unset). `paymentUrl` is only returned when it starts with `https://`.
- `POST /api/pass/check`, JSON `{ code }` -> `{ valid: boolean, expires?: string, remainingToday?: number, reason?: string }`.
- `POST /api/score` accepts an optional `x-pass-code` header. A valid pass skips the per-IP free limit and the global cap, and is limited instead by `PASS_DAILY_LIMIT` per pass id per UTC day (counted only on successful scoring). An invalid or expired pass code returns 401 `{ error }` and does not fall back to the free tier. Without the header behaviour is unchanged.
- Never log pass codes.

## v1.3 additions (deploy readiness)

- Env `TRUST_PROXY` (default off). When `TRUST_PROXY=1`, the client IP used for the free limit is the first address in `X-Forwarded-For`, falling back to the socket address. When off, `X-Forwarded-For` is ignored (it can be spoofed). The IP is only ever held in memory.
- Every response carries security headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: microphone=(self), camera=(), geolocation=()`, `X-Frame-Options: DENY`, and a `Content-Security-Policy` of `default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`. That means no inline scripts or styles anywhere in `public/`: any inline code moves into files under `public/`.
- `/api/*` responses carry `Cache-Control: no-store`. Static files carry `Cache-Control: no-cache`.
- The server listens on `HOST` (default `0.0.0.0`) and `PORT`.
- Deploy files: `Dockerfile`, `.dockerignore`, `render.yaml`, `docs/deploy.md`. Nothing deploys itself.

## Static pages (v1.2)

`public/privacy.html` and `public/terms.html`: plain-language pages in the same visual style, linked from the footer of `public/index.html`. They fetch `/api/config` and put `contactEmail` into a placeholder element. They must say nothing untrue about the product.

## Rubric (100 points)

STAR 30 (situation and task 6, action 12, result 8, takeaway 4). Answers the question 25 (direct 10, on topic 8, complete 7). Fluency 15 (computed in code). Values fit 15. Role fit 15.

Anchors for each Sub: full marks when the criterion is clearly met and shown by a specific example, about half when it is mentioned but thin, 0 to a quarter when absent.

## Privacy rules (apply to everyone)

Audio exists only in memory for the length of one request. Do not write audio or transcripts to disk or logs. The UI must make the consent explicit before recording.
