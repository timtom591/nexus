'use strict';

// v7.4: the landing page shows one marked excerpt (a mark, its quote, its tip) so a visitor can
// see what "every mark comes with a quote" means before recording. The excerpt is static HTML,
// so these tests keep it word for word equal to the sample report it claims to come from.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { sample } = require('../server/sample-report');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

const block = (/<figure class="card mark-example"[\s\S]*?<\/figure>/.exec(html) || [''])[0];
const inner = (id) => {
  const m = new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</(?:span|blockquote|p)>`).exec(block);
  return m ? m[1].replace(/<strong>.*?<\/strong>/, '').trim() : null;
};

test('the excerpt is on the setup page, above "How scoring works"', () => {
  assert.ok(block, 'figure.mark-example exists');
  assert.ok(html.indexOf('mark-example') < html.indexOf('id="how-scoring"'));
  assert.ok(html.indexOf('id="view-setup"') < html.indexOf('mark-example'));
  assert.ok(html.indexOf('mark-example') < html.indexOf('id="view-prep"'));
});

test('its mark, quote and tip are exactly those of the sample report', () => {
  const direct = sample.report.parts.answersQuestion.direct;
  assert.equal(inner('mark-example-score'), `${direct.score} / ${direct.max}`);
  assert.equal(inner('mark-example-quote'), direct.quote);
  assert.equal(inner('mark-example-tip'), direct.tip);
  // And the quote really is in the sample answer.
  assert.ok(sample.transcript.text.includes(direct.quote));
});

test('it says the answer is an example and not a student\'s recording', () => {
  assert.match(block, /One mark from the sample report/);
  assert.match(block, /written for this page as an example\. It is not a student's recording\./);
  assert.doesNotMatch(block, /real student|real candidate|testimonial/i);
});

test('its button opens the same sample report as the hero button', () => {
  assert.match(block, /<button type="button" id="btn-sample-2" class="btn">See the whole sample report<\/button>/);
  assert.match(js, /\$\('btn-sample-2'\)\.addEventListener\('click', showSample\)/);
});
