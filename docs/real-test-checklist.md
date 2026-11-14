# First real run checklist

Do this once, with your own voice, before showing anyone else. It takes about 45 minutes and should cost well under £1.

## 1. Before you start

- [ ] Open your OpenAI account and set a monthly spend cap (for example £5). Turn off auto top-up.
- [ ] Open your Anthropic account and set a monthly spend cap (for example £5). Turn off auto top-up.
- [ ] In the project folder, copy `.env.example` to a new file called `.env`.
- [ ] Paste your OpenAI key after `OPENAI_API_KEY=` and your Anthropic key after `ANTHROPIC_API_KEY=`. No quotes, no spaces.
- [ ] Never share `.env` or paste it into a chat.
- [ ] Add a line `FREE_DAILY_LIMIT=10` to `.env`. With real keys the free limit is 1 answer a day, so without this line answers 2 and 3 below are refused. It only affects your own computer: the live site takes its settings from the host.
- [ ] Start the server with `npm start`, then open `http://localhost:3000`. If you change `.env` later, stop the server and start it again.
- [ ] Check the page does not show the "Demo mode" banner. If it does, a key is missing or mistyped.

## 2. Record three answers

Use three different questions. Say each answer out loud as you would in a real interview, 60 to 120 seconds each.

1. One answer you think is strong.
2. One answer you know is weak (vague, short, or off topic on purpose).
3. One answer where you deliberately say "um" about 8 to 10 times and leave one long silence of about 4 seconds.

Write down roughly how many "ums" you said, so you can compare later.

## 2a. The short way: one command for the mechanical checks

Save the three answers as voice notes (your phone's recorder is fine; `.m4a`, `.mp3` or `.wav`). Make a folder for the reports, then run this with the files in the same order as above: strong, weak, ums.

```
mkdir my-reports
node scripts/first-run.js strong.m4a weak.m4a ums.m4a --questions q-leadership,q-failure,q-feedback --reports my-reports
```

Swap in the ids of the questions you answered (they are in `data/questions.json`). The first time, it only tells you how many paid calls it will make: three transcriptions and eight scoring calls. Run it again with `--yes` on the end to go ahead.

It does these parts of sections 3 and 4 for you: every quote is in the transcript, the parts add up to the total, the weak answer scores below the strong one, answer 3 shows fillers and a long pause, and the 5-run spread is 6 points or less. It ends with **GO** or **NO-GO**. Lines starting `CHECK` are not failures but need your eyes.

**GO does not mean ready.** The script cannot tell whether the feedback is fair or useful. You still have to:

- [ ] Read the three reports in `my-reports`. Would you agree with the fixes? Would any line embarrass you?
- [ ] Delete `my-reports` afterwards. The reports contain what you said.
- [ ] Do the last two boxes in section 3 (no audio left behind, spend) and all of section 5.

Sections 3 and 4 below are the same checks by hand, if you would rather use the website or the script says NO-GO and you want to see why. The script covers interview questions only; technical and case-study marking (`docs/technical-marking.md`) still needs a real answer run through the website.

## 3. What to check in each report

- [ ] **Quotes are real.** Pick every quoted sentence in the report and find it in the transcript text. Each one should be there word for word. Note any that are not.
- [ ] **Totals add up.** Add the four STAR parts, the three "answers the question" parts, fluency, values and role by hand. Does it match the total at the top? Is the total between 0 and 100?
- [ ] **Fillers look plausible.** Compare the filler count with what you actually said. The speech tool sometimes drops "um" and "uh" when it writes things down, so a count that is a bit low is expected. A count of zero on answer 3 is worth writing down.
- [ ] **Pauses look plausible.** Answer 3 should show at least one long pause. If it shows 0 even though you were silent for about 4 seconds, write that down. The speech tool may stretch word timings across silences, and the pause rule (gaps over 3 seconds) would then need adjusting.
- [ ] **Fair, not arbitrary.** Does the weak answer score clearly lower than the strong one? Would you agree with the two fixes it gives you?
- [ ] **No audio left behind.** After each run, search your computer for new audio files (`.webm`, `.mp3`, `.wav`, `.m4a`) made in the last hour, including inside the project folder. There should be none.
- [ ] **Spend.** Check both billing pages. Write down what the three answers cost in total.

## 4. Score spread over 5 runs

Pick one recorded answer and score it five times:

```
node scripts/consistency.js 5 --file path/to/answer.m4a
```

A voice note is transcribed once and then scored five times, so this costs one transcription and five scoring calls. The script prints a table of every run with the spread for each part, and tells you whether the retry panel's "similar" setting is wide enough. Copy the numbers into this table.

| Run | Total | STAR | Answers the question | Fluency | Values | Role |
|---|---|---|---|---|---|---|
| 1 | | | | | | |
| 2 | | | | | | |
| 3 | | | | | | |
| 4 | | | | | | |
| 5 | | | | | | |
| **Highest minus lowest** | | | | | | |

Rule of thumb: if the total moves by more than 6 points (about ±3) between runs of the same answer, the score is too wobbly to show to testers. Fluency should be identical every time, because it is worked out by fixed rules, not by the AI. If it changes, something is wrong.

## 5. What to write in docs/demand-ledger.md

Add a line to the notes column for the current week and fill in "Spend so far" with what you actually paid. Include:

- The date of this test and the total spend.
- Your 5-run spread (highest minus lowest) and whether it felt acceptable.
- Anything that was wrong: quotes not in the transcript, totals not adding up, fillers missing, audio files left on disk.
- One sentence: would you pay £15 for this as a student? Why or why not?

Do not count this test as "Tried it" or "Replies". Those columns are for other people only.
