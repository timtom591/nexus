'use strict';
// "Today's free answer is used" notice: the header parser, and that the count stays in memory.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const app = pub('app.js');
const html = pub('index.html');

function loadParser() {
  const m = app.match(/function parseFreeRemaining\(v\) \{[\s\S]*?\n  \}/);
  assert.ok(m, 'parseFreeRemaining is defined in app.js');
  return new Function(m[0] + '\nreturn parseFreeRemaining;')();
}

test('parseFreeRemaining reads whole numbers and rejects anything else', () => {
  const parse = loadParser();
  assert.equal(parse('0'), 0);
  assert.equal(parse('3'), 3);
  assert.equal(parse(' 0 '), 0);
  for (const bad of [null, undefined, '', 'abc', '-1', '1.5', '0x0', 0, '1e3']) {
    assert.equal(parse(bad), null, String(bad));
  }
});

test('the free count is never written to browser storage or cookies', () => {
  assert.doesNotMatch(app, /(localStorage|sessionStorage)[^;\n]*freeRemaining/);
  assert.doesNotMatch(app, /freeRemaining[^;\n]*(localStorage|sessionStorage|document\.cookie)/);
  assert.doesNotMatch(app, /document\.cookie/);
  // The only storage key the app writes is the pass code.
  const keys = app.match(/(?:localStorage|sessionStorage)\.setItem\(([^,]+),/g) || [];
  for (const k of keys) assert.match(k, /PASS_KEY/);
});

test('the header is ignored when a pass code was sent', () => {
  assert.match(app, /freeRemaining = sentCode \? null : parseFreeRemaining\(r\.freeRemaining\)/);
});

test('notice markup: plain wording, hidden by default, season pass link opens safely', () => {
  assert.match(html, /<div id="free-used" class="message info free-used" hidden>/);
  assert.match(html, /Today's free answer is used\. It resets at midnight UTC\./);
  assert.match(html, /id="free-used-pass" hidden>If you want to keep practising, you can <a id="free-used-pass-link" href="#" target="_blank" rel="noopener noreferrer">get a season pass<\/a>\./);
  assert.match(html, /id="btn-free-back" class="btn primary" hidden>Back to start</);
  assert.equal(app.match(/Today\\'s free answer is used\. It resets at midnight UTC\./g).length, 1, 'announced text matches the notice');
});

test('report mode hides the retry buttons only when no free answer is left and it is not the sample', () => {
  const fn = app.slice(app.indexOf('function setReportMode'), app.indexOf('function renderReport'));
  assert.match(fn, /var used = !isSample && freeRemaining === 0;/);
  assert.match(fn, /\$\('btn-again'\)\.hidden = isSample \|\| used;/);
  assert.match(fn, /\$\('btn-new'\)\.hidden = isSample \|\| used;/);
  assert.match(fn, /payUrl\(\)/);
  const setup = app.slice(app.indexOf('function goSetup'), app.indexOf('function init'));
  assert.match(setup, /\$\('free-used'\)\.hidden = true;/);
});

test('every way into a new recording is closed once the free answer is used', () => {
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const begin = app.slice(app.indexOf('function beginSession()'), app.indexOf('function beginSession()') + 900);
  require('node:assert').match(begin, /freeRemaining === 0 && !\(passesOn\(\) && passCode\)/);
  require('node:assert').match(app, /!isSample && selection && freeRemaining !== 0/);
});
