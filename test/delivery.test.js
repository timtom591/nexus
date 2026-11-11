'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { computeDelivery, HEDGES } = require('../server/scoring/delivery');
const { scoreAnswer } = require('../server/scoring/score');
const { reportToText } = require('../server/report-markdown');
const sample = require('../server/sample-report');

test('counts "I" and "we" forms exactly, including contractions and curly apostrophes', () => {
  const d = computeDelivery("I led it. I\u2019m sure we did. We've agreed, and I'd say I'll go. Wed is not counted. Ice is not counted either.");
  assert.equal(d.iCount, 4);
  assert.equal(d.weCount, 2);
});

test('counts hedging phrases as whole phrases, not across punctuation or inside longer words', () => {
  const d = computeDelivery('I think it was kind of late. Maybe. I thinker. Kind. Of course we sort, of did. To be honest I guess so, probably');
  const got = Object.fromEntries(d.hedges.map((h) => [h.phrase, h.count]));
  assert.deepEqual(got, { 'i think': 1, 'kind of': 1, maybe: 1, 'to be honest': 1, 'i guess': 1, probably: 1 });
  assert.equal(d.hedgeCount, 6);
  assert.ok(d.hedges[0].count >= d.hedges[d.hedges.length - 1].count);
});

test('empty, missing and non-text input give zeros', () => {
  for (const x of ['', undefined, null, 42]) {
    assert.deepEqual(computeDelivery(x), { iCount: 0, weCount: 0, hedgeCount: 0, hedges: [] });
  }
});

test('the hedge list stays short and has nothing about accent or grammar', () => {
  assert.ok(HEDGES.length <= 12);
  for (const h of HEDGES) assert.match(h, /^[a-z ]+$/);
});

test('scoreAnswer attaches delivery facts without changing the total', async () => {
  const text = 'I think we kind of fixed the pipeline together. I traced the failures to a flaky test and I rewrote it. ' +
    'We shipped on time and I learned to check the logs first every morning before standup.';
  const words = text.split(/\s+/).map((word, i) => ({ word, start: i * 0.4, end: i * 0.4 + 0.3 }));
  const transcript = { text, durationSec: words.length * 0.4, words };
  const sub = (score) => ({ score, quote: 'I traced the failures to a flaky test', tip: 'Be specific.' });
  const callLLM = async () => JSON.stringify({
    star: { situation: sub(3), action: sub(6), result: sub(4), takeaway: sub(2) },
    answersQuestion: { direct: sub(5), onTopic: sub(4), complete: sub(3) },
    values: sub(7), role: sub(7), offTopic: false, topTwoFixes: ['a', 'b'],
  });
  const report = await scoreAnswer({ question: { id: 'q', text: 'Q?' }, company: null, jobDescription: '', transcript, limitSec: 120 }, { callLLM });
  assert.deepEqual({ i: report.delivery.iCount, we: report.delivery.weCount }, { i: 4, we: 2 });
  const sum = report.parts.star.score + report.parts.answersQuestion.score + report.parts.fluency.score + report.parts.values.score + report.parts.role.score;
  assert.equal(report.total, sum);
});

test('the sample report and the text report carry delivery facts, worded as facts not marks', () => {
  const d = sample.report ? sample.report.delivery : sample.sample.report.delivery;
  assert.ok(d && d.iCount > 0);
  const rep = sample.report || sample.sample.report;
  const tr = sample.transcript || sample.sample.transcript;
  const text = reportToText(rep, { transcript: tr, question: 'Q?', company: null, fluencyMeasured: true, format: 'markdown', full: true });
  assert.match(text, /## Delivery facts/);
  assert.match(text, /These are facts, not marks/);
  assert.match(text, new RegExp(`You said "I" ${d.iCount} time`));
});

test('the page shows delivery facts as text and says they do not change the score', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(app, /Delivery facts/);
  assert.match(app, /they do not change your score/);
});
