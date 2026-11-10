'use strict';

// /api/score accounting: reserve before paying, attempt caps, in-flight caps, early rejection,
// JSON-only cross-site guard, HSTS and request timeouts.

const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const { createServer } = require('../server/index');
const { createLimiter } = require('../server/limits');
const { createPass } = require('../server/pass');

const SECRET = 'test-secret-do-not-use-0123456789';
const NOW = Date.UTC(2026, 5, 15, 12, 0, 0);
const QUESTIONS = [{ id: 'q1', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' }];
const GOOD = { text: 'I led the team through a hard week and we shipped on time.', durationSec: 42, words: [] };
const SHORT = { text: 'Too short.', durationSec: 3, words: [] };
const REPORT = { total: 70, parts: {}, topTwoFixes: ['a', 'b'], notes: [] };

const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-hardening-'));
fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>x</title>');
const savedEnv = { TRUST_PROXY: process.env.TRUST_PROXY, PASS_SECRET: process.env.PASS_SECRET };
const open = [];

after(async () => {
  for (const s of open) await new Promise((resolve) => s.close(resolve));
  fs.rmSync(publicDir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

beforeEach(() => {
  delete process.env.TRUST_PROXY;
  delete process.env.PASS_SECRET;
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Starts a server with stubbed providers. opts: limiter, transcribeMs, transcript(), scoreMs,
// scoreError, maxInFlight, serverOptions.
async function start(opts = {}) {
  const calls = { transcribe: 0, score: 0 };
  const limiter = opts.limiter || createLimiter({ limit: 1, globalLimit: 100 });
  const server = createServer({
    transcribe: async () => {
      calls.transcribe += 1;
      if (opts.transcribeMs) await sleep(opts.transcribeMs);
      return opts.transcript ? opts.transcript() : GOOD;
    },
    callLLM: async () => 'unused',
    scoreAnswer: async () => {
      calls.score += 1;
      if (opts.scoreMs) await sleep(opts.scoreMs);
      if (opts.scoreError) throw new Error('model down');
      return REPORT;
    },
    questions: QUESTIONS,
    companies: [],
    limits: limiter,
    publicDir,
    now: () => NOW,
    maxInFlight: opts.maxInFlight,
    serverOptions: opts.serverOptions,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  open.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const body = JSON.stringify({
    question: 'q1',
    audioBase64: Buffer.from('fake audio bytes').toString('base64'),
    mimeType: 'audio/webm',
  });
  const post = (headers = {}) =>
    fetch(`${base}/api/score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body,
    });
  return { server, base, post, calls, limiter };
}

// ---- limiter unit tests ----

test('reserve checks and counts in one step; release refunds the result once, never the attempt', () => {
  const l = createLimiter({ limit: 1, globalLimit: 10 });
  const a = l.reserve('1.1.1.1');
  const b = l.reserve('1.1.1.1');
  assert.equal(a.allowed, true);
  assert.equal(a.remaining, 0);
  assert.equal(b.allowed, false);
  assert.equal(b.reason, 'limit');
  assert.equal(l.peekAttempts('1.1.1.1').remaining, 2, 'default attempts = max(3, 3 x 1)');
  a.release();
  a.release();
  assert.equal(l.peek('1.1.1.1').remaining, 1, 'refunded once');
  assert.equal(l.peekAttempts('1.1.1.1').remaining, 2, 'attempt not refunded');
  assert.equal(l.peekGlobal().remaining, 9, 'global attempt not refunded');
});

test('attempt caps: defaults, FREE_DAILY_ATTEMPTS override, pass = 3 x PASS_DAILY_LIMIT, global', () => {
  const saved = process.env.FREE_DAILY_ATTEMPTS;
  try {
    delete process.env.FREE_DAILY_ATTEMPTS;
    assert.equal(createLimiter({ limit: 0 }).peekAttempts('x').remaining, 3);
    assert.equal(createLimiter({ limit: 5 }).peekAttempts('x').remaining, 15);
    process.env.FREE_DAILY_ATTEMPTS = '7';
    assert.equal(createLimiter({ limit: 5 }).peekAttempts('x').remaining, 7);
  } finally {
    if (saved === undefined) delete process.env.FREE_DAILY_ATTEMPTS;
    else process.env.FREE_DAILY_ATTEMPTS = saved;
  }
  const l = createLimiter({ limit: 1, passLimit: 2, globalLimit: 2 });
  assert.equal(l.peekPassAttempts('p').remaining, 6);
  for (let i = 0; i < 6; i++) {
    const r = l.reservePass('p');
    assert.equal(r.allowed, true, `pass attempt ${i + 1}`);
    r.release();
  }
  assert.equal(l.reservePass('p').reason, 'attempts');
  assert.equal(l.peekGlobal().remaining, 2, 'passes do not use the global cap');
  l.reserve('a').release();
  l.reserve('b').release();
  assert.equal(l.reserve('c').reason, 'global', 'global counts attempts, refunds or not');
});

test('a release after the UTC day rolls over does not touch the new day', () => {
  let t = Date.UTC(2026, 0, 1, 23, 59, 0);
  const l = createLimiter({ limit: 2, now: () => t });
  const r = l.reserve('ip');
  t = Date.UTC(2026, 0, 2, 0, 0, 1);
  l.reserve('ip');
  r.release();
  assert.equal(l.peek('ip').remaining, 1);
});

// ---- server ----

test('parallel requests from one IP with a free limit of 1: exactly one 200, provider called once', async () => {
  const { post, calls } = await start({ transcribeMs: 150, maxInFlight: 10 });
  const results = await Promise.all(Array.from({ length: 5 }, () => post()));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 429, 429, 429, 429]);
  assert.equal(calls.transcribe, 1);
  assert.equal(calls.score, 1);
});

test('parallel requests from different IPs cannot overrun the global cap', async () => {
  process.env.TRUST_PROXY = '1';
  const limiter = createLimiter({ limit: 1, globalLimit: 1 });
  const { post, calls } = await start({ limiter, transcribeMs: 150, maxInFlight: 10 });
  const results = await Promise.all(
    Array.from({ length: 5 }, (_, i) => post({ 'x-forwarded-for': `203.0.113.${i + 1}` })),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 429, 429, 429, 429]);
  assert.equal(calls.transcribe, 1);
});

test('one request in flight per IP (429) and a global in-flight cap (503), cleared afterwards', async () => {
  process.env.TRUST_PROXY = '1';
  const limiter = createLimiter({ limit: 5, globalLimit: 100 });
  const { post, calls } = await start({ limiter, transcribeMs: 300, maxInFlight: 2 });
  const first = post({ 'x-forwarded-for': '203.0.113.1' });
  const second = post({ 'x-forwarded-for': '203.0.113.2' });
  await sleep(100);
  const sameIp = await post({ 'x-forwarded-for': '203.0.113.1' });
  assert.equal(sameIp.status, 429);
  assert.equal((await sameIp.json()).error, 'You already have an answer being scored. Please wait for it to finish.');
  const third = await post({ 'x-forwarded-for': '203.0.113.3' });
  assert.equal(third.status, 503);
  assert.equal((await third.json()).error, 'Nexus is busy right now. Please try again in a minute.');
  assert.equal((await first).status, 200);
  assert.equal((await second).status, 200);
  assert.equal(calls.transcribe, 2);
  assert.equal(limiter.peek('203.0.113.1').remaining, 4, 'the in-flight 429 used no allowance');
  assert.equal((await post({ 'x-forwarded-for': '203.0.113.1' })).status, 200, 'cleared after finishing');
  assert.equal((await post({ 'x-forwarded-for': '203.0.113.3' })).status, 200);
});

test('in-flight slot is cleared after a failure too', async () => {
  const { post } = await start({ scoreError: true });
  assert.equal((await post()).status, 502);
  assert.equal((await post()).status, 502, 'not "already being scored"');
});

test('a too-short recording refunds the free answer but uses an attempt', async () => {
  let transcript = SHORT;
  const { post, limiter } = await start({ transcript: () => transcript });
  const res = await post();
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /too short/i);
  assert.equal(limiter.peek('127.0.0.1').remaining, 1, 'free answer refunded');
  assert.equal(limiter.peekAttempts('127.0.0.1').remaining, 2, 'attempt used');
  assert.equal(limiter.peekGlobal().remaining, 99, 'global attempt used');
  transcript = GOOD;
  const ok = await post();
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('x-free-remaining'), '0');
});

test('a scoring failure refunds the free answer but uses an attempt', async () => {
  const { post, limiter } = await start({ scoreError: true });
  assert.equal((await post()).status, 502);
  assert.equal(limiter.peek('127.0.0.1').remaining, 1);
  assert.equal(limiter.peekAttempts('127.0.0.1').remaining, 2);
});

test('the attempt cap stops a loop of failing requests; the provider is not called after it', async () => {
  const { post, calls } = await start({ transcript: () => SHORT });
  for (let i = 0; i < 3; i++) assert.equal((await post()).status, 400, `attempt ${i + 1}`);
  assert.equal(calls.transcribe, 3);
  for (let i = 0; i < 3; i++) {
    const res = await post();
    assert.equal(res.status, 429);
    assert.equal((await res.json()).error, 'Too many attempts today. Please come back tomorrow.');
  }
  assert.equal(calls.transcribe, 3, 'no provider call past the cap');
});

test('a pass has its own attempt cap (3 x its daily limit) and one request in flight', async () => {
  process.env.PASS_SECRET = SECRET;
  const limiter = createLimiter({ limit: 1, passLimit: 1, globalLimit: 100 });
  const code = createPass({ id: 'pass-h', exp: '2026-12-31' }, SECRET);
  let transcript = SHORT;
  const { post, calls } = await start({ limiter, transcript: () => transcript, transcribeMs: 100 });
  for (let i = 0; i < 3; i++) assert.equal((await post({ 'x-pass-code': code })).status, 400);
  const capped = await post({ 'x-pass-code': code });
  assert.equal(capped.status, 429);
  assert.match((await capped.json()).error, /too many attempts/i);
  assert.equal(calls.transcribe, 3);

  limiter.reset();
  transcript = GOOD;
  const results = await Promise.all([post({ 'x-pass-code': code }), post({ 'x-pass-code': code })]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 429]);
});

test('POST /api/score and /api/pass/check need Content-Type: application/json (415 otherwise)', async () => {
  const { base, calls, limiter } = await start();
  for (const p of ['/api/score', '/api/pass/check']) {
    const plain = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
    assert.equal(plain.status, 415, p);
    const none = await fetch(`${base}${p}`, { method: 'POST', body: new Uint8Array([123, 125]) });
    assert.equal(none.status, 415, `${p} without a content type`);
    const charset = await fetch(`${base}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: '{}',
    });
    assert.notEqual(charset.status, 415, `${p}: JSON with a charset is accepted`);
  }
  assert.equal(calls.transcribe, 0);
  assert.equal(limiter.peek('127.0.0.1').remaining, 1);
});

test('Sec-Fetch-Site: cross-site is refused with 403; same-origin is fine', async () => {
  const { base, post, calls } = await start();
  const cross = await post({ 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(cross.status, 403);
  const check = await fetch(`${base}/api/pass/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
    body: '{}',
  });
  assert.equal(check.status, 403);
  assert.equal(calls.transcribe, 0);
  assert.equal((await post({ 'Sec-Fetch-Site': 'same-origin' })).status, 200);
});

test('the public client sends Content-Type: application/json on both POSTs', () => {
  const app = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'app.js'), 'utf8');
  for (const p of ['/api/pass/check', '/api/score']) {
    const at = app.indexOf(`fetch('${p}'`);
    assert.ok(at !== -1, p);
    const around = app.slice(Math.max(0, at - 300), at + 300);
    assert.match(around, /'Content-Type': 'application\/json'/, p);
  }
});

test('an over-limit IP is refused before the body is read', async () => {
  const { base, post, calls } = await start();
  assert.equal((await post()).status, 200);
  const { port } = new URL(base);
  const started = Date.now();
  const status = await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/score',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(9_000_000) },
    });
    req.on('response', (res) => {
      resolve(res.statusCode);
      res.resume();
      req.destroy();
    });
    req.on('error', (err) => {
      if (err.code !== 'ECONNRESET') reject(err);
    });
    req.write('{"question":"q1","audioBase64":"'); // and then never finishes
  });
  assert.equal(status, 429);
  assert.ok(Date.now() - started < 2000, 'answered without waiting for the body');
  assert.equal(calls.transcribe, 1);
});

test('HSTS is sent on API and static responses', async () => {
  const { base } = await start();
  for (const p of ['/api/health', '/']) {
    const res = await fetch(`${base}${p}`);
    assert.equal(res.headers.get('strict-transport-security'), 'max-age=15552000', p);
  }
});

test('the default server timeouts are 15 s for headers and 120 s for the request', async () => {
  const { server } = await start();
  assert.equal(server.headersTimeout, 15000);
  assert.equal(server.requestTimeout, 120000);
});

test('requestTimeout limits receiving the request, not how long the response takes', async () => {
  const serverOptions = { headersTimeout: 200, requestTimeout: 200, connectionsCheckingInterval: 25 };
  const limiter = createLimiter({ limit: 5, globalLimit: 100 });
  const { base, post } = await start({ limiter, scoreMs: 700, serverOptions });
  const slow = await post();
  assert.equal(slow.status, 200, 'a response slower than requestTimeout still completes');

  // A request whose body never finishes is cut off.
  const { port } = new URL(base);
  const status = await new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/score',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': '1000' },
    });
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', () => resolve('closed'));
    req.write('{');
  });
  assert.ok(status === 408 || status === 'closed', `stalled upload ended (${status})`);
  await sleep(50);
  assert.equal((await post()).status, 200, 'the stalled request freed its in-flight slot');
});
