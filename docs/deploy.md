# Deploying Nexus (step by step)

This guide is for someone who has never put a website online. Nothing in this repo deploys itself. You do each step, and you stay in control of the money.

Do `docs/launch-checklist.md` first. This guide covers the hosting part.

## 1. What hosting does

Right now the app runs on your laptop, so only you can use it. A host is a computer that stays on, runs the app for you, and gives it a public web address. Render is used as the example below. Any host that can run a Docker container works the same way.

## 2. Why HTTPS matters for the microphone

Browsers only let a page use the microphone on a secure address (one starting with `https://`), or on `localhost`. If the site is served over plain `http://`, the record button will not work. Render gives you HTTPS automatically on its `onrender.com` address. If you use another host, check that it does too.

## 3. Before you deploy: set spend caps

Do this first, before any key goes anywhere.

1. OpenAI dashboard: create a key just for production. Set a monthly spend limit, and turn auto top-up off.
2. Anthropic console: same thing. A separate production key, a monthly spend limit, auto top-up off.
3. Work out your worst case: `GLOBAL_DAILY_LIMIT` free attempts a day, plus 3 × `PASS_DAILY_LIMIT` attempts for every pass holder, times the cost per answer. An attempt is any request that reaches a provider, including ones that then fail (too short, too long, provider error), so count each as a full answer. Make sure you could pay that.

If a key ever leaks, delete it in the dashboard and make a new one. The cap limits the damage.

## 4. Generate your PASS_SECRET

Run this once on your computer:

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Copy the output somewhere safe (a password manager). It signs every pass code. If you lose it or change it, every code you already sold stops working.

## 5. Connect the repo to Render

1. Make sure the version you want is pushed to the `develop` branch on GitHub. Use a tag such as `v1.6` if you want to pin an exact version.
2. Create a Render account and choose New, then Blueprint (or New, then Web Service, runtime Docker).
3. Connect your GitHub account and pick the repo. Choose the `develop` branch.
4. Render reads `render.yaml` and the `Dockerfile`. It will create one web service called `nexus`.
5. Open the service's Environment tab and fill in the variables in the next section. Variables marked `sync: false` in `render.yaml` are left blank on purpose so no secret is stored in git.
6. Save and let it build. The first build takes a few minutes.

Other Docker hosts: point them at the `Dockerfile`, set the same env vars, set the health check path to `/api/health`, and expose port 3000 (or set `PORT`).

## 6. Environment variables

| Variable | What it does |
|---|---|
| `OPENAI_API_KEY` | Secret. Turns speech into text (Whisper). Blank means demo mode. |
| `ANTHROPIC_API_KEY` | Secret. Scores the answer. Blank means demo mode. |
| `PASS_SECRET` | Secret. Signs pass codes. Blank means passes are switched off. |
| `PAYMENT_LINK_URL` | Your Stripe Payment Link. Must start with `https://`. Powers the "Get a pass" button. |
| `CONTACT_EMAIL` | Shown on the privacy and terms pages. Use an address you read. |
| `FREE_DAILY_LIMIT` | Free scored answers per visitor per day. Defaults to 1 when real keys are set. |
| `GLOBAL_DAILY_LIMIT` | Total free **attempts** across everyone per day: every free request that reaches a provider counts, including failed ones (too short, provider error), and is never given back. Defaults to 200. Your main cost brake. Pass holders are not counted here. |
| `FREE_DAILY_ATTEMPTS` | Free attempts per visitor per day, counted the same way. A failed attempt gives the free answer back but still uses an attempt, so failing uploads cannot be looped. Defaults to 3 × `FREE_DAILY_LIMIT` (at least 3). Pass holders get 3 × `PASS_DAILY_LIMIT`. |
| `MAX_IN_FLIGHT` | How many answers the server scores at once, across everyone. Defaults to 4. Over it, visitors get "busy right now, try again in a minute". Each visitor or pass can only have one answer being scored at a time. |
| `TRUST_PROXY` | Already `1` in `render.yaml` and the Dockerfile. Makes the free limit use the real visitor address, not the host's. The server takes the address the host's proxy added at the right-hand end of `X-Forwarded-For`, so a visitor cannot pick their own. `TRUST_PROXY_HOPS` (default `1`) is how many proxies add to that header: set it to `2` if a CDN such as Cloudflare sits in front of the host. |

Optional: `STATS_TOKEN` (turns on the owner-only `/api/stats` counter; see `docs/demand-ledger.md`), `PRICE_LABEL`, `PASS_DAILY_LIMIT`, `ANTHROPIC_MODEL`, `MAX_AUDIO_BYTES`, `MIN_AUDIO_SEC`, `MAX_AUDIO_SEC`. See `.env.example`.

