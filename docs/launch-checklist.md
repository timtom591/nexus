# Launch checklist

Do these in order before charging anyone. Tick each box only when it is really done. Nothing here deploys anything for you.

## 1. Prove it works

- [ ] The steps in `docs/real-test-checklist.md` are done: three real recordings, quotes real, totals add up, no audio left on disk, and the 5-run score spread is 6 points or less.
- [ ] You can honestly say the report felt fair. If not, fix scoring before anything below.

## 2. Spend caps and keys

- [ ] OpenAI monthly spend cap set, auto top-up off.
- [ ] Anthropic monthly spend cap set, auto top-up off.
- [ ] Worked out worst-case daily cost: `GLOBAL_DAILY_LIMIT` x cost per answer, plus `PASS_DAILY_LIMIT` per pass. Make sure you can afford it.
- [ ] Production keys are separate from your test keys, and not in git.

## 3. Contact and legal pages

- [ ] `CONTACT_EMAIL` set to an address you actually read.
- [ ] `public/privacy.html` and `public/terms.html` show your contact email when the server runs (open both, not the placeholder text).
- [ ] Both pages reviewed against `docs/legal-notes.md`: your name or trading name added, host named, last-updated date added.
- [ ] ICO fee self-assessment done and result saved.
- [ ] OpenAI and Anthropic data terms checked, and the privacy notice matches them.
- [ ] A solicitor or university legal clinic has looked at the pages, ideally. If not, you accept the risk knowingly.
- [ ] Only then remove the "Draft: not legal advice" banner.

## 4. Payments

- [ ] Stripe account set up and verified.
- [ ] Payment Link created for one product, a season pass, at the price in `PRICE_LABEL` (default £15).
- [ ] Payment Link description states: what the pass is, the expiry date or length, the daily answer limit, and the refund wording: "full refund within 7 days if you are not happy, email <your contact address>".
- [ ] Payment Link confirmation message tells buyers how they will get their code (for example: "I will email your code within 24 hours").
- [ ] `PAYMENT_LINK_URL` set (must start with `https://`).
- [ ] Decided how you will deliver codes by hand (email from the address you gave) and where you record which code went to which payment.

## 5. Pass codes

- [ ] Generate a strong `PASS_SECRET` (for example `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Keep it somewhere safe. If you lose it or change it, every existing code stops working.
- [ ] Put it in `.env` locally and in the host's secret settings later. Never commit it.
- [ ] `PASS_SECRET` is at least 32 characters. A shorter one is treated as unset (passes off) and `make-pass.js` refuses to issue codes with it.
- [ ] Make a handful of codes: `node scripts/make-pass.js 60 5` (60 days, 5 codes). Each line is the code, a tab, then its pass id.
- [ ] Keep a private note of which pass id went with which payment (for example the Stripe payment id). Keep it outside git: `ledger/` is gitignored, so a file there is fine. Do not record emails in it.
- [ ] Know how to revoke a code (refund or leaked code): add its pass id to `REVOKED_PASS_IDS` on the host (comma or space separated) and redeploy or restart. That code is then refused with "This pass has been cancelled"; every other code keeps working. Do not rotate `PASS_SECRET` for this, which kills every customer's code.
- [ ] Check one at `POST /api/pass/check` and in the app: valid, shows an expiry, and scores an answer.
- [ ] Check a made-up code and an expired code are refused with a clear message, and do not fall back to the free tier.
- [ ] Check the pass daily limit stops at `PASS_DAILY_LIMIT`.
- [ ] Never paste codes or the secret into public places or logs.

## 6. Hosting

- [ ] Choose a host that runs Node 20 or newer, serves HTTPS, and lets you set env vars as secrets. Do not choose one that keeps request bodies in logs.
- [ ] Note where the host's servers are and add it to the privacy notice.
- [ ] Remember the limits and pass counts are in memory: a restart resets them. Fine for a small test, but know it.
- [ ] Deploy only when everything above is ticked. This list does not do it for you.

## 7. Environment variables

Set these on the host. Keep secrets out of git.

| Variable | Notes |
|---|---|
| `PORT` | Usually set by the host |
| `OPENAI_API_KEY` | Secret. Whisper transcription |
| `ANTHROPIC_API_KEY` | Secret. Scoring |
| `ANTHROPIC_MODEL` | Default `claude-sonnet-5-5` |
| `PASS_SECRET` | Secret. Without it, passes are disabled |
| `PAYMENT_LINK_URL` | Your Stripe Payment Link, `https://` only |
| `PRICE_LABEL` | Default `£15`. Match Stripe |
| `CONTACT_EMAIL` | Shown on privacy and terms pages |
| `FREE_DAILY_LIMIT` | Free scorings per IP per UTC day (defaults to 1 with real keys) |
| `PASS_DAILY_LIMIT` | Default 40 scored answers per pass per UTC day |
| `GLOBAL_DAILY_LIMIT` | Default 200 across free users per UTC day |
| `MAX_AUDIO_BYTES`, `MIN_AUDIO_SEC`, `MAX_AUDIO_SEC` | Audio limits |

After deploying, open `/api/config` and check that `contactEmail`, `passes.enabled` and the mode (not `mock`) look right, and that `/api/health` returns `{ "ok": true }`.

## 8. First 10 testers

- [ ] Pick 10 people who are real applicants this season: students you know, course mates, society members. Not family cheering you on.
- [ ] Send each a short message: what it is, that it is practice feedback, and that you want honest feedback on whether the report is fair and whether they would pay.
- [ ] Give them free codes at first, or let them use the free tier. Ask for money only after they have used it.
- [ ] Ask the questions in `docs/demand-ledger.md` ("Questions the first real testers must answer").
- [ ] Include testers with different accents and speaking styles, and see `docs/legal-notes.md` on fairness.

## 9. Record results in the demand ledger

Update `docs/demand-ledger.md` every week, in the row for that week:

- DMs sent, replies, tried it, paid or pre-committed, repeat users.
- Spend so far: check both billing pages and Stripe fees.
- Notes: what people said, what broke, refund requests.

Your own test runs do not count as "Tried it" or "Replies". Only other people count.

## 10. The 7 Dec kill rule

Decision date: 7 December 2026. Kill the project, or change it fundamentally, if by then there are not about 20 paying users or about 100 repeat users. Decide this from the demand ledger numbers, not from how much code is finished or how nice it feels. Write the decision and the numbers behind it at the bottom of `docs/demand-ledger.md`.
