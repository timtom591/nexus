'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { createPass, verifyPass } = require('../server/pass');
const { createServer } = require('../server/index');
const { createLimiter } = require('../server/limits');

const SECRET = 'test-secret-do-not-use-0123456789';
const NOW = Date.UTC(2026, 5, 15, 12, 0, 0); // 2026-06-15 12:00 UTC
const ENV_KEYS = [
  'PASS_SECRET',
  'PAYMENT_LINK_URL',
  'PRICE_LABEL',
  'CONTACT_EMAIL',
  'PASS_DAILY_LIMIT',
  'FREE_DAILY_LIMIT',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'REVOKED_PASS_IDS',
];

function withEnv(vars, fn) {
  const saved = {};
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, vars);
  const restore = () => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
  let result;
  try {
    result = fn();
  } catch (err) {
    restore();
    throw err;
  }
  if (result && typeof result.then === 'function') return result.finally(restore);
  restore();
  return result;
}

// ---- pass.js ----

test('sign and verify round trip', () => {
  const code = createPass({ id: 'abc123', exp: '2026-07-01' }, SECRET);
  assert.match(code, /^NX1-[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(verifyPass(code, SECRET, NOW), { valid: true, id: 'abc123', exp: '2026-07-01' });
});

test('payload is base64url JSON {id, exp} and the signature is 22 chars of HMAC-SHA256', () => {
  const crypto = require('node:crypto');
  const code = createPass({ id: 'p1', exp: '2026-07-01' }, SECRET);
  const [head, sig] = code.slice(4).split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url').toString('utf8')), { id: 'p1', exp: '2026-07-01' });
  assert.equal(sig, crypto.createHmac('sha256', SECRET).update(head).digest('base64url').slice(0, 22));
});

test('tampered payload is rejected as bad-signature', () => {
  const code = createPass({ id: 'abc123', exp: '2026-07-01' }, SECRET);
  const [head, sig] = code.slice(4).split('.');
  const forged = Buffer.from(JSON.stringify({ id: 'abc123', exp: '2099-01-01' })).toString('base64url');
  assert.deepEqual(verifyPass(`NX1-${forged}.${sig}`, SECRET, NOW), { valid: false, reason: 'bad-signature' });
  assert.notEqual(forged, head);
});

test('tampered signature is rejected as bad-signature', () => {
  const code = createPass({ id: 'abc123', exp: '2026-07-01' }, SECRET);
  const last = code.slice(-1);
  const flipped = code.slice(0, -1) + (last === 'A' ? 'B' : 'A');
  assert.deepEqual(verifyPass(flipped, SECRET, NOW), { valid: false, reason: 'bad-signature' });
});

test('wrong secret is rejected as bad-signature', () => {
  const code = createPass({ id: 'abc123', exp: '2026-07-01' }, SECRET);
  assert.deepEqual(verifyPass(code, 'another-secret-of-at-least-32-chars!', NOW), { valid: false, reason: 'bad-signature' });
});

test('expiry is date-only: valid through the end of the exp day UTC, expired the day after', () => {
  const code = createPass({ id: 'x', exp: '2026-06-15' }, SECRET);
  assert.equal(verifyPass(code, SECRET, Date.UTC(2026, 5, 15, 0, 0, 0)).valid, true);
  assert.equal(verifyPass(code, SECRET, Date.UTC(2026, 5, 15, 23, 59, 59, 999)).valid, true);
  assert.equal(verifyPass(code, SECRET, new Date(Date.UTC(2026, 5, 15, 23, 59, 59))).valid, true);
  const late = verifyPass(code, SECRET, Date.UTC(2026, 5, 16, 0, 0, 0));
  assert.equal(late.valid, false);
  assert.equal(late.reason, 'expired');
  assert.equal(verifyPass(code, SECRET, '2026-06-16T00:00:00Z').reason, 'expired');
});

test('malformed inputs give reason malformed and never throw', () => {
  const good = createPass({ id: 'abc', exp: '2026-07-01' }, SECRET);
  const badPayload = (obj) => {
    const head = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)).toString('base64url');
    const sig = require('node:crypto').createHmac('sha256', SECRET).update(head).digest('base64url').slice(0, 22);
    return `NX1-${head}.${sig}`;
  };
  const cases = [
    undefined,
    null,
    42,
    {},
    '',
    '   ',
    'garbage',
    'NX1-',
    'NX1-abc',
    'NX1-abc.',
    'NX1-.abcdefghijklmnopqrstuv',
    'NX2-' + good.slice(4),
    good.slice(4),
    good + 'extra.part',
    good.replace('.', ''),
    'NX1-abc.short',
    'x'.repeat(5000),
    badPayload('not json'),
    badPayload([]),
    badPayload({ id: 5, exp: '2026-07-01' }),
    badPayload({ id: '', exp: '2026-07-01' }),
    badPayload({ id: 'a', exp: '2026-13-45' }),
    badPayload({ id: 'a', exp: '2026-07-01T00:00:00Z' }),
    badPayload({ id: 'a' }),
  ];
  for (const c of cases) {
    const r = verifyPass(c, SECRET, NOW);
    assert.equal(r.valid, false, String(c).slice(0, 40));
    assert.equal(r.reason, 'malformed', String(c).slice(0, 40));
  }
});

