'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createServer, pickClientIp, trustProxyHops } = require('../server/index');
const { createLimiter } = require('../server/limits');

const SOCK = '10.9.8.7';
const on = (hops = 1) => ({ trustProxy: true, hops });

test('TRUST_PROXY off: always the socket address', () => {
  assert.equal(pickClientIp('203.0.113.1', SOCK, { trustProxy: false }), SOCK);
  assert.equal(pickClientIp('1.1.1.1, 203.0.113.1', SOCK), SOCK);
  assert.equal(pickClientIp(undefined, undefined), 'unknown');
});

test('hops=1: the rightmost entry; spoofed leftmost entries are ignored', () => {
  assert.equal(pickClientIp('203.0.113.1', SOCK, on()), '203.0.113.1');
  assert.equal(pickClientIp('6.6.6.6, 203.0.113.1', SOCK, on()), '203.0.113.1');
  assert.equal(pickClientIp('7.7.7.7,  8.8.8.8 ,203.0.113.1 ', SOCK, on()), '203.0.113.1');
  assert.equal(pickClientIp(['6.6.6.6', '203.0.113.1'], SOCK, on()), '203.0.113.1');
});

test('hops=2: the second entry from the right', () => {
  assert.equal(pickClientIp('6.6.6.6, 203.0.113.1, 172.70.1.1', SOCK, on(2)), '203.0.113.1');
  assert.equal(pickClientIp('203.0.113.1, 172.70.1.1', SOCK, on(2)), '203.0.113.1');
});

test('too few entries: falls back to the socket address, never the leftmost', () => {
  assert.equal(pickClientIp('6.6.6.6', SOCK, on(2)), SOCK);
  assert.equal(pickClientIp('', SOCK, on()), SOCK);
  assert.equal(pickClientIp(undefined, SOCK, on()), SOCK);
  assert.equal(pickClientIp(' , ,, ', SOCK, on()), SOCK);
  assert.equal(pickClientIp('6.6.6.6, , ', SOCK, on(2)), SOCK, 'empty entries do not count');
});

test('garbage and oversized headers are handled', () => {
  assert.equal(pickClientIp('<script>alert(1)</script>', SOCK, on()), SOCK);
  assert.equal(pickClientIp('a b c', SOCK, on()), SOCK);
  assert.equal(pickClientIp('x'.repeat(500), SOCK, on()), SOCK);
  assert.equal(pickClientIp(12345, SOCK, on()), SOCK);
  assert.equal(pickClientIp('[2001:db8::1]', SOCK, on()), '[2001:db8::1]');
  // A huge header still yields the trusted right-hand entry, quickly.
  const huge = '6.6.6.6,'.repeat(100000) + '203.0.113.1';
  const t0 = Date.now();
  assert.equal(pickClientIp(huge, SOCK, on()), '203.0.113.1');
  assert.ok(Date.now() - t0 < 500);
  // More than 50 entries: only the last 50 are considered.
  const many = Array.from({ length: 80 }, (_, i) => `198.51.100.${i}`).join(',');
  assert.equal(pickClientIp(many, SOCK, on(50)), '198.51.100.30');
});

test('TRUST_PROXY_HOPS parsing: default 1, bad values fall back to 1', () => {
  assert.equal(trustProxyHops(undefined), 1);
  assert.equal(trustProxyHops(''), 1);
  assert.equal(trustProxyHops('2'), 2);
  assert.equal(trustProxyHops(' 3 '), 3);
  for (const bad of ['0', '-1', '1.5', 'two', '999']) assert.equal(trustProxyHops(bad), 1, bad);
});

let publicDir;
const saved = {};

before(() => {
  publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-ip-'));
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>x</title>');
  for (const k of ['TRUST_PROXY', 'TRUST_PROXY_HOPS']) saved[k] = process.env[k];
});

after(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(publicDir, { recursive: true, force: true });
});

test('server: spoofed leftmost X-Forwarded-For cannot dodge the free limit', async () => {
  process.env.TRUST_PROXY = '1';
  delete process.env.TRUST_PROXY_HOPS;
  const limiter = createLimiter({ limit: 1, globalLimit: 100 });
  const srv = createServer({
    transcribe: async () => ({ text: 'I led the team.', durationSec: 40, words: [] }),
    callLLM: async () => 'unused',
    scoreAnswer: async () => ({ total: 70, parts: {}, topTwoFixes: ['a', 'b'], notes: [] }),
    questions: [{ id: 'q1', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' }],
    companies: [],
    limits: limiter,
    publicDir,
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${srv.address().port}/api/score`;
  const post = (xff) =>
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': xff },
      body: JSON.stringify({
        question: 'q1',
        audioBase64: Buffer.from('fake audio bytes').toString('base64'),
        mimeType: 'audio/webm',
      }),
    });
  try {
    assert.equal((await post('198.51.100.1, 203.0.113.50')).status, 200);
    assert.equal((await post('198.51.100.2, 203.0.113.50')).status, 429);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});
