'use strict';

// Anonymous repeat-use counter, kept in memory only.
//
// It measures the "about 100 repeat users" half of the 7 Dec kill rule without storing anything
// about people. The browser sends one small number with each answer: which answer this is in the
// current page visit (1 for the first, 2 for the second, ...). The number lives in a page variable,
// so it resets on reload and is never written to browser storage. The server keeps four totals and
// nothing else: no IP addresses, pass ids, questions, transcripts, scores or timestamps per answer.
//
// What "repeat visit" means: a page visit that scored a second answer. It undercounts people who
// come back on another day or reload between answers (there is nothing to link those visits by,
// on purpose), and it can count one person twice if they open two visits that each score twice.
// The totals reset when the server restarts.

const MAX_ATTEMPT = 1000;

function parseAttempt(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_ATTEMPT) return undefined;
  return value;
}

function createUsage(options = {}) {
  const now = options.now || Date.now;
  let since = new Date(now()).toISOString();
  let scored = 0;
  let firstAnswers = 0;
  let repeatAnswers = 0;
  let repeatVisits = 0;
  let unknown = 0;

  // Call only after a successful scoring. attempt is a number from parseAttempt, or null.
  function record(attempt) {
    scored++;
    if (attempt === null || attempt === undefined) {
      unknown++;
      return;
    }
    if (attempt === 1) firstAnswers++;
    else repeatAnswers++;
    if (attempt === 2) repeatVisits++;
  }

  function snapshot() {
    return { since, scored, firstAnswers, repeatAnswers, repeatVisits, unknown };
  }

  function reset() {
    since = new Date(now()).toISOString();
    scored = 0;
    firstAnswers = 0;
    repeatAnswers = 0;
    repeatVisits = 0;
    unknown = 0;
  }

  return { record, snapshot, reset };
}

const shared = createUsage();

module.exports = { createUsage, parseAttempt, MAX_ATTEMPT, record: shared.record, snapshot: shared.snapshot };
