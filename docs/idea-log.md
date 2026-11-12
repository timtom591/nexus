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

## Round 6 (11 Nov 2026): what makes the pass worth paying for

The founder's brief changed: earlier rounds hardened the app and kept saying "stop building". This round the founder asked for simple features that make the product worth paying for, with the visual redesign left until these are built. The idea agent checked the code first and found that a pass bought only volume: 14 generic questions, 3 made-up companies, no way to type your own question, no way to keep a report, and a report that says where marks were lost but never what better sounds like.

Three advisors (a contrarian, an executor and a risk and privacy officer) judged seven candidates. The manager decided as chairman.

| # | Idea | Verdict | Reason |
|---|---|---|---|
| 2 | Your own question and your own values | Approved (v3.0) | All three. Students prepare for one named firm, and the server already accepted a free-text question. Conditions from the risk officer: 300-character question, up to 6 values of 40 letters, both refused if they address the scorer, both labelled as untrusted in the prompt, no firm name field, "values you typed" wording. |
| 5 | Keep your report | Approved, reduced (v3.1) | All three. Show the student's own transcript, Copy and Download, made in the browser. Cut: the carry-over code (nobody keeps a number string for a week, and it cannot carry a typed question). |
| 4 | Question bank by track | Approved, reduced (v3.2) | About 30 questions with a track tag, written fresh, no employer names. Cut: commercial-awareness questions, which the STAR marking would mis-score. |
| 1 | Stronger version of your answer | Approved, reduced (v4.0) | All three, as the biggest jump in value at no extra call. Short, uses only what the student said, dropped by code if it contains a number that is not in the transcript or text aimed at the scorer, never called a model answer. |
| 6 | A question to practise next | Approved, 2 to 1 (v4.0) | Same prompt change as #1, so scores shift once. The contrarian rejected it because one-way interviews have no follow-ups; it is labelled as practice, never as what an employer will ask. |
| 7 | Delivery facts | Approved, reduced (v4.1) | Exact counts only: "I" versus "we" and hedging phrases. Cut: time spent on each STAR part, which rests on approximate quote positions and would look more precise than it is. |
| 3 | Mock interview set | Deferred | Two of three. The largest build, and it stacks three to five paid calls before a single real-key run has happened. Revisit after the real-key test. |

Gating: the free report stays complete. Nothing in this round is pass-only; the pass still buys volume, and these features are what make the volume worth having. Revisit gating when the mock set is built.

Still for the founder: #1 and #6 change the scoring prompt, so the 5-run consistency check must be run again with a real key afterwards.

## Round 7 (11 Nov 2026): what still stands between the free report and £15

Everything round 6 approved is built (v3.0 to v4.2), and the redesign is v5.0. The idea agent read the v5.0 code and named three gaps: no rehearsal of the real multi-question format, fixed timings although the server already accepts others, and motivation and situational questions marked as past-experience stories. Three advisors (a contrarian, an executor and a risk and privacy officer) judged five candidates. The manager decided as chairman.

| # | Idea | Verdict | Reason |
|---|---|---|---|
| 2 | Match your interview's timings | Approved, reduced (v5.1) | All three. Answer time 60, 90 or 120 seconds, prep 30 or 60. Cut: 180 seconds, because the server refuses anything over 160 seconds after transcription is paid for, and it would cost about half as much again. Cut: no prep at all. The contrarian caught that fluency's "time used" mark follows the choice, so the page says so. |
| 4 | Listen back to your answer | Approved, 2 to 1 (v5.2) | The executor and the risk officer approved; the contrarian called it padding a voice memo does for free. Conditions: exactly `media-src 'self' blob:` added to the security policy and nothing else, the recording never uploaded again or stored, the player hidden if the phone cannot play it, the privacy page updated. |
| 3 | Mark motivation and situational questions as what they are | Approved, reduced (v5.3) | Split. Two approved new marking anchors; the risk officer deferred them, because a second unvalidated prompt change would muddy the first real-key check. Decision: honest labels on the report now, with the prompt byte-identical. New anchors wait for the real-key consistency run. |
| 1 | Mock interview set | Approved, reduced, 2 to 1 (v6.0) | The only idea that makes the pass itself the product. Fixed at three questions, each scored as soon as it is recorded, reports held back until the end, strictly one request at a time, at least three answers left before it starts, a summary with no total. Pass-only in practice. The executor deferred it as the largest change to the recording code. Not to be sold or run with keys until one real three-answer set has been run and its cost and wait measured. |
| 5 | Session sheet | Rejected as specified | It repeats the report download, and a free visitor never reaches two answers. A single download of all three reports is folded into the mock set. |

