# Legal notes for the founder

This is a checklist of things to check, not legal advice. I am not a lawyer and neither is the tool that drafted the pages. Rules change and details matter, so verify each point with the official source or a person who is qualified.

## What the two pages assume

`public/privacy.html` and `public/terms.html` are drafts. They assume exactly this, so change the pages if any of it stops being true:

- You are one individual in the UK, not a company.
- Audio is recorded in the browser, held in memory for one request, sent to OpenAI (Whisper) for transcription, then the transcript, question, example company values and any pasted job description go to Anthropic for scoring. Nothing is stored by the app.
- Only the transcript text and scores come back to the browser. No accounts, no database, no analytics, no ad tools.
- IP addresses are held in memory for daily limits only.
- Payment is a Stripe Payment Link outside the app. The app only checks signed pass codes.
- Refunds are possible within 7 days. The pass has an expiry date and a per-day answer limit.
- The lawful basis is consent for audio, legitimate interests for rate limiting, and contract for passes.

If you add anything that stores data (logging transcripts, analytics, a saved history, an email list), update the privacy notice first.

## What only you can fill in

- Your name or trading name. The pages currently say "an individual". Many lawyers would say a trader's name should be given. Decide and add it.
- A contact email: set `CONTACT_EMAIL` in the environment. Until then both pages show "contact details to be added before launch". Do not launch like that.
- A postal address, if required. Check whether your situation needs one. Online sellers to consumers generally have to give a geographical address, and a trading name and address may be needed on the checkout. Check the current rules. Do not publish your home address without thinking about it. A mail forwarding or business address is an option.
- The name of your hosting provider, once chosen, and whether it is outside the UK. Add this to the privacy notice.
- A last-updated date on both pages.
- Remove the "Draft: not legal advice" banner only after review.

## Checking the no-retention claim

The privacy page says the app keeps no audio, transcripts or scores. `test/privacy.test.js` makes that checkable in three ways:

- A static scan of every `.js` file under `server/`. It fails if it finds code that writes or appends to files, opens files for writing, makes directories or renames files, imports a database or cloud-storage client, writes straight to stdout or stderr, calls an unexpected web address, or passes things like the request body, transcript, audio, headers or a pass code to `console.*`. The scanner is tested against planted violations, so you know it can fail.
- The same static scan of every `.js` file under `scripts/`, whatever is there when the tests run, so a new script is covered with no change to the test. Scripts are run by you from a terminal, so printing the report you asked for to stdout or stderr is allowed, but the arguments of every print (`console.*`, `process.stdout.write`, `process.stderr.write`, and print functions like `log = console.log`) get the same check for transcripts, quotes, ledger rows and notes, keys and pass codes. It also fails if any script prints an environment value such as an API key, secret or token (checking whether one is set, like `process.env.X ? 'set' : 'missing'`, is fine). Writes to disk, databases and unknown web addresses fail exactly as in `server/`, except for this short allow-list. Each entry is one exact call in one named file; it stops applying if the call is moved, copied or changed, and the test fails if an entry no longer matches:
  - `scripts/score-file.js`: `fs.writeFileSync(path.resolve(opts.out), text, 'utf8')`. The `--out` option: you explicitly asked for the report file. It is the same report printed to stdout.
  - `scripts/score-file.js`: `stdout(text...)`. Prints the report you asked for.
  - `scripts/score-file.js`: the `stderr(...)` "Providers: ..." note. It names the provider modes; `isText` is only a yes/no that picks a fixed phrase.
  - `scripts/consistency.js`: `log(advice.text)`. Fixed advice built from score spreads, not answer text.
  - `scripts/first-run.js`: `fs.writeFileSync(...first-run-<n>-<role>.md...)`. The `--reports` option: you explicitly asked for the reports of your own test recordings, so you can read them before anyone else sees the product. The script tells you to delete them afterwards. Without `--reports` it writes nothing.

  `scripts/make-pass.js` prints the pass codes it creates; that is what it is for, and it needs no entry because it prints them by a plain variable. `scripts/ledger.js` reads your private CSV and prints counts and follow-ups by initials, never the notes. Treat their output, and any `--out` file, as private.
- A runtime check. It starts the server, sends a request containing a unique marker string (including a failing request), and asserts the marker never appears on stdout or stderr.

What this proves: this app's own code in `server/` and `scripts/`, as it stands in the repo, does not write those things to disk or to its own logs.

What it does not prove: anything about your host (server and proxy logs, backups, platform logging), OpenAI or Anthropic. It also cannot catch every trick (code built at run time, a value copied into an innocently named variable before printing, a new dependency, or a change in an unscanned folder such as `public/`). It is a guard against accidents, not an audit, and the privacy page says so. Do not describe it as an audit anywhere.

