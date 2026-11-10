# Handoff

Read this first if you are picking the project up in a new session.

## Where things stand (10 Nov 2026, v2.20)

- Versions v1.0 to v2.20 are built. v2.17 to v2.20 came from a pre-launch security audit and a review of its fixes. From v2.5 on, work came from a build loop: an idea or audit agent, a council of three advisors plus anonymous reviewers, then builders in parallel worktrees, with the manager checking each result by running it. See `docs/idea-log.md` rounds 2 to 4. Each is one commit on `develop`. Nothing has been pushed to `main`.
- **Tags.** Cloud sessions can't push git tags: the proxy cuts off `git push origin <tag>` and refuses tag creation through the GitHub API. Tags from v2.1 onwards exist only in whichever session made them. To publish them, the user runs `git tag vX.Y <commit>` for each version and `git push origin --tags` from their own computer. `git log --oneline` names every version in its commit subject, so the commits are easy to find.
- **One session at a time.** On 10 Nov two Claude sessions built on `develop` at once and both made a v2.2; the second one was discarded. Before starting, check `git log origin/develop` for anything newer than you expect, and ask the user if another session might still be running.
- Everything is verified in demo mode only (no API keys). `npm test` runs the whole suite (457 tests and 1 todo at v2.20; the todo is the founder's £5 vs £15 decision). The browser flow has been run in Chromium in demo mode with a fake microphone. Real Whisper, real Anthropic scoring and a real phone have never been run. The Docker image was built and run locally in v2.5.
- The only thing that matters for the business is the 7 Dec 2026 kill rule: about 20 paying users or about 100 repeat users. Track it in `docs/demand-ledger.md`.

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

`docs/idea-log.md` records which ideas were approved, deferred or rejected, and why.

## Rules

1. One commit on `develop` per version, named `vX.Y: <what>`. No per-version branches. Never push to `main`. Push `develop` as soon as each version is done (plain push, never forced). Try the tag push too, but see the note on tags above.
2. Ask the user before anything that spends money, deploys publicly, or contacts other people.
3. Subagents write code on files they own; the manager checks by running things, not by trusting the agents' own tests.
4. Every changelog entry says what was verified, what is still stubbed, and what the user must do.
5. Keep the README work log current: newest first, what's in progress, what's done.

## What only the user can do

- Create an OpenAI key and an Anthropic key with hard spend caps.
- Run `docs/real-test-checklist.md` with their own voice, including the 5-run variance check (`node scripts/consistency.js <recording>`). That is the first real measure of how much the score wobbles.
- Send the first DMs to peers and record results in the ledger (`scripts/ledger.js`).
- Choose hosting, connect the repo, and paste keys into the host's secret settings. Set `CONTACT_EMAIL`, `PASS_SECRET`, `PAYMENT_LINK_URL` and `STATS_TOKEN`, and have the legal pages reviewed.
- Publish the version tags from their own computer.

## Next

- Four build rounds ran on 10 Nov, and the loop stopped itself after round 4. Nothing else is worth building until real evidence arrives. More features now would be the scope creep the council warned about.
- When the real-key variance run is done: if a part moves by more than 1 point on the same answer, widen `SIMILAR_MAX_DIFF` in `public/compare.js`; if the total moves by more than 6, tighten the prompt before showing testers.
- Open questions only a real run answers: do real transcripts show long pauses (round 4), and is one proxy hop right for Render (`TRUST_PROXY_HOPS`, checked by `docs/deploy.md` section 8, step 6)?
- When the first real recordings exist, fix whatever they show. Fluency is the likeliest problem, because Whisper may drop fillers.
- Deferred ideas waiting on evidence: the fairness harness (needs real audio) and the shareable answer card (needs proven demand). See `docs/idea-log.md`.
- When the 7 Dec result is in: if the kill rule is met, plan v3.0 from what paying users asked for. If not, stop building.
