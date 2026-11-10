#!/usr/bin/env node
'use strict';

// Issue season-pass codes.
//
// Usage:  node scripts/make-pass.js [days=60] [count=1]
//
// Prints `count` new codes, one per line, each valid through the end of the day `days` days from
// today (UTC). PASS_SECRET is read from the environment or from .env. The secret is never printed.
// Exit codes: 0 ok, 2 bad arguments or no PASS_SECRET.

const crypto = require('node:crypto');
const path = require('node:path');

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
    codes.push(createPass({ id: crypto.randomBytes(6).toString('base64url'), exp }, secret));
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
  const { exp, codes } = generate({ days, count, secret });
  err(`Valid through ${exp} (UTC)`);
  for (const c of codes) log(c);
  return 0;
}

module.exports = { main, generate, expiryDate, parsePositiveInt };

if (require.main === module) process.exitCode = main();
