'use strict';
// Wording and numbers check.
// 1. User-facing text must not make prediction or guarantee claims, except for
//    a small list of exact negated phrases ("not a prediction").
// 2. Numbers written in docs must agree with the constants in code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---------------------------------------------------------------------------
// Scanner
// ---------------------------------------------------------------------------

// Multi-word terms allow any whitespace between words, so HTML line wraps
// cannot hide them.
const BANNED = [
  { name: 'predict', re: /\bpredict(?:s|ed|ing|ion|ions|ive|or|ors)?\b/gi },
  { name: 'pass rate', re: /\bpass\s+rates?\b/gi },
  { name: 'guarantee', re: /\bguarantee(?:s|d)?\b/gi },
  { name: 'HireVue score', re: /\bhirevue\s+scores?\b/gi },
  { name: 'chance of passing', re: /\bchances?\s+of\s+passing\b/gi },
  { name: 'will get you', re: /\bwill\s+get\s+you\b/gi },
  { name: 'land the job', re: /\b(?:land|lands|landing)\s+the\s+job\b/gi },
];

// Exact negated phrases that are allowed. Keep this short: each entry must be
// in use somewhere (checked below), so stale entries cannot pile up.
const ALLOWED_PHRASES = [
  'not a prediction', // "practice feedback, not a prediction of a real screening result"
  'No guarantees', // heading in public/terms.html
];

function phraseRegex(phrase) {
  const words = phrase.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp('\\b' + words.join('\\s+') + '\\b', 'gi');
}

// Returns [{ term, match, line }] for every banned use in `text` that is not
// inside an allowed phrase. `allowed` defaults to ALLOWED_PHRASES.
function scanClaims(text, allowed = ALLOWED_PHRASES) {
  // Blank out allowed phrases with spaces of the same length, so line numbers
  // and offsets stay correct.
  let masked = String(text);
  for (const phrase of allowed) {
    masked = masked.replace(phraseRegex(phrase), (m) => m.replace(/\S/g, ' '));
  }
  const hits = [];
  for (const { name, re } of BANNED) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(masked)) !== null) {
      const line = masked.slice(0, m.index).split('\n').length;
      hits.push({ term: name, match: String(text).slice(m.index, m.index + m[0].length), line });
    }
  }
  return hits.sort((a, b) => a.line - b.line);
}

const USER_FACING = [
  ...fs.readdirSync(path.join(ROOT, 'public')).filter((f) => f.endsWith('.html')).map((f) => 'public/' + f),
  'public/app.js',
  'public/mockset.js',
  'public/arrive.js',
  'server/report-markdown.js',
  'server/sample-report.js',
  'docs/pilot-guide.md',
  'README.md',
];

// ---------------------------------------------------------------------------
// Scanner self-tests (prove it catches planted strings)
// ---------------------------------------------------------------------------

test('scanner catches planted banned wording', () => {
  const planted = [
    ['This tool predicts your result.', 'predict'],
    ['Our prediction is strong.', 'predict'],
    ['We can predict outcomes.', 'predict'],
    ['A 90% pass rate for users.', 'pass rate'],
    ['Improve your PASS\nRATE today', 'pass rate'],
    ['We guarantee results.', 'guarantee'],
    ['Guaranteed interview.', 'guarantee'],
    ['Boost your HireVue score.', 'HireVue score'],
    ['Raise your chance of passing.', 'chance of passing'],
    ['Better chances  of passing.', 'chance of passing'],
    ['This will get you hired.', 'will get you'],
    ['Practice and land the job.', 'land the job'],
    ['<p>Help with landing\n  the job</p>', 'land the job'],
  ];
  for (const [text, term] of planted) {
    const hits = scanClaims(text);
    assert.equal(hits.length, 1, `expected one hit in ${JSON.stringify(text)}, got ${JSON.stringify(hits)}`);
    assert.equal(hits[0].term, term);
  }
});

test('scanner reports the line of each hit', () => {
  const hits = scanClaims('fine\nfine\nwe guarantee it\nnot a prediction\npredicts');
  assert.deepEqual(hits.map((h) => [h.term, h.line]), [['guarantee', 3], ['predict', 5]]);
});

test('scanner lets allowlisted negated phrases through', () => {
  assert.deepEqual(scanClaims('Practice feedback, not a prediction of a real screening result.'), []);
  assert.deepEqual(scanClaims('It is NOT A\n PREDICTION of any result.'), []);
  assert.deepEqual(scanClaims('<h2>No guarantees</h2>'), []);
  // The allowlist is exact: other negations are still caught.
  assert.equal(scanClaims('This does not predict anything.').length, 1);
  assert.equal(scanClaims('There is no guarantee.').length, 1);
  // An allowed phrase does not shield a banned word next to it.
  assert.equal(scanClaims('not a prediction, but we guarantee it').length, 1);
});

test('scanner does not flag unrelated words', () => {
  assert.deepEqual(scanClaims('You will get your money back. Passport rate. Landing page. Season pass.'), []);
});

