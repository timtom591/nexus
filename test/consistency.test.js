'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const c = require('../scripts/consistency');
const { SIMILAR_MAX_DIFF } = require('../public/compare.js');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'consistency.js');
const TEXT = 'In my last job our deployment pipeline kept failing before launch. I was asked to fix it. ' +
  'I traced the failures to a flaky test, rewrote it and added a retry check. ' +
  'Releases then went out on time for six months. I learned to investigate before guessing.';
const quiet = () => {};

function transcript(text) {
  const words = text.split(/\s+/).map((w, i) => ({ word: w, start: i * 0.4, end: i * 0.4 + 0.3 }));
  return { text, durationSec: words.length * 0.4, words };
}

const sub = (score) => ({ score, quote: 'I traced the failures to a flaky test', tip: 'Be specific.' });

// Fake model: each call returns the next set of {star, values} scores.
function fakeLLM(seq) {
  let i = 0;
  return async () => {
    const s = seq[i++ % seq.length];
    return JSON.stringify({
      star: { situation: sub(s.star), action: sub(s.star), result: sub(s.star), takeaway: sub(0) },
      answersQuestion: { direct: sub(5), onTopic: sub(5), complete: sub(5) },
      values: sub(s.values),
      role: sub(8),
      topTwoFixes: ['a', 'b'],
    });
  };
}

function cleanEnv() {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.OPENAI_API_KEY;
  return env;
}

test('pass mark is 6 points of total spread (the plan\'s +/-3)', () => {
  assert.strictEqual(c.MAX_SPREAD, 6);
});

test('parseArgs reads runs, --file and --question and rejects junk', () => {
  assert.deepStrictEqual(c.parseArgs([]), { runs: 5, file: null, question: null });
  assert.deepStrictEqual(c.parseArgs(['3', '--file', 'a.txt', '--question', 'q-1']), { runs: 3, file: 'a.txt', question: 'q-1' });
  assert.deepStrictEqual(c.parseArgs(['--file', 'a.txt', 'runs=7']), { runs: 7, file: 'a.txt', question: null });
  for (const bad of [['--file'], ['--nope'], ['0'], ['3', '4'], ['--question', '--file']]) {
    assert.throws(() => c.parseArgs(bad), c.UserError, JSON.stringify(bad));
  }
});

test('per-part spread is reported for every part, with the right maximum', async () => {
  const r = await c.run(3, {
    callLLM: fakeLLM([{ star: 3, values: 5 }, { star: 4, values: 9 }, { star: 3, values: 6 }]),
    sampleTranscript: transcript(TEXT),
    log: quiet,
  });
  const by = Object.fromEntries(r.parts.map((p) => [p.key, p]));
  assert.deepStrictEqual(Object.keys(by), ['star', 'answersQuestion', 'fluency', 'values', 'role']);
  assert.strictEqual(by.star.outOf, 30);
  assert.strictEqual(by.star.spread, 3); // 9, 12, 9
  assert.strictEqual(by.values.spread, 4);
  assert.strictEqual(by.values.outOf, 15);
  assert.strictEqual(by.fluency.outOf, 15);
  assert.strictEqual(by.fluency.spread, 0, 'fluency is rule based and must not move');
  assert.strictEqual(by.answersQuestion.spread, 0);
  assert.strictEqual(r.spread, 7);
  assert.strictEqual(r.ok, false);
});

test('threshold advice flags a part that moves more than the retry panel\'s "similar" band', () => {
  const parts = [
    { key: 'star', label: 'Structure', spread: 0 },
    { key: 'fluency', label: 'Fluency', spread: 9 }, // ignored: rule based
    { key: 'values', label: 'Company fit', spread: SIMILAR_MAX_DIFF + 2 },
  ];
  const bad = c.thresholdAdvice(parts, SIMILAR_MAX_DIFF);
  assert.strictEqual(bad.ok, false);
  assert.strictEqual(bad.largest.key, 'values');
  assert.match(bad.text, /Raise SIMILAR_MAX_DIFF/);
  const good = c.thresholdAdvice([{ key: 'star', label: 'Structure', spread: SIMILAR_MAX_DIFF }], SIMILAR_MAX_DIFF);
  assert.strictEqual(good.ok, true);
  assert.match(good.text, /wide enough/);
});

test('typed answers leave fluency out and total out of 85', async () => {
  const r = await c.run(2, {
    callLLM: fakeLLM([{ star: 3, values: 5 }]),
    sampleTranscript: transcript(TEXT),
    fluencyMeasured: false,
    log: quiet,
  });
  assert.ok(!r.parts.some((p) => p.key === 'fluency'));
  const withFluency = await c.run(1, { callLLM: fakeLLM([{ star: 3, values: 5 }]), sampleTranscript: transcript(TEXT), log: quiet });
  const fl = withFluency.parts.find((p) => p.key === 'fluency').scores[0];
  assert.strictEqual(r.totals[0], withFluency.totals[0] - fl);
});

