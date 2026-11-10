#!/usr/bin/env node
'use strict';

// Scoring consistency check (the "variance kit").
//
// Usage:
//   node scripts/consistency.js [runs=5] [--file <answer.txt|voice note>] [--question <id or text>]
//
// Scores ONE answer N times through the configured LLM and shows how much the total and each
// part (structure, answering the question, fluency, company fit, role fit) move between runs.
//
// With no --file it uses the built-in sample answer, so it works with no keys and sends nothing.
// With --file it scores your own answer: a typed answer (.txt or .md) is scored out of 85 because
// fluency cannot be measured from text; a voice note is transcribed ONCE and then scored N times.
// Keys come from the environment or .env. With no Anthropic key the scores are the demo mock.
//
// Exit codes: 0 total spread within MAX_SPREAD, 1 spread too big, 2 bad arguments or a failure.
// Prints only numbers: never the transcript, quotes or keys.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

// The 4-week plan's bar: the same answer should not move by more than about +/-3 points.
const MAX_SPREAD = 6;
const DEFAULT_RUNS = 5;
const MAX_RUNS = 50;

const PARTS = [
  { key: 'star', label: 'Structure' },
  { key: 'answersQuestion', label: 'Answering the question' },
  { key: 'fluency', label: 'Fluency' },
  { key: 'values', label: 'Company fit' },
  { key: 'role', label: 'Role fit' },
];

const SAMPLE_QUESTION = {
  id: 'consistency-sample',
  text: 'Tell me about a time you solved a problem under pressure.',
  skill: 'problem solving',
  kind: 'behavioural',
};

const USAGE =
  `Usage: node scripts/consistency.js [runs=${DEFAULT_RUNS}] [--file <answer file>] [--question <id or text>]` +
  `  (runs 1 to ${MAX_RUNS})`;

class UserError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.exitCode = code;
  }
}

function parseRuns(arg) {
  if (arg === undefined) return DEFAULT_RUNS;
  const cleaned = String(arg).replace(/^runs=/i, '');
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return n >= 1 && n <= MAX_RUNS ? n : null;
}

function parseArgs(argv) {
  const opts = { runs: DEFAULT_RUNS, file: null, question: null };
  let sawRuns = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file' || a === '--question') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new UserError(`${a} needs a value.\n${USAGE}`);
      opts[a.slice(2)] = v;
      i++;
    } else if (a.startsWith('--')) {
      throw new UserError(`Unknown option ${a}.\n${USAGE}`);
    } else if (!sawRuns) {
      const n = parseRuns(a);
      if (n === null) throw new UserError(USAGE);
      opts.runs = n;
      sawRuns = true;
    } else {
      throw new UserError(`Unexpected argument "${a}".\n${USAGE}`);
    }
  }
  return opts;
}

function stats(values) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { min, max, mean, spread: max - min };
}

function partScore(report, key) {
  const p = report && report.parts ? report.parts[key] : null;
  return p && typeof p.score === 'number' && Number.isFinite(p.score) ? p.score : null;
}

// Per-part spread across reports. A part missing from any run is left out.
function partStats(reports) {
  const out = [];
  for (const def of PARTS) {
    const scores = reports.map((r) => partScore(r, def.key));
    if (!scores.length || scores.some((s) => s === null)) continue;
    const first = reports[0].parts[def.key];
    const max = typeof first.max === 'number' ? first.max : first.maxScore;
    out.push({ key: def.key, label: def.label, ...stats(scores), outOf: typeof max === 'number' ? max : null, scores });
  }
  return out;
}

