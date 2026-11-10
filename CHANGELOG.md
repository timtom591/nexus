# Changelog

Versions are named `v<major>.<minor>`. The minor number goes up for small changes, the major number for big ones such as new features. Each version has its own branch and git tag.

## v1.0: a friend can record an answer and get a report

What this version is for: a demo that proves the flow works, so real students can try it as soon as API keys are added. It does not prove that anyone will pay.

**Works and was verified (demo mode, no API keys)**
- Fluency scoring in code: fillers, long pauses, pace, time used (28 tests).
- Rubric, prompt builder and output checker (17 tests). Verified by hand: a fabricated quote loses marks, totals are recomputed in code and a model-supplied total is ignored.
- Server: `/api/config`, `/api/score`, static files, per-IP daily limit, error mapping (14 tests). Verified by hand: 200 on a good request, 400 on bad JSON, 403 on a path traversal attempt.
- Audio is held in memory for one request only. Nothing is written to disk and logs carry error codes only.
- `node --test` runs all 59 tests and they pass.

**Written but never run against the real services**
- OpenAI Whisper transcription (`server/providers/transcribe.js`).
- Anthropic scoring (`server/providers/llm.js`).
- The browser recording flow (`public/`). Syntax-checked only, never opened in a browser.

**Known limits**
- Whisper often removes filler words such as "um", so fluency may read too clean. Measure this on real recordings before trusting the fluency score.
- The 0 to 100 score is not validated against anything. The interface labels it "Practice score, not a prediction".
- The daily limit is per IP, in memory, and can be bypassed.
- Questions and company values are examples, not real firm material.
- No payments, accounts or hosting yet.

**Needed from you before this can be tested for real**
1. An OpenAI API key and an Anthropic API key, each with a hard monthly spend cap set in its dashboard.
2. Copy `.env.example` to `.env` and paste the keys in. `.env` is git-ignored.
