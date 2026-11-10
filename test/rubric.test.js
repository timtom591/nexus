'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { RUBRIC, buildPrompt, parseAndNormalise } = require('../server/scoring/rubric');

const TEXT = 'In my last job our deployment pipeline kept failing before launch. I was asked to fix it. ' +
  'I traced the failures to a flaky test, rewrote it and added a retry check. ' +
  'Releases then went out on time for six months. I learned to investigate before guessing.';

const transcript = { text: TEXT, durationSec: 60, words: [] };
const fluency = {
  score: 12, maxScore: 15, fillerCount: 3, fillersPerMin: 3, longPauses: 0,
  longestPauseSec: 1, wpm: 140, usedFraction: 0.5, deductions: [],
};

const Q = {
  situation: 'In my last job our deployment pipeline kept failing before launch.',
  action: 'I traced the failures to a flaky test, rewrote it and added a retry check.',
  result: 'Releases then went out on time for six months.',
  takeaway: 'I learned to investigate before guessing.',
};

function sub(score, quote) { return { score, quote, tip: 'Add one more detail.' }; }

function goodOutput(over = {}) {
  return {
    star: {
      situation: sub(5, Q.situation), action: sub(10, Q.action),
      result: sub(7, Q.result), takeaway: sub(3, Q.takeaway),
    },
    answersQuestion: { direct: sub(8, Q.situation), onTopic: sub(7, Q.action), complete: sub(6, Q.result) },
    values: sub(10, Q.action),
    role: sub(11, Q.action),
    offTopic: false,
    topTwoFixes: ['Give a number.', 'Say what you would do next time.'],
    ...over,
  };
}

function parse(obj) {
  return parseAndNormalise(typeof obj === 'string' ? obj : JSON.stringify(obj), { transcript, fluency });
}

test('RUBRIC maxes add up to 100', () => {
  const star = Object.values(RUBRIC.star.subs).reduce((a, s) => a + s.max, 0);
  const aq = Object.values(RUBRIC.answersQuestion.subs).reduce((a, s) => a + s.max, 0);
  assert.strictEqual(star, RUBRIC.star.max);
  assert.strictEqual(aq, RUBRIC.answersQuestion.max);
  assert.strictEqual(RUBRIC.star.max + RUBRIC.answersQuestion.max + RUBRIC.fluency.max + RUBRIC.values.max + RUBRIC.role.max, 100);
});

test('buildPrompt includes question, transcript and company values', () => {
  const { system, user } = buildPrompt({
    question: 'Tell me about a time you fixed something.',
    company: { id: 'example-bank', name: 'Example Bank', values: ['Integrity', 'Client focus'] },
    jobDescription: 'Build reliable release tooling.',
    transcript, fluency,
  });
  assert.match(user, /Tell me about a time you fixed something\./);
  assert.ok(user.includes(TEXT));
  assert.match(user, /Integrity/);
  assert.match(user, /Client focus/);
  assert.match(user, /Build reliable release tooling/);
  assert.match(system, /only from the transcript/i);
  assert.match(system, /JSON only/i);
  assert.match(system, /exact sentence/i);
  assert.match(system, /one short sentence/i);
  assert.match(system, /topTwoFixes/);
});

test('buildPrompt handles no company and no job description', () => {
  const { user } = buildPrompt({ question: 'Why this role?', company: null, jobDescription: '', transcript, fluency });
  assert.match(user, /none supplied/i);
  assert.match(user, /skill the question tests alone/i);
});

test('parse handles fenced JSON with leading prose', () => {
  const raw = 'Here is the score:\n```json\n' + JSON.stringify(goodOutput()) + '\n```\nHope that helps.';
  const r = parse(raw);
  assert.strictEqual(r.parts.star.situation.score, 5);
  assert.strictEqual(r.parts.star.situation.quote, Q.situation);
  assert.strictEqual(r.parts.fluency, fluency);
});

test('parse recomputes part sums and total, ignoring model totals', () => {
  const out = goodOutput({ total: 99 });
  out.star.score = 1;
  out.answersQuestion.score = 2;
  const r = parse(out);
  assert.strictEqual(r.parts.star.score, 5 + 10 + 7 + 3);
  assert.strictEqual(r.parts.answersQuestion.score, 8 + 7 + 6);
  assert.strictEqual(r.total, 25 + 21 + 12 + 10 + 11);
  assert.deepStrictEqual(r.topTwoFixes, ['Give a number.', 'Say what you would do next time.']);
});

test('parse clamps and rounds scores', () => {
  const out = goodOutput();
  out.star.situation.score = 99;
  out.star.action.score = -4;
  out.star.result.score = 5.6;
  out.role.score = '7';
  const r = parse(out);
  assert.strictEqual(r.parts.star.situation.score, 6);
  assert.strictEqual(r.parts.star.action.score, 0);
  assert.strictEqual(r.parts.star.result.score, 6);
  assert.strictEqual(r.parts.role.score, 7);
});

test('hallucinated quote is capped at half max and quote cleared', () => {
  const out = goodOutput();
  out.star.action = sub(12, 'I single-handedly rebuilt the whole company.');
  const r = parse(out);
  assert.strictEqual(r.parts.star.action.score, 6);
  assert.strictEqual(r.parts.star.action.quote, '');
  assert.ok(r.notes.some((n) => /quote/i.test(n)));
});

test('quote matching ignores case, whitespace and punctuation', () => {
  const out = goodOutput();
  out.star.result = sub(8, '  RELEASES then went out  on time for six months ');
  const r = parse(out);
  assert.strictEqual(r.parts.star.result.score, 8);
  assert.ok(r.parts.star.result.quote);
});

test('off topic caps total at 40 and adds a note', () => {
  const r = parse(goodOutput({ offTopic: true }));
  assert.strictEqual(r.total, 40);
  assert.ok(r.notes.some((n) => /40/.test(n) && /off topic/i.test(n)));
});

test('total never exceeds 100', () => {
  const out = goodOutput();
  for (const k of Object.keys(out.star)) out.star[k].score = 100;
  for (const k of Object.keys(out.answersQuestion)) out.answersQuestion[k].score = 100;
  out.values.score = 100;
  out.role.score = 100;
  const r = parse(out);
  assert.ok(r.total <= 100);
  assert.ok(Number.isInteger(r.total));
});

test('top two fixes fall back to tips when the model omits them', () => {
  const out = goodOutput();
  delete out.topTwoFixes;
  const r = parse(out);
  assert.strictEqual(r.topTwoFixes.length, 2);
  assert.ok(r.topTwoFixes.every((f) => typeof f === 'string' && f));
});

test('BAD_MODEL_OUTPUT thrown for unusable output', () => {
  const bad = ['', 'sorry, I cannot do that', '{not json', '{"star": {}}', '[]', JSON.stringify({ star: {}, answersQuestion: {} })];
  for (const raw of bad) {
    assert.throws(() => parse(raw), (e) => e instanceof Error && e.code === 'BAD_MODEL_OUTPUT', raw);
  }
  assert.throws(() => parseAndNormalise(undefined, { transcript, fluency }), (e) => e.code === 'BAD_MODEL_OUTPUT');
});