// ---------------------------------------------------------------------------
// Real files
// ---------------------------------------------------------------------------

test('user-facing text has no prediction or guarantee claims', () => {
  const problems = [];
  for (const rel of USER_FACING) {
    for (const h of scanClaims(read(rel))) problems.push(`${rel}:${h.line} "${h.match}" (${h.term})`);
  }
  assert.deepEqual(problems, [], 'banned wording found:\n' + problems.join('\n'));
});

test('every allowlisted phrase is actually used', () => {
  const all = USER_FACING.map(read).join('\n');
  for (const phrase of ALLOWED_PHRASES) {
    assert.ok(phraseRegex(phrase).test(all), `allowlist entry "${phrase}" is unused; remove it`);
  }
});

// ---------------------------------------------------------------------------
// Doc numbers vs code constants
// ---------------------------------------------------------------------------

const DOCS = fs.readdirSync(path.join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => 'docs/' + f);

function linesOf(rel) {
  return read(rel).split('\n').map((text, i) => ({ rel, line: i + 1, text }));
}

test('docs agree with the variance pass mark (MAX_SPREAD)', () => {
  const { MAX_SPREAD } = require(path.join(ROOT, 'scripts', 'consistency.js'));
  assert.equal(typeof MAX_SPREAD, 'number');
  // "spread ... N points" or "total moves by more than N points".
  const re = /\b(?:spread\b[^.\n]*?|total\s+moves\s+by\s+more\s+than\s+)(\d+)\s+points?\b/gi;
  const found = [];
  const wrong = [];
  for (const rel of DOCS) {
    for (const { line, text } of linesOf(rel)) {
      for (const m of text.matchAll(re)) {
        found.push(m[0]);
        if (Number(m[1]) !== MAX_SPREAD) wrong.push(`${rel}:${line} says ${m[1]} points, MAX_SPREAD is ${MAX_SPREAD}`);
      }
    }
  }
  assert.ok(found.length > 0, 'expected at least one doc to state the spread pass mark');
  assert.deepEqual(wrong, [], wrong.join('\n'));
});

test('docs agree with the "similar" band (SIMILAR_MAX_DIFF)', () => {
  const { SIMILAR_MAX_DIFF } = require(path.join(ROOT, 'public', 'compare.js'));
  assert.equal(typeof SIMILAR_MAX_DIFF, 'number');
  const wrong = [];
  for (const rel of DOCS) {
    for (const { line, text } of linesOf(rel)) {
      if (!/similar/i.test(text)) continue;
      for (const m of text.matchAll(/\b(?:more\s+than|within|up\s+to|under|by)\s+(\d+)\s+points?\b/gi)) {
        if (Number(m[1]) !== SIMILAR_MAX_DIFF) wrong.push(`${rel}:${line} says ${m[1]} point(s), SIMILAR_MAX_DIFF is ${SIMILAR_MAX_DIFF}`);
      }
    }
  }
  assert.deepEqual(wrong, [], wrong.join('\n'));
});

function defaultPriceLabel() {
  const m = read('server/index.js').match(/const\s+DEFAULT_PRICE_LABEL\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(m, 'DEFAULT_PRICE_LABEL not found in server/index.js');
  return m[1];
}

function pricesIn(rel) {
  const out = [];
  for (const { line, text } of linesOf(rel)) {
    for (const m of text.matchAll(/£\d+(?:\.\d{2})?/g)) out.push({ rel, line, price: m[0] });
  }
  return out;
}

test('launch checklist prices match DEFAULT_PRICE_LABEL', () => {
  const label = defaultPriceLabel();
  const prices = pricesIn('docs/launch-checklist.md');
  assert.ok(prices.length > 0);
  const wrong = prices.filter((p) => p.price !== label).map((p) => `${p.rel}:${p.line} ${p.price} vs ${label}`);
  assert.deepEqual(wrong, [], wrong.join('\n'));
});

// The pilot asks peers for £5 while the season pass is £15. That is a known,
// open founder decision, so £5 is exempt here and tracked as a todo below.
const KNOWN_PILOT_PRICE = '£5';

test('pilot guide prices match DEFAULT_PRICE_LABEL (except the known £5 pilot ask)', () => {
  const label = defaultPriceLabel();
  const prices = pricesIn('docs/pilot-guide.md');
  assert.ok(prices.some((p) => p.price === label), `pilot guide should mention the pass price ${label}`);
  const wrong = prices
    .filter((p) => p.price !== label && p.price !== KNOWN_PILOT_PRICE)
    .map((p) => `${p.rel}:${p.line} ${p.price} vs ${label}`);
  assert.deepEqual(wrong, [], wrong.join('\n'));
});

test.todo('FOUNDER DECISION: £5 pilot vs £15 pass. docs/pilot-guide.md asks peers for £5 but DEFAULT_PRICE_LABEL is £15; decide which counts as a paying user for the 7 Dec kill rule');

module.exports = { scanClaims, BANNED, ALLOWED_PHRASES };
