'use strict';

// v6.0: how the mock interview is wired into the page. The summary maths is tested in
// mockset.test.js; this file pins the rules the council set for the flow itself.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createServer } = require('../server/index');
const { createLimiter } = require('../server/limits');

const ROOT = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

function body(name) {
  const start = js.indexOf(`function ${name}(`);
  assert.ok(start !== -1, `${name} exists`);
  const next = js.indexOf('\n  function ', start + 10);
  return js.slice(start, next === -1 ? undefined : next);
}

test('the page loads the summary module and offers the mock interview with its conditions', () => {
  assert.ok(html.indexOf('<script src="mockset.js"></script>') < html.indexOf('<script src="app.js"></script>'));
  assert.match(html, /id="btn-mock"/);
  assert.match(html, /no feedback in between/);
  assert.match(html, /It uses 3 of today's answers, so it needs a season pass/);
  assert.match(html, /Keep this tab open until all three are marked/);
  assert.match(html, /id="mock-step-prep"/);
  assert.match(html, /id="mock-step-rec"/);
});

test('a set needs a pass with three answers left, or demo mode', () => {
  const gate = body('mockBlockedReason');
  assert.match(gate, /passesOn\(\) && passCode/);
  assert.match(gate, /passRemaining != null && passRemaining < need/);
  assert.match(gate, /isMock\(config\.mode\)/);
  assert.match(gate, /so it needs a season pass/);
  // The gate runs before anything is read or recorded.
  const start = body('onMockStart');
  assert.ok(start.indexOf('mockBlockedReason()') < start.indexOf('readSetup()'));
  assert.ok(start.indexOf('readSetup()') < start.indexOf('beginSession()'));
});

test('each answer goes through the one existing scoring path, one at a time', () => {
  assert.equal(js.match(/fetch\('\/api\/score'/g).length, 1, 'no second way to send an answer');
  const send = body('sendPayload');
  // A marked answer in a set is kept and the next question starts only after the reply arrives.
  assert.match(send, /if \(mock\) \{[\s\S]*?scoredThisVisit\+\+;[\s\S]*?mockScored\(r\.body\);\s*return;/);
  const scored = body('mockScored');
  assert.ok(scored.indexOf('mock.results.push') < scored.indexOf('beginSession()'));
  assert.doesNotMatch(body('onMockStart') + scored, /fetch\(|sendPayload\(/, 'the set never sends anything itself');
});

test('no report is shown until the set ends', () => {
  const send = body('sendPayload');
  const mockBranch = send.slice(send.indexOf('if (mock) {'), send.indexOf('renderReport('));
  assert.match(mockBranch, /return;/);
  assert.doesNotMatch(body('mockScored'), /renderReport|show\('report'\)/);
  assert.match(body('mockFinish'), /renderReport\(r\.body\.report, \{ into: inner/);
});

test('a set that ends early keeps the answers already marked', () => {
  const send = body('sendPayload');
  assert.match(send, /if \(mock\) mockFinish\(limitMsg\); else showError\(limitMsg, null, null\);/);
  assert.match(body('mockScored'), /freeRemaining === 0[\s\S]*mockFinish\(FREE_USED_TEXT\)/);
  assert.match(body('leaveSession'), /mock && mock\.results\.length\) mockFinish\(/);
  for (const id of ['btn-cancel-prep', 'btn-cancel-rec', 'btn-error-back']) {
    assert.ok(js.includes(`$('${id}').addEventListener('click', leaveSession)`), id);
  }
  assert.match(js, /addEventListener\('beforeunload'[\s\S]{0,120}mock && mock\.results\.length/);
});

test('the set stores nothing and the summary shows no combined mark', () => {
  const code = body('onMockStart') + body('mockScored') + body('mockFinish') + body('leaveSession') + body('setMockStep');
  assert.doesNotMatch(code, /localStorage|sessionStorage|indexedDB|document\.cookie/);
  const finish = body('mockFinish');
  assert.match(finish, /Nothing here adds them together/);
  assert.doesNotMatch(finish, /\.total\b|average|overall/i);
  assert.match(finish, /We do not store your reports/);
});

test('reports drawn inside a set do the page-level work only once', () => {
  const render = body('renderReport');
  assert.match(render, /if \(!into\) \{\s*body\.textContent = '';\s*setReportMode\(isSample\);/);
  assert.match(render, /var cmp = \(isSample \|\| into\) \? null : takeComparison\(report\);/);
  assert.equal(render.match(/if \(into\) return;/g).length, 2, 'both exits skip show and announce');
  assert.match(render, /'total-meter' \+ idSuffix/);
  assert.match(render, /'delivery-card' \+ idSuffix/);
  assert.match(render, /freeRemaining !== 0 && !into\)/, 'no "Practise this" button inside a set');
  assert.match(body('appendKeep'), /if \(into\) return;/);
});

// The server side needs no change: three answers on one pass, sent one after another, are three
// ordinary scored answers, and a fourth is refused when the pass allows three.
test('three sequential answers on one pass are counted as three, and the next is refused', async () => {
  const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-mock-'));
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>Home</title>');
  const saved = { secret: process.env.PASS_SECRET, limit: process.env.PASS_DAILY_LIMIT };
  process.env.PASS_SECRET = 'a-test-secret-that-is-at-least-32-characters-long';
  process.env.PASS_DAILY_LIMIT = '3';
  const { createPass } = require('../server/pass');
  const code = createPass({ id: 'mock-set-test', exp: '2099-01-01' }, process.env.PASS_SECRET);
  let scoredCalls = 0;
  const server = createServer({
    transcribe: async () => ({ text: 'I led the team through a hard week and we shipped on time.', durationSec: 42.5, words: [] }),
    callLLM: async () => 'unused',
    scoreAnswer: async () => { scoredCalls += 1; return { total: 70, parts: {}, topTwoFixes: ['x', 'y'], notes: [] }; },
    questions: [{ id: 'q1', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' }],
    companies: [],
    limits: createLimiter({ limit: 1 }),
    publicDir,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (attempt) => fetch(`${base}/api/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-pass-code': code },
    body: JSON.stringify({ question: 'q1', audioBase64: Buffer.from('fake audio bytes').toString('base64'), mimeType: 'audio/webm', attempt }),
  });
  try {
    const statuses = [];
    for (let i = 1; i <= 4; i++) statuses.push((await send(i)).status);
    assert.deepEqual(statuses, [200, 200, 200, 429]);
    assert.equal(scoredCalls, 3);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(publicDir, { recursive: true, force: true });
    if (saved.secret === undefined) delete process.env.PASS_SECRET; else process.env.PASS_SECRET = saved.secret;
    if (saved.limit === undefined) delete process.env.PASS_DAILY_LIMIT; else process.env.PASS_DAILY_LIMIT = saved.limit;
  }
});