test('passes are disabled when there is no secret', () => {
  const code = createPass({ id: 'abc', exp: '2026-07-01' }, SECRET);
  for (const s of [undefined, null, '']) {
    assert.deepEqual(verifyPass(code, s, NOW), { valid: false, reason: 'disabled' });
  }
});

test('createPass rejects bad input', () => {
  assert.throws(() => createPass({ id: '', exp: '2026-07-01' }, SECRET), TypeError);
  assert.throws(() => createPass({ id: 'a', exp: '07/01/2026' }, SECRET), TypeError);
  assert.throws(() => createPass({ id: 'a', exp: '2026-02-30' }, SECRET), TypeError);
  assert.throws(() => createPass({ id: 'a', exp: '2026-07-01' }, ''), TypeError);
});

// ---- limits ----

test('per-pass counting is keyed by pass id, per UTC day, separate from IP counts', () => {
  let t = Date.UTC(2026, 0, 1, 23, 59, 0);
  const l = createLimiter({ limit: 1, passLimit: 2, now: () => t });
  assert.deepEqual(l.peekPass('a'), { allowed: true, remaining: 2 });
  assert.deepEqual(l.countPass('a'), { allowed: true, remaining: 1 });
  assert.deepEqual(l.countPass('a'), { allowed: true, remaining: 0 });
  assert.deepEqual(l.countPass('a'), { allowed: false, remaining: 0 });
  assert.equal(l.peekPass('a').allowed, false);
  assert.equal(l.peekPass('b').remaining, 2, 'other passes are independent');
  assert.equal(l.peek('1.1.1.1').remaining, 1, 'IP counts untouched');
  assert.equal(l.peekGlobal().remaining, 200, 'global count untouched');
  t = Date.UTC(2026, 0, 2, 0, 0, 1);
  assert.deepEqual(l.peekPass('a'), { allowed: true, remaining: 2 });
});

test('PASS_DAILY_LIMIT defaults to 40 and can be set', () => {
  withEnv({}, () => assert.equal(createLimiter().peekPass('a').remaining, 40));
  withEnv({ PASS_DAILY_LIMIT: '3' }, () => assert.equal(createLimiter().peekPass('a').remaining, 3));
});

test('free limit defaults: 5 in demo mode, 1 with a real key, FREE_DAILY_LIMIT wins', () => {
  withEnv({}, () => assert.equal(createLimiter().peek('ip').remaining, 5));
  withEnv({ ANTHROPIC_API_KEY: 'sk-ant-test' }, () => assert.equal(createLimiter().peek('ip').remaining, 1));
  withEnv({ OPENAI_API_KEY: 'sk-test' }, () => assert.equal(createLimiter().peek('ip').remaining, 1));
  withEnv({ ANTHROPIC_API_KEY: '   ', OPENAI_API_KEY: '' }, () => assert.equal(createLimiter().peek('ip').remaining, 5));
  withEnv({ ANTHROPIC_API_KEY: 'sk-ant-test', FREE_DAILY_LIMIT: '4' }, () =>
    assert.equal(createLimiter().peek('ip').remaining, 4),
  );
  withEnv({ FREE_DAILY_LIMIT: '2' }, () => assert.equal(createLimiter().peek('ip').remaining, 2));
});

// ---- server ----

