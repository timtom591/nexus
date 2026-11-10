'use strict';

// Per-IP, per-UTC-day usage counter, kept in memory only.
// checkAndCount(ip) counts one use when the IP still has allowance, so the server calls it
// only after a successful scoring. peek(ip) checks without counting, for the early 429.

const DEFAULT_LIMIT = 5;

function readLimit(env) {
  const n = Number.parseInt(env.FREE_DAILY_LIMIT, 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_LIMIT;
}

function utcDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function createLimiter(options = {}) {
  const now = options.now || Date.now;
  const getLimit = options.limit !== undefined ? () => options.limit : () => readLimit(process.env);
  const counts = new Map();
  let day = utcDay(now());

  function rollover() {
    const today = utcDay(now());
    if (today !== day) {
      day = today;
      counts.clear();
    }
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
    counts.set(key, used + 1);
    return { allowed: true, remaining: limit - used - 1 };
  }

  function reset() {
    counts.clear();
  }

  return { peek, checkAndCount, reset };
}

const shared = createLimiter();

module.exports = {
  createLimiter,
  checkAndCount: shared.checkAndCount,
  peek: shared.peek,
  reset: shared.reset,
};
