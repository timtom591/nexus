# Handoff

Read this first if you are picking the project up in a new session.

## Where things stand

- Versions v1.0 to v1.6 are built. Each is one commit on `develop` with a tag `vX.Y`. Nothing has been pushed to `main`.
- Everything is verified in demo mode only (no API keys). `node --test` runs the whole suite. The browser flow was run once in a real browser in demo mode (see the v1.6 changelog). Real Whisper, real Anthropic scoring, a real microphone and the Docker build have never been run.
- The only thing that matters for the business is the 7 Dec 2026 kill rule: about 20 paying users or about 100 repeat users. Track it in `docs/demand-ledger.md`.

## Rules

1. One commit on `develop` and one tag per version, with no per-version branches. Never push to `main`. Push every version as soon as it is done: `develop` and the tag (plain push, never forced).
2. Plan only up to v1.3. v2.0 waits for the 7 Dec result.
3. Ask the user before anything that spends money, deploys publicly, or contacts other people.
4. Subagents write code on files they own; the manager verifies by running things, not by trusting the agents' own tests.
5. Every changelog entry says what was verified, what is still stubbed, and what the user must do.

## What only the user can do

- Create an OpenAI key and an Anthropic key with hard spend caps.
- Send the first DMs to peers and record results in the ledger.
- Choose hosting, connect the repo, and paste keys into the host's secret settings.
- Set `CONTACT_EMAIL`, `PASS_SECRET`, `PAYMENT_LINK_URL`, and have the legal pages reviewed.

## Next

- v1.0 to v1.3 are done. v1.3 added deploy configuration; nothing is deployed.
- There is nothing else worth building until real evidence arrives. More features now would be the scope creep the council warned about.
- When the first real recordings exist, fix whatever they show (fluency is the likeliest, because Whisper may drop fillers) as v1.4.
- When the 7 Dec result is in: if the kill rule is met, plan v2.0 from what paying users asked for. If not, stop building.
