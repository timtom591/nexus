'use strict';

// Per-IP, per-pass and global usage counters per UTC day, kept in memory only.
// checkAndCount(ip) counts one use when both the IP and the whole service still have allowance,
// so the server calls it only after a successful scoring. peek(ip) and peekGlobal() check
// without counting, for the early 429s. Season passes have their own counter keyed by pass id:
// peekPass(id) checks, countPass(id) counts (after a successful scoring). They skip the IP and
// global counters.

const DEMO_FREE_LIMIT = 5; // no API keys: demo mode
const KEYED_FREE_LIMIT = 1; // at least one real API key is set
const DEFAULT_GLOBAL_LIMIT = 200;
const DEFAULT_PASS_LIMIT = 40;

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
  const counts = new Map();
  const passCounts = new Map();
  let globalUsed = 0;
  let day = utcDay(now());

  function rollover() {
    const today = utcDay(now());
    if (today !== day) {
      day = today;
      counts.clear();
      passCounts.clear();
      globalUsed = 0;
    }
  }

  function peekGlobal() {
    rollover();
    const remaining = Math.max(0, getGlobalLimit() - globalUsed);
    return { allowed: remaining > 0, remaining };
  }

  function peek(ip) {
    rollover();
    const limit = getLimit();
    const used = counts.get(String(ip)) || 0;
    const remaining = Math.max(0, limit - used);
    return { allowed: remaining > 0, remaining };
  }

  function checkAndCount(ip) {
    rollover();
    const key = String(ip);
    const limit = getLimit();
    const used = counts.get(key) || 0;
    if (used >= limit) return { allowed: false, remaining: 0 };
    if (!peekGlobal().allowed) return { allowed: false, remaining: Math.max(0, limit - used), global: true };
    counts.set(key, used + 1);
    globalUsed += 1;
    return { allowed: true, remaining: limit - used - 1 };
  }

  function peekPass(id) {
    rollover();
    const remaining = Math.max(0, getPassLimit() - (passCounts.get(String(id)) || 0));
    return { allowed: remaining > 0, remaining };
  }

  function countPass(id) {
    rollover();
    const key = String(id);
    const limit = getPassLimit();
    const used = passCounts.get(key) || 0;
    if (used >= limit) return { allowed: false, remaining: 0 };
    passCounts.set(key, used + 1);
    return { allowed: true, remaining: limit - used - 1 };
  }

  function reset() {
    counts.clear();
    passCounts.clear();
    globalUsed = 0;
  }

  return { peek, peekGlobal, checkAndCount, peekPass, countPass, reset };
}

const shared = createLimiter();

module.exports = {
  createLimiter,
  checkAndCount: shared.checkAndCount,
  peek: shared.peek,
  peekGlobal: shared.peekGlobal,
  peekPass: shared.peekPass,
  countPass: shared.countPass,
  defaultFreeLimit,
  reset: shared.reset,
};
