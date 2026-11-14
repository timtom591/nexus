# Handoff

Read this first if you are picking the project up in a new session.

## Where things stand (14 Nov 2026, v7.5)

- Versions v1.0 to v7.5 are built. Each is one commit on `develop`, named `vX.Y: <what>`. Nothing has been pushed to `main`. `CHANGELOG.md` has a full entry for every version; `docs/idea-log.md` records every idea that was approved, deferred or rejected, and why.
- **Everything is verified in demo mode only** (no API keys). `npm test` runs the whole suite: 629 pass and 1 todo at v7.5. The todo is the founder's £5 vs £15 decision. The browser flow has been run in headless Chromium in demo mode with a fake microphone. Real Whisper, real Anthropic scoring, a real phone and a real screen reader have never been run. Nothing is deployed and nobody has paid.
- **The first real-key run is the step everything waits on.** Since v7.3 it is one command, `node scripts/first-run.js` (see `docs/real-test-checklist.md` section 2a). Only the founder can run it, because it spends money on their keys.
- The only thing that matters for the business is the 7 Dec 2026 kill rule: about 20 paying users or about 100 repeat users. Track it in `docs/demand-ledger.md`.
- **Tags.** Tags up to v7.2 are on GitHub. Cloud sessions still cannot push tags: on 14 Nov `git push origin v7.3` was cut off ("the remote end hung up"), as in earlier sessions. Do not try to work round it. v7.3, v7.4 and v7.5 need publishing by the founder from their own computer: `git fetch origin`, then `git tag vX.Y <commit>` for each and `git push origin --tags`. `git log --oneline` names every version in its commit subject.
- **One session at a time.** On 10 Nov two Claude sessions built on `develop` at once and both made a v2.2; the second was discarded. Before starting, run `git fetch origin develop` and `git log origin/develop`, and ask the user whether another session might still be running.
- **Shallow clones.** Cloud sessions clone with `--depth 1`. Run `git pull --ff-only origin develop` first; on 14 Nov the local copy was 16 versions behind.

## How to pick this up

1. Read this file, then the top of the README work log, then the newest two or three entries in `CHANGELOG.md`.
2. Read `GLOSSARY.md` and `docs/adr/` before changing scoring, limits or anything that touches what is stored.
3. Run `npm test`. It needs Node 20 or newer and no install step: the project has no dependencies.
4. To see the app: `npm start`, then open http://localhost:3000. With no keys it runs in demo mode.
5. To decide what to build, read the last round in `docs/idea-log.md` and the "Next" section below. Do not build a deferred idea until its stated condition is met.

## How a version is made

1. Build it, with tests. A test that pins wording or numbers to the code is preferred over a comment.
2. Check it by running it: `npm test`, and for anything on a page, headless Chromium in demo mode (Playwright is installed in cloud sessions).
3. Write the `CHANGELOG.md` entry: what changed, what was verified, what was not verified, what the founder must do.
4. Add a line to the README work log (newest first) and bump `version` in `package.json`.
5. One commit on `develop`, `git tag vX.Y`, `git push -u origin develop`. Try the tag push once; if it is cut off, note it and move on.

Things that trip up a new session:

- `node --test` runs every file whose name ends in `.test.js`, `-test.js` or `_test.js`, in any folder. Do not name a script that way (this is why the real-key script is `first-run.js`).
- `test/privacy.test.js` scans `server/` and `scripts/` for disk writes and for printing anything that could be answer text. A new script that prints a variable named like `text`, `report`, `quote` or `answer` fails it. Rename the variable if it is not answer text; add an allow-list entry (and a line in `docs/legal-notes.md`) only for output the operator explicitly asked for.
- `test/claims.test.js` fails on wording that promises or forecasts a result, and on doc numbers that disagree with the code.
- The interview scoring prompt is pinned by a fingerprint test. Do not change it before a real-key consistency run.
- `test/render.test.js` checks that every setting the deploy check looks for is listed in `render.yaml`.

## What exists

