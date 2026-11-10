'use strict';

// Deterministic fluency score (max 15). Looks only at timestamps and a fixed
// filler list. It never judges pronunciation or accent.

const MAX_SCORE = 15;
const DEFAULT_LIMIT_SEC = 120;
const LONG_PAUSE_SEC = 3.0;
const FILLER_FREE_PER_MIN = 3;
const FILLER_CAP = 6;
const PAUSE_CAP = 5;
const WPM_MIN = 120;
const WPM_MAX = 170;
const MIN_USED_FRACTION = 0.6;

const SINGLE_FILLERS = new Set(['um', 'uh', 'er', 'erm', 'ah', 'hmm']);
const TWO_WORD_FILLERS = new Set(['you know', 'i mean']);

function round(n, decimals) {
  const f = Math.pow(10, decimals);
  return Math.round((n + Number.EPSILON) * f) / f;
}

function finite(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

// Lowercase and strip leading/trailing punctuation (keeps inner apostrophes).
function normalise(word) {
  return String(word == null ? '' : word)
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function countFillers(tokens) {
  let count = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (i + 1 < tokens.length && TWO_WORD_FILLERS.has(tokens[i] + ' ' + tokens[i + 1])) {
      count++;
      i++; // consume both words of the phrase
    } else if (SINGLE_FILLERS.has(tokens[i])) {
      count++;
    }
  }
  return count;
}

function computeFluency(transcript, options) {
  const t = transcript && typeof transcript === 'object' ? transcript : {};
  const words = Array.isArray(t.words)
    ? t.words.filter((w) => w && typeof w === 'object')
    : [];

  const rawLimit = options && options.limitSec;
  const limitSec = finite(rawLimit) && rawLimit > 0 ? rawLimit : DEFAULT_LIMIT_SEC;

  // Duration: prefer the reported duration, else fall back to the last word end.
  let durationSec = finite(t.durationSec) && t.durationSec > 0 ? t.durationSec : 0;
  if (durationSec === 0 && words.length > 0) {
    const lastEnd = words[words.length - 1].end;
    if (finite(lastEnd) && lastEnd > 0) durationSec = lastEnd;
  }

  const usedFraction = round(durationSec / limitSec, 2);

  // Nothing to measure: no words or no duration. Score 0 with no NaN anywhere.
  if (words.length === 0 || durationSec <= 0) {
    return {
      score: 0,
      maxScore: MAX_SCORE,
      fillerCount: 0,
      fillersPerMin: 0,
      longPauses: 0,
      longestPauseSec: 0,
      wpm: 0,
      usedFraction,
      deductions: [{ reason: 'No speech detected, so fluency cannot be measured', points: MAX_SCORE }],
    };
  }

  const durationMin = durationSec / 60;
  const tokens = words.map((w) => normalise(w.word));

  // Fillers
  const fillerCount = countFillers(tokens);
  const rawFillersPerMin = fillerCount / durationMin;
  const fillersPerMin = round(rawFillersPerMin, 1);

  // Pauses: gap between one word's end and the next word's start.
  let longPauses = 0;
  let longestPause = 0;
  for (let i = 1; i < words.length; i++) {
    const prevEnd = words[i - 1].end;
    const start = words[i].start;
    if (!finite(prevEnd) || !finite(start)) continue;
    const gap = round(start - prevEnd, 3); // absorb float noise
    if (gap > longestPause) longestPause = gap;
    if (gap > LONG_PAUSE_SEC) longPauses++;
  }
  const longestPauseSec = round(longestPause, 1);

  const wpm = Math.round(words.length / durationMin);

  // Deductions, in contract order.
  const deductions = [];
  let score = MAX_SCORE;

  if (rawFillersPerMin > FILLER_FREE_PER_MIN) {
    const points = Math.min(FILLER_CAP, Math.floor(rawFillersPerMin - FILLER_FREE_PER_MIN + 1e-9));
    if (points > 0) {
      deductions.push({
        reason: `Filler words (${fillerCount}, about ${fillersPerMin} per minute; more than ${FILLER_FREE_PER_MIN} per minute costs points)`,
        points,
      });
      score -= points;
    }
  }

  if (longPauses > 0) {
    const points = Math.min(PAUSE_CAP, longPauses);
    deductions.push({
      reason: `${longPauses} pause${longPauses === 1 ? '' : 's'} longer than ${LONG_PAUSE_SEC.toFixed(1)} seconds`,
      points,
    });
    score -= points;
  }

  if (wpm < WPM_MIN) {
    deductions.push({ reason: `Pace too slow (${wpm} words per minute; aim for ${WPM_MIN} to ${WPM_MAX})`, points: 2 });
    score -= 2;
  } else if (wpm > WPM_MAX) {
    deductions.push({ reason: `Pace too fast (${wpm} words per minute; aim for ${WPM_MIN} to ${WPM_MAX})`, points: 2 });
    score -= 2;
  }

  if (usedFraction < MIN_USED_FRACTION) {
    deductions.push({
      reason: `Used only ${Math.round(usedFraction * 100)}% of the time limit (aim for at least ${Math.round(MIN_USED_FRACTION * 100)}%)`,
      points: 2,
    });
    score -= 2;
  }

  score = Math.max(0, score);

  return {
    score,
    maxScore: MAX_SCORE,
    fillerCount,
    fillersPerMin,
    longPauses,
    longestPauseSec,
    wpm,
    usedFraction,
    deductions,
  };
}

module.exports = { computeFluency };