const QUESTIONS = [{ id: 'q1', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' }];
const TRANSCRIPT = { text: 'I led the team through a hard week and we shipped on time.', durationSec: 42.5, words: [] };
const REPORT = { total: 77, parts: {}, topTwoFixes: ['x', 'y'], notes: [] };

let publicDir;
let server;
let base;
let limiter;
let scoreCalls;

before(async () => {
  publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-pass-public-'));
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>Home</title>');
  limiter = createLimiter({ limit: 1, passLimit: 2, globalLimit: 1 });
  scoreCalls = 0;
  server = createServer({
    transcribe: async () => TRANSCRIPT,
    callLLM: async () => 'unused',
    scoreAnswer: async () => {
      scoreCalls += 1;
      return REPORT;
    },
    questions: QUESTIONS,
    companies: [],
    limits: limiter,
    publicDir,
    now: () => NOW,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(publicDir, { recursive: true, force: true });
});

beforeEach(() => {
  limiter.reset();
  scoreCalls = 0;
});

const goodBody = () => ({
  question: 'q1',
  audioBase64: Buffer.from('fake audio bytes').toString('base64'),
  mimeType: 'audio/webm',
});

function postScore(code) {
  const headers = { 'Content-Type': 'application/json' };
  if (code !== undefined) headers['x-pass-code'] = code;
  return fetch(`${base}/api/score`, { method: 'POST', headers, body: JSON.stringify(goodBody()) });
}

function postCheck(body) {
  return fetch(`${base}/api/pass/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const goodPass = (id = 'pass-1') => createPass({ id, exp: '2026-12-31' }, SECRET);

test('POST /api/pass/check: valid pass reports expiry and remainingToday', () =>
  withEnv({ PASS_SECRET: SECRET }, async () => {
    const code = goodPass();
    const res = await postCheck({ code });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { valid: true, expires: '2026-12-31', remainingToday: 2 });

    limiter.countPass('pass-1');
    assert.equal((await (await postCheck({ code })).json()).remainingToday, 1);
  }));

test('POST /api/pass/check: invalid, expired, tampered and disabled give valid false with a reason', async () => {
  await withEnv({ PASS_SECRET: SECRET }, async () => {
    const expired = createPass({ id: 'old', exp: '2026-06-14' }, SECRET);
    const tampered = goodPass().slice(0, -2) + 'AA';
    for (const [code, reason] of [
      [expired, 'expired'],
      [tampered, 'bad-signature'],
      ['nonsense', 'malformed'],
      [123, 'malformed'],
      [undefined, 'malformed'],
    ]) {
      const res = await postCheck({ code });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { valid: false, reason });
    }
    assert.equal((await postCheck('{nope')).status, 400);
    assert.equal((await postCheck('[]')).status, 400);
    assert.equal((await fetch(`${base}/api/pass/check`)).status, 405);
  });
  await withEnv({}, async () => {
    const res = await postCheck({ code: goodPass() });
    assert.deepEqual(await res.json(), { valid: false, reason: 'disabled' });
  });
});

test('a valid pass bypasses the per-IP limit and the global cap, and is held to PASS_DAILY_LIMIT', () =>
  withEnv({ PASS_SECRET: SECRET }, async () => {
    // Use up the free tier and the global cap first.
    const free = await postScore();
    assert.equal(free.status, 200);
    assert.equal(free.headers.get('x-free-remaining'), '0');
    assert.equal((await postScore()).status, 429, 'free tier is exhausted');

    const code = goodPass();
    const first = await postScore(code);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('x-pass-remaining'), '1');
    assert.deepEqual((await first.json()).report, REPORT);
    assert.equal((await postScore(code)).status, 200);

    const blocked = await postScore(code);
    assert.equal(blocked.status, 429);
    assert.match((await blocked.json()).error, /pass/i);

    // Another pass has its own allowance.
    assert.equal((await postScore(goodPass('pass-2'))).status, 200);
    assert.equal(scoreCalls, 1 + 2 + 1);
    assert.equal(limiter.peekGlobal().remaining, 0, 'pass use does not touch the global count');
  }));

test('pass use is counted only on successful scoring', async () => {
  const failing = createServer({
    transcribe: async () => TRANSCRIPT,
    callLLM: async () => 'unused',
    scoreAnswer: async () => {
      throw new Error('model down');
    },
    questions: QUESTIONS,
    companies: [],
    limits: limiter,
    publicDir,
  });
  await new Promise((resolve) => failing.listen(0, '127.0.0.1', resolve));
  try {
    await withEnv({ PASS_SECRET: SECRET }, async () => {
      const res = await fetch(`http://127.0.0.1:${failing.address().port}/api/score`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-pass-code': goodPass() },
        body: JSON.stringify(goodBody()),
      });
      assert.equal(res.status, 502);
      assert.equal(limiter.peekPass('pass-1').remaining, 2);
    });
  } finally {
    await new Promise((resolve) => failing.close(resolve));
  }
});

