#!/usr/bin/env node
'use strict';

// Score one answer from a file and print a report you can paste into a DM.
//
// Usage:
//   node scripts/score-file.js <file> [--question <id or quoted text>] [--company <example company id>]
//        [--jd <path to a text file>] [--format markdown|chat] [--out <path>] [--full]
//
// <file> is either a typed answer (.txt or .md) or a voice note
// (.mp3 .m4a .mp4 .wav .webm .ogg .opus). Raw .aac is not accepted by the transcription service:
// convert it to .m4a or .mp3 first.
// Typed answers are scored out of 85, because fluency cannot be measured from text.
// Keys are read from the environment or from .env. With no keys the run is a demo
// (sample transcript, sample scores): a note on stderr says so.
//
// Exit codes: 0 done, 1 provider or scoring failure, 2 bad arguments or unreadable files.
// Nothing is logged except the report you ask for. Transcripts and keys are never printed elsewhere.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TEXT_EXTS = new Set(['.txt', '.md']);
const AUDIO_MIME = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.wav': 'audio/wav',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
};
const TYPED_WPM = 140;
const LIMIT_SEC = 120;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // OpenAI's upload limit
const FORMATS = new Set(['markdown', 'chat']);

const USAGE =
  'Usage: node scripts/score-file.js <file> [--question <id or text>] [--company <id>] [--jd <path>] ' +
  '[--format markdown|chat] [--out <path>] [--full]';

class UserError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.exitCode = code;
  }
}

function parseArgs(argv) {
  const opts = { file: null, question: null, company: null, jd: null, format: 'markdown', out: null, full: false };
  const valueFlags = new Set(['--question', '--company', '--jd', '--format', '--out']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--full') {
      opts.full = true;
    } else if (valueFlags.has(a)) {
      const v = argv[i + 1];
      if (v === undefined || (v.startsWith('--') && v !== '--')) throw new UserError(`${a} needs a value.\n${USAGE}`);
      opts[a.slice(2)] = v;
      i++;
    } else if (a.startsWith('--')) {
      throw new UserError(`Unknown option ${a}.\n${USAGE}`);
    } else if (opts.file === null) {
      opts.file = a;
    } else {
      throw new UserError(`Only one file at a time. Got an extra argument.\n${USAGE}`);
    }
  }
  if (opts.file === null) throw new UserError(`Give me a file to score.\n${USAGE}`);
  if (!FORMATS.has(opts.format)) throw new UserError(`--format must be markdown or chat.`);
  return opts;
}

function readJson(file, what) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new UserError(`Could not read ${what}.`);
  }
}

function pickQuestion(arg) {
  const questions = readJson(path.join(ROOT, 'data', 'questions.json'), 'data/questions.json');
  if (!Array.isArray(questions) || !questions.length) throw new UserError('data/questions.json has no questions.');
  if (arg === null) return questions[0];
  const byId = questions.find((q) => q && q.id === arg);
  if (byId) return byId;
  if (/^q-[a-z0-9-]+$/i.test(arg)) {
    throw new UserError(`No question with id "${arg}". Ids: ${questions.map((q) => q.id).join(', ')}`);
  }
  const text = arg.trim();
  if (!text) throw new UserError('--question is empty.');
  return { id: 'custom', text, skill: 'general interview skills', kind: 'behavioural' };
}

function pickCompany(id) {
  if (id === null) return null;
  const companies = readJson(path.join(ROOT, 'data', 'companies.json'), 'data/companies.json');
  const found = Array.isArray(companies) ? companies.find((c) => c && c.id === id) : null;
  if (!found) {
    const ids = Array.isArray(companies) ? companies.map((c) => c.id).join(', ') : '';
    throw new UserError(`No example company with id "${id}". Ids: ${ids}`);
  }
  return found;
}

function readJd(file) {
  if (file === null) return '';
  try {
    return fs.readFileSync(path.resolve(file), 'utf8');
  } catch {
    throw new UserError(`Could not read the job description file: ${file}`);
  }
}

// Typed answer -> Transcript with estimated timing.
function typedTranscript(text) {
  const tokens = text.match(/\S+/g) || [];
  const n = tokens.length;
  const durationSec = n ? Math.round((n / TYPED_WPM) * 60 * 100) / 100 : 0;
  const step = n ? durationSec / n : 0;
  const words = tokens.map((word, i) => ({
    word,
    start: Math.round(i * step * 1000) / 1000,
    end: Math.round((i * step + step * 0.9) * 1000) / 1000,
  }));
  return { text: tokens.join(' '), durationSec, words };
}

