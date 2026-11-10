'use strict';

// Deploy-day go/no-go check.
//
//   node scripts/smoke.js <baseUrl>        live check of a running site (GET requests only)
//   node scripts/smoke.js --env <file>     offline check of a .env file before deploying
//
// The live check never sends audio and never calls /api/score, so it costs nothing.
// The --env check never prints a value, not even part of one: only names and PASS/FAIL/WARN.
//
// Exit codes: 0 = GO, 1 = NO-GO, 2 = bad arguments.

const fs = require('node:fs');
const { parseEnv } = require('../server/index');

const DISCLAIMER = 'This is a deploy readiness check, not a legal or security sign-off.';

// Headers server/index.js sets on every response (BASE_HEADERS).
const REQUIRED_HEADERS = [
  'content-security-policy',
  'x-content-type-options',
  'referrer-policy',
  'x-frame-options',
  'permissions-policy',
  'strict-transport-security',
];

// The contact span on privacy.html and terms.html ships with this fallback text. public/legal.js
// replaces it in the browser from /api/config contactEmail, so it is expected in the raw HTML and is
// judged by the contact-email check instead.
const CONTACT_PLACEHOLDER = 'contact details to be added before launch';
const PLACEHOLDER_MARKERS = [/to be added/i, /\bTODO\b/, /\bTBD\b/, /lorem ipsum/i, /\[your[^\]]*\]/i, /\bplaceholder\b/i];

const MIN_API_KEY_LENGTH = 20;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function result(status, name, fix) {
  return { status, name, fix: fix || '' };
}

// Returns a URL object, or throws with a plain-English message.
function parseBaseUrl(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    throw new Error('Base URL is not a valid URL. Give your site\'s full address, starting with https and the host name.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Base URL must start with https://');
  }
  if (url.protocol === 'http:' && !LOCAL_HOSTS.has(url.hostname)) {
    throw new Error('Base URL must use https:// (plain http:// is only allowed for localhost)');
  }
  return url;
}

async function get(base, path, fetchImpl, headers) {
  const url = new URL(path, base);
  const res = await fetchImpl(url, { method: 'GET', headers: headers || {}, redirect: 'manual' });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text };
}

function stripContactPlaceholder(html) {
  return html.split(CONTACT_PLACEHOLDER).join('');
}

async function checkLive(baseUrl, { fetch: fetchImpl = globalThis.fetch } = {}) {
  const base = parseBaseUrl(baseUrl);
  const out = [];

  // 1. Health
  try {
    const r = await get(base, '/api/health', fetchImpl);
    let ok = false;
    try { ok = r.status === 200 && JSON.parse(r.text).ok === true; } catch { ok = false; }
    out.push(ok
      ? result('PASS', 'health')
      : result('FAIL', 'health', `GET /api/health returned ${r.status}, expected 200 {"ok":true}. Check the service is running and the logs.`));
  } catch {
    out.push(result('FAIL', 'health', 'Could not reach /api/health. Check the URL and that the service is up.'));
  }

  // 2 + 3. Config: real mode and contact email
  let config = null;
  try {
    const r = await get(base, '/api/config', fetchImpl);
    if (r.status === 200) config = JSON.parse(r.text);
  } catch {
    config = null;
  }
  if (!config || typeof config !== 'object') {
    out.push(result('FAIL', 'real mode (not demo)', 'Could not read /api/config. Check the service is running.'));
    out.push(result('FAIL', 'contact email', 'Could not read /api/config. Check the service is running.'));
  } else {
    const mode = config.mode || {};
    const mocks = [];
    if (mode.transcribe !== 'openai') mocks.push('transcription');
    if (mode.llm !== 'anthropic') mocks.push('scoring');
    out.push(mocks.length === 0
      ? result('PASS', 'real mode (not demo)')
      : result('FAIL', 'real mode (not demo)',
        `${mocks.join(' and ')} running in mock/demo mode. Set ${[
          mocks.includes('transcription') ? 'OPENAI_API_KEY' : null,
          mocks.includes('scoring') ? 'ANTHROPIC_API_KEY' : null,
        ].filter(Boolean).join(' and ')} on the host and redeploy.`));
    const email = typeof config.contactEmail === 'string' ? config.contactEmail.trim() : '';
    out.push(email.includes('@')
      ? result('PASS', 'contact email')
      : result('FAIL', 'contact email', 'No contact email. Set CONTACT_EMAIL on the host; until then the privacy and terms pages say "contact details to be added before launch".'));
  }

  // 4. Privacy and terms pages
  for (const page of ['/privacy.html', '/terms.html']) {
    const name = `${page.slice(1)} free of placeholders`;
    try {
      const r = await get(base, page, fetchImpl);
      if (r.status !== 200) {
        out.push(result('FAIL', name, `GET ${page} returned ${r.status}. Check public/ was deployed.`));
        continue;
      }
      const rest = stripContactPlaceholder(r.text);
      const hit = PLACEHOLDER_MARKERS.some((re) => re.test(rest));
      if (hit) out.push(result('FAIL', name, `${page} still contains placeholder text. Finish the page before launch.`));
      else if (!r.text.includes('/legal.js')) out.push(result('FAIL', name, `${page} does not load /legal.js, so the contact email will never be filled in.`));
      else out.push(result('PASS', name));
    } catch {
      out.push(result('FAIL', name, `Could not fetch ${page}.`));
    }
  }

  // 5. Security headers on the home page
  try {
    const r = await get(base, '/', fetchImpl);
    const missing = REQUIRED_HEADERS.filter((h) => !r.headers.get(h));
    if (r.status !== 200) out.push(result('FAIL', 'security headers', `Home page returned ${r.status}, expected 200.`));
    else if (missing.length) out.push(result('FAIL', 'security headers', `Home page is missing: ${missing.join(', ')}. Check a proxy or CDN is not stripping them.`));
    else out.push(result('PASS', 'security headers'));
  } catch {
    out.push(result('FAIL', 'security headers', 'Could not fetch the home page.'));
  }

  // 6. Stats hidden without a token
  try {
    const r = await get(base, '/api/stats', fetchImpl);
    out.push(r.status === 404
      ? result('PASS', 'stats hidden without token')
      : result('FAIL', 'stats hidden without token', `GET /api/stats without a token returned ${r.status}, expected 404. Check STATS_TOKEN and the deployed version.`));
  } catch {
    out.push(result('FAIL', 'stats hidden without token', 'Could not fetch /api/stats.'));
  }

  return out;
}