test('an invalid pass returns 401 and does not fall back to the free tier', () =>
  withEnv({ PASS_SECRET: SECRET }, async () => {
    const expired = createPass({ id: 'old', exp: '2026-06-14' }, SECRET);
    const tampered = goodPass().slice(0, -2) + 'AA';
    const wrongSecret = createPass({ id: 'z', exp: '2026-12-31' }, 'other-secret-of-at-least-32-characters');
    for (const code of [expired, tampered, wrongSecret, 'garbage', 'x'.repeat(2000)]) {
      const res = await postScore(code);
      assert.equal(res.status, 401);
      const text = await res.text();
      assert.equal(typeof JSON.parse(text).error, 'string');
      assert.ok(!text.includes(code), 'error body must not echo the code');
      assert.ok(!text.includes(SECRET), 'error body must not contain the secret');
    }
    assert.equal(scoreCalls, 0);
    assert.equal(limiter.peek('127.0.0.1').remaining, 1, 'free allowance untouched');
    assert.equal((await postScore()).status, 200, 'no header: free tier still works unchanged');
  }));

test('a pass code sent while passes are disabled gives 401, not the free tier', () =>
  withEnv({}, async () => {
    const res = await postScore(goodPass());
    assert.equal(res.status, 401);
    assert.equal(scoreCalls, 0);
  }));

test('pass codes and the secret are never logged', () =>
  withEnv({ PASS_SECRET: SECRET }, async () => {
    const logged = [];
    const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info };
    for (const k of Object.keys(saved)) console[k] = (...args) => logged.push(args.map(String).join(' '));
    try {
      const code = goodPass();
      await postScore(code);
      await postScore('bad-' + code);
      await postCheck({ code });
      await postCheck({ code: 'bad-' + code });
    } finally {
      Object.assign(console, saved);
    }
    const all = logged.join('\n');
    assert.ok(!all.includes(SECRET));
    assert.ok(!all.includes(goodPass().slice(4, 20)));
  }));

test('/api/config includes passes and contactEmail', async () => {
  await withEnv({}, async () => {
    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert.deepEqual(cfg.passes, { enabled: false, paymentUrl: '', priceLabel: '£15', refundDays: 7 });
    assert.equal(cfg.contactEmail, '');
  });
  await withEnv(
    { PASS_SECRET: SECRET, PAYMENT_LINK_URL: 'https://buy.example.com/abc', PRICE_LABEL: '$12', CONTACT_EMAIL: 'hi@example.com' },
    async () => {
      const cfg = await (await fetch(`${base}/api/config`)).json();
      assert.deepEqual(cfg.passes, { enabled: true, paymentUrl: 'https://buy.example.com/abc', priceLabel: '$12', refundDays: 7 });
      assert.equal(cfg.contactEmail, 'hi@example.com');
      assert.ok(!JSON.stringify(cfg).includes(SECRET), 'config must not expose the secret');
    },
  );
});

test('/api/config only returns paymentUrl when it starts with https://', async () => {
  for (const url of ['http://buy.example.com/abc', 'javascript:alert(1)', 'buy.example.com', '//evil.example.com']) {
    await withEnv({ PASS_SECRET: SECRET, PAYMENT_LINK_URL: url }, async () => {
      const cfg = await (await fetch(`${base}/api/config`)).json();
      assert.equal(cfg.passes.paymentUrl, '', url);
    });
  }
});

// ---- scripts/make-pass.js ----

const SCRIPT = path.join(__dirname, '..', 'scripts', 'make-pass.js');

function runScript(args, env) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
}

test('make-pass prints valid codes and never the secret', () => {
  const r = runScript(['30', '3'], { PASS_SECRET: SECRET });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split(/\r?\n/);
  assert.equal(lines.length, 3);
  const codes = [];
  const ids = new Set();
  for (const line of lines) {
    const [code, id] = line.split('\t');
    const v = verifyPass(code, SECRET);
    assert.equal(v.valid, true);
    assert.equal(v.id, id, 'the pass id is printed next to its code');
    codes.push(code);
    ids.add(v.id);
  }
  assert.equal(ids.size, 3, 'ids are unique');
  const expected = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  assert.equal(verifyPass(codes[0], SECRET).exp, expected);
  assert.ok(!r.stdout.includes(SECRET) && !r.stderr.includes(SECRET));
});

