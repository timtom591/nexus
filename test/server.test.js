'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createServer, parseEnv } = require('../server/index');
const { createLimiter } = require('../server/limits');

const QUESTIONS = [{ id: 'q1', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' }];
const COMPANIES = [{ id: 'example-bank', name: 'Example Bank', values: ['a', 'b', 'c', 'd'] }];
const TRANSCRIPT = { text: 'I led the team through a hard week and we shipped on time.', durationSec: 42.5, words: [] };
const REPORT = { total: 77, parts: {}, topTwoFixes: ['x', 'y'], notes: [] };

let publicDir;
let server;
let base;
let calls;
let behaviour;
let limiter;

function makeServer() {
  return createServer({
    transcribe: async (buf, mime) => {
      calls.transcribe.push({ bytes: buf.length, mime });
      if (behaviour.transcribeError) throw behaviour.transcribeError;
      return behaviour.transcript || TRANSCRIPT;
    },
    callLLM: async () => 'unused',
    scoreAnswer: async (input) => {
      calls.score.push(input);
      if (behaviour.scoreError) throw behaviour.scoreError;
      return REPORT;
    },
    questions: QUESTIONS,
    companies: COMPANIES,
    limits: limiter,
    publicDir,
  });
}

before(async () => {
  publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-public-'));
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>Home page</title>');
  fs.writeFileSync(path.join(publicDir, 'styles.css'), 'body{margin:0}');
  fs.writeFileSync(path.join(publicDir, 'app.js'), 'console.log(1)');
  limiter = createLimiter({ limit: 3 });
  calls = { transcribe: [], score: [] };
  behaviour = {};
  server = makeServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(publicDir, { recursive: true, force: true });
});

beforeEach(() => {
  calls.transcribe.length = 0;
  calls.score.length = 0;
  behaviour = {};
  limiter.reset();
});

const goodBody = (extra = {}) => ({
  question: 'q1',
  audioBase64: Buffer.from('fake audio bytes').toString('base64'),
  mimeType: 'audio/webm;codecs=opus',
  ...extra,
});

function postScore(body, raw) {
  return fetch(`${base}/api/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw !== undefined ? raw : JSON.stringify(body),
  });
}

function rawGet(pathAndQuery) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + pathAndQuery, { method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('GET /api/config returns questions, companies, timings and modes', async () => {
  const res = await fetch(`${base}/api/config`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  const cfg = await res.json();
  assert.deepEqual(cfg.questions, QUESTIONS);
  assert.deepEqual(cfg.companies, COMPANIES);
  assert.equal(cfg.defaultLimitSec, 120);
  assert.equal(cfg.prepSec, 30);
  assert.ok(cfg.mode && 'transcribe' in cfg.mode && 'llm' in cfg.mode);
  assert.deepEqual(cfg.limits, { maxAudioBytes: 9_000_000, minAudioSec: 10, maxAudioSec: 150 });
});

test('GET /api/health returns ok', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal((await fetch(`${base}/api/health`, { method: 'POST' })).status, 405);
});

test('GET /api/sample-report returns the fixed sample without calling providers or counting', async () => {
  const res = await fetch(`${base}/api/sample-report`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.sample, true);
  assert.equal(typeof data.report.total, 'number');
  assert.equal(typeof data.transcript.text, 'string');
  assert.equal(typeof data.transcript.durationSec, 'number');
  assert.equal(calls.transcribe.length, 0);
  assert.equal(calls.score.length, 0);
  assert.equal(limiter.peek('127.0.0.1').remaining, 3);
});

test('audio shorter than minAudioSec gives 400 and is not counted', async () => {
  behaviour.transcript = { text: 'Too short.', durationSec: 4.2, words: [] };
  const res = await postScore(goodBody());
  assert.equal(res.status, 400);
  const { error } = await res.json();
  assert.match(error, /too short/i);
  assert.equal(calls.score.length, 0, 'must not reach scoring');
  assert.equal(limiter.peek('127.0.0.1').remaining, 3, 'must not use an allowance');
});

test('global daily cap is an attempt cap: busy-today 429, failures count too', async () => {
  const globalLimiter = createLimiter({ limit: 10, globalLimit: 2 });
  const srv = createServer({
    transcribe: async () => TRANSCRIPT,
    callLLM: async () => 'unused',
    scoreAnswer: async () => {
      if (behaviour.scoreError) throw behaviour.scoreError;
      return REPORT;
    },
    questions: QUESTIONS,
    companies: COMPANIES,
    limits: globalLimiter,
    publicDir,
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${srv.address().port}/api/score`;
  const post = () =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(goodBody()) });
  try {
    behaviour.scoreError = new Error('model down');
    assert.equal((await post()).status, 502);
    // A failed run still paid a provider, so it uses the global (attempt) cap.
    assert.equal(globalLimiter.peekGlobal().remaining, 1, 'failures are counted as attempts');
    behaviour = {};
    assert.equal((await post()).status, 200);
    const blocked = await post();
    assert.equal(blocked.status, 429);
    assert.match((await blocked.json()).error, /busy today.*tomorrow/i);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test('global limiter is shared across IPs and resets on a new UTC day', () => {
  let t = Date.UTC(2026, 0, 1, 23, 59, 0);
  const l = createLimiter({ limit: 5, globalLimit: 2, now: () => t });
  assert.equal(l.checkAndCount('1.1.1.1').allowed, true);
  assert.equal(l.checkAndCount('2.2.2.2').allowed, true);
  assert.equal(l.peekGlobal().allowed, false);
  assert.equal(l.checkAndCount('3.3.3.3').allowed, false);
  t = Date.UTC(2026, 0, 2, 0, 0, 1);
  assert.equal(l.peekGlobal().remaining, 2);
  assert.equal(l.checkAndCount('3.3.3.3').allowed, true);
});

test('GLOBAL_DAILY_LIMIT env var sets the cap, default 200', () => {
  const saved = process.env.GLOBAL_DAILY_LIMIT;
  try {
    delete process.env.GLOBAL_DAILY_LIMIT;
    assert.equal(createLimiter().peekGlobal().remaining, 200);
    process.env.GLOBAL_DAILY_LIMIT = '7';
    assert.equal(createLimiter().peekGlobal().remaining, 7);
  } finally {
    if (saved === undefined) delete process.env.GLOBAL_DAILY_LIMIT;
    else process.env.GLOBAL_DAILY_LIMIT = saved;
  }
});

test('Whisper request includes the filler-nudging prompt', async () => {
  const savedKey = process.env.OPENAI_API_KEY;
  const savedFetch = global.fetch;
  let seen;
  process.env.OPENAI_API_KEY = 'sk-test-not-real';
  global.fetch = async (url, init) => {
    seen = { url, init };
    return {
      ok: true,
      json: async () => ({ text: 'Um, hello there', duration: 3, words: [{ word: 'Um', start: 0, end: 0.4 }] }),
    };
  };
  try {
    const tp = require('../server/providers/transcribe');
    const t = await tp.transcribe(Buffer.from('x'), 'audio/webm');
    assert.equal(t.text, 'Um, hello there');
    assert.ok(seen.init.body instanceof FormData);
    const prompt = seen.init.body.get('prompt');
    assert.equal(typeof prompt, 'string');
    assert.match(prompt, /\bumm?\b/i);
    assert.match(prompt, /\buh\b/i);
    assert.equal(seen.init.body.get('model'), 'whisper-1');
  } finally {
    global.fetch = savedFetch;
    if (savedKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = savedKey;
  }
});

test('POST /api/score happy path returns report and transcript', async () => {
  const res = await postScore(goodBody({ companyId: 'example-bank', jobDescription: ' Analyst role ', limitSec: 90 }));
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data.report, REPORT);
  assert.deepEqual(data.transcript, { text: TRANSCRIPT.text, durationSec: TRANSCRIPT.durationSec });
  assert.equal(calls.transcribe.length, 1);
  assert.equal(calls.transcribe[0].mime, 'audio/webm');
  assert.equal(calls.transcribe[0].bytes, 'fake audio bytes'.length);
  const input = calls.score[0];
  assert.equal(input.question.id, 'q1');
  assert.equal(input.company.id, 'example-bank');
  assert.equal(input.jobDescription, 'Analyst role');
  assert.equal(input.limitSec, 90);
  assert.equal(input.transcript, TRANSCRIPT);
});

test('free-text question and no company still work', async () => {
  const res = await postScore(goodBody({ question: 'Why do you want this job?' }));
  assert.equal(res.status, 200);
  assert.equal(calls.score[0].question.text, 'Why do you want this job?');
  assert.equal(calls.score[0].company, null);
  assert.equal(calls.score[0].limitSec, 120);
});

test('invalid JSON gives 400', async () => {
  const res = await postScore(null, '{not json');
  assert.equal(res.status, 400);
  assert.equal(typeof (await res.json()).error, 'string');
  assert.equal(calls.transcribe.length, 0);
});

test('missing or bad fields give 400', async () => {
  const cases = [
    {},
    goodBody({ question: undefined }),
    goodBody({ question: '   ' }),
    goodBody({ audioBase64: undefined }),
    goodBody({ audioBase64: '!!!not base64!!!' }),
    goodBody({ mimeType: undefined }),
    goodBody({ mimeType: 'application/x-evil' }),
    goodBody({ companyId: 'nope' }),
    goodBody({ limitSec: 'long' }),
  ];
  for (const body of cases) {
    const res = await postScore(body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
    assert.equal(typeof (await res.json()).error, 'string');
  }
  const arr = await postScore(null, '[]');
  assert.equal(arr.status, 400);
  assert.equal(calls.transcribe.length, 0);
});

test('body over 12 MB gives 413', async () => {
  const big = JSON.stringify({ ...goodBody(), audioBase64: 'A'.repeat(13 * 1024 * 1024) });
  const res = await postScore(null, big);
  assert.equal(res.status, 413);
  assert.equal(typeof (await res.json()).error, 'string');
  assert.equal(calls.transcribe.length, 0);
});

test('daily limit gives 429 and only successful scoring counts', async () => {
  // A failed scoring must not use up an allowance.
  behaviour.scoreError = new Error('model down');
  assert.equal((await postScore(goodBody())).status, 502);
  assert.equal((await postScore(goodBody())).status, 502);
  assert.equal((await postScore(goodBody())).status, 502);
  behaviour = {};

  for (let i = 0; i < 3; i++) {
    const ok = await postScore(goodBody());
    assert.equal(ok.status, 200, `request ${i + 1}`);
  }
  const blocked = await postScore(goodBody());
  assert.equal(blocked.status, 429);
  assert.equal(typeof (await blocked.json()).error, 'string');
  assert.equal(calls.transcribe.length, 3 + 3, 'blocked request must not reach the providers');
});

test('limiter counts per IP and resets on a new UTC day', () => {
  let t = Date.UTC(2026, 0, 1, 23, 59, 0);
  const l = createLimiter({ limit: 2, now: () => t });
  assert.deepEqual(l.checkAndCount('1.1.1.1'), { allowed: true, remaining: 1 });
  assert.deepEqual(l.checkAndCount('1.1.1.1'), { allowed: true, remaining: 0 });
  assert.deepEqual(l.checkAndCount('1.1.1.1'), { allowed: false, remaining: 0 });
  assert.equal(l.checkAndCount('2.2.2.2').allowed, true);
  assert.equal(l.peek('1.1.1.1').allowed, false);
  t = Date.UTC(2026, 0, 2, 0, 0, 1);
  assert.deepEqual(l.checkAndCount('1.1.1.1'), { allowed: true, remaining: 1 });
});

test('static files are served with the right content type', async () => {
  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /^text\/html/);
  assert.match(await home.text(), /Home page/);

  const css = await fetch(`${base}/styles.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css/);

  const js = await fetch(`${base}/app.js?v=2`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /^text\/javascript/);

  assert.equal((await fetch(`${base}/missing.png`)).status, 404);
});

test('path traversal attempts are rejected', async () => {
  const attempts = [
    '/../package.json',
    '/..%2fpackage.json',
    '/%2e%2e/package.json',
    '/%2e%2e%2f%2e%2e%2fpackage.json',
    '/..\\package.json',
    '/..%5cpackage.json',
    '/styles.css/../../package.json',
    '/%00',
    '/%',
  ];
  for (const p of attempts) {
    const r = await rawGet(p);
    assert.ok([400, 403, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.ok(!r.body.includes('"nexus"'), `${p} leaked a file`);
  }
});

test('provider failures give 502 with no stack trace or secrets', async () => {
  const secret = 'sk-live-SECRET123';
  for (const which of ['transcribeError', 'scoreError']) {
    behaviour = { [which]: new Error(`upstream blew up with key ${secret}`) };
    const res = await postScore(goodBody());
    assert.equal(res.status, 502);
    const text = await res.text();
    assert.equal(typeof JSON.parse(text).error, 'string');
    assert.ok(!text.includes(secret), 'body must not echo provider error text');
    assert.ok(!/\bat\s.+\(.*:\d+:\d+\)/.test(text), 'no stack frames');
    assert.ok(!text.includes('server.test.js') && !text.includes('node:internal'));
  }
});

test('unknown API route 404 and wrong method 405', async () => {
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
  assert.equal((await fetch(`${base}/api/score`)).status, 405);
  assert.equal((await fetch(`${base}/api/config`, { method: 'POST' })).status, 405);
});

test('mock providers work with no API keys', async () => {
  const saved = { o: process.env.OPENAI_API_KEY, a: process.env.ANTHROPIC_API_KEY };
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const tp = require('../server/providers/transcribe');
    const llm = require('../server/providers/llm');
    assert.equal(tp.mode, 'mock');
    assert.equal(llm.mode, 'mock');

    const t = await tp.transcribe(Buffer.from('x'), 'audio/webm');
    assert.ok(t.durationSec >= 55 && t.durationSec <= 65, `duration ${t.durationSec}`);
    const fillers = t.words.filter((w) => ['um', 'uh'].includes(w.word.toLowerCase()));
    assert.ok(fillers.length >= 2);
    let longest = 0;
    for (let i = 1; i < t.words.length; i++) longest = Math.max(longest, t.words[i].start - t.words[i - 1].end);
    assert.ok(longest > 3, `longest pause ${longest}`);
    for (const w of t.words) assert.ok(w.end >= w.start);

    const raw = await llm.callLLM({ system: 's', user: 'u' });
    const report = JSON.parse(raw);
    const subs = [
      ...Object.values(report.star),
      ...Object.values(report.answersQuestion),
      report.values,
      report.role,
    ];
    assert.equal(subs.length, 9);
    for (const s of subs) {
      assert.equal(typeof s.score, 'number');
      assert.ok(t.text.includes(s.quote), 'quote must come from the mock transcript');
      assert.equal(typeof s.tip, 'string');
    }
    assert.equal(report.topTwoFixes.length, 2);
  } finally {
    if (saved.o !== undefined) process.env.OPENAI_API_KEY = saved.o;
    if (saved.a !== undefined) process.env.ANTHROPIC_API_KEY = saved.a;
  }
});

test('parseEnv reads KEY=VALUE lines and ignores comments', () => {
  const env = parseEnv('# comment\nPORT=4000\nEMPTY=\nQ="a b"\n  SPACED = x # trailing\nbad line\n');
  assert.deepEqual(env, { PORT: '4000', EMPTY: '', Q: 'a b', SPACED: 'x' });
});
