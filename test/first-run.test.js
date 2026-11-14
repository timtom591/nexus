'use strict';

// scripts/first-run.js: the one-command real-key test (v7.3). Everything here runs on fake
// providers, so no key is used and nothing leaves the machine.

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const rt = require('../scripts/first-run');
const SCRIPT = path.join(__dirname, '..', 'scripts', 'first-run.js');

const STRONG = 'In my last job our deployment pipeline kept failing before launch. I was asked to fix it. ' +
  'I traced the failures to a flaky test, rewrote it and added a retry check. ' +
  'Releases then went out on time for six months. I learned to investigate before guessing.';
const WEAK = 'So basically we had some sort of problem at work and the team sorted it out in the end ' +
  'and everything was fine after that I think which was good for everyone.';
const UMS = 'Um so there was um a time when um the project was late and um I had to um speak to the client ' +
  'and um agree a new date and um it went fine and um I learned to um flag risks early.';

function transcript(text, { gapAt = -1 } = {}) {
  let t = 0;
  const words = text.split(/\s+/).map((w, i) => {
    if (i === gapAt) t += 4.5;
    const word = { word: w, start: t, end: t + 0.3 };
    t += 0.4;
    return word;
  });
  return { text, durationSec: t, words };
}

const sub = (score, quote) => ({ score, quote, tip: 'Be specific.' });

// A fake scorer. `plan` maps a marker in the transcript to the scores and quote to return; a
// function value is called with the call number, so a test can make scores move between runs.
function fakeLLM(plan) {
  let n = 0;
  const fn = async ({ user }) => {
    n++;
    const key = Object.keys(plan).find((k) => user.includes(k));
    const p = typeof plan[key] === 'function' ? plan[key](n) : plan[key];
    const q = p.quote;
    return JSON.stringify({
      star: { situation: sub(p.star, q), action: sub(p.star, q), result: sub(p.star, q), takeaway: sub(1, q) },
      answersQuestion: { direct: sub(5, q), onTopic: sub(5, q), complete: sub(5, q) },
      values: sub(p.values == null ? 8 : p.values, q),
      role: sub(8, q),
      topTwoFixes: ['a', 'b'],
    });
  };
  fn.calls = () => n;
  return fn;
}

const GOOD_PLAN = {
  'flaky test': { star: 7, quote: 'I traced the failures to a flaky test' },
  'sorted it out': { star: 2, quote: 'the team sorted it out in the end' },
  'flag risks early': { star: 4, quote: 'I had to um speak to the client' },
};

