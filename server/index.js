'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { verifyPass, hasSecret } = require('./pass');
const { parseAttempt, MAX_ATTEMPT } = require('./usage');
const { detectInjection } = require('./scoring/injection');
const { reportToText } = require('./report-markdown');

// The report as Markdown, with what the person said at the end, for Copy and Download in the
// browser. Pure: no I/O. Returns '' rather than throwing, so it can never fail a report that
// has already been paid for.
function reportFile(report, { question, company, transcript } = {}) {
  try {
    const typed = Boolean(company && company.custom === true && Array.isArray(company.values));
    let out = reportToText(report, {
      transcript,
      question: question && question.text,
      kind: question && question.kind,
      company: typed ? null : company,
    });
    if (typed) out += `\nValues you typed: ${company.values.join(', ')}\n`;
    const said = transcript && typeof transcript.text === 'string' ? transcript.text.trim() : '';
    if (said) out += `\n## What you said (as transcribed)\n\n${said}\n`;
    return out;
  } catch {
    return '';
  }
}

// Overall time for one /api/score request, counted from when it arrives. The browser waits a
// little longer than this (SCORE_TIMEOUT_MS in public/app.js), so it never gives up on a run the
// server goes on to finish and count. Worst case: transcription <= 90s (providers/transcribe.js)
// + one model call <= 180s (providers/llm.js) = 270s, which fits. The retry after bad model
// output is only made if another full 180s call also fits before this deadline.
const SERVER_BUDGET_MS = 300000;

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');

const MAX_BODY_BYTES = 12 * 1024 * 1024;
const HARD_BODY_CAP = 64 * 1024 * 1024; // beyond this we drop the connection instead of draining
const DEFAULT_LIMIT_SEC = 120;
const PREP_SEC = 30;
const MAX_QUESTION_CHARS = 600;
const MAX_JD_CHARS = 10000;
// A question the visitor types (not from the bank) and values they type are untrusted prompt input:
// short caps, a narrow character set for values, and a refusal if either addresses the scorer.
const MAX_OWN_QUESTION_CHARS = 300;
// Technical answers: the name of the case study and the visitor's own notes to check against.
const MAX_CASE_STUDY_CHARS = 80;
const MAX_NOTES_CHARS = 4000;
const CASE_STUDY_RE = /^[\p{L}\p{N}][\p{L}\p{N} .,&'()/:’-]*$/u;
const MAX_OWN_VALUES = 6;
const MAX_OWN_VALUE_CHARS = 40;
const OWN_VALUE_RE = /^\p{L}[\p{L} '’-]*$/u;
const MAX_PASS_BODY_BYTES = 4 * 1024;
const MAX_PASS_HEADER_CHARS = 512;
const DEFAULT_PRICE_LABEL = '£15';
const REFUND_DAYS = 7;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

// ---- .env loader (KEY=VALUE lines, # comments, no dotenv) ----

function parseEnv(text) {
  const out = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.length > 1 && value.endsWith(quote)) {
      value = value.slice(1, -1);
    } else {
      const hash = value.search(/\s#/);
      if (hash !== -1) value = value.slice(0, hash).trim();
    }
    out[key] = value;
  }
  return out;
}

// Existing environment variables win over .env. Returns true if a file was read.
function loadEnv(file = path.join(ROOT, '.env')) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return false;
  }
  for (const [k, v] of Object.entries(parseEnv(text))) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
  return true;
}

// ---- helpers ----

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// media-src allows blob: only so the page can replay the visitor's own recording, which never
// leaves their tab again (v5.2). Scripts and connections stay limited to this site.
const CSP =
  "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; " +
  "frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': CSP,
  // Browsers ignore HSTS over plain http, so local http://localhost use is unaffected.
  'Strict-Transport-Security': 'max-age=15552000',
};

// Receiving a request: headers must arrive within 15 s, the whole request (a ~9 MB upload on a slow
// mobile link) within 120 s. requestTimeout only covers receiving the request; it does not limit how
// long we take to respond, so minutes-long scoring still completes (checked in
// test/limits-hardening.test.js).
const HEADERS_TIMEOUT_MS = 15000;
const REQUEST_TIMEOUT_MS = 120000;
const DEFAULT_MAX_IN_FLIGHT = 4;