test('make-pass defaults to one code valid for 60 days', () => {
  const r = runScript([], { PASS_SECRET: SECRET });
  assert.equal(r.status, 0, r.stderr);
  const codes = r.stdout.trim().split(/\r?\n/).map((l) => l.split('\t')[0]);
  assert.equal(codes.length, 1);
  const expected = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  assert.equal(verifyPass(codes[0], SECRET).exp, expected);
});

test('make-pass explains clearly when PASS_SECRET is missing', () => {
  const r = runScript([], { PASS_SECRET: '' });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /PASS_SECRET/);
});

test('make-pass rejects bad arguments', () => {
  for (const args of [['0'], ['abc'], ['10', '0'], ['10', 'x'], ['-5']]) {
    const r = runScript(args, { PASS_SECRET: SECRET });
    assert.equal(r.status, 2, args.join(' '));
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /Usage/);
  }
});

// ---- revocation and minimum secret length ----

test('a revoked pass id is rejected with reason revoked; others stay valid; env is read per call', () =>
  withEnv({}, () => {
    const a = createPass({ id: 'refunded1', exp: '2026-12-31' }, SECRET);
    const b = createPass({ id: 'keepme', exp: '2026-12-31' }, SECRET);
    assert.equal(verifyPass(a, SECRET, NOW).valid, true);
    process.env.REVOKED_PASS_IDS = ' other, refunded1  leaked2 ';
    assert.deepEqual(verifyPass(a, SECRET, NOW), { valid: false, reason: 'revoked', id: 'refunded1', exp: '2026-12-31' });
    assert.deepEqual(verifyPass(b, SECRET, NOW), { valid: true, id: 'keepme', exp: '2026-12-31' });
    // A forged code with a revoked id still fails on its signature first.
    assert.equal(verifyPass(a.slice(0, -2) + 'AA', SECRET, NOW).reason, 'bad-signature');
    process.env.REVOKED_PASS_IDS = '';
    assert.equal(verifyPass(a, SECRET, NOW).valid, true);
  }));

test('a PASS_SECRET under 32 characters disables passes', () => {
  const short = 'x'.repeat(31);
  assert.throws(() => createPass({ id: 'a', exp: '2026-12-31' }, short), /32/);
  const code = createPass({ id: 'a', exp: '2026-12-31' }, 'y'.repeat(32));
  assert.equal(verifyPass(code, 'y'.repeat(32), NOW).valid, true);
  assert.deepEqual(verifyPass(code, short, NOW), { valid: false, reason: 'disabled' });
});

test('make-pass refuses a short PASS_SECRET with a clear message and prints nothing secret', () => {
  const short = 'PLANTEDshortSecret123';
  const r = runScript([], { PASS_SECRET: short });
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /PASS_SECRET is shorter than 32 characters/);
  assert.ok(!r.stderr.includes(short));
});

test('the server maps a revoked pass to the cancelled message', async () => {
  const srv = createServer({
    now: () => NOW,
    limits: createLimiter({ passLimit: 2 }),
    transcribe: async () => ({ text: 'x' }),
    callLLM: async () => '{}',
    scoreAnswer: async () => ({}),
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    await withEnv({ PASS_SECRET: SECRET, REVOKED_PASS_IDS: 'gone1' }, async () => {
      const code = createPass({ id: 'gone1', exp: '2026-12-31' }, SECRET);
      const check = await fetch(`${url}/api/pass/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      assert.deepEqual(await check.json(), { valid: false, reason: 'revoked' });
      const score = await fetch(`${url}/api/score`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Pass-Code': code },
        body: '{}',
      });
      assert.equal(score.status, 401);
      assert.match((await score.json()).error, /This pass has been cancelled\. If you think this is a mistake, contact us\./);
    });
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('the browser maps the revoked reason to the cancelled message', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.match(app, /reason === 'revoked'\) return 'This pass has been cancelled\. If you think this is a mistake, contact us\.'/);
});

test('/api/config says passes are off when PASS_SECRET is shorter than 32 characters', async () => {
  const { createServer } = require('../server/index');
  const prev = process.env.PASS_SECRET;
  process.env.PASS_SECRET = 'too-short-secret';
  const srv = createServer({ questions: [], companies: [] });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/config`);
    const body = await res.json();
    require('node:assert').strictEqual(body.passes.enabled, false);
  } finally {
    await new Promise((r) => srv.close(r));
    if (prev === undefined) delete process.env.PASS_SECRET; else process.env.PASS_SECRET = prev;
  }
});
