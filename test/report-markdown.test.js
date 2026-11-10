'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { reportToText, CHAT_LIMIT } = require('../server/report-markdown');
const { sample } = require('../server/sample-report');

const LABEL = 'Practice feedback, not a prediction of a real screening result';
const Q = 'Tell me about a time you disagreed with a teammate.';

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

function typedReport() {
  const r = clone(sample.report);
  r.total = r.total - r.parts.fluency.score; // as score-file.js does: sum of the other four parts
  return r;
}

function assertClean(text) {
  assert.ok(!/undefined|NaN|\[object/.test(text), 'output has undefined, NaN or [object]');
}

test('markdown: title, score, label, fixes, parts, quotes, tips, fluency', () => {
  const out = reportToText(sample.report, { question: Q, company: { name: 'Example Bank' }, format: 'markdown' });
  assert.match(out, /^# Interview practice feedback/m);
  assert.match(out, /Practice score: 79 out of 100/);
  assert.ok(out.includes(LABEL));
  assert.ok(out.indexOf('Fix these first') < out.indexOf('STAR structure'));
  assert.ok(out.includes('1. Open with one sentence'));
  assert.match(out, /^> "Three weeks before/m);
  assert.match(out, /Tip: Clear problem with a number/);
  assert.match(out, /Situation and task: 5\/6/);
  assert.match(out, /Fillers per minute: 2\.3/);
  assert.match(out, /Long pauses \(over 3 seconds\): 1 \(longest 3\.4 seconds\)/);
  assert.match(out, /Pace: 138 words per minute/);
  assert.ok(out.includes(Q));
  assert.ok(out.includes('Example Bank'));
  assertClean(out);
});

test('chat: bold with single asterisks, no headings or blockquotes, no emoji', () => {
  const out = reportToText(sample.report, { format: 'chat' });
  assert.match(out, /\*Interview practice feedback\*/);
  assert.ok(!/\*\*/.test(out), 'no double asterisks');
  assert.ok(!/^#/m.test(out), 'no headings');
  assert.ok(!/^>/m.test(out), 'no blockquotes');
  assert.ok(!/\p{Extended_Pictographic}/u.test(out), 'no emoji');
  assert.ok(out.includes(LABEL));
  assert.match(out, /Practice score: 79 out of 100/);
  assertClean(out);
});

test('chat: default output stays under the length limit and keeps fixes, five parts and a quote', () => {
  const out = reportToText(sample.report, { format: 'chat' });
  assert.ok(out.length <= CHAT_LIMIT, `chat length ${out.length}`);
  assert.ok(out.includes('1. Open with one sentence'));
  assert.ok(out.includes('2. Finish by linking'));
  for (const name of ['STAR structure', 'Answers the question', 'Fluency', 'Values fit', 'Role fit']) {
    assert.ok(out.includes(name), name);
  }
  assert.match(out, /"[^"]{20,}"/, 'one quote');
});

test('chat: full option outputs everything and may exceed the limit', () => {
  const short = reportToText(sample.report, { format: 'chat' });
  const full = reportToText(sample.report, { format: 'chat', full: true });
  assert.ok(full.length > short.length);
  assert.ok(full.length > CHAT_LIMIT);
  for (const sub of ['Situation and task: 5/6', 'Takeaway: 3/4', 'Direct answer: 7/10', 'Complete: 5/7']) {
    assert.ok(full.includes(sub), sub);
  }
  assert.ok(full.includes('Tip: A real lesson'));
  assert.match(full, /Pace: 138 words per minute/);
  assertClean(full);
});

test('typed answers: out of 85 wording and no fluency numbers', () => {
  for (const format of ['markdown', 'chat']) {
    const out = reportToText(typedReport(), { format, fluencyMeasured: false, question: Q });
    assert.match(out, /Practice score: 65 out of 85/, format);
    assert.ok(out.includes("Fluency can't be measured from typed text."), format);
    assert.ok(!/Fillers per minute/.test(out), format);
    assert.ok(!/words per minute/.test(out), format);
    assert.ok(out.includes(LABEL));
    assertClean(out);
  }
});

test('typed answers: total is the sum of the other four parts even if the report total still includes fluency', () => {
  const out = reportToText(sample.report, { fluencyMeasured: false });
  assert.match(out, /Practice score: 65 out of 85/);
});

test('typed answers: an off-topic cap still applies', () => {
  const r = clone(sample.report);
  r.total = 40;
  r.notes = ['Capped at 40 because the answer was off topic.'];
  const out = reportToText(r, { fluencyMeasured: false });
  assert.match(out, /Practice score: 40 out of 85/);
  assert.ok(out.includes('Capped at 40'));
});

test('insufficient: just the not-enough message', () => {
  const r = {
    total: 0,
    insufficient: true,
    parts: {},
    topTwoFixes: [],
    notes: ['Not enough to score. Try again with a longer answer.'],
  };
  for (const format of ['markdown', 'chat']) {
    const out = reportToText(r, { format, question: Q });
    assert.equal(out.trim(), 'Not enough to score. Try again with a longer answer.');
  }
  const bare = reportToText({ insufficient: true }, {});
  assert.match(bare, /Not enough to score/);
});

test('injection note is shown in both formats', () => {
  const r = clone(sample.report);
  r.injectionDetected = true;
  r.notes = ['Your answer contained instructions aimed at the scorer. They were ignored.'];
  for (const format of ['markdown', 'chat']) {
    const out = reportToText(r, { format });
    assert.ok(out.includes('instructions aimed at the scorer'), format);
  }
  // Flag without the note text still produces the note, once.
  const r2 = clone(sample.report);
  r2.injectionDetected = true;
  r2.notes = [];
  const out2 = reportToText(r2, { format: 'chat' });
  assert.equal(out2.split('instructions aimed at the scorer').length - 1, 1);
});

test('no undefined or NaN with sparse or odd input', () => {
  const odd = [
    {},
    { total: NaN, parts: { star: { score: NaN, situation: { score: undefined } }, fluency: {} }, topTwoFixes: [null, 5], notes: [null] },
    { total: 50, parts: { values: { score: 5, max: 15 } }, topTwoFixes: ['Only one fix'] },
  ];
  for (const r of odd) {
    for (const format of ['markdown', 'chat']) {
      for (const fluencyMeasured of [true, false]) {
        assertClean(reportToText(r, { format, fluencyMeasured, full: true }));
        assertClean(reportToText(r, { format, fluencyMeasured }));
      }
    }
  }
  assertClean(reportToText(null, {}));
  assertClean(reportToText(sample.report));
});

test('chat stays under the limit even with long tips and quotes', () => {
  const r = clone(sample.report);
  const long = 'word '.repeat(200).trim();
  r.topTwoFixes = [long, long];
  r.parts.star.action.quote = long;
  r.notes = ['A note.'];
  const out = reportToText(r, { format: 'chat' });
  assert.ok(out.length <= CHAT_LIMIT, `chat length ${out.length}`);
});

test('score-file.js end to end in demo mode (typed .txt)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'score-file-test-'));
  try {
    const file = path.join(dir, 'answer.txt');
    fs.writeFileSync(
      file,
      'Last term my group project partner and I disagreed about how to split the work. ' +
        'I suggested a short call to list every task, and we agreed to swap two of them so each of us ' +
        'did what we were best at. We finished a day early and our tutor praised the report. ' +
        'I learned to raise a disagreement early and to bring a concrete proposal.',
    );
    const env = { ...process.env, OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' };
    const script = path.join(__dirname, '..', 'scripts', 'score-file.js');

    const md = spawnSync(process.execPath, [script, file], { env, encoding: 'utf8' });
    assert.equal(md.status, 0, md.stderr);
    assert.ok(md.stdout.includes(LABEL));
    assert.match(md.stdout, /out of 85/);
    assert.match(md.stderr, /DEMO/);
    assert.ok(!/OPENAI|ANTHROPIC|sk-/.test(md.stdout + md.stderr));
    assertClean(md.stdout);

    const outFile = path.join(dir, 'report.txt');
    const chat = spawnSync(process.execPath, [script, file, '--format', 'chat', '--out', outFile], { env, encoding: 'utf8' });
    assert.equal(chat.status, 0, chat.stderr);
    assert.ok(chat.stdout.includes(LABEL));
    assert.ok(chat.stdout.length <= CHAT_LIMIT);
    assert.equal(fs.readFileSync(outFile, 'utf8'), chat.stdout);

    const bad = spawnSync(process.execPath, [script, path.join(dir, 'missing.txt')], { env, encoding: 'utf8' });
    assert.notEqual(bad.status, 0);
    const badFmt = spawnSync(process.execPath, [script, file, '--format', 'html'], { env, encoding: 'utf8' });
    assert.notEqual(badFmt.status, 0);
    const noArgs = spawnSync(process.execPath, [script], { env, encoding: 'utf8' });
    assert.notEqual(noArgs.status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