const MSG_FREE_LIMIT = 'Daily free limit reached. Please come back tomorrow.';
const MSG_PASS_LIMIT = 'This pass has reached its daily limit. Please come back tomorrow.';
const MSG_ATTEMPTS = 'Too many attempts today. Please come back tomorrow.';
const MSG_GLOBAL = 'Nexus is busy today and has used up its free capacity. Please try again tomorrow.';
const MSG_ONE_AT_A_TIME = 'You already have an answer being scored. Please wait for it to finish.';
const MSG_BUSY_NOW = 'Nexus is busy right now. Please try again in a minute.';

function limitMessage(reason, isPass) {
  if (reason === 'attempts') return MSG_ATTEMPTS;
  if (reason === 'global') return MSG_GLOBAL;
  return isPass ? MSG_PASS_LIMIT : MSG_FREE_LIMIT;
}

// JSON posts only. A cross-site page can send a no-cors "simple" POST (text/plain and so on), but
// not one with Content-Type: application/json, and browsers mark it Sec-Fetch-Site: cross-site.
function checkJsonPost(req) {
  if (String(req.headers['sec-fetch-site'] || '').trim().toLowerCase() === 'cross-site') {
    throw new HttpError(403, 'Cross-site requests are not allowed');
  }
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw new HttpError(415, 'Content-Type must be application/json');
}

function readMaxInFlight() {
  const n = Number.parseInt(process.env.MAX_IN_FLIGHT, 10);
  return Number.isFinite(n) && n >= 1 ? n : DEFAULT_MAX_IN_FLIGHT;
}

// Client IP for the free limit. Held in memory only. Settings are read per call so they follow
// the environment.
//
// X-Forwarded-For is only read when TRUST_PROXY=1 (without a trusted proxy anyone can set it).
// Each proxy APPENDS the address it saw to the END of the header, so the leftmost entries are
// whatever the client chose to send and can be changed on every request. So we count from the
// right: with TRUST_PROXY_HOPS=N (default 1) the client IP is the entry N places from the end,
// the one our own trusted proxy chain wrote, which the client cannot forge. If the header has
// fewer than N entries we use the socket address instead (fail closed: a short, spoofed header
// cannot choose the key). If the hop count is wrong for the host, the failure mode is many
// visitors sharing one limit (noticeable and strict), never unlimited free use.
const MAX_XFF_CHARS = 2000;
const MAX_XFF_ENTRIES = 50;
const MAX_IP_CHARS = 100;

function trustProxyHops(value) {
  const text = String(value === undefined || value === null ? '' : value).trim();
  if (!text) return 1;
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 && n <= MAX_XFF_ENTRIES ? n : 1;
}

function pickClientIp(headerValue, socketAddr, { trustProxy = false, hops = 1 } = {}) {
  const fallback = typeof socketAddr === 'string' && socketAddr ? socketAddr : 'unknown';
  if (!trustProxy) return fallback;
  // Repeated headers are read as one list, in order, as proxies treat them.
  const raw = Array.isArray(headerValue) ? headerValue.join(',') : headerValue;
  if (typeof raw !== 'string' || !raw) return fallback;
  let pieces;
  if (raw.length > MAX_XFF_CHARS) {
    // Keep the right-hand end (the trusted part) and drop the first piece, which may be cut.
    pieces = raw.slice(-MAX_XFF_CHARS).split(',').slice(1);
  } else {
    pieces = raw.split(',');
  }
  const entries = pieces
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(-MAX_XFF_ENTRIES);
  const h = Number.isInteger(hops) && hops >= 1 ? hops : 1;
  if (entries.length < h) return fallback;
  const ip = entries[entries.length - h];
  return ip.length <= MAX_IP_CHARS && /^[0-9A-Za-z.:%_[\]-]+$/.test(ip) ? ip : fallback;
}

function clientIp(req) {
  return pickClientIp(req.headers['x-forwarded-for'], req.socket.remoteAddress, {
    trustProxy: String(process.env.TRUST_PROXY || '').trim() === '1',
    hops: trustProxyHops(process.env.TRUST_PROXY_HOPS),
  });
}

function sendJson(res, status, body, extra) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...BASE_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...extra,
  });
  res.end(payload);
}

function sendError(res, status, message, extra) {
  sendJson(res, status, { error: message }, extra);
}

