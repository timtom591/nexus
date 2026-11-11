'use strict';

// Delivery facts: exact counts taken from the transcript text, by fixed rules. No model is involved
// and nothing here changes a score. They are shown as facts, not marks (docs/adr/0001).
//
// - "I" versus "we": how often the candidate speaks as "I" (I, I'm, I've, I'd, I'll) and as "we"
//   (we, we're, we've, we'd, we'll). An answer that is mostly "we" hides what the candidate did.
// - Hedging phrases: a short fixed list of phrases that soften a statement. Each is counted as a
//   whole phrase, case-insensitively.
//
// Deliberately not counted: anything about accent, pronunciation or grammar.

const I_FORMS = new Set(['i', "i'm", "i've", "i'd", "i'll"]);
const WE_FORMS = new Set(['we', "we're", "we've", "we'd", "we'll"]);

// Kept short on purpose: only phrases that are hedges nearly every time they are said.
const HEDGES = [
  'i think',
  'i guess',
  'i suppose',
  'i feel like',
  'kind of',
  'sort of',
  'maybe',
  'probably',
  'hopefully',
  'to be honest',
];

// Lowercase and straighten curly apostrophes, then split into runs of words that have no
// punctuation between them. Phrases are only counted inside one run, so "kind. Of course" and
// "kind, of" are not counted as "kind of".
function runs(text) {
  if (typeof text !== 'string') return [];
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .split(/[^a-z'\s]+/)
    .map((run) => run.split(/\s+/).map((t) => t.replace(/^'+|'+$/g, '')).filter(Boolean))
    .filter((run) => run.length);
}

function countPhrase(toks, phraseToks) {
  let n = 0;
  for (let i = 0; i + phraseToks.length <= toks.length; i++) {
    let hit = true;
    for (let j = 0; j < phraseToks.length; j++) {
      if (toks[i + j] !== phraseToks[j]) { hit = false; break; }
    }
    if (hit) n++;
  }
  return n;
}

function computeDelivery(text) {
  const all = runs(text);
  let iCount = 0;
  let weCount = 0;
  for (const run of all) {
    for (const t of run) {
      if (I_FORMS.has(t)) iCount++;
      else if (WE_FORMS.has(t)) weCount++;
    }
  }
  const hedges = [];
  let hedgeCount = 0;
  for (const phrase of HEDGES) {
    const parts = phrase.split(' ');
    const count = all.reduce((n, run) => n + countPhrase(run, parts), 0);
    if (count > 0) {
      hedges.push({ phrase, count });
      hedgeCount += count;
    }
  }
  hedges.sort((a, b) => b.count - a.count || a.phrase.localeCompare(b.phrase));
  return { iCount, weCount, hedgeCount, hedges };
}

module.exports = { computeDelivery, HEDGES };
