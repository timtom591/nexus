# Idea log

Each build round works like this: an idea agent proposes candidates, an expert council (five advisors, anonymous peer review, a chairman) approves, defers or rejects them, and only the approved ones are built. This log keeps the record so the same idea is not proposed twice.

## Round 1

Council verdict: build the pilot tracker, a cut-down privacy check, and a reduced retry coach. Rejected or deferred the rest.

| # | Idea | Verdict | Reason |
|---|---|---|---|
| 5 | Pilot tracker CLI | Approved (v1.10) | Only candidate that measures the 7 Dec kill rule. Initials only, gitignored, sends nothing. |
| 4 | Privacy self-check | Approved, cut down (v1.10) | Test that fails on disk writes and body logging, plus wording that names OpenAI and Anthropic. No panel, no clear-session button. |
| 1 | Retry coach | Approved, reduced (v2.0) | Repeat use is half the kill rule. Parts only, no total delta, a variance caveat, previous report in memory only. |
| 3 | Fairness harness | Deferred | Cannot tune a degraded-transcript threshold without real audio. Revisit after the first real-key run. |
| 6 | Shareable answer card | Deferred | Risks an unvalidated score becoming a screenshot claim. Revisit only if demand is proven. |
| 2 | Rehearsal sheet | Rejected | Generic content, no evidence it helps, clutters the prep screen. |

Carried forward to the next round: how to count repeat users without storing anything about people (an anonymous in-memory counter, no identifiers), and measuring score variance with a real key. The counter shipped in v2.3 and the variance kit in v2.2; the real-key variance run is still to do.
