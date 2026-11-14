# Your next 7 days (from Wed 11 Nov 2026)

The code isn't what's holding things up now; these steps are. Everything here is yours to do: Claude can't spend money, deploy or message people for you. Do the steps in order. Each step says roughly how long it takes and what it costs.

The 7 Dec kill rule needs about 20 paying users or about 100 repeat users. Counting backwards, the site and the payment link need to be live by about **Mon 17 Nov**, or 20 payments in the time left is unlikely.

## Day 1 (Wed 11 Nov): decide the price, then do the real test (about 1.5 hours, under £1)

1. **Decide what counts as a paying user** (5 minutes). The pilot guide asks peers for £5 after their report. The season pass is £15. Pick one rule and write it at the top of `docs/demand-ledger.md`. For example: "a £5 pilot payment counts" or "only £15 passes count". Do this before sending any DMs, because the DM text depends on it.
2. **Create the API keys with hard spend caps** (15 minutes). Set the caps first, then create the keys, as described in `docs/real-test-checklist.md` section 1.
3. **Run the real test with your own voice** (45 minutes). Follow `docs/real-test-checklist.md` from start to finish. Section 2a is the short way: record three voice notes and run one command, which checks the quotes, the totals and the 5-run spread and prints GO or NO-GO:

   ```
   node scripts/first-run.js strong.m4a weak.m4a ums.m4a --reports my-reports
   ```

   It shows the number of paid calls first and only goes ahead when you add `--yes`. If it says NO-GO, stop and bring the output back to a Claude session before showing anyone. If it says GO, you still have to read the three reports yourself: the script cannot tell whether the feedback is fair.
4. **Check the first report would not embarrass you.** If it would, fix that before Day 2.

## Day 2 (Thu 12 Nov): send the 30 DMs (about 1 hour, free)

1. Copy the DM in `docs/pilot-guide.md` and change the price to the one you picked on Day 1.
2. Send it to 30 people applying for spring weeks. Mark each one in your tracker file, initials only:

   ```
   node scripts/ledger.js ledger/pilot.csv
   ```

## Days 3 to 5 (Fri 13 to Sun 15 Nov): score what comes back (about 15 minutes per person)

1. Score each voice note with `node scripts/score-file.js <file> --format chat` (`docs/pilot-guide.md` section 3). Read the report yourself before you send it.
2. Delete the voice note and the report file once you've sent the report, as the consent script promises.
3. Ask for the payment, ask the four questions, and update the tracker. Chase people with the follow-up templates in `docs/pilot-guide.md` section 8.

## Days 5 to 6 (Sun 15 to Mon 17 Nov): put it online (about 2 hours; check the host's pricing page for the monthly cost)

1. Choose a hosting plan that stays awake. On Render's free plan the service sleeps when idle, and every sleep resets the daily limits and the repeat-user count. That's fine for your own test, but not once the link is shared.
2. Decide the free limit (`FREE_DAILY_LIMIT`, default 1 a day). At 1, free visitors can never count as repeat users, so only payments can meet the kill rule (`docs/demand-ledger.md`). Don't copy the `FREE_DAILY_LIMIT=10` line from your local test to the host.
3. Fill in your contact email, your PASS_SECRET (32+ characters), a STATS_TOKEN and the Stripe payment link, following `docs/launch-checklist.md` sections 3 to 7.
4. Check your settings before deploying, without printing any values:

   ```
   node scripts/smoke.js --env .env
   ```

5. Deploy with `docs/deploy.md`. Afterwards, check the live site:

   ```
   node scripts/smoke.js https://your-site.onrender.com
   ```

6. Ask a Claude session before deploying if anything says NO-GO.

## Sun 16 Nov: Gate 1

Fill in this week's row of `docs/demand-ledger.md`. The original plan's bar: at least 8 of 30 pay, or at least 10 ask for a second go. If fewer than 3 pay, stop or change direction before building anything else.