// Advice on the retry coach's "similar" threshold, from the largest per-part spread seen.
function thresholdAdvice(parts, similarMaxDiff) {
  const scored = parts.filter((p) => p.key !== 'fluency'); // fluency is worked out by fixed rules
  if (!scored.length) return { largest: null, ok: true, text: 'No parts to compare.' };
  const largest = scored.reduce((a, b) => (b.spread > a.spread ? b : a));
  const ok = largest.spread <= similarMaxDiff;
  const text = ok
    ? `The retry panel calls a change of ${similarMaxDiff} point${similarMaxDiff === 1 ? '' : 's'} or less "similar". ` +
      `The biggest part spread here was ${largest.spread} (${largest.label}), so that setting is wide enough.`
    : `The retry panel calls a change of ${similarMaxDiff} point${similarMaxDiff === 1 ? '' : 's'} or less "similar", ` +
      `but ${largest.label} moved by ${largest.spread} with the same answer. Raise SIMILAR_MAX_DIFF in ` +
      `public/compare.js to at least ${largest.spread}, or the panel will show noise as a real change.`;
  return { largest, ok, text };
}

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function formatTable(totals, parts) {
  const lines = [];
  lines.push(pad('', 28) + totals.map((_, i) => pad(`run ${i + 1}`, 7)).join('') + 'spread');
  lines.push(pad('Total', 28) + totals.map((t) => pad(t, 7)).join('') + (Math.max(...totals) - Math.min(...totals)));
  for (const p of parts) {
    const label = p.outOf != null ? `${p.label} /${p.outOf}` : p.label;
    lines.push(pad(label, 28) + p.scores.map((s) => pad(s, 7)).join('') + p.spread);
  }
  return lines.join('\n');
}

async function run(runs, { callLLM, sampleTranscript, question, fluencyMeasured = true, log = console.log } = {}) {
  const { scoreAnswer } = require(path.join(ROOT, 'server', 'scoring', 'score'));
  const { SIMILAR_MAX_DIFF } = require(path.join(ROOT, 'public', 'compare.js'));
  const llm = callLLM || require(path.join(ROOT, 'server', 'providers', 'llm')).callLLM;
  const transcript = sampleTranscript || require(path.join(ROOT, 'server', 'providers', 'transcribe')).mockTranscript();

  const reports = [];
  const totals = [];
  for (let i = 1; i <= runs; i++) {
    const report = await scoreAnswer(
      { question: question || SAMPLE_QUESTION, company: null, jobDescription: '', transcript, limitSec: 120 },
      { callLLM: llm },
    );
    if (report.insufficient) throw new UserError('The answer is too short to score (under 20 words).');
    let total = report.total;
    if (!fluencyMeasured) total -= partScore(report, 'fluency') || 0;
    reports.push(report);
    totals.push(total);
    log(`run ${i}: ${total}`);
  }

  let parts = partStats(reports);
  if (!fluencyMeasured) parts = parts.filter((p) => p.key !== 'fluency');
  const s = stats(totals);
  log('');
  log(formatTable(totals, parts));
  log('');
  log(`min ${s.min}  max ${s.max}  mean ${s.mean.toFixed(1)}  spread ${s.spread}`);

  const fluencyPart = parts.find((p) => p.key === 'fluency');
  if (fluencyPart && fluencyPart.spread !== 0) {
    log('WARNING: fluency changed between runs. It is worked out by fixed rules, so something is wrong.');
  }
  const ok = s.spread <= MAX_SPREAD;
  log(ok ? `OK: total spread is within ${MAX_SPREAD} points.` : `FAIL: total spread ${s.spread} exceeds ${MAX_SPREAD} points.`);
  const advice = thresholdAdvice(parts, SIMILAR_MAX_DIFF);
  log(advice.text);

  return { totals, parts, ...s, ok, advice };
}

// Reads and checks the answer file. Transcription happens later, after the provider check.
function readAnswerFile(file) {
  const { AUDIO_MIME } = require(path.join(ROOT, 'scripts', 'score-file.js'));
  const filePath = path.resolve(file);
  const ext = path.extname(filePath).toLowerCase();
  const isText = ext === '.txt' || ext === '.md';
  const mime = AUDIO_MIME[ext];
  if (!isText && !mime) throw new UserError(`Unsupported file type "${ext || '(none)'}". Use .txt, .md or a voice note.`);
  let bytes;
  try {
    bytes = fs.readFileSync(filePath);
  } catch {
    throw new UserError(`Could not read the file: ${file}`);
  }
  if (!bytes.length) throw new UserError('The file is empty.');
  return { bytes, mime, isText };
}

