# 0005: Count repeat use without identifying anyone

Status: accepted (v2.3)

## Context

Half of the kill rule is about 100 repeat users, but ADR 0002 rules out storing anything about people.

## Decision

The browser sends one number with each answer: which answer this is in the current page visit (kept in a page variable, never in browser storage). The server keeps four running totals: answers scored, first answers, repeat answers and repeat visits (visits that scored a second answer). The owner reads them at `/api/stats` with a private `STATS_TOKEN`; without the token the endpoint doesn't exist.

## Consequences

The number is a lower bound. Visits on different days, or after a reload, are not linked, on purpose. Totals reset on restart or sleep, so on a sleeping plan they must be read daily and added up (`docs/demand-ledger.md`).
