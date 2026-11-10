'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn, spawnSync } = require('node:child_process');

const { createServer } = require('../server/index');
const smoke = require('../scripts/smoke');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'smoke.js');
const ENV_KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'CONTACT_EMAIL', 'STATS_TOKEN', 'PASS_SECRET', 'PAYMENT_LINK_URL'];

let server;
let base;
const saved = {};

before(async () => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  // Demo mode: real providers (mock because no keys), real public/ pages.
  server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await new Promise((resolve) => server.close(resolve));
});

function byName(results, name) {
  const r = results.find((x) => x.name === name);
  assert.ok(r, `missing check ${name}`);
  return r.status;
}

test('demo-mode server is NO-GO: mock mode and contact fail, health and stats-404 pass', async () => {
  const results = await smoke.checkLive(base);
  assert.equal(smoke.verdict(results), 'NO-GO');
  assert.equal(byName(results, 'real mode (not demo)'), 'FAIL');
  assert.equal(byName(results, 'contact email'), 'FAIL');
  assert.equal(byName(results, 'health'), 'PASS');
  assert.equal(byName(results, 'stats hidden without token'), 'PASS');
  assert.equal(byName(results, 'security headers'), 'PASS');
  assert.equal(byName(results, 'privacy.html free of placeholders'), 'PASS');
  assert.equal(byName(results, 'terms.html free of placeholders'), 'PASS');
  const report = smoke.formatReport(results);
  assert.match(report, /\nNO-GO\n/);
  assert.ok(report.endsWith(smoke.DISCLAIMER));
});

test('live check never calls /api/score and only uses GET', async () => {
  const seen = [];
  const spy = (url, init) => {
    seen.push({ path: new URL(url).pathname, method: init.method, body: init.body });
    return fetch(url, init);
  };
  await smoke.checkLive(base, { fetch: spy });
  assert.ok(seen.length > 0);
  for (const s of seen) {
    assert.equal(s.method, 'GET');
    assert.equal(s.body, undefined);
    assert.notEqual(s.path, '/api/score');
  }
});

// Async spawn: spawnSync would block this process's event loop and the in-process server could not answer.
function runCli(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args]);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('CLI against demo server exits 1 with NO-GO and the disclaimer', async () => {
  const r = await runCli([base]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^NO-GO$/m);
  assert.match(r.stdout, /This is a deploy readiness check, not a legal or security sign-off\./);
});

test('a fully configured site reports GO', async () => {
  const pages = {
    '/api/health': { body: '{"ok":true}' },
    '/api/config': { body: JSON.stringify({ mode: { transcribe: 'openai', llm: 'anthropic' }, contactEmail: 'a@b.example' }) },
    '/privacy.html': { body: '<span id="contact">contact details to be added before launch</span><script src="/legal.js"></script>' },
    '/terms.html': { body: '<p>Terms</p><script src="/legal.js"></script>' },
    '/': { body: '<!doctype html>' },
    '/api/stats': { status: 404, body: '{}' },
  };
  const headers = Object.fromEntries(smoke.REQUIRED_HEADERS.map((h) => [h, 'x']));
  const fake = async (url) => {
    const p = pages[new URL(url).pathname];
    return new Response(p.body, { status: p.status || 200, headers });
  };
  const results = await smoke.checkLive('https://site.example', { fetch: fake });
  assert.equal(smoke.verdict(results), 'GO', smoke.formatReport(results));
});

test('missing header and leftover placeholder text fail', async () => {
  const fake = async (url) => {
    const p = new URL(url).pathname;
    if (p === '/api/stats') return new Response('', { status: 404 });
    if (p === '/terms.html') return new Response('TODO: write terms <script src="/legal.js"></script>');
    return new Response('{}', { headers: { 'content-security-policy': 'x' } });
  };
  const results = await smoke.checkLive('https://site.example', { fetch: fake });
  assert.equal(byName(results, 'security headers'), 'FAIL');
  assert.equal(byName(results, 'terms.html free of placeholders'), 'FAIL');
});