async function loadAnswer({ bytes, mime, isText }) {
  const { typedTranscript, describeFailure } = require(path.join(ROOT, 'scripts', 'score-file.js'));
  if (isText) return { transcript: typedTranscript(bytes.toString('utf8')), fluencyMeasured: false, isText };
  const tr = require(path.join(ROOT, 'server', 'providers', 'transcribe.js'));
  try {
    return { transcript: await tr.transcribe(bytes, mime), fluencyMeasured: true, isText };
  } catch (err) {
    throw new UserError(describeFailure('Transcription', err), 2);
  }
}

function pickQuestion(arg) {
  if (arg === null) return null;
  let questions = [];
  try {
    questions = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
  } catch {
    // fall through to custom text
  }
  const byId = Array.isArray(questions) ? questions.find((q) => q && q.id === arg) : null;
  if (byId) return byId;
  if (/^q-[a-z0-9-]+$/i.test(arg)) throw new UserError(`No question with id "${arg}".`);
  const text = arg.trim();
  if (!text) throw new UserError('--question is empty.');
  return { id: 'custom', text, skill: 'general interview skills', kind: 'behavioural' };
}

async function main(argv, log = console.log) {
  const opts = parseArgs(argv);
  try {
    require(path.join(ROOT, 'server', 'index.js')).loadEnv();
  } catch {
    // No .env is fine: demo mode.
  }
  const llm = require(path.join(ROOT, 'server', 'providers', 'llm'));
  const tr = require(path.join(ROOT, 'server', 'providers', 'transcribe.js'));
  const { describeFailure } = require(path.join(ROOT, 'scripts', 'score-file.js'));
  const question = pickQuestion(opts.question);

  const file = opts.file ? readAnswerFile(opts.file) : null;
  const isVoiceNote = Boolean(file && !file.isText);

  log(`Providers: transcription ${isVoiceNote ? tr.mode : 'not used (typed answer)'}, scoring ${llm.mode}.`);
  // Without an OpenAI key the transcriber quietly returns the built-in sample. Scoring that on a
  // real Anthropic key would spend money on the wrong answer, so stop before any call is made.
  if (isVoiceNote && tr.mode === 'mock' && llm.mode !== 'mock') {
    throw new UserError(
      "OPENAI_API_KEY is not set, so your voice note can't be transcribed; this would score the built-in " +
        'sample instead. Add the key to .env, or pass a typed .txt answer.',
      2,
    );
  }

  let answer = { transcript: null, fluencyMeasured: true, isText: false };
  if (file) answer = await loadAnswer(file);

  const what = opts.file ? 'your answer' : 'the built-in sample answer';
  log(`Scoring ${what} ${opts.runs} time${opts.runs === 1 ? '' : 's'}.`);
  if (llm.mode === 'mock') log('DEMO: no Anthropic key, so these are sample scores and the spread means nothing.');
  else log(`This makes ${opts.runs} scoring call${opts.runs === 1 ? '' : 's'} on your Anthropic key.`);
  if (isVoiceNote && tr.mode === 'mock') log('DEMO: no OpenAI key, so the built-in sample transcript is scored, not your voice note.');
  if (answer.isText) log('Typed answer: fluency is not measured, so totals are out of 85.');

  try {
    const result = await run(opts.runs, {
      callLLM: llm.callLLM,
      sampleTranscript: answer.transcript || undefined,
      question,
      fluencyMeasured: answer.fluencyMeasured,
      log,
    });
    return result.ok ? 0 : 1;
  } catch (err) {
    if (err instanceof UserError) throw err;
    throw new UserError(describeFailure('Scoring', err), 2);
  }
}

module.exports = { run, main, stats, partStats, parseRuns, parseArgs, thresholdAdvice, formatTable, MAX_SPREAD, UserError };

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => {
      process.stderr.write((err && err.message ? err.message : 'Unexpected error.') + '\n');
      process.exitCode = err && err.exitCode ? err.exitCode : 2;
    },
  );
}
