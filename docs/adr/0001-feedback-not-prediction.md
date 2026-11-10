# 0001: The score is feedback, never a prediction

Status: accepted (original council, carried through every version)

## Context

Real one-way interview scoring is private to each firm, so nothing outside a firm can check whether a practice score predicts a result. A student who scores 85 and is then rejected would make the number look made up, and student networks are small.

## Decision

The total is a practice score that shows where marks were lost. Every model-scored part carries a quote from the person's own transcript. Pages, reports and user-facing docs never claim to predict, guarantee or estimate a pass. `test/claims.test.js` enforces the wording, and the retry coach shows per-part movement only, with no total difference.

## Consequences

Marketing has to sell "find where you lose marks", not "land the job". Any future prediction feature would need outcome data first and a new ADR replacing this one.
