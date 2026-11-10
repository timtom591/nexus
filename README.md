# Nexus

## What this is

A practice tool for one-way video interviews, the kind firms use to screen spring-week and graduate applicants. You record an answer, it's turned into text, and you get a report showing where you lose marks. Every mark comes with a quote from your own answer. It's practice feedback, not a prediction of whether you'd pass a real screening.

## How it came together

1. A panel of five AI "advisors" pressure-tested the business idea. Their verdict was to build a thin version, drop the "sell the dream" angle, and test whether students will pay before building more.
2. I then acted as the manager of a small team of AI helpers. Each wrote one part of the app, and I checked and tested their work.
3. It's built in numbered versions, v1.0 to v1.6, each saved to GitHub as one commit on `develop` with its own tag.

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