// Runs main() with three fake recordings. `texts` are returned by the fake transcriber in order.
async function runMain({ plan = GOOD_PLAN, texts, args = [], llmMode = 'anthropic', trMode = 'openai', files = 3 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-first-run-'));
  const names = ['a.m4a', 'b.mp3', 'c.wav'].slice(0, files).map((n) => {
    const f = path.join(dir, n);
    fs.writeFileSync(f, Buffer.from([1, 2, 3, 4]));
    return f;
  });
  const queue = (texts || [transcript(STRONG), transcript(WEAK), transcript(UMS, { gapAt: 12 })]).slice();
  let transcribed = 0;
  const callLLM = fakeLLM(plan);
  const lines = [];
  const deps = {
    skipEnv: true,
    llm: { mode: llmMode, callLLM },
    tr: { mode: trMode, transcribe: async () => { transcribed++; return queue.shift(); } },
  };
  let code;
  let error = null;
  try {
    code = await rt.main([...names, ...args.map((a) => (a === '<dir>' ? dir : a))], (s) => lines.push(String(s)), deps);
  } catch (err) {
    error = err;
  }
  const written = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
  fs.rmSync(dir, { recursive: true, force: true });
  return { code, error, out: lines.join('\n'), transcribed, scored: callLLM.calls(), written };
}

test('parseArgs reads recordings and options, and rejects junk', () => {
  assert.deepStrictEqual(rt.parseArgs(['a.m4a', 'b.m4a', '--runs', '3', '--questions', 'q-1, q-2', '--yes']), {
    files: ['a.m4a', 'b.m4a'], questions: ['q-1', 'q-2'], runs: 3, reports: null, yes: true, demo: false,
  });
  for (const bad of [[], ['a', 'b', 'c', 'd'], ['a', '--runs', '1'], ['a', '--runs', '99'], ['a', '--nope'], ['a', '--reports'], ['a', '--questions', 'x,y']]) {
    assert.throws(() => rt.parseArgs(bad), rt.UserError, JSON.stringify(bad));
  }
});

test('technical and unknown question ids are refused', () => {
  const bank = [{ id: 'q-a', kind: 'behavioural' }, { id: 'q-t', kind: 'technical' }];
  assert.deepStrictEqual(rt.pickQuestions(['q-a'], 2, bank).map((q) => q.id), ['q-a', 'q-a']);
  assert.throws(() => rt.pickQuestions(['q-t'], 1, bank), /technical question/);
  assert.throws(() => rt.pickQuestions(['q-zzz'], 1, bank), /No question with id/);
});

test('checkReport passes a sound report and names each mechanical fault', () => {
  const q = 'I traced the failures';
  const good = {
    total: 30,
    notes: [],
    parts: {
      star: { score: 8, max: 30, situation: { score: 2, max: 8, quote: q }, action: { score: 2, max: 8, quote: q }, result: { score: 2, max: 8, quote: '' }, takeaway: { score: 2, max: 6, quote: q } },
      answersQuestion: { score: 6, max: 25, direct: { score: 2, max: 10, quote: q }, onTopic: { score: 2, max: 8, quote: q }, complete: { score: 2, max: 7, quote: q } },
      fluency: { score: 10, maxScore: 15 },
      values: { score: 3, max: 15, quote: q },
      role: { score: 3, max: 15, quote: q },
    },
  };
  const t = { text: STRONG };
  assert.deepStrictEqual(rt.checkReport(good, t), []);
  const codes = (r) => rt.checkReport(r, t).map((f) => `${f.level}:${f.code}`);
  const clone = () => JSON.parse(JSON.stringify(good));

  let r = clone(); r.parts.values.quote = 'I single-handedly saved the company';
  assert.deepStrictEqual(codes(r), ['fail:quote']);
  r = clone(); r.total = 31;
  assert.deepStrictEqual(codes(r), ['fail:total']);
  r = clone(); r.parts.star.score = 9; r.total = 31;
  assert.deepStrictEqual(codes(r), ['fail:sum']);
  r = clone(); r.parts.role.score = 16; r.total = 43;
  assert.deepStrictEqual(codes(r), ['fail:range']);
  r = clone(); r.notes = ['Some quotes could not be found in your transcript, so those marks were capped at half.'];
  assert.deepStrictEqual(codes(r), ['warn:quote-capped']);
  assert.deepStrictEqual(codes({ insufficient: true, total: 0, parts: {} }), ['fail:too-short']);
  // No finding ever carries answer text.
  r = clone(); r.parts.values.quote = 'SECRET-MARKER not in transcript';
  assert.ok(!JSON.stringify(rt.checkReport(r, t)).includes('SECRET-MARKER'));
});

test('compareReports: weak must score below strong, and recording 3 should show fillers and a pause', () => {
  const rep = (total, fluency = {}) => ({ report: { total, parts: { fluency } } });
  const codes = (by) => rt.compareReports(by, 6).map((f) => `${f.level}:${f.code}`);
  assert.deepStrictEqual(codes({ strong: rep(70), weak: rep(40) }), []);
  assert.deepStrictEqual(codes({ strong: rep(50), weak: rep(50) }), ['fail:order']);
  assert.deepStrictEqual(codes({ strong: rep(50), weak: rep(60) }), ['fail:order']);
  assert.deepStrictEqual(codes({ strong: rep(50), weak: rep(45) }), ['warn:order']);
  assert.deepStrictEqual(codes({ strong: rep(70), fillers: rep(50, { fillerCount: 0, longPauses: 0 }) }), ['warn:fillers', 'warn:pauses']);
  assert.deepStrictEqual(codes({ strong: rep(70), fillers: rep(50, { fillerCount: 9, longPauses: 1 }) }), []);
});

test('real keys without --yes: says how many paid calls, sends nothing, exits 2', async () => {
  const r = await runMain({ args: ['--runs', '4'] });
  assert.ok(r.error instanceof rt.UserError);
  assert.strictEqual(r.error.exitCode, 2);
  assert.match(r.error.message, /Nothing was sent/);
  assert.match(r.out, /3 transcription calls on your OpenAI key and 7 scoring calls on your Anthropic key/);
  assert.strictEqual(r.transcribed, 0);
  assert.strictEqual(r.scored, 0);
});

test('a missing key is refused without --demo, and a demo run never prints GO', async () => {
  const refused = await runMain({ trMode: 'mock', args: ['--yes'] });
  assert.strictEqual(refused.error.exitCode, 2);
  assert.match(refused.error.message, /would not be a real test/);
  assert.strictEqual(refused.scored, 0);

  const demo = await runMain({ llmMode: 'mock', args: ['--demo', '--runs', '2'] });
  assert.strictEqual(demo.code, 3);
  assert.match(demo.out, /DEMO RUN: no verdict/);
  assert.ok(!/^(GO|NO-GO)\b/m.test(demo.out), demo.out);
});

test('a sound run prints GO, still tells the founder to read the reports, and makes the stated calls', async () => {
  const r = await runMain({ args: ['--yes', '--runs', '3'] });
  assert.strictEqual(r.error, null);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /^GO on the mechanical checks/m);
  assert.match(r.out, /cannot tell whether the feedback is fair or useful/);
  assert.match(r.out, /Read the reports\. They were not saved/);
  assert.strictEqual(r.transcribed, 3);
  assert.strictEqual(r.scored, 6);
  assert.deepStrictEqual(r.written, []);
  for (const leak of ['flaky test', 'sorted it out', 'flag risks']) assert.ok(!r.out.includes(leak), `"${leak}" leaked`);
});

