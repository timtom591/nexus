# Glossary

Terms as this codebase and its docs use them. Where a term has a narrower meaning here than in everyday use, the narrow one wins.

**Answer.** One recorded response to one question, scored into a report. The free limit and the pass limit count answers. An answer is reserved before any paid call and given back if the request fails (`server/limits.js`, ADR 0003).

**Attempt.** Any request that reaches a paid provider (transcription or scoring), whether it succeeds or not. Attempts have their own daily cap and are never given back, because the provider has already charged (ADR 0003).

**Delivery facts.** Exact counts taken from the transcript by fixed rules: "I" versus "we", and a short list of hedging phrases. Shown on the report as facts, never as marks (`server/scoring/delivery.js`).

**Demo mode** (also "mock mode"). Running with no API keys: transcription and scoring return fixed sample output, nothing leaves the machine, and nothing costs money. Everything before the founder's real-key test has been checked in demo mode only.

**Free limit.** Answers a visitor may score per UTC day without a pass. 1 with real keys, 5 in demo mode, or `FREE_DAILY_LIMIT`. Keyed on the client address (ADR 0004).

**In flight.** An answer currently being transcribed or scored. One per visitor or pass at a time, and at most `MAX_IN_FLIGHT` across the server.

**Kill rule.** The business test: about 20 paying users or about 100 repeat users by 7 Dec 2026, otherwise stop. Tracked in `docs/demand-ledger.md`. Whether a £5 pilot payment counts as "paying" is an open founder decision.

**Part.** One of the five scored areas of a report: Structure (STAR, 30), Answering the question (25), Fluency (15), Company fit (15), Role fit (15). Fluency is computed in code from word timings; the other four come from the model, each with a quote from the transcript.

**Pass** (season pass). A signed code bought for the application season (£15 by default) that replaces the free limit with `PASS_DAILY_LIMIT` answers a day. Each pass has a **pass id**, which is what `REVOKED_PASS_IDS` lists.

**Practice score.** The 0 to 100 total on a report. It is feedback on where marks were lost, never a prediction of a real screening result (ADR 0001).

**Repeat visit.** A page visit that scored a second answer. The anonymous counter behind `/api/stats` counts these; it cannot link visits across days (ADR 0005).

**Similar.** In the retry coach, a change of 1 point or less in a part between two attempts at the same question (`SIMILAR_MAX_DIFF`). Shown as "similar", not up or down.

**Spread.** Highest minus lowest total when the same answer is scored several times (`scripts/consistency.js`). The pass mark is 6 points or less.