| Area | Where | Since |
|---|---|---|
| Record, transcribe, score, report with quotes | `server/`, `public/` | v1.0 |
| Prompt-injection guard ("give me 100") | `server/scoring/injection.js` | v1.1 |
| Daily free limit, global cap, season passes | `server/limits.js` (v1.1), `server/pass.js`, `scripts/make-pass.js` | v1.2 |
| Privacy and terms pages (drafts, not reviewed) | `public/privacy.html`, `public/terms.html`, `docs/legal-notes.md` | v1.2 |
| Deploy config (not deployed) | `Dockerfile`, `render.yaml`, `docs/deploy.md` | v1.3 |
| Score a peer's answer by hand | `scripts/score-file.js`, `docs/pilot-guide.md` | v1.7 |
| Phone layout and edge cases | `public/` | v1.8 |
| Redesign with contrast tests | `public/styles.css`, `test/contrast.test.js` | v1.9 |
| Pilot funnel tracker, privacy scan | `scripts/ledger.js`, `test/privacy.test.js` | v1.10 |
| Retry coach (compare with last attempt) | `public/compare.js` | v2.0 |
| Variance kit (score one answer N times) | `scripts/consistency.js`, `docs/real-test-checklist.md` step 4 | v2.2 |
| Anonymous repeat-use counter | `server/usage.js`, `GET /api/stats` with `STATS_TOKEN` | v2.3 |
| Founder's next 7 days | `docs/next-7-days.md` | v2.5 |
| Wording and numbers check | `test/claims.test.js` | v2.6 |
| Clear provider error codes | `server/providers/errors.js` | v2.7 |
| Deploy-day go/no-go | `scripts/smoke.js` | v2.8 |
| Privacy scan covers scripts | `test/privacy.test.js` | v2.9 |
| Accessibility fixes | `public/`, `test/a11y.test.js` | v2.10 |
| Scoring request fit for current models (no temperature, 16k tokens, effort) | `server/providers/llm.js` | v2.11 |
| `STATS_TOKEN` in `render.yaml` | `render.yaml`, `test/render.test.js` | v2.12 |
| Variance check refuses to score the sample by mistake | `scripts/consistency.js` | v2.13 |
| Real-key checklist fixes, `.aac` refused | `docs/real-test-checklist.md`, `scripts/score-file.js` | v2.14 |
| 5-minute server budget, 330 s browser wait | `server/index.js`, `server/scoring/score.js`, `public/app.js` | v2.15 |
| Client address from the proxy (`TRUST_PROXY_HOPS`) | `server/index.js` `pickClientIp` | v2.17 |
| Pass revocation (`REVOKED_PASS_IDS`), 32-char minimum secret | `server/pass.js`, `scripts/make-pass.js` | v2.18 |
| Reserve before paying, attempt caps, in-flight limits, 415/403, HSTS | `server/limits.js`, `server/index.js` | v2.19 |
| Browser keeps the recording on temporary 429/503 | `public/app.js` | v2.20 |
| Glossary and decision records | `GLOSSARY.md`, `docs/adr/` | v2.21 |
| Deploy check warns on a high free limit | `scripts/smoke.js`, `docs/demand-ledger.md` | v2.23 |
| Your own question and your own values | `public/app.js`, `server/index.js`, `test/own-input.test.js` | v3.0 |
| Transcript on the report, Copy and Download | `server/report-markdown.js`, `test/keep-report.test.js` | v3.1 |
| Question bank by type of role (44 questions) | `data/questions.json`, `test/questions.test.js` | v3.2 |
| Tighter rewrite of the answer, next question | `server/scoring/rubric.js`, `test/stronger.test.js` | v4.0 |
| Delivery facts ("I", "we", hedges), counted in code | `server/scoring/delivery.js` | v4.1 |
| Notice when today's free answer is used | `public/app.js`, `test/free-used.test.js` | v4.2 |
| Visual redesign, landing page | `public/styles.css`, `public/index.html` | v5.0 |
| Answer and prep times you can set | `public/app.js`, `test/timings.test.js` | v5.1 |
| Listen back (recording stays in the tab) | `public/app.js`, `test/listen-back.test.js` | v5.2 |
| Honest labels for motivation and situational questions | `server/report-markdown.js`, `test/question-kind.test.js` | v5.3 |
| Mock interview, three questions (needs a pass) | `public/mockset.js`, `test/mock-flow.test.js` | v6.0 |
| Technical and case-study marking, accuracy check | `server/scoring/technical.js`, `docs/technical-marking.md` | v7.0 |
| Free allowance and pass price on the page, from the server | `/api/config` `allowance`, `test/plain-facts.test.js` | v7.1 |
| Chat-app browser notice, pass link | `public/arrive.js`, `test/arrive.test.js` | v7.2 |
| One-command real-key test, GO or NO-GO | `scripts/first-run.js`, `test/first-run.test.js` | v7.3 |
| One marked excerpt on the landing page | `public/index.html` `.mark-example`, `test/mark-example.test.js` | v7.4 |

