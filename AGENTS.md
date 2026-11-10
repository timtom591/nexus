# Nexus

A web app where a candidate practises a one-way video interview (HireVue style) answer and gets a quoted, sub-scored feedback report.

## Versioning

Iterations are named `v<major>.<minor>`. Bump the minor number for small changes and the major number for big ones, such as new features. Each version is one commit on `develop` (the single main line) with a git tag `vX.Y`. There are no per-version branches. Never push directly to `main`. After every version, immediately push `develop` and its tag (a plain push, never forced), so the default branch always shows the latest work. Keep working through the planned versions without waiting for the user, but stop and ask before anything that spends money, deploys publicly, or contacts other people.

## Agent skills

### Issue tracker

Issues are tracked as GitHub issues in timtom591/nexus, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
