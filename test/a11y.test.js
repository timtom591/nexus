'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');

test('start button is described by the visible hint', () => {
  const html = pub('index.html');
  assert.match(html, /id="btn-start"[^>]*aria-describedby="start-hint"/);
  assert.match(html, /id="start-hint"[^>]*>[^<]*Tick the box/);
});

test('rejected pass code is flagged on the input', () => {
  const js = pub('app.js');
  assert.match(js, /setAttribute\('aria-invalid', 'true'\)/);
  assert.match(js, /setAttribute\('aria-describedby', 'pass-status'\)/);
  assert.match(js, /removeAttribute\('aria-invalid'\)/);
});

test('total score card has a visually hidden heading', () => {
  assert.match(pub('app.js'), /el\('h2', \{ className: 'sr-only', text: 'Practice score' \}\)/);
});

for (const page of ['privacy.html', 'terms.html']) {
  test(page + ' has skip link, main target, hidden arrow and tall footer links', () => {
    const html = pub(page);
    assert.match(html, /<a class="skip-link" href="#main">/);
    assert.match(html, /<main id="main"/);
    assert.match(html, /<span aria-hidden="true">&larr;<\/span> Back to interview practice/);
    assert.match(html, /<footer class="site-footer">[\s\S]*class="footer-links"/);
  });
}

test('report headings wrap whole words', () => {
  const css = pub('styles.css');
  assert.doesNotMatch(css, /body\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /\.part-head\s*\{[^}]*flex-wrap:\s*wrap/);
});

test('the app shows the server\'s own message for "already scoring" and "too many attempts" 429s', () => {
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const assert = require('node:assert');
  const i429busy = app.indexOf("r.status === 429 && /already have an answer being scored/");
  const i429 = app.indexOf('} else if (r.status === 429) {');
  assert.ok(i429busy > 0 && i429busy < i429, 'the temporary one-at-a-time 429 is handled first and keeps the recording');
  const block = app.slice(i429, app.indexOf('r.status === 413'));
  assert.ok(block.indexOf('too many attempts') < block.indexOf('if (sentCode)') || block.indexOf('too many attempts') > -1 && block.indexOf("} else if (sentCode)") > block.indexOf('too many attempts'), 'attempt-cap message checked before the pass message');
  assert.match(app, /r\.status === 503 && \/busy\/i/);
});