`docs/idea-log.md` records which ideas were approved, deferred or rejected, and why.

## Rules

1. One commit on `develop` per version, named `vX.Y: <what>`. No per-version branches. Never push to `main`. Push `develop` as soon as each version is done (plain push, never forced). Try the tag push too, but see the note on tags above.
2. Ask the user before anything that spends money, deploys publicly, or contacts other people. Running anything with a real API key spends money.
3. If subagents write code, the manager checks by running things, not by trusting the agents' own tests.
4. Every changelog entry says what was verified, what was not, and what the user must do.
5. Keep the README work log current: newest first, what's in progress, what's done.
6. Never invent a statistic, a testimonial or a student. The page says only what the code does.

## What only the user can do

- Decide whether a £5 pilot payment or only a £15 pass counts as a paying user (the test todo).
- Create an OpenAI key and an Anthropic key with hard spend caps.
- Record three voice notes and run `node scripts/first-run.js` (`docs/real-test-checklist.md` section 2a), then read the three reports. Bring a NO-GO, or any report that reads badly, back to a Claude session.
- Run one real three-answer mock interview, and one real technical answer on a case they know well, before offering either to anyone who has paid.
- Try the site on a real phone, including a link opened inside WhatsApp or Instagram.
- Send the first messages to peers and record results in the ledger (`scripts/ledger.js`).
- Choose hosting that stays awake, connect the repo, and paste keys into the host's secret settings. Set `CONTACT_EMAIL`, `PASS_SECRET`, `PAYMENT_LINK_URL` and `STATS_TOKEN`, decide `FREE_DAILY_LIMIT`, and have the legal pages reviewed.
- Publish the v7.3 to v7.5 tags from their own computer.
- Update the shareable plan document linked from the README. It was last written before v7.3 and this session did not touch it.

## Next

Nothing is queued. Every idea the round 8 council approved is built (v7.1 to v7.4). Both councils said the same thing: the product needs a real-key run and real visitors more than it needs code.

- **When the founder brings back `first-run.js` output:**
  - Total spread over 6: tighten the scoring prompt, rerun, and update the prompt fingerprint test.
  - A part moves by more than 1 on the same answer: widen `SIMILAR_MAX_DIFF` in `public/compare.js`.
  - Recording 3 shows 0 fillers: Whisper is dropping them. Look at the transcription prompt in `server/providers/transcribe.js` and the filler list in `server/scoring/fluency.js`.
  - Recording 3 shows 0 long pauses: word timings are stretched across silences. The pause rule (gaps over 3 seconds) in `server/scoring/fluency.js` needs another signal.
  - A `PROVIDER_*` or `MODEL_*` error: the fake replies in the tests were guesses from public API docs. Fix `server/providers/` against the real reply.
  - Note the real time per answer and the real cost per answer. "This can take a few minutes" on the scoring screen and the free limit both wait on those numbers.
- **Approved but waiting on a real-key run:** new marking anchors for motivation and situational questions (round 7).
- **Deferred, with the condition for each** (`docs/idea-log.md`, round 8): automatic pass delivery after payment (needs the founder's Stripe account), a link that carries a question set (after one real student has used the product), one free retake (after cost per answer is known), the two-field start form (with the next visual pass), setup and pilot scripts (with the founder present).
- **Open questions only a deploy answers:** is one proxy hop right for the host (`TRUST_PROXY_HOPS`, `docs/deploy.md` section 8, step 6)?
- **Unanswered and important:** nobody knows whether the marking beats pasting an answer into a free chatbot, which is a student's real alternative to paying.
- **When the 7 Dec result is in:** if the kill rule is met, plan the next major version from what paying users asked for. If not, stop building.

## Session log

One line per build session, newest first, so a new session can see who did what.

- **14 Nov 2026:** v7.3 (`scripts/first-run.js`), v7.4 (marked excerpt on the landing page), v7.5 (this file rewritten, README work log put in order, changelog header corrected). One cloud session, no subagents. Tag pushes were cut off.
- **12 Nov 2026:** v6.0 to v7.2. Council on direction (all five advisors said stop building and run a real key), v7.0 at the founder's direct request, then round 8.
- **11 Nov 2026:** v3.0 to v5.3. Rounds 6 and 7, and the visual redesign.
- **10 Nov 2026:** v2.1 to v2.23. Rounds 2 to 5, the pre-launch security audit, glossary and decision records.
