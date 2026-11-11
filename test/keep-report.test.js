'use strict';

// v3.1: keep your report. /api/score returns the report as Markdown beside the JSON, so the browser
// can offer Copy and Download without a second request or anything stored.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createServer } = require('../server/index');
const { createLimiter } = require('../server/limits');
const { sample } = require('../server/sample-report');

const QUESTIONS = [{ id: 'q1', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' }];
const COMPANIES = [{ id: 'example-bank', name: 'Example Bank (example only)', values: ['Integrity'] }];
const SAID = 'I led the team through a hard week and we shipped on time.';
const TRANSCRIPT = { text: SAID, durationSec: 42.5, words: [] };

let publicDir;
let server;
let base;
let nextReport;

before(async () => {
  publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-keep-'));
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>Home</title>');
  server = createServer({
    transcribe: async () => TRANSCRIPT,
    callLLM: async () => 'unused',
    scoreAnswer: async () => nextReport,
    questions: QUESTIONS,
    companies: COMPANIES,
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

async function score(extra = {}) {
  const res = await fetch(`${base}/api/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: 'q1',
      audioBase64: Buffer.from('fake audio bytes').toString('base64'),
      mimeType: 'audio/webm',
      ...extra,
    }),
  });
  assert.equal(res.status, 200);
  return res.json();
}

test('the response carries the report as Markdown with the question, fixes and what was said', async () => {
  nextReport = sample.report;
  const data = await score({ companyId: 'example-bank' });
  assert.equal(typeof data.markdown, 'string');
  const md = data.markdown;
  assert.match(md, /^# Interview practice feedback/);
  assert.match(md, /\*\*Question:\*\* Tell me about a time you led a team\./);
  assert.match(md, /\*\*Company:\*\* Example Bank \(example only\)/);
  assert.match(md, /Practice feedback, not a prediction of a real screening result/);
  assert.match(md, /## Fix these first/);
  assert.ok(md.includes(sample.report.topTwoFixes[0]));
  assert.ok(md.trimEnd().endsWith(`## What you said (as transcribed)\n\n${SAID}`));
  assert.doesNotMatch(md, /undefined|NaN|\[object/);
});

test('typed values are named as typed, never as a company', async () => {
  nextReport = sample.report;
  const { markdown } = await score({ question: 'Why do you want this role?', companyValues: ['Integrity', 'Teamwork'] });
  assert.match(markdown, /\*\*Question:\*\* Why do you want this role\?/);
  assert.match(markdown, /Values you typed: Integrity, Teamwork/);
  assert.doesNotMatch(markdown, /\*\*Company:\*\*/);
});

test('a too-short answer still gets a plain text version', async () => {
  nextReport = { total: 0, insufficient: true, parts: {}, topTwoFixes: [], notes: ['Not enough to score. Try again with a longer answer.'] };
  const { markdown } = await score();
  assert.match(markdown, /Not enough to score/);
});

test('an odd report never breaks the response', async () => {
  nextReport = { total: 'x', parts: null, topTwoFixes: 7, notes: 'n' };
  const data = await score();
  assert.equal(typeof data.markdown, 'string');
  assert.deepEqual(data.report, nextReport);
});

test('the page shows the transcript and offers Copy and Download without storing anything', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(js, /appendKeep\(r\.body\)/);
  assert.match(js, /'Copy report'/);
  assert.match(js, /'Download report'/);
  assert.match(js, /We do not store your report/);
  const keep = js.slice(js.indexOf('function copyText'), js.indexOf('function renderReport'));
  assert.doesNotMatch(keep, /localStorage|sessionStorage|indexedDB|document\.cookie|fetch\(/);
});
