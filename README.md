# Nexus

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
