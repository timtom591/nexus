'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createServer } = require('../server/index');
const { createLimiter } = require('../server/limits');

const QUESTIONS = [{ id: 'q1', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' }];
const REPORT = { total: 61, parts: {}, topTwoFixes: ['x', 'y'], notes: [] };

let publicDir;
let server;
let base;
let limiter;
let scored;
let durationSec;
let savedMax;

before(async () => {
  savedMax = process.env.MAX_AUDIO_SEC;
  delete process.env.MAX_AUDIO_SEC; // default 150, so the cut-off is 160 s
  publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-edge-'));
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>x</title>');
  limiter = createLimiter({ limit: 3 });
  server = createServer({
    transcribe: async () => ({ text: 'I led the team through a hard week.', durationSec, words: [] }),
    callLLM: async () => 'unused',
    scoreAnswer: async () => {
      scored += 1;
      return REPORT;
    },
    questions: QUESTIONS,
    companies: [],
    limits: limiter,
    publicDir,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(publicDir, { recursive: true, force: true });
  if (savedMax === undefined) delete process.env.MAX_AUDIO_SEC;
  else process.env.MAX_AUDIO_SEC = savedMax;
});

beforeEach(() => {
  scored = 0;
  durationSec = 60;
  limiter.reset();
});

function post() {
  return fetch(`${base}/api/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: 'q1',
      audioBase64: Buffer.from('fake audio bytes').toString('base64'),
      mimeType: 'audio/mp4',
    }),
  });
}

test('an over-long answer is rejected with 400, never scored, allowance refunded but attempt counted', async () => {
  durationSec = 200;
  const res = await post();
  assert.equal(res.status, 400);
  const { error } = await res.json();
  assert.match(error, /too long/i);
  assert.match(error, /150 seconds/);
  assert.equal(scored, 0, 'must not reach scoring');
  assert.equal(limiter.peek('127.0.0.1').remaining, 3, 'must not use an allowance');
  // Whisper was paid, so the attempt counts (and the global cap is an attempt cap).
  assert.equal(limiter.peekAttempts('127.0.0.1').remaining, 8, 'uses one attempt');
  assert.equal(limiter.peekGlobal().remaining, 199, 'uses one global attempt');
});

test('an in-range answer is accepted and counted', async () => {
  durationSec = 100;
  const res = await post();
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).report, REPORT);
  assert.equal(scored, 1);
  assert.equal(limiter.peek('127.0.0.1').remaining, 2);
});

test('maxAudioSec has 10 seconds of slack', async () => {
  durationSec = 160;
  assert.equal((await post()).status, 200, '150 + 10 is still fine');
  durationSec = 160.5;
  assert.equal((await post()).status, 400, 'just past the slack is rejected');
  assert.equal(scored, 1);
});

test('MAX_AUDIO_SEC from the environment moves the limit', async () => {
  process.env.MAX_AUDIO_SEC = '30';
  try {
    durationSec = 45;
    assert.equal((await post()).status, 400);
    durationSec = 40;
    assert.equal((await post()).status, 200);
  } finally {
    delete process.env.MAX_AUDIO_SEC;
  }
});

test('the page keeps the strict CSP: no inline scripts, styles or style attributes', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(!/<style[\s>]/i.test(html), 'no <style> block');
  assert.ok(!/\sstyle\s*=/i.test(html), 'no style attribute');
  assert.ok(!/<script(?![^>]*\ssrc=)[^>]*>/i.test(html), 'no inline <script>');
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(!/\.style\.cssText|setAttribute\(\s*['"]style['"]/.test(js), 'no inline styles from script');
});
