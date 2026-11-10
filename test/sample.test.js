'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { sample } = require('../server/sample-report');

const { report, transcript } = sample;
const { parts } = report;

function subs() {
  return [
    ...['situation', 'action', 'result', 'takeaway'].map((k) => ['star.' + k, parts.star[k]]),
    ...['direct', 'onTopic', 'complete'].map((k) => ['answersQuestion.' + k, parts.answersQuestion[k]]),
    ['values', parts.values],
    ['role', parts.role],
  ];
}

test('sample has the response shape', () => {
  assert.equal(sample.sample, true);
  assert.equal(typeof transcript.text, 'string');
  assert.ok(transcript.durationSec > 0);
  assert.equal(report.topTwoFixes.length, 2);
  assert.ok(Array.isArray(report.notes));
});

test('every quote is a verbatim substring of the transcript', () => {
  for (const [name, s] of subs()) {
    assert.ok(s.quote.length > 0, `${name} has a quote`);
    assert.ok(transcript.text.includes(s.quote), `${name} quote not in transcript`);
    assert.equal(typeof s.tip, 'string');
    assert.ok(s.tip.length > 0);
  }
});

test('sub-scores are integers within their max', () => {
  const maxes = {
    'star.situation': 6, 'star.action': 12, 'star.result': 8, 'star.takeaway': 4,
    'answersQuestion.direct': 10, 'answersQuestion.onTopic': 8, 'answersQuestion.complete': 7,
    values: 15, role: 15,
  };
  for (const [name, s] of subs()) {
    assert.equal(s.max, maxes[name], `${name} max`);
    assert.ok(Number.isInteger(s.score) && s.score >= 0 && s.score <= s.max, `${name} score`);
  }
});

test('part sums and total add up', () => {
  const star = parts.star;
  assert.equal(star.max, 30);
  assert.equal(star.score, star.situation.score + star.action.score + star.result.score + star.takeaway.score);
  const aq = parts.answersQuestion;
  assert.equal(aq.max, 25);
  assert.equal(aq.score, aq.direct.score + aq.onTopic.score + aq.complete.score);
  assert.equal(
    report.total,
    star.score + aq.score + parts.fluency.score + parts.values.score + parts.role.score,
  );
  assert.ok(Number.isInteger(report.total) && report.total >= 0 && report.total <= 100);
});

test('fluency object is consistent with the transcript and the contract rules', () => {
  const f = parts.fluency;
  const words = transcript.text.split(/\s+/).filter(Boolean).length;
  const minutes = transcript.durationSec / 60;
  assert.equal(f.maxScore, 15);
  assert.equal(f.wpm, Math.round(words / minutes));
  assert.equal(f.usedFraction, Math.round((transcript.durationSec / 120) * 100) / 100);
  assert.equal(f.fillersPerMin, Math.round((f.fillerCount / minutes) * 10) / 10);

  const fillers = (transcript.text.toLowerCase().match(/\b(um|uh|er|erm|ah|hmm)\b|\byou know\b|\bi mean\b/g) || []).length;
  assert.equal(f.fillerCount, fillers);

  // Deductions follow the contract: start at 15, floor at 0.
  const deducted = f.deductions.reduce((sum, d) => sum + d.points, 0);
  assert.equal(f.score, Math.max(0, 15 - deducted));
  assert.equal(f.longPauses, 1);
  assert.equal(f.deductions.filter((d) => /pause/i.test(d.reason)).reduce((s, d) => s + d.points, 0), f.longPauses);
  assert.ok(f.longestPauseSec > 3.0);
  // No filler, pace or usage deduction should apply to this sample.
  assert.ok(f.fillersPerMin <= 3);
  assert.ok(f.wpm >= 120 && f.wpm <= 170);
  assert.ok(f.usedFraction >= 0.6);
});
