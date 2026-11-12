'use strict';

// v3.2: the question bank by type of role. The bank must stay generic: written for practice,
// never an employer's real questions, and only kinds the STAR marking can score fairly.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const questions = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));

const KINDS = ['behavioural', 'motivation', 'situational'];
// Technical and case-study questions (v7.0) are marked on their own scheme (server/scoring/technical.js).
const ALL_KINDS = [...KINDS, 'technical'];
const TRACKS = ['general', 'finance', 'consulting', 'law', 'audit', 'technology'];

// Employers and platforms students commonly apply to. None may appear in a question.
const EMPLOYER_NAMES = [
  'goldman', 'morgan', 'barclays', 'hsbc', 'lloyds', 'natwest', 'citi', 'ubs', 'deutsche', 'rothschild',
  'lazard', 'blackrock', 'mckinsey', 'bain', 'bcg', 'boston consulting', 'accenture', 'deloitte', 'pwc',
  'pricewaterhouse', 'kpmg', 'ernst', 'grant thornton', 'bdo', 'clifford chance', 'linklaters',
  'allen & overy', 'freshfields', 'slaughter', 'google', 'amazon', 'microsoft', 'meta', 'apple', 'hirevue',
];

test('every question has the fields the app and the prompt need', () => {
  assert.ok(Array.isArray(questions));
  const ids = new Set();
  const texts = new Set();
  for (const q of questions) {
    assert.match(q.id, /^q-[a-z0-9-]+$/, `id ${q.id}`);
    assert.ok(!ids.has(q.id), `duplicate id ${q.id}`);
    ids.add(q.id);
    assert.ok(typeof q.text === 'string' && q.text.length >= 20 && q.text.length <= 300, `text length for ${q.id}`);
    assert.match(q.text, /[?.]$/, `${q.id} ends with a full stop or question mark`);
    assert.ok(!texts.has(q.text.toLowerCase()), `duplicate text ${q.id}`);
    texts.add(q.text.toLowerCase());
    assert.ok(typeof q.skill === 'string' && q.skill.length >= 5, `skill for ${q.id}`);
    assert.ok(ALL_KINDS.includes(q.kind), `kind for ${q.id}`);
    assert.ok(TRACKS.includes(q.track), `track for ${q.id}`);
  }
});

test('the bank is big enough for a season and every track has each kind of question', () => {
  assert.ok(questions.length >= 30, `only ${questions.length} questions`);
  for (const track of TRACKS) {
    const inTrack = questions.filter((q) => q.track === track);
    assert.ok(inTrack.length >= 4, `${track} has ${inTrack.length}`);
    for (const kind of KINDS) {
      assert.ok(inTrack.some((q) => q.kind === kind), `${track} has no ${kind} question`);
    }
  }
});

test('no question names an employer or an interview platform', () => {
  for (const q of questions) {
    const t = `${q.text} ${q.skill}`.toLowerCase();
    for (const name of EMPLOYER_NAMES) {
      assert.ok(!new RegExp(`\\b${name.replace(/[&]/g, '\\$&')}\\b`).test(t), `${q.id} mentions "${name}"`);
    }
  }
});

test('no commercial-awareness or brainteaser questions, which the STAR marking would mis-score', () => {
  for (const q of questions) {
    assert.doesNotMatch(q.text, /recent (news|deal|story)|in the news this|market size|how many .* are there|estimate the/i, q.id);
    assert.doesNotMatch(q.skill, /commercial awareness/i, q.id);
  }
});

test('the page has the type-of-role filter and says the questions are not an employer\'s', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  assert.match(html, /<select id="track"/);
  assert.match(html, /not any employer's real questions/);
  const js = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  for (const track of TRACKS) assert.ok(js.includes(`${track}:`), `label for ${track}`);
});
