'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeFluency } = require('../server/scoring/fluency.js');

// Build a transcript of contiguous words, each `slot` seconds long.
// gapBefore: { wordIndex: secondsOfSilenceBeforeThatWord }.
function build(texts, { slot = 0.4, gapBefore = {}, durationSec } = {}) {
  let t = 0;
  const words = texts.map((word, i) => {
    t += gapBefore[i] || 0;
    const w = { word, start: t, end: t + slot };
    t += slot;
    return w;
  });
  return { text: texts.join(' '), durationSec: durationSec == null ? t : durationSec, words };
}

const plain = (n) => Array.from({ length: n }, (_, i) => 'word' + i);

// 250 words at 0.4 s = 100 s => 150 wpm, 0.83 of a 120 s limit, no pauses.
function clean() {
  return build(plain(250));
}

test('a clean answer scores 15 with no deductions', () => {
  const r = computeFluency(clean(), { limitSec: 120 });
  assert.equal(r.score, 15);
  assert.equal(r.maxScore, 15);
  assert.equal(r.fillerCount, 0);
  assert.equal(r.fillersPerMin, 0);
  assert.equal(r.longPauses, 0);
  assert.equal(r.longestPauseSec, 0);
  assert.equal(r.wpm, 150);
  assert.equal(r.usedFraction, 0.83);
  assert.deepEqual(r.deductions, []);
});

test('limitSec defaults to 120 when missing', () => {
  const a = computeFluency(clean());
  const b = computeFluency(clean(), {});
  const c = computeFluency(clean(), { limitSec: 120 });
  assert.deepEqual(a, c);
  assert.deepEqual(b, c);
});

test('filler deduction: 1 point per filler per minute above 3', () => {
  // 10 fillers in 100 s = 6 per minute => floor(6 - 3) = 3 points.
  const texts = plain(250);
  for (let i = 0; i < 10; i++) texts[i * 20] = 'um';
  const r = computeFluency(build(texts), { limitSec: 120 });
  assert.equal(r.fillerCount, 10);
  assert.equal(r.fillersPerMin, 6);
  assert.equal(r.score, 12);
  assert.equal(r.deductions.length, 1);
  assert.equal(r.deductions[0].points, 3);
});

test('filler deduction rounds down and ignores up to 3 per minute', () => {
  // 5 fillers in 100 s = 3 per minute => no deduction.
  let texts = plain(250);
  for (let i = 0; i < 5; i++) texts[i * 20] = 'uh';
  let r = computeFluency(build(texts), { limitSec: 120 });
  assert.equal(r.fillersPerMin, 3);
  assert.equal(r.score, 15);

  // 8 fillers in 100 s = 4.8 per minute => floor(1.8) = 1.
  texts = plain(250);
  for (let i = 0; i < 8; i++) texts[i * 20] = 'er';
  r = computeFluency(build(texts), { limitSec: 120 });
  assert.equal(r.fillersPerMin, 4.8);
  assert.equal(r.score, 14);
  assert.equal(r.deductions[0].points, 1);
});

test('filler deduction is capped at 6', () => {
  const texts = plain(250);
  for (let i = 0; i < 60; i++) texts[i * 4] = 'um';
  const r = computeFluency(build(texts), { limitSec: 120 });
  assert.equal(r.fillerCount, 60);
  assert.equal(r.fillersPerMin, 36);
  assert.equal(r.score, 9);
  assert.equal(r.deductions[0].points, 6);
});

test('filler matching ignores case and trailing punctuation, and skips like/so/basically', () => {
  const texts = plain(250);
  texts[0] = 'Um,';
  texts[10] = 'UH...';
  texts[20] = 'Erm!';
  texts[30] = 'ah';
  texts[40] = 'Hmm?';
  texts[50] = 'like';
  texts[60] = 'so';
  texts[70] = 'basically,';
  const r = computeFluency(build(texts), { limitSec: 120 });
  assert.equal(r.fillerCount, 5);
});

test('two-word fillers "you know" and "i mean" count once each', () => {
  const texts = plain(250);
  texts[10] = 'You';
  texts[11] = 'know,';
  texts[50] = 'I';
  texts[51] = 'mean';
  texts[90] = 'you'; // not a filler on its own
  texts[91] = 'see';
  texts[120] = 'know'; // not a filler on its own
  texts[130] = 'mean';
  const r = computeFluency(build(texts), { limitSec: 120 });
  assert.equal(r.fillerCount, 2);
});