## 7. Make pass codes against the production secret

On your computer, in the repo folder, run the script with the same secret that is on the host. Use your shell's way of setting it for one command, for example in PowerShell:

```
$env:PASS_SECRET = "paste-your-production-secret"; node scripts/make-pass.js 60 5
```

That prints 5 codes valid for 60 days. Close the terminal afterwards so the secret is not left in the session. A code made with a different secret will be refused by the live site.

`PASS_SECRET` must be at least 32 characters; with a shorter one the site treats passes as off and the script refuses to make codes.

Each line is a code, a tab, then its pass id. Keep a private note of which pass id went with which payment (for example the Stripe payment id), outside git: `ledger/` is gitignored, so a file there is fine. Do not record emails in it.

**Revoking a code** (a refund, or a code that leaked): add its pass id to `REVOKED_PASS_IDS` in the host's environment settings (several ids separated by commas or spaces), then redeploy or restart. That code is then refused with "This pass has been cancelled"; every other code keeps working. Do not rotate `PASS_SECRET` to cancel one code: that stops every customer's code.

## 8. Test it

Before deploying, run `node scripts/smoke.js --env .env` to check your settings (it prints only names and PASS/FAIL/WARN, never values). After deploying, run `node scripts/smoke.js https://your-site` for a go/no-go check of the live site. It only makes GET requests and never scores an answer, so it costs nothing. Then do the manual steps below.

1. Open `https://your-service.onrender.com/api/health`. You should see `{"ok":true}`.
2. Open `/api/config`. Check that `contactEmail` is yours, `passes.enabled` is `true`, and the mode is not `mock`.
3. Open the home page and click "See a sample report". It should show a finished report without using any API credit.
4. Record one real answer on your phone and one on your computer. Check the microphone works.
5. Enter one pass code in the app. It should show an expiry date. Try a made-up code and check it is refused.
6. **Check the free limit can't be dodged.** The server uses the visitor address the host's proxy adds to the right-hand end of the `X-Forwarded-For` header, and ignores anything the visitor put there themselves. Check this on the live site. After your one free answer, record a second one: it should be refused. Then ask a Claude session to help you send two test scoring requests, each with a different made-up `X-Forwarded-For` value (for example `198.51.100.1` and then `198.51.100.2`). Both must be counted against your same limit: once your free answer is used, the second one must be refused too. If a request with a made-up value is accepted, anyone can get unlimited free answers until the global daily cap, so set `FREE_DAILY_LIMIT=0` (pass holders only) and get it fixed before sharing the link. If instead every visitor is refused after the first answer of the day across everyone, `TRUST_PROXY_HOPS` is probably too high or too low for the host; it should be `1` on Render alone and `2` with a CDN such as Cloudflare in front.

## 9. Rolling back

- On Render, open the service, go to Events or Deploys, pick the last good deploy, and choose Rollback (or redeploy that commit).
- If you leave auto deploy off (as `render.yaml` does), nothing changes until you press deploy yourself.
- In an emergency, use Suspend on the service. Nothing runs and nothing is charged for API use.
- If a key leaked: delete it in the OpenAI or Anthropic dashboard first, then update the env var on the host.

## 10. What it will cost

- Hosting: depends on the plan. Check the host's pricing page for the current price. Do not rely on a figure from this guide.
- API use: roughly 2 to 4 pence per scored answer (transcription plus scoring). This is an estimate, so check your two billing pages after your first real tests.
- Other: Stripe takes fees on each payment. Check Stripe's pricing page.
- The caps from section 3 decide the most you can lose in a month.

## 11. Things to know

- The free hosting tier may go to sleep when nobody visits. The first visit after a sleep can take around a minute to load. Use a paid plan once real users depend on it.
- The app keeps its daily counts (free limit, global cap, pass usage) in memory. Any restart, redeploy or wake-up from sleep resets them to zero. That is fine for a small test, but it means the limits are a soft brake, not a hard one. Your provider spend caps are the hard one.
- Audio is held in memory for one request and not saved. Do not turn on logging features at the host that record request bodies.

## 12. Warning: keep keys out of git and chat

- Never put an API key, `PASS_SECRET` or a pass code in a file that goes to GitHub, in `render.yaml`, in an issue, or in a message to anyone, including an AI assistant.
- Keys go only into the host's Environment settings (and your local `.env`, which is not committed).
- If you paste a key anywhere by accident, treat it as leaked: delete it and make a new one.
