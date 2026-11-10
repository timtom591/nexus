'use strict';

// Golden tests for the fluency scorer. The expected values in
// test/fixtures/fluency-cases.json were worked out by hand from the rules in
// docs/contract.md, not by running the code.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const { computeFluency } = require('../server/scoring/fluency.js');

const cases = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'fluency-cases.json'), 'utf8')
);

test('there are 20 golden cases with unique names', () => {
  assert.equal(cases.length, 20);
  assert.equal(new Set(cases.map((c) => c.name)).size, cases.length);
});

for (const c of cases) {
  test(`golden: ${c.name}`, () => {
    const got = computeFluency(c.transcript, { limitSec: c.limitSec });
    const exp = c.expected;

    // Invariants that hold for every input.
    assert.equal(got.maxScore, 15);
    assert.ok(Number.isInteger(got.score) && got.score >= 0 && got.score <= 15, `score ${got.score} not an integer 0..15`);
    for (const key of ['fillerCount', 'fillersPerMin', 'longPauses', 'longestPauseSec', 'wpm', 'usedFraction']) {
      assert.ok(Number.isFinite(got[key]), `${key} is not a finite number`);
    }
    const totalDeducted = got.deductions.reduce((sum, d) => sum + d.points, 0);
    assert.equal(got.score, Math.max(0, 15 - totalDeducted), 'score must equal 15 minus the listed deductions');

    // Expected values from the fixture.
    if ('score' in exp) assert.equal(got.score, exp.score, 'score');
    if ('scoreAtMost' in exp) assert.ok(got.score <= exp.scoreAtMost, `score ${got.score} should be at most ${exp.scoreAtMost}`);
    assert.equal(got.fillerCount, exp.fillerCount, 'fillerCount');
    assert.equal(got.fillersPerMin, exp.fillersPerMin, 'fillersPerMin');
    assert.equal(got.longPauses, exp.longPauses, 'longPauses');
    assert.equal(got.longestPauseSec, exp.longestPauseSec, 'longestPauseSec');
    assert.equal(got.wpm, exp.wpm, 'wpm');
    assert.equal(got.usedFraction, exp.usedFraction, 'usedFraction');

    if (exp.deductions) {
      assert.equal(got.deductions.length, exp.deductions.length, `deductions: ${JSON.stringify(got.deductions)}`);
      exp.deductions.forEach((want, i) => {
        assert.equal(got.deductions[i].points, want.points, `deduction ${i} points`);
        assert.ok(
          got.deductions[i].reason.toLowerCase().includes(want.reasonIncludes),
          `deduction ${i} reason "${got.deductions[i].reason}" should mention "${want.reasonIncludes}"`
        );
      });
    }
  });
}
