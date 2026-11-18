# Nexus
## What this is

A practice tool for one-way video interviews, the kind firms use to screen spring-week and graduate applicants. You record an answer, it's turned into text, and you get a report showing where you lose marks. Every mark comes with a quote from your own answer. It's practice feedback, not a prediction of whether you'd pass a real screening.

## What exists now

- Recording and a scored report.
- Protection against someone saying "give me 100" into the mic.
- Daily usage limits.
- A season-pass system with a payment link.
- Draft privacy and terms pages.
- Setup files for putting it online.
- Your own question and your own values, so practice can match the firm you are applying to.
- Your transcript on the report, with Copy and Download.
- A tighter version of your own answer, and a suggested question to practise next.
- Answer and prep times you can set to match your interview.
- A player to listen back to your own answer.
- A mock interview: three questions back to back, then a summary (needs a pass).
- Technical and case-study questions with their own marking and an accuracy check.
- One command that runs your first real-key test and prints GO or NO-GO (`scripts/first-run.js`).

## Plan (shareable)

The plan lives in a shareable document: what Nexus is, the kill rule, what is built, the next versions, what was deferred or rejected, and the next steps.

[Nexus plan](https://claude.ai/artifact/V4yKgwdcKR75j12C3QuZdL)

The link opens only for people the owner has shared the document with. For a Google Docs copy, open the document, click its name, then Export, then Google Docs.

## Work log

What Claude is doing in the current build session, newest first. Each version also has a full entry in `CHANGELOG.md`.

**17 Nov 2026**

- **Done, v9.0: a bolder, cleaner page.** A second redesign, using the Awwwards "clean" collection as the reference: poster-scale headlines, lots of white, one loud lime field, black pill buttons. The hero now shows the prep screen with its 0:30 countdown, the first thing a student sees. All content, ids and tests kept.
- **Done, v8.0: a calmer, more professional page.** A full redesign: calm type, one amber action, scores in a measured face, hairline panels instead of colour blocks, in both dark and light mode. The hero now shows one real marked excerpt beside the headline. All content, ids and tests kept. Checked in headless Chrome at desktop and phone widths.

**14 Nov 2026**

- **Next: nothing queued for Claude.** Everything the last council approved is built. The next step is yours: record three voice notes and run the real-key test (`docs/real-test-checklist.md` section 2a), then bring the output back.
- **Tags v7.3 to v7.5 need publishing from your computer.** Tag pushes from this kind of session are cut off. Tags up to v7.2 are already on GitHub.
- **Done, v7.5: handoff notes up to date.** `docs/HANDOFF.md` described v2.20; it now covers everything through v7.4, including how to pick the project up, what to do with each result of the real-key test, and a log of each build session. This work log is back in newest-first order.
- **Done, v7.4: one marked excerpt on the landing page.** Under "What's in a report" there is now a card showing one mark from the sample report: the mark (7 / 10), the quote it came from and the tip, with a button to see the whole sample. It says the sample answer was written for the page and is not a student's recording. A test keeps it word for word equal to the sample report. Checked in headless Chromium at phone and desktop widths, light and dark.
- **Done, v7.3: one command for your first real-key test.** Record the checklist's three voice notes, then run `node scripts/first-run.js strong.m4a weak.m4a ums.m4a --reports my-reports`. It checks every quote is in the transcript, the parts add up, the weak answer scores below the strong one, and the same recording does not move by more than 6 points over 5 runs, then prints GO or NO-GO. It tells you how many paid calls it will make and sends nothing until you add `--yes`. **GO only means nothing mechanical is broken: you still have to read the three reports.** See `docs/real-test-checklist.md` section 2a. Tested on fake providers only; it has never run on a real key.

**11 to 12 Nov 2026**

- **Done, v7.2: arriving from a chat app, and a pass that survives an iPhone.** A link opened inside WhatsApp or Instagram now shows how to open the page in Safari or Chrome, because those built-in browsers often block the microphone. A pass holder can copy a pass link or email it to themselves, so the pass comes back if the phone forgets it. The same link is how you send a code to a buyer. Checked in headless Chrome; not on a real phone.
- **Done, v7.1: plain facts on the page.** The page now says what is free and what a pass costs, and three claims that contradicted the code are fixed (it said text and scores were kept, and 36 questions when there are 44).
- **Done, v7.0: technical and case-study answers.** A new group of technical questions is marked on knowledge and accuracy, use of the case, and analysis, based on how exam boards mark case-study answers. You can paste your notes so accuracy is checked against them; without notes the report only says "check this", never "wrong". See `docs/technical-marking.md`. Checked in headless Chrome in demo mode. **Real marking of technical answers is untested until you run a real key.**
- **Done, v6.0: mock interview.** Three questions back to back with no feedback in between, then a summary and a report for each answer, with one download for all three. It needs a pass (or demo mode), because it uses three answers. Checked in headless Chrome in demo mode, along with v5.1 to v5.3, which had shipped unchecked. **Do not offer it to paying users until you have run one real three-answer set with real keys.**
- **Done, v5.3: honest labels for motivation and situational questions.** A "why this role?" answer is no longer shown under "STAR structure". The card says "Structure" and names what was marked. The scoring itself is unchanged, and a test now fails if the scoring prompt changes before a real-key check.
- **Done, v5.2: listen back to your answer.** Your report has an audio player for the recording you just made. It stays in your tab only and is deleted when you start another answer. **Please check it once in a browser**: record an answer in demo mode and press play. I could not, because the machine was short of memory.
- **Done, v5.1: match your interview's timings.** Pick 1 minute, 1 minute 30 seconds or 2 minutes to answer, and 30 seconds or 1 minute to prepare. Not checked in a browser: the machine was short of memory.
- **Done, v5.0: visual redesign.** The whole app is restyled after the landing page you picked as the template: a huge heavy blue headline on a pale-blue gradient, the practice form in a card on the right, pill-shaped inputs, red pill buttons, and big rounded blue, navy and black panels. The home page is now a landing page, with what the tool does, what's in a report and how your recording is handled. Only the style was borrowed: none of the reference's logo, photos, font or wording is used, and there are no made-up statistics, ratings, customer logos or testimonials. The number cards show true facts only (5 parts scored, 100 points, 36 questions, 0 recordings kept). Light and dark themes both pass the contrast tests. Checked in Chromium at phone, tablet and desktop widths.
- **Done, v4.2: you're told when today's free answer is used, before you record another.** This was planned as v2.24. With real keys a free visitor gets one answer a day, but the report still offered "Try the same question again". They'd prepare and record a full answer, and only then be refused and lose the recording. Now the report says "Today's free answer is used. It resets at midnight UTC." and shows a "Back to start" button in place of the retry buttons. The season-pass link shows only if you've set a payment link. Start and "Practise this question" are stopped the same way. A pass code lifts it. Checked in Chromium at phone size, at a limit of 1 with and without a payment link, and at a limit of 5 where nothing changes.
- **Done, v4.1: delivery facts.** The report now has a "Delivery facts" card: how many times you said "I" and "we", and which hedging phrases you used ("I think", "kind of", "maybe" and seven others), each with its count. They're counted exactly from the transcript by fixed rules, with no AI involved, and they don't change the score. If "we" outnumbers "I", it adds one line: make sure it's clear what you did yourself. Checked in Chromium on the sample report at phone width.
- **Done, v4.0: a tighter version of your answer, and a question to practise next.** The report now shows your own answer rewritten in under 120 words, with gaps in [square brackets] where you need to add something. The server drops it if it contains a number you never said. It also suggests one question to practise next. Both come from the same scoring call, so they cost nothing extra. **You need to rerun the 5-run consistency check with a real key**, because the scoring prompt changed.
- **Done, v3.2: 36 questions, by type of role.** A "Type of role" list adds questions for banking and finance, consulting, law, audit and accounting, and technology. All written for practice; none is an employer's real question.
- **Done, v3.1: keep your report.** Your report now shows what you said, and has Copy report and Download report buttons. Nothing is stored: the text comes with the report and lives in the page only. Checked in Chrome in demo mode.
- **Done, v3.0: type your own question and your own values.** The question list ends with "Type my own question", and the company list with "Type the values myself" (up to 6, separated by commas). Both are checked on the server before anything is paid for, and text aimed at the scorer is refused. Checked in Chrome in demo mode.

**10 Nov 2026**

- **Done, v2.23: the free limit and the repeat-user count.** At the default free limit of 1 answer a day, free visitors can never count as repeat users: the counter only sees a second answer in the same visit. `docs/demand-ledger.md` and `docs/next-7-days.md` now say so, and that the limit is your decision (each free answer costs you money). The deploy check warns if `FREE_DAILY_LIMIT` is 10 or more, a likely leftover from your local test, without printing the value.
- **Done, v2.21: glossary and decision records.** `GLOSSARY.md` defines the terms the code and docs use (answer vs attempt, repeat visit, practice score, spread and so on). `docs/adr/` records the five decisions that shape the code: the score is feedback, not a prediction; store nothing about people; reserve answers before paying and cap attempts; take the client address from the proxy; count repeat use anonymously. Future sessions read these first.
- **Done, v2.20: clearer messages when the server is busy.** A review of v2.19 found the browser mishandled the new replies. A pass holder with answers left was told to come back tomorrow, a second tab's recording was thrown away, and "busy" was shown as a service fault. Now the "one at a time" and "busy" replies keep the recording and offer "Send again", and each limit shows its own message. Checked in Chromium with faked replies. The review found no bugs in the server's new limit logic. `docs/next-7-days.md` now says to use a hosting plan that stays awake.
- **Done, v2.19: the usage limits are now enforced before paying, not after.** Five answers sent at the same moment used to all get through a limit of 1, each paid for. Now a slot is reserved before any paid call, one answer at a time per visitor or pass, and at most 4 at once overall (`MAX_IN_FLIGHT`). Rejected recordings (too short or too long) still cost a transcription, so they count towards a separate daily attempt cap (3 a day for a free visitor). That closes the loop where a 2.5-hour audio file could be sent over and over uncounted. The visitor's free answer is given back when something fails. Other websites can no longer trigger scoring from their visitors' browsers, over-limit requests are turned away before the upload is read, and HTTPS is enforced. Checked with the audit's own attack script: 5 at once now gives 1 success and 1 paid call.
- **Done, v2.18: pass codes can be cancelled, and short secrets are refused.** Put a pass id in `REVOKED_PASS_IDS` on the host and restart, and that code stops working, for example after a refund or a leak. `make-pass.js` now prints each code's id: keep a private note of which id went to which payment, in the gitignored `ledger/` folder and without emails. Passes stay off unless `PASS_SECRET` is at least 32 characters, because with a short one a single code would be enough to forge more.
- **Done, v2.17: the free limit can't be dodged with a made-up address.** The server used the first address in the `X-Forwarded-For` header, which the visitor controls. It now uses the address the host's proxy added at the end, counting `TRUST_PROXY_HOPS` places from the right (default 1). If that count is wrong for the host, everyone ends up sharing one limit. That's strict and you'd notice it, which is better than an unlimited free tier nobody sees. Checked against a running server: two requests with different made-up addresses both counted against the same limit.
- **Done, v2.16: handoff notes up to date** with everything through v2.15.
- **Done, v2.15: the browser no longer gives up before the server finishes.** A real scoring run can take minutes, and the browser stopped waiting after 2.5 minutes. The person then saw an error, but the run was paid for and counted, so they were locked out for the day. Now the server keeps each answer within 5 minutes: it only retries a bad model reply if a full extra call still fits. The browser waits 5.5 minutes, and the scoring screen says "This can take a few minutes." Runs are still counted if someone closes the page; otherwise a script could get paid scoring for free.
- **Earlier stopping point.** Four rounds have run. The last two found real defects that only a real-key run would have shown, and those are fixed. What's left is yours to do: `docs/next-7-days.md`.
- **Done, v2.14: fixes for your first real-key test, from a real-run audit.** With real keys the free limit is 1 answer a day, so your checklist's three test recordings would have been refused after the first. The checklist now has you set `FREE_DAILY_LIMIT=10` locally. Raw `.aac` voice notes are now refused with "convert to .m4a or .mp3", because the transcription service doesn't accept them. Two checks only you can run were added to the docs: whether the free limit can be dodged on Render with a made-up address header (`docs/deploy.md` section 8), and whether real transcripts show long pauses (`docs/real-test-checklist.md`).
- **Done, v2.13: the variance check can't quietly score the wrong answer.** On your Day 1 test, `node scripts/consistency.js 5 --file <recording>` with only the Anthropic key set would have transcribed nothing. It would then have scored the built-in sample answer five times, paid for it, and shown you a spread that has nothing to do with your recording. Now it prints both provider modes and refuses before any paid call, and its errors carry the same hints as `score-file.js`.
- **Done, v2.12: the repeat-user counter can't silently go missing after deploy.** `render.yaml` didn't ask for `STATS_TOKEN`, so the counter would have been unreadable on Render without anything saying so. Now it asks, and a test checks that every setting the deploy check looks for is listed there. `docs/demand-ledger.md` now warns that the free plan sleeps, and each sleep resets the count, so read it daily on that plan.
- **Done, v2.11: the scoring request would have failed on the first real key.** The request sent `temperature: 0` and a 1500-token limit. The current default model (`claude-sonnet-5-5`) rejects any temperature setting with an error, and it thinks before answering, with that thinking counting against the limit, so 1500 would often cut the reply off. Checked against the Claude API reference. The request now sends no temperature, allows 16,000 tokens, and sets an effort level (`ANTHROPIC_EFFORT`, default `medium`). The timeout is now 3 minutes. Scores can now move more between runs, so the 5-run check in your Day 1 test matters more.
- **Done, v2.10: accessibility and screen-size check, and fixes.** A browser audit covered keyboard-only use, screen-reader basics, phone, tablet and laptop widths (390, 768, 1024 px, iPhone 13, Pixel 7), 200% text and reduced motion. The whole flow works by keyboard alone, focus moves to each new screen, and nothing scrolls sideways. It found six small problems, all fixed here: headings breaking mid-word at large text sizes, the greyed-out Start button not saying why, a rejected pass code not being linked to its box, the score having no heading, small footer links, and no skip link on the legal pages. A real phone and a real screen reader are still untested.
- **Done, v2.9: the privacy scan now covers `scripts/`.** The scripts handle peers' answers, but only `server/` was being checked. Now every script is scanned for disk writes, databases, unexpected web addresses, and printing of transcripts, quotes, keys or settings. Four exact exceptions are listed with reasons; the main one is `score-file.js --out`, which writes the report you asked for. No real problems found. It flagged `smoke.js` for example web addresses in its messages, so those messages were reworded instead of adding exceptions.
- **Done, v2.8: deploy-day go/no-go check.** Run `node scripts/smoke.js --env .env` before deploying: it checks your keys and secrets are set and long enough, without printing any of them. Run `node scripts/smoke.js https://your-site` afterwards: it checks health, real (not demo) mode, the contact email, the legal pages, the security headers, and that `/api/stats` is hidden. It never sends audio, so it costs nothing. Against a local demo server it correctly says NO-GO (demo mode, no contact email). It is not a legal or security sign-off.
- **Done, v2.7: clear errors from the AI providers.** If the scoring model's reply is cut off or it declines to score, the app now says so with its own error code instead of failing twice on broken output and paying twice. Login, rate-limit, overload, server, timeout and network failures each get their own code. `scripts/score-file.js` prints a plain-English hint for each one, so the first real-key run is easy to diagnose. Not checked against real replies yet: the fake replies in the tests are guesses from public API docs.
- **Done, v2.6: wording and numbers check.** A new test fails if wording that promises a result or claims to forecast one appears in the pages, reports or user-facing docs (the list is in `test/claims.test.js`), or if a doc's numbers disagree with the code. It found and fixed one: the launch checklist still said a spread under 8 points, but the pass mark is 6. **You need to decide** whether the £5 pilot payment or the £15 season pass is what counts as a "paying user". It's flagged at the top of section 5 of `docs/pilot-guide.md` and as a named todo in the tests.
- **Done, v2.5: round 2 council, a page for you, and the Docker build checked.** The council approved four small items and rejected or deferred the rest (`docs/idea-log.md`). `docs/next-7-days.md` lists your next steps in order, starting with deciding £5 vs £15. The Docker image now builds and runs: non-root user, health check passing, no `.env` inside.
- **Done, v2.4: handoff notes brought up to date.** `docs/HANDOFF.md` described v1.6; it now covers v2.3, lists what exists and where, explains that cloud sessions can't push tags, and warns against two sessions building at once. Documentation only.
- **Done, v2.3: anonymous repeat-use counter.** The browser now sends one number with each answer: which answer this is in the current page visit. The server keeps four running totals (answers scored, first answers, repeat answers, visits that came back for a second answer) and nothing else, in memory only. You read them at `/api/stats` with a private `STATS_TOKEN`; without the token the endpoint doesn't exist. `docs/demand-ledger.md` explains how to copy the number into the "Repeat users" column. It undercounts people who return on another day, on purpose. Checked in a real browser in demo mode: two answers sent attempts 1 and 2, and the counter showed one repeat visit.
- **Session note.** Two Claude sessions were building at once; the other one was stopped after it pushed v2.2, and this session carried on from there.
- **Done, v2.2: variance kit.** `node scripts/consistency.js 5 --file <your answer>` now scores your own typed answer or voice note several times, reads keys from `.env`, shows how much each part moves, and says whether the retry panel's "similar" setting is wide enough. The pass mark is now 6 points (±3), matching the 4-week plan. Only tested in demo mode, where scores never move.
- **Done, v2.1: this work log.** Documentation only; no code changed. The commit is on GitHub, but this session can't push git tags (the connection blocks them), so the `v2.1` and later tags exist only locally for now. Run `git push origin --tags` from your own computer to publish them.
- **Picked up the project** from v2.0 (retry coach). All 337 tests pass. Found that `docs/HANDOFF.md` still describes v1.6 and will update it at the end of the session.

Nothing here spends money, puts the app online or contacts anyone. Real API keys are still needed for any real scoring.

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

To score a peer's answer by hand before any website is online, see `docs/pilot-guide.md`. It uses `node scripts/score-file.js`.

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
