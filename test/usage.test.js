'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createServer } = require('../server/index');
const { createLimiter } = require('../server/limits');
const { createUsage, parseAttempt, MAX_ATTEMPT } = require('../server/usage');

const TOKEN = 'test-stats-token-0123456789';
const QUESTIONS = [{ id: 'q1', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' }];
const TRANSCRIPT = { text: 'I led the team through a hard week and we shipped on time.', durationSec: 42.5, words: [] };
const REPORT = { total: 77, parts: {}, topTwoFixes: ['x', 'y'], notes: [] };
const AUDIO = Buffer.alloc(2000, 1).toString('base64');

test('parseAttempt accepts whole numbers 1..MAX and treats missing as null', () => {
  assert.equal(parseAttempt(undefined), null);
  assert.equal(parseAttempt(null), null);
  assert.equal(parseAttempt(1), 1);
  assert.equal(parseAttempt(MAX_ATTEMPT), MAX_ATTEMPT);
  for (const bad of [0, -1, 1.5, MAX_ATTEMPT + 1, '2', true, NaN, {}]) assert.equal(parseAttempt(bad), undefined, String(bad));
});

test('createUsage counts first answers, repeat answers and repeat visits', () => {
  const u = createUsage({ now: () => Date.UTC(2026, 10, 10) });
  for (const a of [1, 2, 3, 1, 1, 2, null]) u.record(a);
  assert.deepEqual(u.snapshot(), {
    since: '2026-11-10T00:00:00.000Z',
    scored: 7,
    firstAnswers: 3,
    repeatAnswers: 3,
    repeatVisits: 2,
    unknown: 1,
  });
  u.reset();
  assert.equal(u.snapshot().scored, 0);
});

test('the counter module stores numbers only: no Map, no Set, no arrays, no ip or pass', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'usage.js'), 'utf8');
  const code = src.replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /new (Map|Set|WeakMap)|\[\s*\]|\.push\(/);
  assert.doesNotMatch(code, /\b(ip|pass|question|transcript|headers)\b/i);
});

let server;
let base;
let usage;
const prevToken = process.env.STATS_TOKEN;

before(async () => {
  usage = createUsage();
  server = createServer({
    transcribe: async () => TRANSCRIPT,
    callLLM: async () => 'unused',
    scoreAnswer: async () => REPORT,
    questions: QUESTIONS,
    companies: [],
    limits: createLimiter({ limit: 50 }),
    usage,
    publicDir: __dirname,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (prevToken === undefined) delete process.env.STATS_TOKEN;
  else process.env.STATS_TOKEN = prevToken;
  await new Promise((resolve) => server.close(resolve));
});

function score(attempt) {
  const body = { question: 'q1', audioBase64: AUDIO, mimeType: 'audio/webm' };
  if (attempt !== undefined) body.attempt = attempt;
  return fetch(`${base}/api/score`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

test('a successful score records the attempt number; a bad attempt is rejected and not counted', async () => {
  usage.reset();
  assert.equal((await score(1)).status, 200);
  assert.equal((await score(2)).status, 200);
  assert.equal((await score()).status, 200);
  const bad = await score('two');
  assert.equal(bad.status, 400);
  const s = usage.snapshot();
  assert.equal(s.scored, 3);
  assert.equal(s.firstAnswers, 1);
  assert.equal(s.repeatVisits, 1);
  assert.equal(s.unknown, 1);
});

test('/api/stats does not exist without STATS_TOKEN, and needs the right bearer token', async () => {
  delete process.env.STATS_TOKEN;
  assert.equal((await fetch(`${base}/api/stats`)).status, 404);
  assert.equal((await fetch(`${base}/api/stats`, { headers: { Authorization: `Bearer ${TOKEN}` } })).status, 404);

  process.env.STATS_TOKEN = 'short';
  assert.equal((await fetch(`${base}/api/stats`, { headers: { Authorization: 'Bearer short' } })).status, 404);

  process.env.STATS_TOKEN = TOKEN;
  assert.equal((await fetch(`${base}/api/stats`)).status, 404);
  assert.equal((await fetch(`${base}/api/stats`, { headers: { Authorization: 'Bearer wrong-token-wrong-token' } })).status, 404);

  usage.reset();
  await score(1);
  await score(2);
  const ok = await fetch(`${base}/api/stats`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  const body = await ok.json();
  assert.equal(body.scored, 2);
  assert.equal(body.repeatVisits, 1);
  assert.match(body.note, /restart/);
  assert.deepEqual(Object.keys(body).sort(), ['firstAnswers', 'note', 'repeatAnswers', 'repeatVisits', 'scored', 'since', 'unknown']);

  const post = await fetch(`${base}/api/stats`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(post.status, 405);
});

test('the browser sends the attempt number and keeps it in a page variable only', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(app, /attempt: scoredThisVisit \+ 1/);
  // A single report counts in renderReport; a mock interview answer counts when it is marked.
  assert.match(app, /if \(!isSample && !into\) scoredThisVisit\+\+/);
  assert.equal(app.match(/scoredThisVisit\+\+/g).length, 2);
  const storageLines = app.split('\n').filter((l) => /localStorage|sessionStorage|document\.cookie/.test(l));
  assert.ok(!storageLines.some((l) => /scoredThisVisit|attempt/.test(l)));
});