// Reads the body up to maxBytes. Over the limit it keeps draining (so the client can finish
// sending and read the 413) and rejects once the stream ends.
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > HARD_BODY_CAP) {
      req.destroy();
      reject(new HttpError(413, 'Request too large'));
      return;
    }
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > HARD_BODY_CAP) {
        req.destroy();
        reject(new HttpError(413, 'Request too large'));
        return;
      }
      if (size > maxBytes) {
        tooBig = true;
        chunks.length = 0;
        return;
      }
      if (!tooBig) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) reject(new HttpError(413, 'Request too large'));
      else resolve(Buffer.concat(chunks));
    });
    req.on('error', () => reject(new HttpError(400, 'Could not read the request')));
    // A connection closed mid-upload (client gone, or requestTimeout) must not leave this pending,
    // or the request's in-flight slot would never be freed. No-op once the body has ended.
    req.on('close', () => reject(new HttpError(400, 'Could not read the request')));
  });
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function loadJsonFile(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'));
}

function lazy(factory) {
  let done = false;
  let value;
  return () => {
    if (!done) {
      value = factory();
      done = true;
    }
    return value;
  };
}

// Audio limits exposed to the client via /api/config and enforced in /api/score.
// Env overrides are optional; bad values fall back to the defaults.
function readAudioLimits() {
  const num = (name, fallback) => {
    const n = Number(process.env[name]);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    maxAudioBytes: num('MAX_AUDIO_BYTES', 9_000_000),
    minAudioSec: num('MIN_AUDIO_SEC', 10),
    maxAudioSec: num('MAX_AUDIO_SEC', 150),
  };
}

// ---- server ----

// deps (all optional): { transcribe, callLLM, scoreAnswer, questions, companies, limits, publicDir }
const STATS_NOTE =
  'In-memory totals since the last server restart. repeatVisits counts page visits that scored a second ' +
  'answer; people who come back on another day are not linked, on purpose.';