test('a two-word filler does not double count with adjacent single fillers', () => {
  const texts = plain(250);
  texts[10] = 'um';
  texts[11] = 'you';
  texts[12] = 'know';
  texts[13] = 'uh';
  const r = computeFluency(build(texts), { limitSec: 120 });
  assert.equal(r.fillerCount, 3);
});

test('pause deduction: 1 point per pause longer than 3.0 s', () => {
  const r = computeFluency(build(plain(250), { gapBefore: { 50: 4, 150: 3.5 } }), { limitSec: 150 });
  assert.equal(r.longPauses, 2);
  assert.equal(r.longestPauseSec, 4);
  assert.equal(r.score, 13);
  assert.deepEqual(r.deductions.map((d) => d.points), [2]);
});

test('a gap of exactly 3.0 s is not a long pause', () => {
  const r = computeFluency(build(plain(250), { gapBefore: { 100: 3 } }), { limitSec: 150 });
  assert.equal(r.longPauses, 0);
  assert.equal(r.longestPauseSec, 3);
  assert.equal(r.score, 15);
});

test('pause deduction is capped at 5', () => {
  const gaps = {};
  for (let i = 1; i <= 7; i++) gaps[i * 30] = 3.2;
  const r = computeFluency(build(plain(250), { gapBefore: gaps }), { limitSec: 150 });
  assert.equal(r.longPauses, 7);
  assert.equal(r.score, 10);
  assert.equal(r.deductions[0].points, 5);
});

test('longestPauseSec is rounded to 1 decimal', () => {
  const r = computeFluency(build(plain(250), { gapBefore: { 100: 3.26 } }), { limitSec: 150 });
  assert.equal(r.longestPauseSec, 3.3);
});

test('pace too fast loses 2 points', () => {
  // 250 words in 80 s = 187.5 wpm, 0.67 of 120 s.
  const r = computeFluency(build(plain(250), { slot: 0.32 }), { limitSec: 120 });
  assert.equal(r.wpm, 188);
  assert.equal(r.usedFraction, 0.67);
  assert.equal(r.score, 13);
  assert.equal(r.deductions.length, 1);
  assert.match(r.deductions[0].reason, /fast/i);
});

test('pace too slow loses 2 points', () => {
  // 150 words in 100 s = 90 wpm, 0.83 of 120 s.
  const r = computeFluency(build(plain(150), { slot: 100 / 150 }), { limitSec: 120 });
  assert.equal(r.wpm, 90);
  assert.equal(r.score, 13);
  assert.equal(r.deductions.length, 1);
  assert.match(r.deductions[0].reason, /slow/i);
});

test('pace boundaries 120 and 170 are fine', () => {
  const slow = computeFluency(build(plain(200), { slot: 0.5 }), { limitSec: 120 }); // 120 wpm, 100 s
  assert.equal(slow.wpm, 120);
  assert.equal(slow.score, 15);
  const fast = computeFluency(build(plain(170), { slot: 60 / 170 }), { limitSec: 60 }); // 170 wpm, 60 s
  assert.equal(fast.wpm, 170);
  assert.equal(fast.score, 15);
});

test('using under 60% of the limit loses 2 points', () => {
  // 150 words in 60 s = 150 wpm, 0.5 of 120 s.
  const r = computeFluency(build(plain(150), { slot: 0.4 }), { limitSec: 120 });
  assert.equal(r.usedFraction, 0.5);
  assert.equal(r.wpm, 150);
  assert.equal(r.score, 13);
  assert.equal(r.deductions.length, 1);
  assert.match(r.deductions[0].reason, /time limit/i);
});

test('exactly 60% of the limit is not penalised', () => {
  const r = computeFluency(build(plain(180), { slot: 0.4 }), { limitSec: 120 }); // 72 s
  assert.equal(r.usedFraction, 0.6);
  assert.equal(r.score, 15);
});

test('limitSec scales usedFraction', () => {
  const r = computeFluency(clean(), { limitSec: 300 });
  assert.equal(r.usedFraction, 0.33);
  assert.equal(r.score, 13);
});

