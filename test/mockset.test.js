'use strict';

// v6.0: mock interview. The summary module is pure: it picks the questions, says where marks
// were lost in each answer and what recurred, and joins the reports into one file. It must never
// add answers together, average them or compare totals (ADR 0001).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const M = require('../public/mockset.js');
const { sample } = require('../server/sample-report');

const ROOT = path.join(__dirname, '..');
const BANK = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));

function report(scores, fixes) {
  // scores: [star/30, answersQuestion/25, fluency/15, values/15, role/15]
  return {
    total: scores.reduce((a, b) => a + b, 0),
    parts: {
      star: { score: scores[0], max: 30 },
      answersQuestion: { score: scores[1], max: 25 },
      fluency: { score: scores[2], maxScore: 15 },
      values: { score: scores[3], max: 15 },
      role: { score: scores[4], max: 15 },
    },
    topTwoFixes: fixes || ['First fix.', 'Second fix.'],
    notes: [],
  };
}

test('picks three questions: the chosen one first, then different kinds', () => {
  const general = BANK.filter((q) => q.track === 'general' && q.kind !== 'technical');
  for (let seed = 0; seed < 20; seed++) {
    let n = seed;
    const rand = () => { n = (n * 9301 + 49297) % 233280; return n / 233280; };
    const picked = M.pickQuestions(general, 'q-leadership', rand);
    assert.equal(picked.length, 3);
    assert.equal(picked[0].id, 'q-leadership');
    assert.equal(new Set(picked.map((q) => q.id)).size, 3, 'no repeats');
    assert.deepEqual(picked.map((q) => q.kind).sort(), ['behavioural', 'motivation', 'situational']);
  }
});

test('picking copes with an unknown first question, a short list and a bad random source', () => {
  const general = BANK.filter((q) => q.track === 'general' && q.kind !== 'technical');
  assert.equal(M.pickQuestions(general, 'nope').length, 3);
  assert.equal(M.pickQuestions(general.slice(0, 2), general[0].id).length, 2);
  assert.deepEqual(M.pickQuestions([], 'x'), []);
  assert.deepEqual(M.pickQuestions(null, 'x'), []);
  const sameKind = general.filter((q) => q.kind === 'behavioural');
  assert.equal(M.pickQuestions(sameKind, sameKind[0].id).length, 3, 'falls back to the same kind');
  assert.equal(M.pickQuestions(general, 'q-leadership', () => NaN).length, 3);
  assert.equal(M.pickQuestions(general, 'q-leadership', () => 1).length, 3);
  const before = general.length;
  M.pickQuestions(general, 'q-leadership');
  assert.equal(general.length, before, 'the list passed in is not changed');
});

test('the summary names the weakest part of each answer and what recurred', () => {
  const s = M.summarise([
    { question: 'Q1?', report: report([12, 20, 13, 12, 12], ['Give a result.']) }, // star 40%
    { question: 'Q2?', report: report([15, 22, 6, 12, 12]) }, // star 50%, fluency 40%
    { question: 'Q3?', report: report([27, 12, 14, 13, 13]) }, // answersQuestion 48%
  ]);
  assert.equal(s.asked, 3);
  assert.equal(s.answered, 3);
  assert.deepEqual(s.perAnswer.map((a) => a.weakest.label), ['Structure', 'Fluency', 'Answering the question']);
  assert.deepEqual(s.perAnswer[0].weakest, { label: 'Structure', score: 12, max: 30 });
  assert.equal(s.perAnswer[0].firstFix, 'Give a result.');
  assert.deepEqual(s.recurring, [{ label: 'Structure', count: 2 }]);
});

test('nothing recurs when each low part shows up once, and strong answers have none', () => {
  const s = M.summarise([
    { question: 'Q1?', report: report([28, 23, 14, 14, 14]) },
    { question: 'Q2?', report: report([10, 23, 14, 14, 14]) },
    { question: 'Q3?', report: report([28, 23, 14, 14, 5]) },
  ]);
  assert.deepEqual(s.recurring, []);
  assert.equal(s.perAnswer[0].weakest.label, 'Answering the question');
});

