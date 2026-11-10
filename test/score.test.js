'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { scoreAnswer } = require('../server/scoring/score');

const sentence = 'I traced the failures to a flaky test, rewrote it and added a retry check.';
const TEXT = 'In my last job our deployment pipeline kept failing before launch. I was asked to fix it. ' +
  sentence + ' Releases then went out on time for six months. I learned to investigate before guessing.';

function makeTranscript(text) {
  const ws = text.split(/\s+/).filter(Boolean);
  return {
    text,
    durationSec: ws.length * 0.4,
    words: ws.map((w, i) => ({ word: w, start: i * 0.4, end: i * 0.4 + 0.3 })),
  };
}

function sub(score) { return { score, quote: sentence, tip: 'Add detail.' }; }

const goodJson = JSON.stringify({
  star: { situation: sub(4), action: sub(9), result: sub(6), takeaway: sub(2) },
  answersQuestion: { direct: sub(8), onTopic: sub(6), complete: sub(5) },
  values: sub(9),
  role: sub(10),
  offTopic: false,
  topTwoFixes: ['Add a number.', 'State the lesson.'],
});

const base = {
  question: 'Tell me about a time you fixed something.',
  company: null,
  jobDescription: '',
  transcript: makeTranscript(TEXT),
  limitSec: 120,
};

test('fewer than 20 words returns insufficient without calling the LLM', async () => {
  let calls = 0;
  const callLLM = async () => { calls++; return goodJson; };
  const r = await scoreAnswer({ ...base, transcript: makeTranscript('I think I would just try my best here.') }, { callLLM });
  assert.strictEqual(calls, 0);
  assert.deepStrictEqual(r, {
    total: 0, insufficient: true, parts: {}, topTwoFixes: [],
    notes: ['Not enough to score. Try again with a longer answer.'],
  });
});

test('happy path with a stub callLLM', async () => {
  let seen;
  const callLLM = async (args) => { seen = args; return '```json\n' + goodJson + '\n```'; };
  const r = await scoreAnswer(base, { callLLM });
  assert.ok(seen.system && seen.user.includes(TEXT));
  assert.strictEqual(r.parts.star.score, 4 + 9 + 6 + 2);
  assert.strictEqual(r.parts.answersQuestion.score, 19);
  assert.ok(r.parts.fluency && Number.isInteger(r.parts.fluency.score));
  assert.strictEqual(r.total, 21 + 19 + r.parts.fluency.score + 9 + 10);
  assert.ok(!r.insufficient);
  assert.strictEqual(r.topTwoFixes.length, 2);
});

test('retries once on bad output then succeeds', async () => {
  let calls = 0;
  const callLLM = async () => (++calls === 1 ? 'not json at all' : goodJson);
  const r = await scoreAnswer(base, { callLLM });
  assert.strictEqual(calls, 2);
  assert.ok(r.total > 0);
});

test('retries once on bad output then rethrows', async () => {
  let calls = 0;
  const callLLM = async () => { calls++; return 'still not json'; };
  await assert.rejects(scoreAnswer(base, { callLLM }), (e) => e.code === 'BAD_MODEL_OUTPUT');
  assert.strictEqual(calls, 2);
});

test('provider errors are not retried', async () => {
  let calls = 0;
  const callLLM = async () => { calls++; throw new Error('upstream down'); };
  await assert.rejects(scoreAnswer(base, { callLLM }), /upstream down/);
  assert.strictEqual(calls, 1);
});