test('--reports saves one report per recording into an existing folder only', async () => {
  const r = await runMain({ args: ['--yes', '--runs', '2', '--reports', '<dir>'] });
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(r.written, ['first-run-1-strong.md', 'first-run-2-weak.md', 'first-run-3-fillers.md']);
  assert.match(r.out, /Read the reports saved in your --reports folder/);
  assert.match(r.out, /Delete those report files/);
  const missing = await runMain({ args: ['--yes', '--reports', '/nonexistent/nexus-reports'] });
  assert.match(missing.error.message, /not an existing folder/);
  assert.strictEqual(missing.transcribed, 0);
});

test('NO-GO when the weak recording does not score lower', async () => {
  const plan = { ...GOOD_PLAN, 'sorted it out': { star: 8, quote: 'the team sorted it out in the end' } };
  const r = await runMain({ plan, args: ['--yes', '--runs', '2'] });
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /FAIL {2}The weak recording scored/);
  assert.match(r.out, /^NO-GO: 1 problem/m);
});

test('NO-GO when the same recording moves by more than the limit', async () => {
  // Call 1 is the single score of recording 1; calls 4 onwards are the spread runs.
  const plan = { ...GOOD_PLAN, 'flaky test': (n) => ({ star: n % 2 ? 7 : 3, quote: 'I traced the failures to a flaky test' }) };
  const r = await runMain({ plan, args: ['--yes', '--runs', '4'] });
  assert.strictEqual(r.code, 1, r.out);
  assert.match(r.out, /FAIL {2}The same recording moved by 11 points over 4 runs\. The limit is 6\./);
});

test('a made-up quote is a CHECK, not a failure, because the app already removed it', async () => {
  const plan = { ...GOOD_PLAN, 'sorted it out': { star: 2, quote: 'I led a team of forty engineers' } };
  const r = await runMain({ plan, args: ['--yes', '--runs', '2'] });
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /CHECK Recording 2 \(weak\): The model made up at least one quote/);
  assert.match(r.out, /GO on the mechanical checks, with 1 thing to look at/);
});

test('recording 3 with no fillers and no pause is flagged', async () => {
  const texts = [transcript(STRONG), transcript(WEAK), transcript(STRONG.replace('flaky test', 'flag risks early'))];
  const r = await runMain({ texts, args: ['--yes', '--runs', '2'] });
  assert.match(r.out, /CHECK Recording 3 shows 0 fillers/);
  assert.match(r.out, /CHECK Recording 3 shows 0 long pauses/);
});

test('with one recording it says what was not covered', async () => {
  const r = await runMain({ files: 1, args: ['--yes', '--runs', '2'] });
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /Not covered: weak and fillers recordings not given, so strong was not compared with weak/);
});

test('CLI: typed answers and .aac are refused; no keys means exit 2 unless --demo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-first-run-cli-'));
  const env = { ...process.env, OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' };
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8', cwd: dir });
  try {
    for (const n of ['a.txt', 'a.aac', 'a.m4a']) fs.writeFileSync(path.join(dir, n), 'x');
    assert.match(run('a.txt').stderr, /needs voice notes/);
    assert.match(run('a.aac').stderr, /Convert it to \.m4a or \.mp3/);
    const noKeys = run('a.m4a');
    assert.strictEqual(noKeys.status, 2);
    assert.match(noKeys.stderr, /would not be a real test/);
    const demo = run('a.m4a', '--demo', '--runs', '2');
    assert.strictEqual(demo.status, 3, demo.stderr);
    assert.match(demo.stdout, /DEMO RUN: no verdict/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
