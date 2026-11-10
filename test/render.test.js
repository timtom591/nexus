'use strict';

// Every setting the deploy check (scripts/smoke.js --env) looks for must be listed in render.yaml,
// so the host asks for it. Names only: render.yaml must never hold a secret value.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const yaml = fs.readFileSync(path.join(ROOT, 'render.yaml'), 'utf8');
const smoke = fs.readFileSync(path.join(ROOT, 'scripts', 'smoke.js'), 'utf8');

function renderKeys() {
  return [...yaml.matchAll(/-\s*key:\s*([A-Z0-9_]+)/g)].map((m) => m[1]);
}

function smokeEnvNames() {
  const start = smoke.indexOf('function checkEnv');
  assert.ok(start >= 0, 'checkEnv not found in scripts/smoke.js');
  const body = smoke.slice(start, smoke.indexOf('\n}\n', start));
  return [...new Set([...body.matchAll(/'([A-Z][A-Z0-9]*_[A-Z0-9_]+)'/g)].map((m) => m[1]))];
}

test('every setting smoke.js --env checks is listed in render.yaml', () => {
  const keys = new Set(renderKeys());
  const names = smokeEnvNames();
  assert.ok(names.includes('STATS_TOKEN') && names.length >= 5, names.join(','));
  const missing = names.filter((n) => !keys.has(n));
  assert.deepEqual(missing, []);
});

test('secrets in render.yaml are prompts (sync: false), never values', () => {
  const secret = /(KEY|SECRET|TOKEN|EMAIL|URL)$/;
  const lines = yaml.split('\n');
  lines.forEach((line, i) => {
    const m = /-\s*key:\s*([A-Z0-9_]+)/.exec(line);
    if (m && secret.test(m[1])) assert.match(lines[i + 1] || '', /^\s*sync:\s*false\s*$/, `${m[1]} must be sync: false`);
  });
  assert.doesNotMatch(yaml, /sk-|value:\s*["']?[A-Za-z0-9_-]{20,}/);
});