// Bearer token check for /api/stats, in constant time. False when STATS_TOKEN is unset or short.
function statsTokenOk(req) {
  const expected = String(process.env.STATS_TOKEN || '').trim();
  if (expected.length < 16) return false;
  const header = String(req.headers.authorization || '');
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m) return false;
  const a = crypto.createHash('sha256').update(m[1].trim()).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function createServer(deps = {}) {
  const getTranscribe = lazy(() => deps.transcribe || require('./providers/transcribe').transcribe);
  const getLLM = lazy(() => deps.callLLM || require('./providers/llm').callLLM);
  const getScoreAnswer = lazy(() => deps.scoreAnswer || require('./scoring/score').scoreAnswer);
  const getQuestions = lazy(() => deps.questions || loadJsonFile('questions.json'));
  const getCompanies = lazy(() => deps.companies || loadJsonFile('companies.json'));
  const getLimits = lazy(() => deps.limits || require('./limits'));
  const getUsage = lazy(() => deps.usage || require('./usage'));
  const publicDir = path.resolve(deps.publicDir || PUBLIC_DIR);
  const getMaxInFlight = () => (deps.maxInFlight !== undefined ? deps.maxInFlight : readMaxInFlight());
  // /api/score requests being handled: one per IP (free) or pass, and a global cap.
  const inFlightKeys = new Set();
  let inFlightTotal = 0;

  function modes() {
    const t = deps.transcribe ? 'custom' : require('./providers/transcribe').mode;
    const l = deps.callLLM ? 'custom' : require('./providers/llm').mode;
    return { transcribe: t, llm: l };
  }

  function handleConfig(res) {
    let questions;
    let companies;
    try {
      questions = getQuestions();
      companies = getCompanies();
    } catch {
      sendError(res, 500, 'Server data is unavailable');
      return;
    }
    const paymentUrl = String(process.env.PAYMENT_LINK_URL || '').trim();
    sendJson(res, 200, {
      questions,
      companies,
      defaultLimitSec: DEFAULT_LIMIT_SEC,
      prepSec: PREP_SEC,
      mode: modes(),
      limits: readAudioLimits(),
      passes: {
        enabled: hasSecret(getPassSecret()),
        paymentUrl: paymentUrl.startsWith('https://') ? paymentUrl : '',
        priceLabel: String(process.env.PRICE_LABEL || '').trim() || DEFAULT_PRICE_LABEL,
        refundDays: REFUND_DAYS,
      },
      // Answers a day, free and with a pass, so the page can state both before anyone clicks a payment link.
      allowance: typeof getLimits().allowances === 'function' ? getLimits().allowances() : null,
      contactEmail: String(process.env.CONTACT_EMAIL || '').trim(),
    });
  }

  // Pass handling. Codes and the secret are never logged or put in an error body.
  function getPassSecret() {
    return process.env.PASS_SECRET || '';
  }

  function checkPass(code) {
    return verifyPass(code, getPassSecret(), deps.now ? deps.now() : Date.now());
  }

  async function handlePassCheck(req, res) {
    const raw = await readBody(req, MAX_PASS_BODY_BYTES);
    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new HttpError(400, 'Request body is not valid JSON');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'Request body must be a JSON object');
    }
    const result = checkPass(body.code);
    if (!result.valid) {
      sendJson(res, 200, { valid: false, reason: result.reason });
      return;
    }
    const peek = getLimits().peekPass;
    const payload = { valid: true, expires: result.exp };
    if (typeof peek === 'function') payload.remainingToday = peek(result.id).remaining;
    sendJson(res, 200, payload);
  }

  function handleSample(res) {
    sendJson(res, 200, require('./sample-report').sample);
  }

  function validateScoreInput(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'Request body must be a JSON object');
    }
    if (!isNonEmptyString(body.question)) throw new HttpError(400, 'Missing question');
    if (body.question.length > MAX_QUESTION_CHARS) throw new HttpError(400, 'Question is too long');
    if (!isNonEmptyString(body.audioBase64)) throw new HttpError(400, 'Missing audio');
    if (!isNonEmptyString(body.mimeType)) throw new HttpError(400, 'Missing mimeType');

    const mimeType = body.mimeType.split(';')[0].trim().toLowerCase();
    if (!/^(audio|video)\/[a-z0-9.+-]+$/.test(mimeType)) throw new HttpError(400, 'Unsupported audio type');

    let b64 = body.audioBase64.trim();
    const dataPrefix = /^data:[^,]*;base64,/i.exec(b64);
    if (dataPrefix) b64 = b64.slice(dataPrefix[0].length);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) throw new HttpError(400, 'Audio is not valid base64');
    const audio = Buffer.from(b64, 'base64');
    if (audio.length === 0) throw new HttpError(400, 'Audio is empty');

    let jobDescription = '';
    if (body.jobDescription !== undefined && body.jobDescription !== null) {
      if (typeof body.jobDescription !== 'string') throw new HttpError(400, 'jobDescription must be text');
      if (body.jobDescription.length > MAX_JD_CHARS) throw new HttpError(400, 'Job description is too long');
      jobDescription = body.jobDescription.trim();
    }

    let limitSec = DEFAULT_LIMIT_SEC;
    if (body.limitSec !== undefined && body.limitSec !== null) {
      const n = body.limitSec;
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 10 || n > 600) {
        throw new HttpError(400, 'limitSec must be a number from 10 to 600');
      }
      limitSec = n;
    }

    let companyId = null;
    if (body.companyId !== undefined && body.companyId !== null && body.companyId !== '') {
      if (typeof body.companyId !== 'string') throw new HttpError(400, 'companyId must be text');
      companyId = body.companyId;
    }

    let companyValues = null;
    if (body.companyValues !== undefined && body.companyValues !== null) {
      if (companyId) throw new HttpError(400, 'Send companyId or companyValues, not both');
      const list = body.companyValues;
      if (!Array.isArray(list) || list.length === 0 || list.length > MAX_OWN_VALUES) {
        throw new HttpError(400, `Type between 1 and ${MAX_OWN_VALUES} values`);
      }
      const seen = new Set();
      companyValues = [];
      for (const v of list) {
        const t = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
        if (!t || t.length > MAX_OWN_VALUE_CHARS || !OWN_VALUE_RE.test(t)) {
          throw new HttpError(400, `Each value must be 1 to ${MAX_OWN_VALUE_CHARS} letters, with spaces or hyphens only`);
        }
        if (seen.has(t.toLowerCase())) continue;
        seen.add(t.toLowerCase());
        companyValues.push(t);
      }
      if (detectInjection(companyValues.join('. ')).detected) {
        throw new HttpError(400, 'Those values read like instructions to the scorer. Type the values as plain words.');
      }
    }

    const attempt = parseAttempt(body.attempt);
    if (attempt === undefined) throw new HttpError(400, `attempt must be a whole number from 1 to ${MAX_ATTEMPT}`);

    // Technical answers (v7.0). All three are typed by the visitor, so all are untrusted prompt
    // input: capped, checked for text aimed at the marker, and refused before any paid call.
    if (body.technical !== undefined && typeof body.technical !== 'boolean') {
      throw new HttpError(400, 'technical must be true or false');
    }
    let caseStudy = '';
    if (body.caseStudy !== undefined && body.caseStudy !== null) {
      if (typeof body.caseStudy !== 'string') throw new HttpError(400, 'caseStudy must be text');
      caseStudy = body.caseStudy.trim().replace(/\s+/g, ' ');
      if (caseStudy.length > MAX_CASE_STUDY_CHARS || (caseStudy && !CASE_STUDY_RE.test(caseStudy))) {
        throw new HttpError(400, `The case study name can be up to ${MAX_CASE_STUDY_CHARS} characters: letters, numbers and simple punctuation`);
      }
      if (detectInjection(caseStudy).detected) {
        throw new HttpError(400, 'That case study name reads like instructions to the marker. Type the name only.');
      }
    }
    let notes = '';
    if (body.notes !== undefined && body.notes !== null) {
      if (typeof body.notes !== 'string') throw new HttpError(400, 'notes must be text');
      if (body.notes.length > MAX_NOTES_CHARS) throw new HttpError(400, `Your notes can be at most ${MAX_NOTES_CHARS} characters`);
      notes = body.notes.trim();
      if (detectInjection(notes).detected) {
        throw new HttpError(400, 'Your notes contain text that reads like instructions to the marker. Remove it and paste the facts only.');
      }
    }

    return {
      questionText: body.question.trim(), companyId, companyValues, jobDescription, audio, mimeType, limitSec, attempt,
      technical: body.technical === true, caseStudy, notes,
    };
  }

  function resolveQuestion(text, technical) {
    let list = [];
    try {
      list = getQuestions();
    } catch {
      /* fall through to a free-text question */
    }
    const match = Array.isArray(list) ? list.find((q) => q && (q.id === text || q.text === text)) : null;
    if (match) return match;
    if (text.length > MAX_OWN_QUESTION_CHARS) {
      throw new HttpError(400, `Your own question can be at most ${MAX_OWN_QUESTION_CHARS} characters`);
    }
    if (detectInjection(text).detected) {
      throw new HttpError(400, 'That question reads like instructions to the scorer. Type the interview question only.');
    }
    return { id: 'custom', text: text.replace(/\s+/g, ' '), skill: '', kind: technical ? 'technical' : 'behavioural' };
  }

  function resolveCompany(companyId) {
    if (!companyId) return null;
    let list;
    try {
      list = getCompanies();
    } catch {
      throw new HttpError(500, 'Server data is unavailable');
    }
    const match = Array.isArray(list) ? list.find((c) => c && c.id === companyId) : null;
    if (!match) throw new HttpError(400, 'Unknown companyId');
    return match;
  }

  async function handleScore(req, res) {
    const deadlineMs = Date.now() + SERVER_BUDGET_MS;
    const ip = clientIp(req);
    const limits = getLimits();

    // Everything cheap comes before the body is read: the pass code, the in-flight caps and the
    // allowances. A pass code, if sent, must be valid. There is no fallback to the free tier.
    let pass = null;
    const passHeader = req.headers['x-pass-code'];
    if (passHeader !== undefined) {
      const code = String(Array.isArray(passHeader) ? passHeader[0] : passHeader).trim();
      if (code !== '') {
        const result = code.length > MAX_PASS_HEADER_CHARS ? { valid: false, reason: 'malformed' } : checkPass(code);
        if (!result.valid) {
          const message =
            result.reason === 'expired'
              ? 'That pass has expired.'
              : result.reason === 'disabled'
                ? 'Passes are not available right now.'
                : result.reason === 'revoked'
                  ? 'This pass has been cancelled. If you think this is a mistake, contact us.'
                  : 'That pass code is not valid.';
          throw new HttpError(401, message);
        }
        pass = { id: result.id };
      }
    }

    // One request at a time per IP or pass, and a few at a time overall. This also bounds how many
    // request bodies are held in memory at once.
    const flightKey = pass ? `pass:${pass.id}` : `ip:${ip}`;
    if (inFlightKeys.has(flightKey)) throw new HttpError(429, MSG_ONE_AT_A_TIME);
    if (inFlightTotal >= getMaxInFlight()) throw new HttpError(503, MSG_BUSY_NOW);
    inFlightKeys.add(flightKey);
    inFlightTotal += 1;
    try {
      await scoreInFlight(req, res, { ip, pass, limits, deadlineMs });
    } finally {
      inFlightKeys.delete(flightKey);
      inFlightTotal -= 1;
    }
  }

  async function scoreInFlight(req, res, { ip, pass, limits, deadlineMs }) {
    // Early check without counting, so an over-limit client is refused before uploading 12 MB.
    const early = pass ? limits.precheckPass(pass.id) : limits.precheck(ip);
    if (!early.allowed) throw new HttpError(429, limitMessage(early.reason, Boolean(pass)));

    const raw = await readBody(req, MAX_BODY_BYTES);

    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new HttpError(400, 'Request body is not valid JSON');
    }
    const input = validateScoreInput(body);
    const question = resolveQuestion(input.questionText, input.technical);
    // Typed values carry no firm name: the prompt and the page only ever call them "values you typed".
    const company = input.companyValues
      ? { id: 'custom', name: '', values: input.companyValues, custom: true }
      : resolveCompany(input.companyId);

    const audioLimits = readAudioLimits();
    if (input.audio.length > audioLimits.maxAudioBytes) {
      throw new HttpError(413, 'That recording is too large. Try a shorter answer.');
    }

    // Reserve before any paid call: checks and counts in one step, so parallel requests cannot all
    // slip through. The result allowance is given back if anything below fails; the attempt (and,
    // for free use, the global cap) stays counted.
    const reservation = pass ? limits.reservePass(pass.id) : limits.reserve(ip);
    if (!reservation.allowed) throw new HttpError(429, limitMessage(reservation.reason, Boolean(pass)));
    let ok = false;
    try {
      await runScoring(res, { input, question, company, audioLimits, deadlineMs, pass, reservation });
      ok = true;
    } finally {
      if (!ok) reservation.release();
    }
  }

  async function runScoring(res, { input, question, company, audioLimits, deadlineMs, pass, reservation }) {
    let transcript;
    try {
      transcript = await getTranscribe()(input.audio, input.mimeType);
    } catch (err) {
      console.error(`transcription failed (${(err && (err.code || err.status)) || 'error'})`);
      throw new HttpError(502, 'Transcription failed. Please try again.');
    }

    // Too short to judge. The result allowance is given back; the attempt (Whisper was paid) is not.
    const durationSec = Number(transcript && transcript.durationSec);
    if (!Number.isFinite(durationSec) || durationSec < audioLimits.minAudioSec) {
      throw new HttpError(
        400,
        `That recording is too short to score. Please answer for at least ${audioLimits.minAudioSec} seconds.`,
      );
    }

    // Too long to score (the browser stops at the limit, so this only catches odd or hand-made uploads).
    // 10 seconds of slack for timing differences. As above: allowance given back, attempt counted.
    if (durationSec > audioLimits.maxAudioSec + 10) {
      throw new HttpError(
        400,
        `That answer was too long to score. Please keep it under ${Math.round(audioLimits.maxAudioSec)} seconds.`,
      );
    }

    let report;
    try {
      report = await getScoreAnswer()(
        {
          question,
          company,
          jobDescription: input.jobDescription,
          caseStudy: input.caseStudy,
          notes: input.notes,
          transcript,
          limitSec: input.limitSec,
        },
        { callLLM: getLLM(), deadlineMs },
      );
    } catch (err) {
      console.error(`scoring failed (${(err && (err.code || err.status)) || 'error'})`);
      throw new HttpError(502, 'Scoring failed. Please try again.');
    }

    const remainingHeaders = {
      [pass ? 'X-Pass-Remaining' : 'X-Free-Remaining']: String(reservation.remaining),
    };
    // Anonymous repeat-use count: one small number, no identifiers (see server/usage.js).
    getUsage().record(input.attempt);
    sendJson(
      res,
      200,
      {
        report,
        transcript: { text: transcript.text, durationSec: transcript.durationSec },
        // The same report as plain text, so the browser can offer Copy and Download. It is built
        // here from data already in this response; nothing is kept and there is no second request.
        markdown: reportFile(report, { question, company, transcript }),
        // behavioural, motivation or situational: the page labels the structure marks to match (v5.3).
        questionKind: question && typeof question.kind === 'string' ? question.kind : 'behavioural',
      },
      remainingHeaders,
    );
  }

  function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendError(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
      return;
    }
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      sendError(res, 400, 'Bad request path');
      return;
    }
    if (decoded.includes('\0') || decoded.includes('\\')) {
      sendError(res, 400, 'Bad request path');
      return;
    }
    if (decoded.split('/').includes('..')) {
      sendError(res, 403, 'Forbidden');
      return;
    }
    if (decoded === '/' || decoded === '') decoded = '/index.html';

    const target = path.resolve(publicDir, '.' + decoded);
    if (target !== publicDir && !target.startsWith(publicDir + path.sep)) {
      sendError(res, 403, 'Forbidden');
      return;
    }

    fs.stat(target, (statErr, stat) => {
      if (statErr || !stat.isFile()) {
        sendError(res, 404, 'Not found');
        return;
      }
      // Resolve symlinks so a link inside public/ cannot point outside it.
      fs.realpath(target, (rpErr, real) => {
        if (rpErr) {
          sendError(res, 404, 'Not found');
          return;
        }
        fs.realpath(publicDir, (rootErr, realRoot) => {
          if (rootErr || !(real === realRoot || real.startsWith(realRoot + path.sep))) {
            sendError(res, 403, 'Forbidden');
            return;
          }
          const type = CONTENT_TYPES[path.extname(real).toLowerCase()] || 'application/octet-stream';
          res.writeHead(200, {
            ...BASE_HEADERS,
            'Content-Type': type,
            'Content-Length': stat.size,
            'Cache-Control': 'no-cache',
          });
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          const stream = fs.createReadStream(real);
          stream.on('error', () => res.destroy());
          stream.pipe(res);
        });
      });
    });
  }

  async function route(req, res) {
    let pathname;
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      sendError(res, 400, 'Bad request');
      return;
    }
    // new URL() normalises dot segments; check the raw path too so traversal is refused outright.
    const rawPath = String(req.url).split('?')[0];

    if (pathname === '/api/config') {
      if (req.method !== 'GET') return sendError(res, 405, 'Method not allowed', { Allow: 'GET' });
      return handleConfig(res);
    }
    if (pathname === '/api/health') {
      if (req.method !== 'GET') return sendError(res, 405, 'Method not allowed', { Allow: 'GET' });
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/sample-report') {
      if (req.method !== 'GET') return sendError(res, 405, 'Method not allowed', { Allow: 'GET' });
      return handleSample(res);
    }
    if (pathname === '/api/pass/check') {
      if (req.method !== 'POST') return sendError(res, 405, 'Method not allowed', { Allow: 'POST' });
      checkJsonPost(req);
      return handlePassCheck(req, res);
    }
    if (pathname === '/api/score') {
      if (req.method !== 'POST') return sendError(res, 405, 'Method not allowed', { Allow: 'POST' });
      checkJsonPost(req);
      return handleScore(req, res);
    }
    if (pathname === '/api/stats') {
      // Owner-only. Without STATS_TOKEN set the endpoint does not exist.
      if (!statsTokenOk(req)) return sendError(res, 404, 'Not found');
      if (req.method !== 'GET') return sendError(res, 405, 'Method not allowed', { Allow: 'GET' });
      return sendJson(res, 200, { ...getUsage().snapshot(), note: STATS_NOTE }, { 'Cache-Control': 'no-store' });
    }
    if (pathname.startsWith('/api/')) return sendError(res, 404, 'Not found');
    return serveStatic(req, res, rawPath.startsWith('/') ? rawPath : pathname);
  }

  const serverOptions = {
    headersTimeout: HEADERS_TIMEOUT_MS,
    requestTimeout: REQUEST_TIMEOUT_MS,
    ...deps.serverOptions, // tests only: shorter timeouts and connectionsCheckingInterval
  };
  const server = http.createServer(serverOptions, (req, res) => {
    route(req, res).catch((err) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        sendError(res, err.status, err.message);
        return;
      }
      console.error('unexpected server error');
      sendError(res, 500, 'Something went wrong');
    });
  });
  return server;
}

module.exports = { createServer, loadEnv, parseEnv, CSP, SERVER_BUDGET_MS, pickClientIp, trustProxyHops };

if (require.main === module) {
  loadEnv();
  const port = Number.parseInt(process.env.PORT, 10) || 3000;
  const host = String(process.env.HOST || '').trim() || '0.0.0.0';
  createServer().listen(port, host, () => {
    const t = require('./providers/transcribe').mode;
    const l = require('./providers/llm').mode;
    console.log(`Nexus listening on http://${host}:${port} (transcribe: ${t}, llm: ${l})`);
  });
}
