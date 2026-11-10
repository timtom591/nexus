'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'ledger.js');
const FIXTURE = path.resolve(__dirname, 'fixtures', 'ledger-sample.csv');
const TODAY = '2026-11-12';
const HEADER = 'initials,first_contacted,replied,tried_it,second_go,paid,last_action,next_follow_up,notes';

function run(args, cwd) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
}

function writeCsv(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

test('funnel counts and conversions on the fixture', () => {
  const r = run([FIXTURE, '--today', TODAY]);
  assert.equal(r.code, 0);
  assert.match(r.out, /Contacted:\s+7\b/);
  assert.match(r.out, /Replied:\s+5\b/);
  assert.match(r.out, /Tried it:\s+4\b/);
  assert.match(r.out, /Second go:\s+3\b/);
  assert.match(r.out, /Paid:\s+1\b/);
  assert.match(r.out, /Contacted to replied:\s+71%/);
  assert.match(r.out, /Replied to tried it:\s+80%/);
  assert.match(r.out, /Tried it to second go:\s+75%/);
  assert.match(r.out, /Second go to paid:\s+33%/);
});

test('conversion is n/a when the denominator is zero', () => {
  const dir = tmpDir();
  const file = writeCsv(dir, 'a.csv', `${HEADER}\nAB,,,,,,,,\n`);
  const r = run([file, '--today', TODAY, '--json']);
  assert.equal(r.code, 0);
  const j = JSON.parse(r.out);
  assert.equal(j.funnel.contacted, 0);
  assert.equal(j.conversion.contactedToReplied, null);
  const text = run([file, '--today', TODAY]);
  assert.match(text.out, /Contacted to replied:\s+n\/a/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('progress lines against both thresholds', () => {
  const r = run([FIXTURE, '--today', TODAY]);
  assert.match(r.out, /Paid: 1 of about 20 \(5%\)\. Repeat users: 3 of about 100 \(3%\)\./);
});

test('days left and pace needed per week', () => {
  const r = run([FIXTURE, '--today', TODAY, '--json']);
  const j = JSON.parse(r.out);
  assert.equal(j.daysLeft, 25);
  assert.deepEqual(j.pace.paid, { remaining: 19, perWeek: 5.3 });
  assert.deepEqual(j.pace.repeatUsers, { remaining: 97, perWeek: 27.2 });
  const text = run([FIXTURE, '--today', TODAY]);
  assert.match(text.out, /Days left until 7 Dec 2026: 25/);
  assert.match(text.out, /Paying users: 19 to go, about 5\.3 per week/);
});

test('days left on the deadline and after it', () => {
  const on = JSON.parse(run([FIXTURE, '--today', '2026-12-07', '--json']).out);
  assert.equal(on.daysLeft, 0);
  assert.equal(on.pace.paid.perWeek, null);
  const after = run([FIXTURE, '--today', '2026-12-10']);
  assert.match(after.out, /7 Dec 2026 was 3 days ago/);
  assert.match(after.out, /deadline has passed/);
});

test('follow-up list is sorted most overdue first', () => {
  const j = JSON.parse(run([FIXTURE, '--today', TODAY, '--json']).out);
  assert.deepEqual(
    j.followUps.map((f) => [f.initials, f.daysOverdue]),
    [
      ['IJ', 7],
      ['EF', 4],
      ['GH', 3],
    ],
  );
  assert.match(j.followUps[0].reason, /follow-up date/);
  assert.match(j.followUps[1].reason, /no second go/);
  assert.match(j.followUps[2].reason, /not tried/);
  const text = run([FIXTURE, '--today', TODAY]).out;
  assert.ok(text.indexOf('IJ') < text.indexOf('EF') && text.indexOf('EF') < text.indexOf('GH'));
});

test('a follow-up date in the future does not list the person', () => {
  const j = JSON.parse(run([FIXTURE, '--today', '2026-11-10', '--json']).out);
  const names = j.followUps.map((f) => f.initials);
  assert.ok(!names.includes('KL'));
  assert.ok(!names.includes('CD'));
});

test('rejects a full name, an email and a phone number, naming the row', () => {
  const dir = tmpDir();
  const cases = [
    ['Alice Smith', /Row 3: .*name/],
    ['alice@example.com', /Row 3: .*email/],
    ['07700 900123', /Row 3: .*phone/],
    ['Alice', /Row 3: .*name/],
  ];
  for (const [bad, pattern] of cases) {
    const file = writeCsv(dir, 'bad.csv', `${HEADER}\nAB,,,,,,,,\n"${bad}",,,,,,,,\n`);
    const r = run([file, '--today', TODAY]);
    assert.equal(r.code, 2, bad);
    assert.match(r.err, pattern, bad);
    assert.ok(!r.err.includes(bad), 'the error must not echo the personal data');
    assert.equal(r.out, '');
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bad dates and yes/no values name the row', () => {
  const dir = tmpDir();
  const badDate = writeCsv(dir, 'd.csv', `${HEADER}\nAB,2026-13-40,,,,,,,\n`);
  let r = run([badDate]);
  assert.equal(r.code, 2);
  assert.match(r.err, /Row 2: "first_contacted"/);
  const badBool = writeCsv(dir, 'b.csv', `${HEADER}\nAB,,maybe,,,,,,\n`);
  r = run([badBool]);
  assert.equal(r.code, 2);
  assert.match(r.err, /Row 2: "replied"/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('handles a UTF-8 BOM, CRLF line endings and quoted commas', () => {
  const dir = tmpDir();
  const lf = fs.readFileSync(FIXTURE, 'utf8');
  const crlf = '﻿' + lf.replace(/\n/g, '\r\n');
  const file = writeCsv(dir, 'crlf.csv', crlf);
  const a = JSON.parse(run([file, '--today', TODAY, '--json']).out);
  const b = JSON.parse(run([FIXTURE, '--today', TODAY, '--json']).out);
  assert.deepEqual(a, b);

  const { parseCsv } = require(SCRIPT);
  const recs = parseCsv('﻿a,"b, c","say ""hi"""\r\nx,y,z');
  assert.deepEqual(recs, [
    ['a', 'b, c', 'say "hi"'],
    ['x', 'y', 'z'],
  ]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('--json has the expected shape', () => {
  const r = run([FIXTURE, '--today', TODAY, '--json']);
  assert.equal(r.code, 0);
  const j = JSON.parse(r.out);
  assert.deepEqual(Object.keys(j), [
    'today',
    'deadline',
    'daysLeft',
    'people',
    'funnel',
    'conversion',
    'progress',
    'pace',
    'followUps',
  ]);
  assert.equal(j.today, TODAY);
  assert.equal(j.deadline, '2026-12-07');
  assert.equal(j.people, 8);
  assert.deepEqual(j.funnel, { contacted: 7, replied: 5, triedIt: 4, secondGo: 3, paid: 1 });
  assert.deepEqual(j.conversion, {
    contactedToReplied: 71,
    repliedToTriedIt: 80,
    triedItToSecondGo: 75,
    secondGoToPaid: 33,
  });
  assert.deepEqual(j.progress, {
    paid: { count: 1, target: 20, percent: 5 },
    repeatUsers: { count: 3, target: 100, percent: 3 },
  });
  assert.deepEqual(Object.keys(j.followUps[0]), ['initials', 'reason', 'daysOverdue']);
});

test('prints the privacy reminder on stderr', () => {
  const r = run([FIXTURE, '--today', TODAY]);
  assert.match(r.err, /This file is your private notes\. Keep it out of git and keep initials only\./);
});

test('exit code 2 for a missing file and for bad arguments', () => {
  const missing = run([path.join(os.tmpdir(), 'no-such-ledger-file.csv')]);
  assert.equal(missing.code, 2);
  assert.match(missing.err, /Could not read the file/);
  assert.equal(run([]).code, 2);
  assert.equal(run([FIXTURE, '--today', 'tomorrow']).code, 2);
  assert.equal(run([FIXTURE, '--nope']).code, 2);
});

test('a header with a missing column is rejected', () => {
  const dir = tmpDir();
  const file = writeCsv(dir, 'h.csv', 'initials,replied\nAB,yes\n');
  const r = run([file]);
  assert.equal(r.code, 2);
  assert.match(r.err, /Row 1: the header is missing/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('writes no files', () => {
  const cwd = tmpDir();
  const before = fs.readdirSync(cwd);
  assert.deepEqual(before, []);
  run([FIXTURE, '--today', TODAY], cwd);
  run([FIXTURE, '--today', TODAY, '--json'], cwd);
  run(['missing.csv'], cwd);
  assert.deepEqual(fs.readdirSync(cwd), []);
  fs.rmSync(cwd, { recursive: true, force: true });
});
