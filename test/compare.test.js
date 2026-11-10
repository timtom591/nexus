'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const C = require(path.join(__dirname, '..', 'public', 'compare.js'));
const { compareReports, describeChange, mostMovedPart, describeMostMoved } = C;

function fluency(score, extra) {
  return Object.assign({ score, maxScore: 15, fillerCount: 5, fillersPerMin: 4.2, longPauses: 1, longestPauseSec: 3.4, wpm: 140, usedFraction: 0.8, deductions: [] }, extra || {});
}

function report(s) {
  return {
    total: 0,
    parts: {
      star: { score: s.star, max: 30 },
      answersQuestion: { score: s.aq, max: 25 },
      fluency: fluency(s.fl, s.flExtra),
      values: { score: s.values, max: 15 },
      role: { score: s.role, max: 15 }
    },
    topTwoFixes: ['a', 'b'],
    notes: []
  };
}

const BASE = { star: 20, aq: 18, fl: 10, values: 8, role: 9 };
const IDS = { previousQuestionId: 'q1', currentQuestionId: 'q1' };

function compareWith(delta) {
  const cur = Object.assign({}, BASE, delta);
  return compareReports(report(BASE), report(cur), IDS);
}

function partOf(cmp, key) {
  return cmp.parts.find((p) => p.key === key);
}

test('module loads in Node via require and exports the API', () => {
  assert.equal(typeof compareReports, 'function');
  assert.equal(typeof describeChange, 'function');
  assert.equal(typeof mostMovedPart, 'function');
});

test('parts come back in order with the agreed labels', () => {
  const cmp = compareWith({});
  assert.deepEqual(cmp.parts.map((p) => [p.key, p.label]), [
    ['star', 'Structure'],
    ['answersQuestion', 'Answering the question'],
    ['fluency', 'Fluency'],
    ['values', 'Company fit'],
    ['role', 'Role fit']
  ]);
  assert.deepEqual(partOf(cmp, 'star'), { key: 'star', label: 'Structure', previous: 20, current: 20, max: 30, change: 'similar' });
  assert.equal(partOf(cmp, 'fluency').max, 15);
});

test('change thresholds: exactly 1 point is similar, 2 points is up or down', () => {
  assert.equal(partOf(compareWith({ star: 21 }), 'star').change, 'similar');
  assert.equal(partOf(compareWith({ star: 19 }), 'star').change, 'similar');
  assert.equal(partOf(compareWith({ star: 20 }), 'star').change, 'similar');
  assert.equal(partOf(compareWith({ star: 22 }), 'star').change, 'up');
  assert.equal(partOf(compareWith({ star: 18 }), 'star').change, 'down');
  assert.equal(partOf(compareWith({ star: 30 }), 'star').change, 'up');
  assert.equal(partOf(compareWith({ role: 0 }), 'role').change, 'down');
});

test('returns null when a report is missing', () => {
  assert.equal(compareReports(null, report(BASE), IDS), null);
  assert.equal(compareReports(report(BASE), null, IDS), null);
  assert.equal(compareReports(undefined, undefined, IDS), null);
  assert.equal(compareReports('x', report(BASE), IDS), null);
});

test('returns null when either report is insufficient', () => {
  const thin = { total: 0, insufficient: true, parts: {}, topTwoFixes: [], notes: [] };
  assert.equal(compareReports(thin, report(BASE), IDS), null);
  assert.equal(compareReports(report(BASE), thin, IDS), null);
});

test('returns null when the question ids differ or are missing', () => {
  assert.equal(compareReports(report(BASE), report(BASE), { previousQuestionId: 'q1', currentQuestionId: 'q2' }), null);
  assert.equal(compareReports(report(BASE), report(BASE), {}), null);
  assert.equal(compareReports(report(BASE), report(BASE)), null);
  assert.equal(compareReports(report(BASE), report(BASE), { previousQuestionId: 'q1' }), null);
});

test('question ids compare as strings', () => {
  assert.ok(compareReports(report(BASE), report(BASE), { previousQuestionId: 3, currentQuestionId: '3' }));
});