function describeFailure(stage, err) {
  const code = err && err.code ? String(err.code) : 'ERROR';
  const status = err && err.status ? ` (HTTP ${err.status})` : '';
  let hint = '';
  if (code === 'PROVIDER_AUTH' || (err && (err.status === 401 || err.status === 403))) {
    hint = ' Check the API key in .env (wrong, expired, or not allowed for this model).';
  } else if (code === 'PROVIDER_RATE_LIMIT' || (err && err.status === 429)) {
    hint = ' The provider is rate limiting or out of credit. Wait a minute or check billing.';
  } else if (code === 'PROVIDER_OVERLOADED') hint = ' The provider is overloaded. Try again in a few minutes.';
  else if (code === 'PROVIDER_SERVER') hint = ' The provider had a server error. Try again shortly.';
  else if (code === 'PROVIDER_HTTP') hint = ' The provider rejected the request. Check the model name in .env.';
  else if (code === 'PROVIDER_TIMEOUT') hint = ' The provider took too long to reply. Try again.';
  else if (code === 'PROVIDER_NETWORK') hint = ' Could not reach the provider. Check your internet and try again.';
  else if (code === 'PROVIDER_BAD_RESPONSE') hint = ' The provider sent back something that was not JSON.';
  else if (code === 'MODEL_TRUNCATED') hint = ' The model reply was cut off at the token limit (max_tokens in server/providers/llm.js). Not retried.';
  else if (code === 'MODEL_REFUSED') hint = ' The model declined to score this answer. Not retried.';
  else if (code === 'TRANSCRIPT_NO_WORDS') hint = ' The transcript had no word timestamps, so fluency cannot be measured.';
  else if (code === 'BAD_MODEL_OUTPUT') hint = ' The model gave an unusable answer twice. Try again.';
  return `${stage} failed: ${code}${status}.${hint}`;
}

async function main(argv, io = {}) {
  const stdout = io.stdout || ((s) => process.stdout.write(s));
  const stderr = io.stderr || ((s) => process.stderr.write(s));

  const opts = parseArgs(argv);

  const filePath = path.resolve(opts.file);
  const ext = path.extname(filePath).toLowerCase();
  const isText = TEXT_EXTS.has(ext);
  const mime = AUDIO_MIME[ext];
  if (ext === '.aac') {
    throw new UserError('Raw .aac voice notes are not accepted by the transcription service. Convert it to .m4a or .mp3 first.');
  }
  if (!isText && !mime) {
    throw new UserError(
      `Unsupported file type "${ext || '(none)'}". Use .txt or .md for typed answers, or ` +
        `${Object.keys(AUDIO_MIME).join(' ')} for voice notes.`,
    );
  }
  let bytes;
  try {
    bytes = fs.readFileSync(filePath);
  } catch {
    throw new UserError(`Could not read the file: ${opts.file}`);
  }
  if (bytes.length === 0) throw new UserError('The file is empty.');
  if (!isText && bytes.length > MAX_AUDIO_BYTES) {
    throw new UserError('That audio file is over 25 MB. Ask for a shorter voice note.');
  }

  const question = pickQuestion(opts.question);
  const company = pickCompany(opts.company);
  const jobDescription = readJd(opts.jd);

  // Keys come from the environment or .env (same loader the server uses).
  try {
    require(path.join(ROOT, 'server', 'index.js')).loadEnv();
  } catch {
    // No .env is fine: demo mode.
  }
  const llm = require(path.join(ROOT, 'server', 'providers', 'llm.js'));
  const tr = require(path.join(ROOT, 'server', 'providers', 'transcribe.js'));
  const { scoreAnswer } = require(path.join(ROOT, 'server', 'scoring', 'score.js'));
  const { reportToText, displayTotal } = require(path.join(ROOT, 'server', 'report-markdown.js'));

  const demo = llm.mode === 'mock' || (!isText && tr.mode === 'mock');
  stderr(
    `Providers: transcription ${isText ? 'not used (typed answer)' : tr.mode}, scoring ${llm.mode}.` +
      (demo ? ' DEMO output: sample scores, not a real score of this answer.' : '') +
      '\n',
  );

  let transcript;
  if (isText) {
    transcript = typedTranscript(bytes.toString('utf8'));
  } else {
    try {
      transcript = await tr.transcribe(bytes, mime);
    } catch (err) {
      throw new UserError(describeFailure('Transcription', err), 1);
    }
  }

  let report;
  try {
    report = await scoreAnswer(
      { question, company, jobDescription, transcript, limitSec: LIMIT_SEC },
      { callLLM: llm.callLLM },
    );
  } catch (err) {
    throw new UserError(describeFailure('Scoring', err), 1);
  }

  const fluencyMeasured = !isText;
  if (!fluencyMeasured && !report.insufficient) {
    // Keep parts.fluency for shape, but show the total out of 85.
    report.total = displayTotal(report, false);
  }

  const text = reportToText(report, {
    transcript,
    question: question.text,
    company,
    fluencyMeasured,
    format: opts.format,
    full: opts.full,
  });

  stdout(text.endsWith('\n') ? text : text + '\n');
  if (opts.out) {
    try {
      fs.writeFileSync(path.resolve(opts.out), text, 'utf8');
    } catch {
      throw new UserError(`Could not write to ${opts.out}.`, 1);
    }
  }
  return 0;
}

module.exports = { main, parseArgs, typedTranscript, describeFailure, AUDIO_MIME };

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => {
      if (err instanceof UserError) {
        process.stderr.write(err.message + '\n');
        process.exitCode = err.exitCode;
      } else {
        process.stderr.write('Unexpected error.\n');
        process.exitCode = 1;
      }
    },
  );
}
