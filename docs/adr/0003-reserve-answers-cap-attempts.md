# 0003: Reserve answers before paying, and cap attempts separately

Status: accepted (v2.19)

## Context

A pre-launch audit showed two ways to spend the operator's money without limit. Limits were checked before scoring but counted after, so simultaneous requests all got through. Recordings rejected as too long were rejected only after transcription had been paid for, and nothing was counted.

## Decision

Two counters, both per UTC day and in memory:

- **Answers** (the free and pass limits people see). Reserved in one synchronous check-and-count step before any provider call, and given back once if the request fails, so an honest user doesn't lose their free try to a provider error or a too-short recording.
- **Attempts**. Count every request that reaches a provider and are never given back. Cap: max(3, 3 × free limit) per visitor (`FREE_DAILY_ATTEMPTS`), 3 × `PASS_DAILY_LIMIT` per pass, and the global cap (`GLOBAL_DAILY_LIMIT`) across all free attempts.

There is also one answer in flight per visitor or pass, `MAX_IN_FLIGHT` overall, and the checks run before the upload is read. A run is still counted if the browser disconnects, because not counting it would give free paid scoring to anyone who aborts.

## Consequences

The cost an attacker can cause is bounded by the attempt caps. Visitors who share a network address share a slot and a limit (see ADR 0004).
