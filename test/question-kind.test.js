'use strict';

// v5.3: honest labels for motivation and situational questions. The scoring prompt already tells
// the model to judge these by a concrete situation, a reasoned course of action, an expected
// result and a takeaway. The report now says so, instead of heading the card "STAR structure".
// The prompt itself must not change in this version: that waits for a real-key consistency run.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createServer } = require('../server/index');
const { createLimiter } = require('../server/limits');
const { buildPrompt } = require('../server/scoring/rubric');
const { reportToText, STRUCTURE_SUBS, STRUCTURE_NOTE } = require('../server/report-markdown');
const { sample } = require('../server/sample-report');

const ROOT = path.join(__dirname, '..');
const QUESTIONS = [
  { id: 'q-story', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' },
  { id: 'q-why', text: 'Why are you interested in this role?', skill: 'motivation', kind: 'motivation' },
  { id: 'q-what-if', text: 'A client is unhappy. What do you do first?', skill: 'judgement', kind: 'situational' },
];

let publicDir;
let server;
let base;

before(async () => {
  publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-kind-'));
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>Home</title>');
  server = createServer({
    transcribe: async () => ({ text: 'I led the team through a hard week and we shipped on time.', durationSec: 42.5, words: [] }),
    callLLM: async () => 'unused',
    scoreAnswer: async () => sample.report,
    questions: QUESTIONS,
    companies: [],
    limits: createLimiter({ limit: 50 }),
    publicDir,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(publicDir, { recursive: true, force: true });
});

async function score(question) {
  const res = await fetch(`${base}/api/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, audioBase64: Buffer.from('fake audio bytes').toString('base64'), mimeType: 'audio/webm' }),
  });
  assert.equal(res.status, 200);
  return res.json();
}

test('the response says what kind of question was answered', async () => {
  assert.equal((await score('q-story')).questionKind, 'behavioural');
  assert.equal((await score('q-why')).questionKind, 'motivation');
  assert.equal((await score('q-what-if')).questionKind, 'situational');
  assert.equal((await score('Why do you want to work in audit?')).questionKind, 'behavioural', 'a typed question keeps the story labels');
});

test('the downloaded report uses the structure labels for motivation and situational questions', async () => {
  for (const id of ['q-why', 'q-what-if']) {
    const { markdown } = await score(id);
    assert.match(markdown, /## Structure: \d+\/30/);
    assert.ok(markdown.includes(`*${STRUCTURE_NOTE}*`));
    for (const [, label] of STRUCTURE_SUBS) assert.ok(markdown.includes(`**${label}: `), label);
    assert.doesNotMatch(markdown, /STAR structure|Situation and task/);
  }
});

test('a past-experience question keeps the STAR labels exactly', async () => {
  const { markdown } = await score('q-story');
  assert.match(markdown, /## STAR structure: \d+\/30/);
  assert.match(markdown, /\*\*Situation and task: /);
  assert.ok(!markdown.includes(STRUCTURE_NOTE));
  assert.equal(reportToText(sample.report, { question: 'Q?' }), reportToText(sample.report, { question: 'Q?', kind: 'behavioural' }));
});

test('the labels only rename: marks, order and totals are the same in both versions', () => {
  const story = reportToText(sample.report, { question: 'Q?', kind: 'behavioural' });
  const why = reportToText(sample.report, { question: 'Q?', kind: 'motivation' });
  const marks = (md) => [...md.matchAll(/: (\d+)\/(\d+)/g)].map((m) => `${m[1]}/${m[2]}`);
  assert.deepEqual(marks(why), marks(story));
});

test('the structure labels match what the prompt asks the model to judge', () => {
  const { system } = buildPrompt({ question: QUESTIONS[1], transcript: { text: 'x', words: [] } });
  assert.match(system, /a concrete situation, a reasoned course of action, an expected result and a takeaway/);
  assert.deepEqual(STRUCTURE_SUBS.map(([key]) => key), ['situation', 'action', 'result', 'takeaway']);
});

test('the scoring prompt did not change in this version', () => {
  // v5.3 is labels only. Changing the prompt needs a real-key consistency run first (round 7).
  const { system } = buildPrompt({ question: 'Q?', transcript: { text: 'x', words: [] } });
  const digest = crypto.createHash('sha256').update(system.replace(/\r\n/g, '\n')).digest('hex');
  assert.equal(digest, PROMPT_SHA256, 'the system prompt changed: rerun scripts/consistency.js with a real key, then update this digest');
});

test('the page shows the same labels and note', () => {
  const js = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  assert.match(js, /renderReport\(r\.body\.report, \{ kind: r\.body\.questionKind \}\)/);
  for (const [, label] of STRUCTURE_SUBS) assert.ok(js.includes(`'${label}'`), label);
  assert.ok(js.includes(STRUCTURE_NOTE));
  assert.match(js, /partCard\('STAR structure'/);
});

const PROMPT_SHA256 = '563bfd24938cd903578a8d0d789c6b9e65ba61da8ae7d51349531df7eecd2062';
