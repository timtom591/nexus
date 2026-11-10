# Pilot guide: scoring 30 peers by hand

No website needed. A peer sends you an answer, you run one command, you paste the report back. The aim is to find out if people find it useful enough to want a second go, and to pay for it.

Do the first-run checklist in `docs/real-test-checklist.md` once on your own voice before you start. Your `.env` needs both keys, or the report is a demo.

## 1. What to ask peers to send

Ask for one of these:

- A typed answer, pasted into a message. Around 150 words or more.
- A voice note of 1 to 2 minutes. This gets the full score and the speaking feedback.

Ask them to use a question they were really asked in an application or interview. Get the question text and the type of firm (bank, consultancy, law firm, other). Tell them it is practice feedback and that you are testing the tool.

## 2. Say this before you score anything (consent)

Send this and wait for a yes:

> Quick heads up before I run this. Your answer gets sent to OpenAI (to turn speech into text) and to Anthropic (to score it). I do not keep your recording, and I will not share your answer with anyone else. Is that OK?

If they say no, stop. Delete their file once you have sent the report back.

## 3. Run the command

Save their answer into a file.

**Typed answer.** Paste it into a file called `ayesha.txt` and run:

```
node scripts/score-file.js ayesha.txt --question "Tell me about a time you led a team" --format chat
```

This is scored out of 85, because speaking cannot be judged from text. The report says so.

**Voice note.** Save the file (WhatsApp voice notes are usually `.opus` or `.m4a`) and run:

```
node scripts/score-file.js ayesha.m4a --question "Tell me about a time you led a team" --format chat
```

This is scored out of 100.

Useful extras:

- `--question q-leadership` picks a ready-made question by its id. Without `--question` the first question in `data/questions.json` is used, so always pass the question they were really asked.
- `--company example-bank` or `--jd job.txt` adds a company or a job description.
- `--out ayesha-report.txt` also saves the report to a file.
- `--full` gives every quote and tip, even in chat style. It is long.

Check the line in the terminal that starts with `Providers:`. If it says `mock` or `DEMO`, a key is missing and the score is not real. Do not send it.

## 4. Send the result

Use `--format chat` for WhatsApp or iMessage. It fits in one message. Copy it from the terminal and paste it into the DM. Read it first and check the two fixes make sense for that answer. If the tip or quote looks odd, say so to the peer instead of hiding it.

Use the default style (no `--format`) if you are sending an email or a document.

Delete the voice note and the report file when you are done.

## 5. Ask for £5 only after they have seen the report

> **Founder decision needed:** the pilot asks for £5 here, the season pass is £15. Decide which counts as a 'paying user' for the 7 Dec kill rule before sending DMs.

Never ask before. Once they have read it, ask:

> Was that useful? If you would like me to score another answer, or a few more over the next weeks, it is £5. No pressure.

Record the answer, whatever it is. "No" is useful.

## 6. Ask the four questions

Ask each person these, in a chat or a call:

1. Did the report feel fair and useful, or did the score feel arbitrary?
2. Did you want to retry the same question?
3. Would you pay £15 for the application season? If not, what would change your mind?
4. Which question were you actually asked, and for which type of firm?

## 7. What to write down after each person

Keep one line per person (initials only, no answers; see section 8) and add the totals to `docs/demand-ledger.md` each week:

- **Replied**: did they answer your first message?
- **Tried it**: did they send an answer and get a report?
- **Paid**: did they pay the £5, or promise to pay?
- **Wants a second go**: did they ask to retry or send another question?

Also note the score you gave, anything that looked wrong (a quote that was not in their answer, an odd tip), and your running spend from both billing pages. Your own test runs do not count in the ledger. Only other people do.

## 8. Tracking people

The tracker is your own private notes. It lives outside the app. It sends nothing and contacts nobody; you still send every message yourself, and only after the person has agreed to take part (section 2).

**The file.** One CSV with one row per person and this header:

```
initials,first_contacted,replied,tried_it,second_go,paid,last_action,next_follow_up,notes
```

- `initials`: 1 to 4 letters, like `AB`. Never a name, email address or phone number. The command rejects those on purpose. You do not need personal details to count progress, and a file of contacts is a risk if it leaks.
- `first_contacted`: the date you sent your first message, as `2026-11-10`.
- `replied`: did they answer that message? `yes` or `no`.
- `tried_it`: did they send an answer and get a report back?
- `second_go`: did they ask to retry, or send another question? These are your repeat users.
- `paid`: did they pay the £5, or promise to?
- `last_action`: the date of the last thing either of you did.
- `next_follow_up`: the date you plan to nudge them next. Leave it blank if there is nothing planned.
- `notes`: a few words for yourself. No answers, scores or private details. Wrap the notes in double quotes if they contain a comma.

Yes or no columns accept `yes`, `no`, `y`, `n`, `true`, `false`, `1` and `0`. A blank means no.

**Where to keep it.** Either in a folder called `ledger/` inside the repo (it is git-ignored, along with any file ending `.ledger.csv`), or anywhere outside the repo. Check `git status` before you commit and make sure it does not show up. Do not share the file or paste it into a chat.

**Run it.**

```
node scripts/ledger.js ledger/pilot.csv
```

Add `--today 2026-11-20` to check another day, or `--json` for machine-readable output. It only reads the file. It prints the funnel (contacted, replied, tried it, second go, paid), the percentage moving between each step, your progress against the kill rule (about 20 paying users or about 100 repeat users by 7 Dec 2026), the days left and the weekly pace you need, and a list of who to follow up with, most overdue first. People appear on that list when their `next_follow_up` date has come, when they replied but have not tried it after 3 days, or when they tried it but have not had a second go after 3 days.

**Follow-up messages.** Keep them short, send each at most once, and drop it if they have said no. Change the wording so it sounds like you.

First nudge, after no reply:

> Hi, no worries if you are busy. I am still looking for people to try a free practice-feedback tool for interview answers. Want me to send you the details? Totally fine to say no.

After they have seen the report:

> Did the report make sense? Anything that felt off or unfair? I would like to hear it, good or bad.

Invitation to a second go:

> If you want to try another question, or retry the same one with the feedback in mind, send it over whenever suits. Say so if you would rather not. No pressure either way.
