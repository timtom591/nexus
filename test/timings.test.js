'use strict';

// v5.1: match your interview's timings. The page offers answer times of 60, 90 or 120 seconds and
// prep times of 30 or 60 seconds. The answer time is sent as limitSec, which the server already
// accepts, and the fluency mark for "time used" follows it.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { computeFluency } = require('../server/scoring/fluency');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

function optionsOf(id) {
  const m = new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(html);
  assert.ok(m, `select #${id} exists`);
  return [...m[1].matchAll(/<option value="(\d+)"( selected)?>/g)].map((o) => ({ value: Number(o[1]), selected: Boolean(o[2]) }));
}

test('the page offers the agreed timings, with today\'s values as the defaults', () => {
  const answer = optionsOf('answer-time');
  assert.deepEqual(answer.map((o) => o.value), [60, 90, 120]);
  assert.equal(answer.find((o) => o.selected).value, 120);
  const prep = optionsOf('prep-time');
  assert.deepEqual(prep.map((o) => o.value), [30, 60]);
  assert.equal(prep.find((o) => o.selected).value, 30);
});

test('the script accepts only the offered values and uses them for prep and recording', () => {
  assert.match(js, /var PREP_CHOICES = \[30, 60\];/);
  assert.match(js, /var ANSWER_CHOICES = \[60, 90, 120\];/);
  assert.match(js, /pickedTime\('prep-time', PREP_CHOICES,/);
  assert.match(js, /pickedTime\('answer-time', ANSWER_CHOICES,/);
});

test('no offered answer time exceeds the server audio limit or costs more than today', () => {
  const env = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  const maxAudioSec = Number(/MAX_AUDIO_SEC=(\d+)/.exec(env)[1]);
  for (const { value } of optionsOf('answer-time')) {
    assert.ok(value <= 120, 'never longer than the old fixed 2 minutes');
    assert.ok(value <= maxAudioSec);
    assert.ok(value >= 10 && value <= 600, 'inside the limitSec range the server accepts');
  }
});

// 50 seconds of steady speech: enough for a 60 s slot, too little for a 120 s one.
function steadyTranscript(seconds) {
  const words = [];
  for (let t = 0; t + 0.4 <= seconds; t += 0.45) words.push({ word: 'work', start: t, end: t + 0.4 });
  return { text: words.map((w) => w.word).join(' '), durationSec: seconds, words };
}

test('the "time used" fluency mark follows the chosen answer time', () => {
  const t = steadyTranscript(50);
  const at60 = computeFluency(t, { limitSec: 60 });
  const at120 = computeFluency(t, { limitSec: 120 });
  assert.equal(at60.usedFraction, 0.83);
  assert.equal(at120.usedFraction, 0.42);
  assert.ok(!at60.deductions.some((d) => /time limit/.test(d.reason)), 'no time deduction in a 60 s slot');
  assert.ok(at120.deductions.some((d) => /time limit/.test(d.reason)), 'time deduction in a 120 s slot');
  assert.equal(at60.score - at120.score, 2);
});
