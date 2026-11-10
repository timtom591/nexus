# 0002: Store nothing about people

Status: accepted

## Context

The app handles students' voices and interview answers, so UK GDPR applies. A very small operator can't afford a data incident or a heavy compliance burden.

## Decision

Audio is held in memory for one request, sent for transcription, and discarded. The server writes nothing to disk, uses no database, and never logs audio, transcripts, request bodies, pass codes or keys. Usage limits and the repeat counter are in-memory numbers. `test/privacy.test.js` scans `server/` and `scripts/` for disk writes, databases, unknown hosts and sensitive logging, with a short, exact list of reviewed exceptions.

## Consequences

Every counter resets when the server restarts or sleeps, so limits are weaker on a sleeping free plan and repeat use is undercounted (ADR 0005). Features that need history, such as accounts or saved reports, are out of scope unless this decision is revisited.