The contrarian's warning stands above all of these: the kill date is under four weeks away and no real-key run has happened. That run costs money, so it is the founder's to start.

## Council on direction (12 Nov 2026), and v7.0

The founder asked the council where to go next. All five advisors (contrarian, first principles, expansionist, outsider, executor) chose the same thing: stop building, and this week get API keys with spend caps, run a real answer through, deploy, and message people. They agreed because the product has never run with a real key, no student has seen it and the ledger shows no messages sent. Peer review was skipped as there was nothing to settle. Points the founder still has to act on: 30 messages cannot produce 20 payers, so society group chats are needed; the application season may be ending; cost per answer is unknown.

| Idea | Verdict | Reason |
|---|---|---|
| Technical and case-study answers | Built at the founder's direct request (v7.0), outside a council round | The founder asked for it after the verdict above. Built with its own marking scheme drawn from exam mark schemes and examiner reports, and with accuracy checks that say what they were checked against. See `docs/technical-marking.md`. |

The council's recommendation is unchanged by v7.0, and v7.0 adds one more thing that only a real-key run can validate.

## Round 8 (12 Nov 2026): ideas on the premise that code costs nothing

The founder asked the five-advisor council for ideas to develop, stating that the cost of writing the code is zero. So "stop building" was not an allowed answer; advisors were asked which things, if they existed, would most raise the chance a visiting student pays or returns, or shorten the path to 20 payers. Five advisors gave about two dozen ideas; three anonymous reviewers ranked them (a general reviewer, one judging as a student customer, one judging on risk). The manager decided as chairman.

Two reviewers ranked the contrarian's response strongest, because it follows the route a student actually takes in: a link in a chat app, on an iPhone. The risk reviewer ranked the outsider's strongest, because it audits the honesty of claims already on the page.

| Idea | From | Verdict | Reason |
|---|---|---|---|
| Fix claims on the page that contradict the code | Outsider | Approved (v7.1) | The risk reviewer's first pick. The page said text and scores "are kept" when nothing is stored, and 36 questions when there are 44. |
| Plain pass card | Outsider | Approved (v7.1) | In all three reviewers' top five. The page never said what was free. Cut: a delivery time and a season end date, which the founder has not decided. |
| Chat-app browser rescue | Contrarian | Approved (v7.2) | In all three top fives. First visitors arrive from WhatsApp or Instagram links, whose built-in browsers often block the microphone, and there was no detection. Cut for now: a typed-answer fallback. |
| Pass that survives iOS | Contrarian | Approved (v7.3) | Two top fives. The pass code lives only in browser storage, which an iPhone can clear after about a week. A bookmarkable pass link and "email it to myself", with nothing stored on the server. |
| One-command real-key test | Executor | Approved (v7.4) | Two top fives. Scores the test recordings, checks every quote and total, runs the spread and prints GO or NO-GO. Condition from the risk reviewer: it must still tell the founder to read the reports. |
| A real marked excerpt on the landing page | Outsider | Approved (v7.5) | "Every mark comes with a quote" is a claim a visitor cannot picture until they see one. |
| Automatic pass delivery after payment | Executor | Deferred | In all three top fives, but it needs the founder's Stripe key and a check that the host fits it. To be built once a Stripe account exists. |
| Pack link carrying a question set | Expansionist, Contrarian | Deferred | Shares the question and never a score, so it avoids the reason the score card was deferred. Wait until one real student has used the product. |
| One free retake | Contrarian | Deferred | Doubles the cost per free visitor before cost per answer has been measured. |
| Interview-date plan, story coverage map, night-before card | First principles | Deferred | Both general reviewers called this the biggest blind spot: depth for a returning user when nobody has arrived. The plan also edges towards a readiness promise. |
| Two-field start form | Outsider | Deferred | Sound, but it is layout work; revisit with the next visual pass. |
| Setup and pilot scripts | Executor | Deferred | Useful glue, but the setup script handles secrets and the pilot script deletes audio; both want the founder present. |
| Friend marking with the transcript in a link | Expansionist | Rejected | A transcript in a URL stays in chat and browser history. |
| Guest answers, trial codes in links, workshop mode | Expansionist, Executor | Rejected for now | Forwardable links and a room of thirty are unmetered spend before cost per answer is known. |
| Camera rehearsal | First principles | Rejected | A camera prompt undermines the audio-only promise. |

Blind spots the reviewers raised: nobody knows whether the marking beats pasting an answer into a free chatbot, which is a student's real alternative to paying; and no amount of building substitutes for the real-key run and the messages. The earlier council's recommendation stands beside this list.