Before launch, read OpenAI's and Anthropic's current API data-retention and data-usage terms (and check for a DPA), then make the retention sentences in `public/privacy.html` match what they say. Terms change, so re-check from time to time. Also check what your host logs and for how long, and name it on the privacy page.

## ICO data protection fee

Most organisations that process personal data have to pay a data protection fee to the ICO unless an exemption applies. There are exemptions, but they are narrower than people expect. For example, processing only for purely personal or household reasons is exempt, while running a business that handles customers' voice recordings is probably not. Whether you need to pay, and which tier, depends on your situation. As a solo operator the fee is likely to be the lowest tier, but do not rely on that.

How to check: use the ICO's "Do I need to pay a data protection fee?" self-assessment on ico.org.uk. It takes a few minutes and gives you a clear answer. Keep a screenshot of the result. If you do need to pay, register before you start charging.

Separately, you must still follow UK GDPR (a privacy notice, a lawful basis, security) whether or not you pay the fee.

## Trading allowance and registering as a sole trader

The trading allowance is £1,000 of gross income per tax year from trading. Income below this can be tax-free and you do not have to report it, but there are conditions and some cases where it does not apply. If your total trading income goes above £1,000 in a tax year, you generally need to register for Self Assessment as a sole trader and report it. Note it is income (before costs), not profit.

The allowance is one allowance across all your side income, not per project. Check HMRC's guidance on trading income and the trading allowance, and how it works alongside student finance, a part-time job, and other income. When in doubt, register: it is free.

Stripe fees, API costs and hosting costs are expenses, but you cannot count them against the allowance as well as claiming them. You choose one method.

## Processor terms with OpenAI and Anthropic

Both companies receive personal data (a voice recording is personal data, and a transcript of it can be too). Under UK GDPR you need a suitable contract with each processor, normally a data processing addendum (DPA).

Check:
- Whether each company's API terms include a DPA that applies automatically or that you need to accept or request.
- How long they keep API inputs and outputs by default, and whether any setting reduces that.
- Whether API data is used to train their models. The terms of the API tier you use should say. Confirm this rather than assuming.
- Where data is processed, and what transfer mechanism covers moving it out of the UK.
- Whether their usage policies restrict anything about your use case.

Update the retention and transfer sentences in the privacy notice to match what they actually say.

## Employers' terms about sharing interview questions

Some employers tell candidates not to share interview questions or assessment content, and some assessment platforms say so in their terms or in the invitation. The app ships generic, non-confidential practice questions and made-up companies, which avoids the problem. Risks to check:

- Do not add real firm questions that came from a candidate's real assessment, unless you know it is allowed.
- Do not use real firm names or claim a firm's real values, or imply any link with the employer or a platform such as HireVue. The pages say there is no endorsement. Keep it that way.
- Users can paste a job description. That is usually public, but the terms tell users not to paste confidential material.
- Trademarks: only name a firm or platform when it is plainly needed and not in a way that suggests a connection.

## Fairness: accents, neurodiversity and disability

- Speech-to-text can make more errors with some accents, speech patterns, stammers and non-native English. That could change the transcript and so the score. The fluency score is based only on timing and a fixed list of filler words, and never judges accent or pronunciation. That is a design choice worth keeping and saying, but it is not a guarantee, because transcription errors still feed in.
- Pause and pace rules (long pauses, words per minute) can penalise people who need thinking time, people with some neurodivergent conditions, or people with a speech difference. Consider whether to let users switch fluency off or show it separately.
- Check results with a few testers who have different accents and speaking styles, and record what you find.
- The terms and the interface already say the score is practice only. Keep that wording. Never sell it as a measure of ability.
- Under the Equality Act 2010 this is mainly an issue for employers who use screening tools, but the way you describe the product still matters.

## Other things to keep in mind

- Consumer law: for online sales, buyers normally have a 14-day cancellation right for digital content unless they agree to start immediately and acknowledge losing it. Your 7-day refund wording is an offer, not a replacement for those rights. Check what the Payment Link needs to say and whether the checkout needs a consent box. The terms say statutory rights are not affected.
- Children: the tool is aimed at university students and adults. If under-18s might use it, think about consent and age wording.
- Security: keep keys out of git, keep `.env` private, and make sure the host uses HTTPS.
- Breaches: if something goes wrong that exposes personal data, check the ICO's guidance on reporting. The window is short (72 hours when reportable).

## Before charging real money

Ask a solicitor, or a university legal clinic or student enterprise service, to read the two pages and this list before you charge anyone. Many universities offer free advice for student businesses, and some law schools run clinics. It is cheap compared to getting it wrong. Take this file, both pages and the architecture summary with you.