test('bad arguments exit 2; plain http is refused for non-localhost', async () => {
  assert.equal((await smoke.run([])).code, 2);
  assert.equal((await smoke.run(['--env'])).code, 2);
  assert.equal((await smoke.run(['http://site.example'])).code, 2);
  assert.equal((await smoke.run(['not a url'])).code, 2);
  assert.equal((await smoke.run(['--env', path.join(os.tmpdir(), 'nexus-no-such-file.env')])).code, 2);
  assert.throws(() => smoke.parseBaseUrl('ftp://localhost'));
  assert.doesNotThrow(() => smoke.parseBaseUrl('http://localhost:3000'));
  const r = spawnSync(process.execPath, [SCRIPT, 'http://site.example'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
});

// ---- --env ----

const SECRETS = {
  OPENAI_API_KEY: 'sk-PLANTEDopenaiSECRET0123456789abcdef',
  ANTHROPIC_API_KEY: 'sk-ant-PLANTEDanthropicSECRET0123456789',
  PASS_SECRET: 'PLANTEDpassSECRETvalue0123456789abcdefXYZ',
  STATS_TOKEN: 'PLANTEDstatsTOKEN0123456',
  PAYMENT_LINK_URL: 'https://buy.example/PLANTEDpaylink',
  CONTACT_EMAIL: 'planted.contact@example.org',
};

function writeEnv(contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-smoke-'));
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, contents);
  return { file, dir };
}

function assertNoSecrets(output, values) {
  for (const v of values) {
    assert.ok(!output.includes(v), 'output contains a planted value');
    // No partial leaks either: no 8-character slice of the value appears.
    for (let i = 0; i + 8 <= v.length; i++) {
      const slice = v.slice(i, i + 8);
      if (/^https:\/\/|example/.test(slice)) continue;
      assert.ok(!output.includes(slice), 'output contains part of a planted value');
    }
  }
}

test('--env with good values is GO and never prints a value', () => {
  const { file, dir } = writeEnv(Object.entries(SECRETS).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  try {
    const r = spawnSync(process.execPath, [SCRIPT, '--env', file], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /^GO$/m);
    assert.match(r.stdout, /not a legal or security sign-off/);
    assertNoSecrets(r.stdout + r.stderr, Object.values(SECRETS));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--env with weak values is NO-GO, names the problems, never prints a value', () => {
  const weak = {
    OPENAI_API_KEY: 'PLANTEDshort1',
    ANTHROPIC_API_KEY: '',
    PASS_SECRET: 'PLANTEDtooShortPass9',
    STATS_TOKEN: 'PLANTEDst0k',
    PAYMENT_LINK_URL: 'http://PLANTEDinsecure.example/pay',
  };
  const { file, dir } = writeEnv(Object.entries(weak).map(([k, v]) => `${k}="${v}"`).join('\n') + '\n');
  try {
    const output = execFileSync(process.execPath, [SCRIPT, '--env', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      .toString();
    assert.fail(`expected exit 1, got 0: ${output}`);
  } catch (err) {
    if (err.code === 'ERR_ASSERTION') throw err;
    assert.equal(err.status, 1);
    const out = String(err.stdout) + String(err.stderr);
    assert.match(out, /^NO-GO$/m);
    for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'PASS_SECRET', 'STATS_TOKEN', 'PAYMENT_LINK_URL', 'CONTACT_EMAIL']) {
      assert.match(out, new RegExp(`^FAIL\\s+${k}\\b`, 'm'), `${k} should fail`);
    }
    assertNoSecrets(out, Object.values(weak).filter(Boolean));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('checkEnv: optional settings unset are WARN, not FAIL', () => {
  const results = smoke.checkEnv(
    `OPENAI_API_KEY=${SECRETS.OPENAI_API_KEY}\nANTHROPIC_API_KEY=${SECRETS.ANTHROPIC_API_KEY}\nCONTACT_EMAIL=${SECRETS.CONTACT_EMAIL}\n`,
  );
  assert.equal(smoke.verdict(results), 'GO');
  assert.equal(byName(results, 'PASS_SECRET'), 'WARN');
  assert.equal(byName(results, 'STATS_TOKEN'), 'WARN');
  assert.equal(byName(results, 'PAYMENT_LINK_URL'), 'WARN');
  assertNoSecrets(smoke.formatReport(results), Object.values(SECRETS));
});

test('checkEnv warns about a high FREE_DAILY_LIMIT without printing it, and says nothing about the default', () => {
  const smoke = require('../scripts/smoke.js');
  const base = 'OPENAI_API_KEY=x\n';
  const lines = (t) => smoke.checkEnv(t).map((r) => JSON.stringify(r)).join('\n');
  const high = lines(base + 'FREE_DAILY_LIMIT=37\n');
  require('node:assert').match(high, /FREE_DAILY_LIMIT is 10 or more/);
  require('node:assert').doesNotMatch(high, /37/);
  for (const t of [base, base + 'FREE_DAILY_LIMIT=1\n', base + 'FREE_DAILY_LIMIT=2\n']) {
    require('node:assert').doesNotMatch(lines(t), /FREE_DAILY_LIMIT/);
  }
});
