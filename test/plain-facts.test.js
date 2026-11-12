'use strict';

// v7.1: the page says plainly what is free and what a pass costs, and its claims agree with the
// code. Found by a council reviewer reading the landing page as a first-time student.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createServer } = require('../server/index');
const { createLimiter } = require('../server/limits');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

async function config(limiter) {
  const server = createServer(limiter ? { limits: limiter } : {});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await (await fetch(`http://127.0.0.1:${server.address().port}/api/config`)).json();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('the config says how many answers a day are free and with a pass, from the real limits', async () => {
  const cfg = await config(createLimiter({ limit: 1, passLimit: 40 }));
  assert.deepEqual(cfg.allowance, { freePerDay: 1, passPerDay: 40 });
  const other = await config(createLimiter({ limit: 3, passLimit: 25 }));
  assert.deepEqual(other.allowance, { freePerDay: 3, passPerDay: 25 });
});

test('a limiter without the method gives no allowance rather than a wrong one', async () => {
  const bare = createLimiter({ limit: 1 });
  delete bare.allowances;
  assert.equal((await config(bare)).allowance, null);
});

test('the page states the free allowance by Start and the price in the pass panel', () => {
  assert.match(html, /<p id="free-line" class="hint" hidden><\/p>/);
  assert.match(html, /<p id="pass-facts" class="hint">/);
  assert.match(js, /'Free: ' \+ answersText\(free\) \+ '\. No sign-up and no card\.'/);
  assert.match(js, /'A season pass is ' \+ \(price \? price \+ ', paid once, for'/);
  assert.match(js, /It also unlocks the 3-question mock interview\./);
  // Nothing is promised that the code does not do: no delivery time, no end date.
  assert.doesNotMatch(js, /within \d+ (minutes|hours)|instantly|immediately emailed/i);
});

test('the number of questions on the page matches the bank', () => {
  const bank = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
  const m = /<dt id="question-count">(\d+)<\/dt>/.exec(html);
  assert.ok(m, 'the count has an id so the script can keep it right');
  assert.equal(Number(m[1]), bank.length);
  assert.match(js, /\$\('question-count'\)\.textContent = String\(config\.questions\.length\)/);
});

test('the page no longer says anything is kept, and says the report is not stored', () => {
  assert.doesNotMatch(html, /Only the text and scores are kept/);
  assert.match(html, /The text and scores are shown to me and are not stored\./);
  assert.match(html, /are not stored, so copy or download your report if you want to keep it/);
});

test('the page says technical questions are marked differently', () => {
  assert.match(html, /Technical and case-study questions use a different split/);
});