// Offline check of .env text. Looks at lengths and prefixes only; values never leave this function.
function checkEnv(text) {
  const env = parseEnv(text);
  const val = (k) => String(env[k] === undefined ? '' : env[k]).trim();
  const out = [];

  for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) {
    const v = val(key);
    if (!v) out.push(result('FAIL', key, `${key} is not set. Without it the app runs in demo mode.`));
    else if (v.length < MIN_API_KEY_LENGTH) out.push(result('FAIL', key, `${key} looks too short to be a real key. Paste the full key.`));
    else out.push(result('PASS', key));
  }

  const pass = val('PASS_SECRET');
  if (!pass) out.push(result('WARN', 'PASS_SECRET', 'PASS_SECRET is not set, so paid passes are off. Set it (32+ characters) if you sell passes.'));
  else if (pass.length < 32) out.push(result('FAIL', 'PASS_SECRET', 'PASS_SECRET is shorter than 32 characters. Generate a longer one (docs/deploy.md section 4).'));
  else out.push(result('PASS', 'PASS_SECRET'));

  const stats = val('STATS_TOKEN');
  if (!stats) out.push(result('WARN', 'STATS_TOKEN', 'STATS_TOKEN is not set, so /api/stats is off. Set one (16+ characters) if you want usage totals.'));
  else if (stats.length < 16) out.push(result('FAIL', 'STATS_TOKEN', 'STATS_TOKEN is shorter than 16 characters, so /api/stats stays off. Use a longer one.'));
  else out.push(result('PASS', 'STATS_TOKEN'));

  const pay = val('PAYMENT_LINK_URL');
  if (!pay) out.push(result('WARN', 'PAYMENT_LINK_URL', 'PAYMENT_LINK_URL is not set, so there is no buy button.'));
  else if (!pay.startsWith('https://')) out.push(result('FAIL', 'PAYMENT_LINK_URL', 'PAYMENT_LINK_URL must be an https address, otherwise the app ignores it.'));
  else out.push(result('PASS', 'PAYMENT_LINK_URL'));

  // The free limit is the founder's spend decision, so this never judges the default. It only flags a
  // high value, which is most likely the FREE_DAILY_LIMIT=10 line from the local real-key test.
  const freeLimit = Number.parseInt(val('FREE_DAILY_LIMIT'), 10);
  if (Number.isFinite(freeLimit) && freeLimit >= 10) {
    out.push(result('WARN', 'FREE_DAILY_LIMIT', 'FREE_DAILY_LIMIT is 10 or more. If that line is left over from the real-key test, remove it before deploying: each free answer costs you money.'));
  }

  out.push(val('CONTACT_EMAIL')
    ? result('PASS', 'CONTACT_EMAIL')
    : result('FAIL', 'CONTACT_EMAIL', 'CONTACT_EMAIL is not set. The privacy and terms pages need a contact address before launch.'));

  return out;
}

function verdict(results) {
  return results.some((r) => r.status === 'FAIL') ? 'NO-GO' : 'GO';
}

function formatReport(results) {
  const lines = results.map((r) => `${r.status.padEnd(4)}  ${r.name}${r.fix ? ` - ${r.fix}` : ''}`);
  lines.push('', verdict(results), DISCLAIMER);
  return lines.join('\n');
}

const USAGE = 'Usage:\n  node scripts/smoke.js <baseUrl>      (your site\'s https address)\n  node scripts/smoke.js --env <path>   e.g. --env .env';

// Returns { code, output }. Does not touch process state, so tests can call it directly.
async function run(argv, opts = {}) {
  if (argv.length === 2 && argv[0] === '--env') {
    let text;
    try {
      text = fs.readFileSync(argv[1], 'utf8');
    } catch {
      return { code: 2, output: `Could not read the .env file at the given path.\n${USAGE}` };
    }
    const results = checkEnv(text);
    return { code: verdict(results) === 'GO' ? 0 : 1, output: formatReport(results) };
  }
  if (argv.length === 1 && !argv[0].startsWith('-')) {
    try {
      parseBaseUrl(argv[0]);
    } catch (err) {
      return { code: 2, output: `${err.message}\n${USAGE}` };
    }
    const results = await checkLive(argv[0], opts);
    return { code: verdict(results) === 'GO' ? 0 : 1, output: formatReport(results) };
  }
  return { code: 2, output: USAGE };
}

module.exports = { checkLive, checkEnv, verdict, formatReport, parseBaseUrl, run, DISCLAIMER, REQUIRED_HEADERS };

if (require.main === module) {
  run(process.argv.slice(2)).then(({ code, output }) => {
    if (code === 2) console.error(output);
    else console.log(output);
    process.exitCode = code;
  });
}
