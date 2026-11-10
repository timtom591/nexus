#!/usr/bin/env node
'use strict';

// Issue season-pass codes.
//
// Usage:  node scripts/make-pass.js [days=60] [count=1]
//
// Prints `count` new codes, one per line as `<code><TAB><pass id>`, each valid through the end of the day `days` days from
// today (UTC). PASS_SECRET is read from the environment or from .env and must be at least 32
// characters. The secret is never printed. Keep a private note (outside git, e.g. ledger/, which
// is gitignored) of which pass id went with which payment, so you can revoke it later by adding
// the id to REVOKED_PASS_IDS. Do not record emails there.
// Exit codes: 0 ok, 2 bad arguments, no PASS_SECRET or one that is too short.

const crypto = require('node:crypto');
const path = require('node:path');

const { hasSecret } = require(path.join('..', 'server', 'pass'));

const MAX_DAYS = 3650;
const MAX_COUNT = 1000;

function parsePositiveInt(arg, fallback, max) {
  if (arg === undefined) return fallback;
  const cleaned = String(arg).replace(/^(days|count)=/i, '');
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return n >= 1 && n <= max ? n : null;
}

function expiryDate(days, nowMs = Date.now()) {
  return new Date(nowMs + days * 86400000).toISOString().slice(0, 10);
}

function generate({ days, count, secret, nowMs }) {
  const { createPass } = require(path.join('..', 'server', 'pass'));
  const exp = expiryDate(days, nowMs);
  const codes = [];
  for (let i = 0; i < count; i++) {
    const id = crypto.randomBytes(6).toString('base64url');
    codes.push({ id, code: createPass({ id, exp }, secret) });
  }
  return { exp, codes };
}

function main(argv = process.argv.slice(2), { log = console.log, err = console.error } = {}) {
  require(path.join('..', 'server', 'index')).loadEnv();
  const days = parsePositiveInt(argv[0], 60, MAX_DAYS);
  const count = parsePositiveInt(argv[1], 1, MAX_COUNT);
  if (days === null || count === null) {
    err(`Usage: node scripts/make-pass.js [days=60] [count=1]  (days 1-${MAX_DAYS}, count 1-${MAX_COUNT})`);
    return 2;
  }
  const secret = process.env.PASS_SECRET;
  if (!secret) {
    err('PASS_SECRET is not set. Put a long random value in .env or the environment, then run this again.');
    return 2;
  }
  if (!hasSecret(secret)) {
    err('PASS_SECRET is shorter than 32 characters, so the server treats passes as off and no codes were made. Generate a longer one (docs/deploy.md section 4).');
    return 2;
  }
  const { exp, codes } = generate({ days, count, secret });
  err(`Valid through ${exp} (UTC)`);
  err('Each line: <code> <TAB> <pass id>. Note the id against the payment privately (not in git) so you can revoke it.');
  // Printing the codes is this script's job (docs/legal-notes.md).
  for (const { code: c, id } of codes) log(`${c}\t${id}`);
  return 0;
}

module.exports = { main, generate, expiryDate, parsePositiveInt };

if (require.main === module) process.exitCode = main();