test('CLI scores a typed answer file in demo mode and never prints the answer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-consistency-'));
  const file = path.join(dir, 'answer.txt');
  fs.writeFileSync(file, TEXT);
  try {
    const r = spawnSync(process.execPath, [SCRIPT, '2', '--file', file], { env: cleanEnv(), encoding: 'utf8', cwd: dir });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /Scoring your answer 2 times/);
    assert.match(r.stdout, /DEMO/);
    assert.match(r.stdout, /out of 85/);
    assert.match(r.stdout, /Structure \/30/);
    assert.match(r.stdout, /SIMILAR|"similar"/);
    assert.ok(!r.stdout.includes('flaky test'), 'transcript text leaked into output');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI rejects missing and unsupported files with exit code 2', () => {
  const env = cleanEnv();
  const missing = spawnSync(process.execPath, [SCRIPT, '1', '--file', '/nonexistent/x.txt'], { env, encoding: 'utf8' });
  assert.strictEqual(missing.status, 2);
  assert.match(missing.stderr, /Could not read/);
  const odd = spawnSync(process.execPath, [SCRIPT, '1', '--file', SCRIPT], { env, encoding: 'utf8' });
  assert.strictEqual(odd.status, 2);
  assert.match(odd.stderr, /Unsupported file type/);
});

test('CLI prints both provider modes in demo mode', () => {
  const env = { ...cleanEnv(), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' };
  const r = spawnSync(process.execPath, [SCRIPT, '1'], { env, encoding: 'utf8' });
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  assert.match(r.stdout, /Providers: transcription not used \(typed answer\), scoring mock\./);
  assert.match(r.stdout, /run 1:/);
});

test('CLI refuses to score the built-in sample on a real Anthropic key when a voice note cannot be transcribed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-consistency-'));
  const audio = path.join(dir, 'answer.webm');
  fs.writeFileSync(audio, Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]));
  const calls = path.join(dir, 'fetch-calls.log');
  // Preloaded stub: any network call is recorded and fails, so nothing ever leaves the machine.
  const stub = path.join(dir, 'no-fetch.js');
  fs.writeFileSync(
    stub,
    `globalThis.fetch = async (url) => { require('node:fs').appendFileSync(${JSON.stringify(calls)}, String(url) + '\\n'); ` +
      `throw new Error('network disabled in test'); };\n`,
  );
  // Empty OPENAI_API_KEY (not unset) so a local .env cannot fill it in. The Anthropic key is a dummy.
  const env = { ...cleanEnv(), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: 'dummy-test-key-not-real' };
  try {
    const r = spawnSync(process.execPath, ['--require', stub, SCRIPT, '3', '--file', audio], { env, encoding: 'utf8', cwd: dir });
    assert.strictEqual(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout, /Providers: transcription mock, scoring anthropic\./);
    assert.match(r.stderr, /OPENAI_API_KEY is not set, so your voice note can't be transcribed; this would score the built-in sample instead\./);
    assert.match(r.stderr, /Add the key to \.env, or pass a typed \.txt answer\./);
    assert.doesNotMatch(r.stdout, /run 1/);
    assert.doesNotMatch(r.stdout, /scoring calls? on your Anthropic key/);
    assert.ok(!fs.existsSync(calls), 'a network call was made');
    assert.ok(!(r.stdout + r.stderr).includes('dummy-test-key-not-real'), 'key value printed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI scoring failures carry the score-file hint', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-consistency-'));
  const file = path.join(dir, 'answer.txt');
  fs.writeFileSync(file, TEXT);
  const stub = path.join(dir, 'auth-fail.js');
  fs.writeFileSync(stub, `globalThis.fetch = async () => new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } });\n`);
  const env = { ...cleanEnv(), OPENAI_API_KEY: '', ANTHROPIC_API_KEY: 'dummy-test-key-not-real' };
  try {
    const r = spawnSync(process.execPath, ['--require', stub, SCRIPT, '1', '--file', file], { env, encoding: 'utf8', cwd: dir });
    assert.strictEqual(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout, /Providers: transcription not used \(typed answer\), scoring anthropic\./);
    assert.match(r.stderr, /Scoring failed: .*Check the API key in \.env/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('score-file rejects raw .aac with a conversion hint, before reading keys or calling anything', () => {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'nexus-aac-'));
  const file = path.join(dir, 'note.aac');
  fs.writeFileSync(file, Buffer.alloc(100, 1));
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'score-file.js'), file], { env: { PATH: process.env.PATH }, encoding: 'utf8', cwd: dir });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /Convert it to \.m4a or \.mp3/);
  fs.rmSync(dir, { recursive: true, force: true });
});
