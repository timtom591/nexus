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

## Round 2 (10 Nov 2026)

Run the way [llm-council](https://github.com/karpathy/llm-council) works, with Claude subagents in place of separate models:
1. An idea agent proposed six candidates.
2. Three advisors (a contrarian, an executor and a risk and privacy officer) judged them separately.
3. Two reviewers ranked the anonymised advice and checked its claims against the repo. Both ranked the executor first, then the contrarian, then the risk officer. The risk officer was the most careful, but got one fact wrong: the privacy page already covers pass-code records.
4. The manager decided as chairman.

Council verdict: build almost nothing, and only what makes the founder's real-key test and deploy day quicker or safer. The real bottleneck is founder actions: keys, the real test, the DMs and the deploy.

| # | Idea | Verdict | Reason |
|---|---|---|---|
| 4 | Wording and numbers check | Approved | All five agreed. Catches prediction claims and docs that disagree with the code. The £5 pilot vs £15 pass clash is flagged for the founder, not decided by an agent. |
| 1 | Provider contract tests | Approved, reduced | Only the cut-off-reply and refusal check plus clear error codes. The big set of fake responses was cut, because a real-key run answers it with real behaviour. |
| 6 | Deploy smoke check | Approved, reduced | One go/no-go command for deploy day. Checks setting lengths only, never prints values, and says it is not a legal or security sign-off. |
| new | Privacy scan covers `scripts/` | Approved | Raised by the risk officer and confirmed by both reviewers. Scripts handle peers' answers and were not scanned. |
| 2 | Daily spend brake | Rejected | The 200-a-day global cap plus hard spend caps on the provider keys already bound the cost. Adds a new way to turn away the first buyer. |
| 3 | Pilot batch scorer | Deferred | `score-file.js` is enough until more than about 5 recordings a week come back. It would also write peers' answers to disk. |
| 5 | Pass revocation and issue log | Deferred | No passes sold. Refunds are handled by hand in Stripe until the first one is needed. |

Also written for the founder, not built: `docs/next-7-days.md`, the ordered steps from the price decision to Gate 1 on 16 Nov.

Blind spots raised for the founder, which only they can close: the provider data-processing and retention terms, naming the host on the privacy page, the ICO fee, any measurement of bias, and a deploy date (about 17 Nov) after which 20 payments by 7 Dec is unlikely.

## Round 3 (10 Nov 2026)

The idea agent proposed four candidates. One was a defect checked against the Claude API reference and fixed straight away, outside the council (v2.11). Three advisors judged the other three. They agreed on every verdict, so the peer-review stage was skipped this round.

| # | Idea | Verdict | Reason |
|---|---|---|---|
| 1 | Scoring request rejected by the current model | Fixed as a defect (v2.11) | `temperature: 0` returns a 400 on `claude-sonnet-5-5`, and a 1500-token limit is too small once the model thinks. The first real call would have failed. |
| 3 | `consistency.js` could score the sample instead of your recording | Approved, reduced (v2.13) | Unanimous. With no OpenAI key, the Day 1 command would have made paid calls on the built-in sample and reported a fake spread. It now refuses before any call. |
| 4 | `STATS_TOKEN` missing from `render.yaml` | Approved (v2.12) | Unanimous. Otherwise the repeat-user count can't be read after deploy. Added a warning that free-plan sleeps reset the count. |
| 2 | Free key check script | Rejected | Two advisors rejected it and the third accepted only a cut-down version. A passing check can't catch request-shape errors like #1, a bad key or model costs nothing on the first real call, and that call already gives a hint. |

The contrarian and the executor both said to stop building after this round: the bottleneck is the founder's real-key test, the DMs and the payment link.

## Round 4 (10 Nov 2026): real-run audit

Round 3's best find was a defect that only shows up with a real key, so round 4 was an audit of the real code paths instead of a brainstorm. These are defects, so they were fixed without a council vote.

| Finding | Status | Outcome |
|---|---|---|
| Free limit of 1 with real keys blocks answers 2 and 3 of the real-key checklist | Certain | Fixed in docs (v2.14): set `FREE_DAILY_LIMIT=10` locally |
| Browser gives up at 150 s; the server can take about 450 s, and still pays and counts the run | Certain | Fixed (v2.15): 5-minute server budget, 330 s browser wait |
| Raw `.aac` voice notes not accepted by transcription | Near certain | Fixed (v2.14): refused with a conversion hint |
| Free limit may be bypassable with a made-up `X-Forwarded-For` on Render | Plausible | Founder check after deploy (`docs/deploy.md` section 8, step 6) |
| Real word timings may hide long pauses | Plausible | Founder check on answer 3 of the real-key test |

The loop stops here. What remains needs real keys, real users or a real host, which only the founder can provide.

## Round 5 (10 Nov 2026)

The idea agent found two candidates and said nothing else was worth building. Both come from the default free limit of 1 answer a day. Three advisors judged them and agreed on both, so the peer-review stage was skipped.

| # | Idea | Verdict | Reason |
|---|---|---|---|
| 1 | Free visitor records an answer that can never be sent | Approved, reduced (v2.24) | The server sends `X-Free-Remaining`, but the app ignored it. After the free report it offered "Try again", then threw the recording away on the 429. Cut: the pass-holder branch, which already refreshes its count. Conditions: plain wording, "midnight UTC", pass link only if set, no urgency, count kept in the page only. |
| 2 | Repeat-user count reads 0 for free users at limit 1 | Approved, reduced (v2.23) | Say so in the docs and warn only on a high leftover limit. Cut: a warning on the default, which would nudge towards spending. The limit is the founder's decision. |

The contrarian's framing: the real issue behind both is one business setting, the free limit, which only the founder can decide.
