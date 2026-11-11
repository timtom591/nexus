'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createServer } = require('../server/index');
const { createLimiter } = require('../server/limits');

const EXPECTED_CSP =
  "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; " +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

// v5.2 added media-src blob: so the page can replay the visitor's own recording. Nothing else
// may loosen with it: scripts and connections stay on this site, and blob:/data: go no further.
test('the policy allows blob: for media only', () => {
  const parts = Object.fromEntries(EXPECTED_CSP.split(';').map((p) => {
    const [name, ...rest] = p.trim().split(/\s+/);
    return [name, rest.join(' ')];
  }));
  assert.equal(parts['media-src'], "'self' blob:");
  assert.equal(parts['script-src'], "'self'");
  assert.equal(parts['connect-src'], "'self'");
  assert.equal(parts['default-src'], "'self'");
  assert.equal(EXPECTED_CSP.match(/blob:/g).length, 1);
  assert.equal(EXPECTED_CSP.match(/data:/g).length, 1, 'data: stays on img-src only');
  assert.doesNotMatch(EXPECTED_CSP, /unsafe|\*/);
});

const REAL_PUBLIC = path.resolve(__dirname, '..', 'public');
const TRANSCRIPT = { text: 'I led the team through a hard week and we shipped on time.', durationSec: 42.5, words: [] };
const REPORT = { total: 77, parts: {}, topTwoFixes: ['x', 'y'], notes: [] };

let publicDir;
let limiter;
let server;
let base;
let savedTrust;

before(async () => {
  publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-headers-'));
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>Home</title>');
  fs.writeFileSync(path.join(publicDir, 'app.js'), 'console.log(1)');
  limiter = createLimiter({ limit: 1, globalLimit: 100 });
  server = createServer({
    transcribe: async () => TRANSCRIPT,
    callLLM: async () => 'unused',
    scoreAnswer: async () => REPORT,
    questions: [{ id: 'q1', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' }],
    companies: [],
    limits: limiter,
    publicDir,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  savedTrust = process.env.TRUST_PROXY;
});

after(async () => {
  if (savedTrust === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = savedTrust;
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(publicDir, { recursive: true, force: true });
});

beforeEach(() => {
  delete process.env.TRUST_PROXY;
  limiter.reset();
});

function assertSecurityHeaders(res) {
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('permissions-policy'), 'microphone=(self), camera=(), geolocation=()');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('content-security-policy'), EXPECTED_CSP);
}

function score(forwardedFor) {
  return fetch(`${base}/api/score`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': forwardedFor },
    body: JSON.stringify({
      question: 'Tell me about a time you led a team.',
      audioBase64: Buffer.from('fake audio bytes').toString('base64'),
      mimeType: 'audio/webm',
    }),
  });
}

test('security headers are present on an API response', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assertSecurityHeaders(res);
});

test('security headers are present on a static file and an error', async () => {
  const res = await fetch(`${base}/app.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/javascript/);
  assertSecurityHeaders(res);
  const missing = await fetch(`${base}/nope.html`);
  assert.equal(missing.status, 404);
  assertSecurityHeaders(missing);
});

test('the CSP header matches the contract and allows no inline code', () => {
  assert.equal(require('../server/index').CSP, EXPECTED_CSP);
  assert.ok(!/unsafe-inline|unsafe-eval/.test(EXPECTED_CSP));
});

test('/api/* is no-store and static files are no-cache', async () => {
  for (const p of ['/api/health', '/api/config', '/api/sample-report', '/api/nope']) {
    const res = await fetch(`${base}${p}`);
    assert.equal(res.headers.get('cache-control'), 'no-store', p);
  }
  const stat = await fetch(`${base}/`);
  assert.equal(stat.headers.get('cache-control'), 'no-cache');
});

test('X-Forwarded-For is ignored by default: different forwarded IPs count as one client', async () => {
  const first = await score('203.0.113.1');
  assert.equal(first.status, 200);
  const second = await score('203.0.113.2');
  assert.equal(second.status, 429);
});

test('X-Forwarded-For is honoured with TRUST_PROXY=1: the rightmost (proxy-appended) IP is the key', async () => {
  process.env.TRUST_PROXY = '1';
  const first = await score('203.0.113.1');
  assert.equal(first.status, 200);
  const second = await score('203.0.113.2');
  assert.equal(second.status, 200, 'a different real visitor has their own limit');
  const again = await score('198.51.100.9, 203.0.113.1');
  assert.equal(again.status, 429, 'a made-up leftmost entry does not dodge the limit');
});

test('the real public/ pages have no inline script, style, style attribute or on* handler', () => {
  for (const name of ['index.html', 'privacy.html', 'terms.html']) {
    const html = fs.readFileSync(path.join(REAL_PUBLIC, name), 'utf8');
    const scripts = html.match(/<script\b[^>]*>/gi) || [];
    for (const tag of scripts) assert.match(tag, /\bsrc=/i, `${name}: inline <script> found`);
    for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      assert.equal(m[1].trim(), '', `${name}: script has inline body`);
    }
    assert.ok(!/<style\b/i.test(html), `${name}: inline <style> found`);
    assert.ok(!/\sstyle\s*=/i.test(html), `${name}: style attribute found`);
    assert.ok(!/\son[a-z]+\s*=/i.test(html), `${name}: inline event handler found`);
  }
});

test('the legal pages load the contact filler from /legal.js, which exists', async () => {
  const realServer = createServer({ questions: [], companies: [] });
  await new Promise((resolve) => realServer.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${realServer.address().port}`;
  try {
    for (const name of ['privacy.html', 'terms.html']) {
      const html = await (await fetch(`${url}/${name}`)).text();
      assert.match(html, /<script src="\/legal\.js"><\/script>/);
    }
    const js = await fetch(`${url}/legal.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /^text\/javascript/);
  } finally {
    await new Promise((resolve) => realServer.close(resolve));
  }
});
