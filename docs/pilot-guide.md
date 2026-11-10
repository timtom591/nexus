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

Keep one line per person (first name or initials only, no answers) and add the totals to `docs/demand-ledger.md` each week:

- **Replied**: did they answer your first message?
- **Tried it**: did they send an answer and get a report?
- **Paid**: did they pay the £5, or promise to pay?
- **Wants a second go**: did they ask to retry or send another question?

Also note the score you gave, anything that looked wrong (a quote that was not in their answer, an odd tip), and your running spend from both billing pages. Your own test runs do not count in the ledger. Only other people do.