test('deductions are listed in contract order and score floors at 0', () => {
  // Many fillers, many pauses, slow pace, short answer: 6 + 5 + 2 + 2 = 15 -> 0 is exact;
  // add more load via a tiny answer to confirm the floor never goes negative.
  const texts = Array.from({ length: 40 }, () => 'um');
  const gaps = {};
  for (let i = 1; i <= 7; i++) gaps[i * 5] = 5;
  const r = computeFluency(build(texts, { slot: 1.5, gapBefore: gaps }), { limitSec: 600 });
  assert.equal(r.score, 0);
  assert.ok(r.score >= 0);
  const reasons = r.deductions.map((d) => d.reason);
  assert.equal(reasons.length, 4);
  assert.match(reasons[0], /filler/i);
  assert.match(reasons[1], /pause/i);
  assert.match(reasons[2], /slow/i);
  assert.match(reasons[3], /time limit/i);
  const total = r.deductions.reduce((s, d) => s + d.points, 0);
  assert.ok(total >= 15);
});

test('deduction points always sum to at most 15 minus score or more when floored', () => {
  const r = computeFluency(clean(), { limitSec: 120 });
  const total = r.deductions.reduce((s, d) => s + d.points, 0);
  assert.equal(r.score, 15 - total);
});

test('empty words returns zeros without NaN or throwing', () => {
  const r = computeFluency({ text: '', durationSec: 0, words: [] }, { limitSec: 120 });
  assert.equal(r.score, 0);
  assert.equal(r.maxScore, 15);
  assert.equal(r.fillerCount, 0);
  assert.equal(r.fillersPerMin, 0);
  assert.equal(r.longPauses, 0);
  assert.equal(r.longestPauseSec, 0);
  assert.equal(r.wpm, 0);
  assert.equal(r.usedFraction, 0);
  assertNoNaN(r);
});

test('empty words with a positive duration has no NaN', () => {
  const r = computeFluency({ text: '', durationSec: 30, words: [] }, { limitSec: 120 });
  assert.equal(r.score, 0);
  assert.equal(r.usedFraction, 0.25);
  assertNoNaN(r);
});

test('missing or malformed transcript does not throw', () => {
  for (const input of [undefined, null, {}, { words: null }, { text: 'x' }, 'nope']) {
    const r = computeFluency(input, { limitSec: 120 });
    assert.equal(r.score, 0);
    assertNoNaN(r);
  }
  assertNoNaN(computeFluency(undefined));
});

test('durationSec 0 with words falls back to the last word end', () => {
  const t = build(plain(250));
  t.durationSec = 0;
  const r = computeFluency(t, { limitSec: 120 });
  assert.equal(r.wpm, 150);
  assert.equal(r.score, 15);
  assertNoNaN(r);
});

test('durationSec 0 with words that have no usable timestamps does not give NaN', () => {
  const r = computeFluency(
    { text: 'a b', durationSec: 0, words: [{ word: 'a', start: 0, end: 0 }, { word: 'b', start: 0, end: 0 }] },
    { limitSec: 120 }
  );
  assert.equal(r.score, 0);
  assertNoNaN(r);
});

test('a single word does not throw or produce NaN', () => {
  const r = computeFluency({ text: 'Hello', durationSec: 2, words: [{ word: 'Hello', start: 0, end: 0.5 }] }, { limitSec: 120 });
  assert.equal(r.longPauses, 0);
  assert.equal(r.longestPauseSec, 0);
  assert.equal(r.wpm, 30);
  assert.ok(Number.isInteger(r.score) && r.score >= 0 && r.score <= 15);
  assertNoNaN(r);
});

test('invalid limitSec falls back to 120', () => {
  for (const limitSec of [0, -5, NaN, 'abc', null]) {
    const r = computeFluency(clean(), { limitSec });
    assert.equal(r.usedFraction, 0.83);
    assert.equal(r.score, 15);
  }
});

test('output shape and rounding', () => {
  const r = computeFluency(clean(), { limitSec: 120 });
  assert.deepEqual(Object.keys(r).sort(), [
    'deductions', 'fillerCount', 'fillersPerMin', 'longPauses', 'longestPauseSec', 'maxScore', 'score', 'usedFraction', 'wpm',
  ]);
  assert.ok(Number.isInteger(r.score));
  assert.ok(Number.isInteger(r.wpm));
  assert.ok(Array.isArray(r.deductions));
});

function assertNoNaN(r) {
  for (const k of ['score', 'maxScore', 'fillerCount', 'fillersPerMin', 'longPauses', 'longestPauseSec', 'wpm', 'usedFraction']) {
    assert.ok(Number.isFinite(r[k]), `${k} should be finite, got ${r[k]}`);
  }
  for (const d of r.deductions) assert.ok(Number.isFinite(d.points));
}