test('output has no total or combined number anywhere', () => {
  const cmp = compareWith({ star: 28, aq: 10, fl: 15, values: 15, role: 0 });
  const badKey = /total|overall|combined|sum|improv|net|aggregate/i;
  const seen = [];
  (function walk(node, trail) {
    if (Array.isArray(node)) {
      node.forEach((v, i) => walk(v, trail.concat(i)));
    } else if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) {
        assert.ok(!badKey.test(k), `suspicious key ${trail.concat(k).join('.')}`);
        walk(node[k], trail.concat(k));
      }
    } else {
      seen.push(node);
      if (typeof node === 'string') assert.ok(!/improved by|total|overall|points? better/i.test(node), `suspicious text: ${node}`);
    }
  })(cmp, []);
  assert.deepEqual(Object.keys(cmp).sort(), ['caveat', 'fluency', 'parts']);
  for (const p of cmp.parts) assert.deepEqual(Object.keys(p).sort(), ['change', 'current', 'key', 'label', 'max', 'previous']);

  // No value anywhere equals the sum of the current parts, the sum of the previous parts or their difference.
  const sumPrev = cmp.parts.reduce((a, p) => a + p.previous, 0);
  const sumCur = cmp.parts.reduce((a, p) => a + p.current, 0);
  for (const bad of [sumPrev, sumCur, sumCur - sumPrev]) {
    assert.ok(!seen.includes(bad) || cmp.parts.some((p) => p.previous === bad || p.current === bad) || bad === 0, `combined number ${bad} found`);
  }
  for (const p of cmp.parts) assert.ok(!('delta' in p) && !('difference' in p));
});

test('caveat text is present and exact', () => {
  const cmp = compareWith({});
  assert.equal(cmp.caveat, 'Scores can move between attempts even when the answer is about the same, so treat small changes as noise.');
  assert.equal(C.CAVEAT, cmp.caveat);
});

test('describeChange wording', () => {
  const up = { key: 'star', label: 'Structure', previous: 23, current: 26, max: 30, change: 'up' };
  assert.equal(describeChange(up), 'Structure: 23 out of 30 last time, 26 now (up).');
  const down = { key: 'role', label: 'Role fit', previous: 9, current: 4, max: 15, change: 'down' };
  assert.equal(describeChange(down), 'Role fit: 9 out of 15 last time, 4 now (down).');
  const same = { key: 'values', label: 'Company fit', previous: 8, current: 8, max: 15, change: 'similar' };
  assert.equal(describeChange(same), 'Company fit: 8 out of 15 last time, 8 now (similar).');
  assert.equal(describeChange(null), '');
});

test('mostMovedPart picks the largest move by points, either direction', () => {
  const cmp = compareWith({ star: 24, aq: 10, fl: 13, values: 9, role: 9 });
  const m = mostMovedPart(cmp.parts);
  assert.equal(m.key, 'answersQuestion'); // -8 beats +4
  assert.match(describeMostMoved(cmp.parts), /^Answering the question changed the most/);
});

test('mostMovedPart is null when everything is similar, and ties go to the first part', () => {
  const same = compareWith({ star: 21, aq: 17, fl: 11, values: 9, role: 8 });
  assert.equal(mostMovedPart(same.parts), null);
  assert.equal(describeMostMoved(same.parts), '');
  const tie = compareWith({ star: 23, aq: 21 });
  assert.equal(mostMovedPart(tie.parts).key, 'star');
  assert.equal(mostMovedPart(null), null);
});

test('describeMostMoved stays neutral (no verdict words)', () => {
  const cmp = compareWith({ star: 28, aq: 5 });
  assert.doesNotMatch(describeMostMoved(cmp.parts), /improv|better|worse|got worse|good|bad|progress/i);
});

test('fluency metrics pass straight through', () => {
  const prev = report(Object.assign({}, BASE, { flExtra: { fillersPerMin: 6.5, longPauses: 3, wpm: 110 } }));
  const cur = report(Object.assign({}, BASE, { flExtra: { fillersPerMin: 2.1, longPauses: 0, wpm: 150 } }));
  const cmp = compareReports(prev, cur, IDS);
  assert.deepEqual(cmp.fluency, {
    fillersPerMin: { previous: 6.5, current: 2.1 },
    longPauses: { previous: 3, current: 0 },
    wpm: { previous: 110, current: 150 }
  });
});

test('missing fluency metrics become null, missing parts are skipped', () => {
  const prev = report(BASE);
  const cur = report(BASE);
  delete cur.parts.role;
  delete cur.parts.fluency.wpm;
  const cmp = compareReports(prev, cur, IDS);
  assert.equal(cmp.parts.some((p) => p.key === 'role'), false);
  assert.deepEqual(cmp.fluency.wpm, { previous: 140, current: null });

  const bare = { total: 50, parts: {} };
  assert.equal(compareReports(bare, bare, IDS), null);
});

test('inputs are not mutated', () => {
  const prev = report(BASE);
  const cur = report(Object.assign({}, BASE, { star: 27 }));
  const opts = { previousQuestionId: 'q1', currentQuestionId: 'q1' };
  const snap = JSON.stringify([prev, cur, opts]);
  const cmp = compareReports(prev, cur, opts);
  describeChange(cmp.parts[0]);
  mostMovedPart(cmp.parts);
  assert.equal(JSON.stringify([prev, cur, opts]), snap);
  // The result does not share objects with the inputs.
  cmp.fluency.wpm.current = 1;
  assert.equal(cur.parts.fluency.wpm, 140);
});
