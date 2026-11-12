'use strict';

// Per-IP, per-pass and global usage counters per UTC day, kept in memory only.
//
// Two kinds of counter:
//   - RESULT allowance: the user-facing limit (FREE_DAILY_LIMIT per IP, PASS_DAILY_LIMIT per pass).
//     It is reserved before any paid provider call and given back (release) if the request then
//     fails for any reason (too short, too long, provider error), so an honest user does not lose
//     a try to a failure.
//   - ATTEMPT caps: every request that reaches a provider counts, and is never given back. They
//     bound what failing requests can cost: per IP max(3, 3 x free limit) a day (FREE_DAILY_ATTEMPTS
//     overrides), per pass 3 x PASS_DAILY_LIMIT, and GLOBAL_DAILY_LIMIT for all free requests
//     together. Passes do not use the global cap.
//
// reserve(ip) / reservePass(id) check and count in one synchronous step (no await in between), so
// parallel requests cannot all pass a check before any of them counts. They return
// { allowed, remaining, reason?, release } where reason is 'limit' | 'attempts' | 'global'.
// precheck(ip) / precheckPass(id) run the same checks without counting, for early rejection before
// the request body is read. peek / peekPass / peekGlobal / peekAttempts report single counters.
// checkAndCount / countPass count without a refund (kept for older callers).

const DEMO_FREE_LIMIT = 5; // no API keys: demo mode
const KEYED_FREE_LIMIT = 1; // at least one real API key is set
const DEFAULT_GLOBAL_LIMIT = 200;
const DEFAULT_PASS_LIMIT = 40;
const ATTEMPTS_PER_RESULT = 3;
const MIN_FREE_ATTEMPTS = 3;

function hasRealKeys() {
  return ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'].some((k) => String(process.env[k] || '').trim() !== '');
}

// FREE_DAILY_LIMIT wins when set; otherwise 1 with real keys and 5 in demo mode.
function defaultFreeLimit() {
  return hasRealKeys() ? KEYED_FREE_LIMIT : DEMO_FREE_LIMIT;
}

function readInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function createLimiter(options = {}) {
  const now = options.now || Date.now;
  const getLimit =
    options.limit !== undefined ? () => options.limit : () => readInt(process.env.FREE_DAILY_LIMIT, defaultFreeLimit());
  const getGlobalLimit =
    options.globalLimit !== undefined
      ? () => options.globalLimit
      : () => readInt(process.env.GLOBAL_DAILY_LIMIT, DEFAULT_GLOBAL_LIMIT);
  const getPassLimit =
    options.passLimit !== undefined
      ? () => options.passLimit
      : () => readInt(process.env.PASS_DAILY_LIMIT, DEFAULT_PASS_LIMIT);
  const getAttemptLimit =
    options.attemptLimit !== undefined
      ? () => options.attemptLimit
      : () => readInt(process.env.FREE_DAILY_ATTEMPTS, Math.max(MIN_FREE_ATTEMPTS, ATTEMPTS_PER_RESULT * getLimit()));
  const getPassAttemptLimit =
    options.passAttemptLimit !== undefined
      ? () => options.passAttemptLimit
      : () => ATTEMPTS_PER_RESULT * getPassLimit();

  const counts = new Map(); // ip -> results
  const attempts = new Map(); // ip -> attempts
  const passCounts = new Map(); // pass id -> results
  const passAttempts = new Map(); // pass id -> attempts
  let globalUsed = 0; // free attempts across everyone
  let day = utcDay(now());

  function rollover() {
    const today = utcDay(now());
    if (today !== day) {
      day = today;
      counts.clear();
      attempts.clear();
      passCounts.clear();
      passAttempts.clear();
      globalUsed = 0;
    }
  }

  const used = (map, key) => map.get(key) || 0;

  function left(limit, n) {
    const remaining = Math.max(0, limit - n);
    return { allowed: remaining > 0, remaining };
  }

  function peekGlobal() {
    rollover();
    return left(getGlobalLimit(), globalUsed);
  }

  function peek(ip) {
    rollover();
    return left(getLimit(), used(counts, String(ip)));
  }

  function peekAttempts(ip) {
    rollover();
    return left(getAttemptLimit(), used(attempts, String(ip)));
  }

  function peekPass(id) {
    rollover();
    return left(getPassLimit(), used(passCounts, String(id)));
  }

  function peekPassAttempts(id) {
    rollover();
    return left(getPassAttemptLimit(), used(passAttempts, String(id)));
  }

  // All checks for a free request, without counting. The order decides the message: someone who
  // has had their answers for today hears that first.
  function precheck(ip) {
    const result = peek(ip);
    if (!result.allowed) return { allowed: false, remaining: 0, reason: 'limit' };
    if (!peekAttempts(ip).allowed) return { allowed: false, remaining: result.remaining, reason: 'attempts' };
    if (!peekGlobal().allowed) return { allowed: false, remaining: result.remaining, reason: 'global' };
    return { allowed: true, remaining: result.remaining };
  }

  function precheckPass(id) {
    const result = peekPass(id);
    if (!result.allowed) return { allowed: false, remaining: 0, reason: 'limit' };
    if (!peekPassAttempts(id).allowed) return { allowed: false, remaining: result.remaining, reason: 'attempts' };
    return { allowed: true, remaining: result.remaining };
  }

  const noop = () => {};

  // Gives one result back, at most once, and only on the UTC day it was taken.
  function releaser(map, key) {
    const takenOn = day;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      rollover();
      if (day !== takenOn) return;
      const n = used(map, key);
      if (n <= 1) map.delete(key);
      else map.set(key, n - 1);
    };
  }

  function reserve(ip) {
    const key = String(ip);
    const check = precheck(key);
    if (!check.allowed) return { ...check, release: noop };
    counts.set(key, used(counts, key) + 1);
    attempts.set(key, used(attempts, key) + 1);
    globalUsed += 1;
    return { allowed: true, remaining: check.remaining - 1, release: releaser(counts, key) };
  }

  function reservePass(id) {
    const key = String(id);
    const check = precheckPass(key);
    if (!check.allowed) return { ...check, release: noop };
    passCounts.set(key, used(passCounts, key) + 1);
    passAttempts.set(key, used(passAttempts, key) + 1);
    return { allowed: true, remaining: check.remaining - 1, release: releaser(passCounts, key) };
  }

  // Count without a refund (kept for older callers).
  function checkAndCount(ip) {
    const r = reserve(ip);
    const out = { allowed: r.allowed, remaining: r.remaining };
    if (r.reason === 'global') out.global = true;
    return out;
  }

  function countPass(id) {
    const r = reservePass(id);
    return { allowed: r.allowed, remaining: r.remaining };
  }

  function reset() {
    counts.clear();
    attempts.clear();
    passCounts.clear();
    passAttempts.clear();
    globalUsed = 0;
  }

  return {
    peek,
    peekGlobal,
    peekAttempts,
    peekPass,
    peekPassAttempts,
    precheck,
    precheckPass,
    reserve,
    reservePass,
    checkAndCount,
    countPass,
    reset,
    // The two user-facing daily allowances, so the page can state them plainly (v7.1).
    allowances: () => ({ freePerDay: getLimit(), passPerDay: getPassLimit() }),
  };
}

const shared = createLimiter();

module.exports = { createLimiter, defaultFreeLimit, ...shared };