test('an answer that could not be scored, or was too short, is shown as such', () => {
  const s = M.summarise([
    { question: 'Q1?', report: report([12, 20, 13, 12, 12]) },
    { question: 'Q2?', report: null },
    { question: 'Q3?', report: { total: 0, insufficient: true, parts: {}, topTwoFixes: [], notes: ['Not enough to score.'] } },
  ]);
  assert.equal(s.asked, 3);
  assert.equal(s.answered, 2);
  assert.deepEqual(s.perAnswer.map((a) => a.scored), [true, false, true]);
  assert.equal(s.perAnswer[1].weakest, null);
  assert.equal(s.perAnswer[2].insufficient, true);
  assert.equal(s.perAnswer[2].weakest, null);
  assert.deepEqual(s.recurring, []);
});

test('odd input never throws and never produces NaN', () => {
  for (const bad of [undefined, null, 'x', 7, {}, [null], [{}], [{ report: 'x' }], [{ question: 5, report: { parts: { star: { score: 'a', max: 0 } } } }]]) {
    const s = M.summarise(bad);
    assert.doesNotMatch(JSON.stringify(s), /NaN|undefined/);
  }
  assert.deepEqual(M.partRatios({ parts: { star: { score: 99, max: 30 } } })[0].ratio, 1, 'scores are clamped to their maximum');
});

test('the summary has no total, average, rank or comparison of any kind', () => {
  const s = M.summarise([
    { question: 'Q1?', report: report([12, 20, 13, 12, 12]) },
    { question: 'Q2?', report: report([15, 22, 6, 12, 12]) },
    { question: 'Q3?', report: report([27, 12, 14, 13, 13]) },
  ]);
  assert.deepEqual(Object.keys(s).sort(), ['answered', 'asked', 'perAnswer', 'recurring']);
  for (const a of s.perAnswer) {
    assert.deepEqual(Object.keys(a).sort(), ['firstFix', 'insufficient', 'number', 'question', 'scored', 'weakest']);
  }
  const src = fs.readFileSync(path.join(ROOT, 'public', 'mockset.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(src, /\.total\b|average|mean\b|rank|overall|improv|better than|worse than/i);
});

test('one download joins every scored report under a single title, with the label', () => {
  const md = M.joinMarkdown([
    { question: 'Q1?', markdown: '# Interview practice feedback\n\n## Practice score: 70 out of 100\n\nBody one.\n' },
    { question: 'Q2?', markdown: '' },
    { question: 'Q3?', markdown: '# Interview practice feedback\n\n## Fix these first\n\nBody three.\n' },
  ]);
  assert.match(md, /^# Mock interview practice: 2 answers\n/);
  assert.match(md, /Practice feedback, not a prediction of a real screening result/);
  assert.match(md, /# Answer 1 of 2\n\n## Interview practice feedback\n\n### Practice score: 70 out of 100/);
  assert.match(md, /# Answer 2 of 2\n\n## Interview practice feedback\n\n### Fix these first/);
  assert.equal(md.match(/^# /gm).length, 3, 'one title and one heading per answer');
  assert.equal(M.joinMarkdown([]), '');
  assert.equal(M.joinMarkdown(null), '');
  assert.match(M.joinMarkdown([{ markdown: 'Just text.' }]), /^# Mock interview practice: 1 answer\n/);
});

test('works on the real sample report', () => {
  const s = M.summarise([{ question: 'Q?', report: sample.report }]);
  assert.equal(s.answered, 1);
  assert.ok(s.perAnswer[0].weakest && s.perAnswer[0].weakest.max > 0);
  assert.equal(s.perAnswer[0].firstFix, sample.report.topTwoFixes[0]);
});
