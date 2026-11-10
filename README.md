# Nexus

## What this is

A practice tool for one-way video interviews, the kind firms use to screen spring-week and graduate applicants. You record an answer, it's turned into text, and you get a report showing where you lose marks. Every mark comes with a quote from your own answer. It's practice feedback, not a prediction of whether you'd pass a real screening.

## What exists now

- Recording and a scored report.
- Protection against someone saying "give me 100" into the mic.
- Daily usage limits.
- A season-pass system with a payment link.
- Draft privacy and terms pages.
- Setup files for putting it online.

## What's honest to say about it

It has only been tested in demo mode, with sample answers and no real AI keys. The real transcription and the real scoring haven't been run yet. The browser flow has been run once in demo mode, with a synthetic microphone standing in for a real one. Nothing is online, and nobody has paid.

## What's next

The real test is whether students will pay. That means messaging about 30 peers, getting API keys with spend caps, and trying a few real recordings. More building waits for that.

## Work log

What Claude is doing in the current build session, newest first. Each version also has a full entry in `CHANGELOG.md`.

**10 Nov 2026**

- **Planned, v2.3: anonymous repeat-use counter.** An in-memory count of second and later attempts, with no names, IP addresses or other identifiers stored. It measures the "100 repeat users" half of the 7 Dec kill rule. Carried forward from round 1 of the idea log.
- **In progress, v2.2: variance kit.** The consistency check (`scripts/consistency.js`) can currently only score a built-in sample answer, and it never reads `.env`, so it always runs in demo mode. That means step 4 of `docs/real-test-checklist.md` ("score one of your recordings five times") can't actually be done. This version will:
  - let it score your own answer file (typed or a voice note), transcribing a voice note once and then scoring it repeatedly;
  - read the keys from `.env`, like `scripts/score-file.js` does;
  - show how much each part moves (structure, answering the question, fluency, company fit, role fit), not just the total;
  - tighten the pass mark from 8 points of spread to 6 (±3), to match the 4-week plan;
  - check whether the retry coach's "similar" threshold (1 point) is wide enough for the movement it measures.
- **Done, v2.1: this work log.** Documentation only; no code changed.
- **Picked up the project** from v2.0 (retry coach). All 337 tests pass. Found that `docs/HANDOFF.md` still describes v1.6 and will update it at the end of the session.

Nothing here spends money, puts the app online or contacts anyone. Real API keys are still needed for any real scoring.

---

Practise a one-way video interview answer and see where you lose marks. You record an answer, it is transcribed, fluency is measured in code, and a language model scores structure, relevance, company values and role fit against a fixed rubric. Every mark comes with a quote from your own answer.

It is practice feedback, not a prediction of whether you will pass a real screening.

## Run it

Needs Node 20 or newer. There are no dependencies to install.

```
npm start
```

Open http://localhost:3000. With no API keys the app runs in demo mode with a sample transcript and sample scores.

For real scoring, copy `.env.example` to `.env` and add `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`. Set a spend cap on each key in its dashboard first.

```
npm test
```

To score a peer's answer by hand before any website is online, see `docs/pilot-guide.md`. It uses `node scripts/score-file.js`.

## Layout

| Path | What it does |
|---|---|
| `server/scoring/` | Fluency maths, rubric, prompt, output checker |
| `server/providers/` | Whisper transcription and Anthropic scoring, plus demo-mode fakes |
| `server/index.js` | HTTP server and API |
| `public/` | Recording and report pages |
| `data/` | Example questions and example companies |
| `docs/contract.md` | The interfaces every module agrees on |
| `docs/demand-ledger.md` | Weekly count of the numbers that decide whether this continues |

## Privacy

Audio is kept in memory for one request, transcribed, and discarded. Only the transcript text and scores are returned to the browser.
