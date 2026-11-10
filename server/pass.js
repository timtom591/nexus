'use strict';

// Signed season-pass codes. No billing here: payment happens elsewhere (a payment link) and the
// operator issues codes with scripts/make-pass.js. A code looks like
//   NX1-<payload>.<sig>
// payload = base64url(JSON {"id": string, "exp": "YYYY-MM-DD"})
// sig     = first 22 characters of base64url(HMAC-SHA256(payload string, secret))
// Pass codes and the secret are never logged or echoed by this module.

const crypto = require('node:crypto');

const PREFIX = 'NX1-';
const SIG_CHARS = 22;
const MAX_CODE_CHARS = 512;
const CODE_RE = /^NX1-([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{22})$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isDateOnly(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function sign(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url').slice(0, SIG_CHARS);
}

// A short secret lets one leaked code be used to brute-force the secret offline and forge codes,
// so anything under MIN_SECRET_CHARS is treated as unset and passes are off.
const MIN_SECRET_CHARS = 32;

function hasSecret(secret) {
  return typeof secret === 'string' && secret.length >= MIN_SECRET_CHARS;
}

// Pass ids switched off by the operator (refunds, leaked codes). REVOKED_PASS_IDS is a comma or
// whitespace separated list, read on every call so a restart with a new list takes effect.
function revokedIds() {
  return new Set(String(process.env.REVOKED_PASS_IDS || '').split(/[\s,]+/).filter(Boolean));
}

function createPass({ id, exp } = {}, secret) {
  if (typeof id !== 'string' || id.length === 0) throw new TypeError('createPass: id must be a non-empty string');
  if (!isDateOnly(exp)) throw new TypeError('createPass: exp must be a date like 2026-12-31');
  if (!hasSecret(secret)) throw new TypeError(`createPass: a secret of at least ${MIN_SECRET_CHARS} characters is required`);
  const payload = Buffer.from(JSON.stringify({ id, exp }), 'utf8').toString('base64url');
  return `${PREFIX}${payload}.${sign(payload, secret)}`;
}

function utcDate(now) {
  let ms = now === undefined || now === null ? Date.now() : now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(ms)) ms = Date.now();
  return new Date(ms).toISOString().slice(0, 10);
}

// A pass is valid through the end of its exp day (UTC). `now` may be a Date, a number or a date string.
function verifyPass(code, secret, now) {
  if (!hasSecret(secret)) return { valid: false, reason: 'disabled' };
  if (typeof code !== 'string' || code.length > MAX_CODE_CHARS) return { valid: false, reason: 'malformed' };
  const m = CODE_RE.exec(code.trim());
  if (!m) return { valid: false, reason: 'malformed' };
  const [, payload, givenSig] = m;

  const expected = Buffer.from(sign(payload, secret), 'utf8');
  const given = Buffer.from(givenSig, 'utf8');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return { valid: false, reason: 'bad-signature' };
  }

  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'malformed' };
  }
  if (!data || typeof data !== 'object' || typeof data.id !== 'string' || data.id.length === 0 || !isDateOnly(data.exp)) {
    return { valid: false, reason: 'malformed' };
  }
  if (revokedIds().has(data.id)) return { valid: false, reason: 'revoked', id: data.id, exp: data.exp };
  if (utcDate(now) > data.exp) return { valid: false, reason: 'expired', id: data.id, exp: data.exp };
  return { valid: true, id: data.id, exp: data.exp };
}

module.exports = { createPass, verifyPass, hasSecret, MIN_SECRET_CHARS };
