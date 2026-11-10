'use strict';
// WCAG 2.x contrast checks for the colour tokens in public/styles.css (light and dark).
// If someone picks a colour that fails AA, this test fails.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CSS = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

// ---- WCAG maths ----
function channel(v) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}
function luminance(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  assert.ok(m, `not a 6-digit hex colour: ${hex}`);
  const n = parseInt(m[1], 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// ---- token parsing ----
function declarations(block) {
  const out = {};
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) out[m[1]] = m[2].trim();
  return out;
}
// Returns the body of the block that starts at the "{" found at/after index `from`, honouring nesting.
function blockAt(css, from) {
  const open = css.indexOf('{', from);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error('unbalanced braces in styles.css');
}

const lightBlock = blockAt(CSS, CSS.search(/(^|\n):root\s*\{/));
const darkMedia = blockAt(CSS, CSS.search(/@media\s*\(prefers-color-scheme:\s*dark\)/));
const darkBlock = blockAt(darkMedia, darkMedia.search(/:root\s*\{/));

const light = declarations(lightBlock);
const dark = Object.assign({}, light, declarations(darkBlock));

const COLOUR_TOKENS = Object.keys(light).filter((k) => /^#[0-9a-f]{6}$/i.test(light[k]));

// [foreground token, background token, minimum ratio, what it is]
const TEXT = 4.5;
const UI = 3;
const PAIRS = [
  ['--text', '--bg', TEXT, 'main text on page background'],
  ['--text', '--surface', TEXT, 'main text on cards'],
  ['--text', '--surface-2', TEXT, 'main text on muted surface'],
  ['--text-muted', '--bg', TEXT, 'muted text on page background'],
  ['--text-muted', '--surface', TEXT, 'muted text on cards'],
  ['--text-muted', '--surface-2', TEXT, 'muted text on muted surface'],
  ['--on-primary', '--primary', TEXT, 'button text on filled button'],
  ['--on-primary', '--primary-hover', TEXT, 'button text on filled button (hover)'],
  ['--on-primary-soft', '--primary-soft', TEXT, 'text on info message and consent card'],
  ['--text', '--primary-soft', TEXT, 'text on button hover background'],
  ['--link', '--bg', TEXT, 'link on page background'],
  ['--link', '--surface', TEXT, 'link on cards and header'],
  ['--link', '--surface-2', TEXT, 'link on muted surface'],
  ['--link', '--primary-soft', TEXT, 'link on info message'],
  ['--primary', '--surface', TEXT, 'mic icon and accents on cards'],
  ['--primary', '--primary-soft', TEXT, 'mic icon on its badge'],
  ['--focus', '--bg', UI, 'focus ring on page background'],
  ['--focus', '--surface', UI, 'focus ring on cards'],
  ['--focus', '--surface-2', UI, 'focus ring on muted surface'],
  ['--focus', '--primary-soft', UI, 'focus ring on tinted surfaces'],
  ['--focus', '--warn-bg', UI, 'focus ring on notes and banners'],
  ['--border-strong', '--bg', UI, 'form control border on page background'],
  ['--border-strong', '--surface', UI, 'form control border on cards'],
  ['--border-strong', '--surface-2', UI, 'border on muted surface'],
  ['--primary', '--surface-2', UI, 'primary accent on muted surface'],
  ['--accent', '--surface-2', UI, 'quote accent rule on quote background'],
  ['--accent', '--surface', UI, 'quote accent rule on cards'],
  ['--meter-fill', '--meter-track', UI, 'score meter fill against its track'],
  ['--border-strong', '--surface', UI, 'score meter outline'],
  ['--rec', '--bg', UI, 'recording dot on page background'],
  ['--rec', '--surface', UI, 'recording dot on cards'],
  // notes / banners / messages
  ['--warn-text', '--warn-bg', TEXT, 'demo banner, sample banner and notes text'],
  ['--warn-border', '--warn-bg', UI, 'banner and notes border'],
  ['--danger-text', '--danger-bg', TEXT, 'error message text'],
  ['--danger-border', '--danger-bg', UI, 'error message border'],
  ['--success-text', '--success-bg', TEXT, 'success message text'],
  ['--success-border', '--success-bg', UI, 'success message border'],
  ['--primary', '--primary-soft', UI, 'info message border'],
  // report callout (top two fixes)
  ['--callout-text', '--callout-bg', TEXT, 'top fixes text on callout'],
  ['--callout-accent', '--callout-bg', TEXT, 'top fixes numbers and rule on callout']
];

for (const [name, theme] of [['light', light], ['dark', dark]]) {
  test(`${name} theme defines every colour token as a 6-digit hex`, () => {
    for (const token of COLOUR_TOKENS) {
      assert.match(theme[token] || '', /^#[0-9a-f]{6}$/i, `${name}: ${token} missing or not a hex colour`);
    }
  });

  for (const [fg, bg, min, what] of PAIRS) {
    test(`${name}: ${what} (${fg} on ${bg}) is at least ${min}:1`, () => {
      assert.ok(theme[fg], `${name}: ${fg} is not defined`);
      assert.ok(theme[bg], `${name}: ${bg} is not defined`);
      const ratio = contrast(theme[fg], theme[bg]);
      assert.ok(ratio >= min, `${name}: ${fg} ${theme[fg]} on ${bg} ${theme[bg]} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
    });
  }
}

test('the dark palette really overrides the light one (not a copy)', () => {
  for (const token of ['--bg', '--surface', '--text', '--primary', '--link', '--focus']) {
    assert.notEqual(dark[token].toLowerCase(), light[token].toLowerCase(), `${token} is identical in both themes`);
  }
});

test('contrast helper matches known WCAG values', () => {
  assert.ok(Math.abs(contrast('#000000', '#ffffff') - 21) < 0.001);
  assert.ok(Math.abs(contrast('#777777', '#ffffff') - 4.48) < 0.01);
  // The suggested teal fails with white text, which is why the buttons use a darker teal.
  assert.ok(contrast('#0d9488', '#ffffff') < 4.5);
});

test('styles.css stays within the strict CSP: no imports, no external urls, no web fonts', () => {
  assert.ok(!/@import/i.test(CSS), '@import found');
  assert.ok(!/url\(\s*['"]?(https?:)?\/\//i.test(CSS), 'external url() found');
  assert.ok(!/@font-face/i.test(CSS), '@font-face found');
});

// Retry coach panel (.compare-*): every colour pair it uses, so a future edit cannot slip below AA.
const COMPARE_PAIRS = [
  ['--text', '--surface', TEXT, 'compare panel text on card'],
  ['--text-muted', '--surface', TEXT, 'compare last-time numbers and caveat on card'],
  ['--on-primary-soft', '--primary-soft', TEXT, 'compare "up"/"down" tag text'],
  ['--primary', '--primary-soft', UI, 'compare "up"/"down" tag border'],
  ['--text-muted', '--surface-2', TEXT, 'compare "similar" tag text'],
  ['--border-strong', '--surface-2', UI, 'compare "similar" tag border'],
  ['--warn-text', '--warn-bg', TEXT, 'compare demo-mode line text'],
  ['--warn-border', '--warn-bg', UI, 'compare demo-mode line border'],
  ['--primary', '--surface', UI, 'compare panel accent rule on card']
];

for (const [name, theme] of [['light', light], ['dark', dark]]) {
  for (const [fg, bg, min, what] of COMPARE_PAIRS) {
    test(`${name}: ${what} (${fg} on ${bg}) is at least ${min}:1`, () => {
      assert.ok(theme[fg] && theme[bg], `${name}: ${fg} or ${bg} is not defined`);
      const ratio = contrast(theme[fg], theme[bg]);
      assert.ok(ratio >= min, `${name}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1`);
    });
  }
}

test('compare panel rules only use defined colour tokens and no inline-style hooks', () => {
  const rules = CSS.match(/\.compare-[^{]*\{[^}]*\}/g) || [];
  assert.ok(rules.length > 0, 'no .compare-* rules found');
  for (const rule of rules) {
    for (const m of rule.matchAll(/var\((--[a-z0-9-]+)\)/gi)) {
      assert.ok(light[m[1]] !== undefined, `${m[1]} used in ${rule.split('{')[0].trim()} is not defined`);
    }
    assert.ok(!/#[0-9a-f]{3,8}\b/i.test(rule), `hard-coded colour in ${rule.split('{')[0].trim()}`);
  }
});

test('reduced motion and focus styles are present', () => {
  assert.match(CSS, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(CSS, /:focus-visible\s*\{[^}]*outline:/);
});
