#!/usr/bin/env node
'use strict';

// One-command real-key test. It does the mechanical half of docs/real-test-checklist.md
// (sections 3 and 4) and prints GO or NO-GO.
//
// Usage:
//   node scripts/first-run.js <strong> [<weak>] [<fillers>] [--questions <id,id,id>] [--runs 5]
//        [--reports <existing folder>] [--yes] [--demo]
//
// The recordings are the three from the checklist, in this order:
//   1. an answer you think is strong
//   2. an answer you know is weak
//   3. an answer with about 8 to 10 "ums" and one silence of about 4 seconds
// Each is a voice note (.mp3 .m4a .mp4 .wav .webm .ogg .opus). Typed answers are refused, because
// the point is to test real transcription and real fluency.
//
// What it does: transcribes each recording once, scores each once, checks every report (quotes are
// in the transcript, parts add up to the total, every mark is inside its range), compares strong
// with weak, looks for fillers and a long pause in recording 3, then scores recording 1 `--runs`
// times and measures the spread.
//
// What it cannot do: judge whether the feedback is fair or useful. A GO here means "nothing
// mechanical is broken", never "ready to show people". Read the reports (--reports <folder>).
//
// Spending: with real keys this makes paid calls, so it prints the number of calls and stops
// unless --yes is given. With a key missing it refuses, unless --demo is given; a demo run uses
// sample scores, checks nothing real and never prints GO.
//
// Exit codes: 0 GO, 1 NO-GO, 2 bad arguments, a refused run or a provider failure, 3 demo run.
// Prints numbers and fixed sentences only: never a transcript, a quote or a key.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ROLES = ['strong', 'weak', 'fillers'];
const DEFAULT_RUNS = 5;
const MAX_RUNS = 20;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // OpenAI's upload limit
const LIMIT_SEC = 120;

const USAGE =
  'Usage: node scripts/first-run.js <strong> [<weak>] [<fillers>] [--questions <id,id,id>] ' +
  `[--runs ${DEFAULT_RUNS}] [--reports <existing folder>] [--yes] [--demo]`;

class UserError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.exitCode = code;
  }
}

function parseArgs(argv) {
  const opts = { files: [], questions: [], runs: DEFAULT_RUNS, reports: null, yes: false, demo: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes') opts.yes = true;
    else if (a === '--demo') opts.demo = true;
    else if (a === '--questions' || a === '--runs' || a === '--reports') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new UserError(`${a} needs a value.\n${USAGE}`);
      i++;
      if (a === '--questions') opts.questions = v.split(',').map((s) => s.trim()).filter(Boolean);
      else if (a === '--reports') opts.reports = v;
      else {
        if (!/^\d+$/.test(v) || Number(v) < 2 || Number(v) > MAX_RUNS) {
          throw new UserError(`--runs must be a whole number from 2 to ${MAX_RUNS}.`);
        }
        opts.runs = Number(v);
      }
    } else if (a.startsWith('--')) throw new UserError(`Unknown option ${a}.\n${USAGE}`);
    else opts.files.push(a);
  }
  if (!opts.files.length) throw new UserError(`Give me at least one recording.\n${USAGE}`);
  if (opts.files.length > ROLES.length) throw new UserError(`At most ${ROLES.length} recordings.\n${USAGE}`);
  if (opts.questions.length > opts.files.length) throw new UserError('More question ids than recordings.');
  return opts;
}

function readRecording(file) {
  const { AUDIO_MIME } = require(path.join(ROOT, 'scripts', 'score-file.js'));
  const filePath = path.resolve(file);
  const ext = path.extname(filePath).toLowerCase();
  const name = path.basename(filePath);
  if (ext === '.aac') throw new UserError(`${name}: raw .aac is not accepted by the transcription service. Convert it to .m4a or .mp3.`);
  if (ext === '.txt' || ext === '.md') {
    throw new UserError(`${name}: this test needs voice notes, because it checks real transcription and fluency.`);
  }
  const mime = AUDIO_MIME[ext];
  if (!mime) throw new UserError(`${name}: unsupported file type. Use ${Object.keys(AUDIO_MIME).join(' ')}.`);
  let bytes;
  try {
    bytes = fs.readFileSync(filePath);
  } catch {
    throw new UserError(`Could not read the file: ${file}`);
  }
  if (!bytes.length) throw new UserError(`${name}: the file is empty.`);
  if (bytes.length > MAX_AUDIO_BYTES) throw new UserError(`${name}: over 25 MB. Record a shorter voice note.`);
  return { bytes, mime };
}

function loadQuestions() {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
    if (Array.isArray(list) && list.length) return list;
  } catch {
    // fall through
  }
  throw new UserError('Could not read data/questions.json.');
}

// One question per recording. An id that is missing or technical is refused: technical questions
// use a different scheme (server/scoring/technical.js) that this test does not cover.
function pickQuestions(ids, count, bank) {
  const interview = bank.filter((q) => q && q.kind !== 'technical');
  const out = [];
  for (let i = 0; i < count; i++) {
    const id = ids[i];
    if (id === undefined) {
      out.push(interview[0]);
      continue;
    }
    const found = bank.find((q) => q && q.id === id);
    if (!found) throw new UserError(`No question with id "${id}". The ids are in data/questions.json.`);
    if (found.kind === 'technical') {
      throw new UserError(`"${id}" is a technical question. This test covers interview questions only.`);
    }
    out.push(found);
  }
  return out;
}

// Every { score, max, quote } object inside the report's parts, with a dotted name.
function subScores(parts, prefix = '') {
  const out = [];
  if (!parts || typeof parts !== 'object') return out;
  for (const [key, value] of Object.entries(parts)) {
    if (!value || typeof value !== 'object' || key === 'fluency') continue;
    const name = prefix ? `${prefix}.${key}` : key;
    if (typeof value.quote === 'string') out.push({ name, ...value });
    else out.push(...subScores(value, name));
  }
  return out;
}

// The mechanical checks on one report. Returns findings: { level: 'fail' | 'warn', code, why }.
// `why` is a fixed sentence plus part names and numbers; it never contains answer text.
function checkReport(report, transcript) {
  const { shared } = require(path.join(ROOT, 'server', 'scoring', 'rubric.js'));
  const findings = [];
  const add = (level, code, why) => findings.push({ level, code, why });
  if (!report || typeof report !== 'object') {
    add('fail', 'no-report', 'No report came back.');
    return findings;
  }
  if (report.insufficient) {
    add('fail', 'too-short', 'The transcript was under 20 words, so nothing was scored. Check the recording has speech.');
    return findings;
  }
  const parts = report.parts || {};
  const spoken = transcript && typeof transcript.text === 'string' ? transcript.text : '';

  for (const s of subScores(parts)) {
    if (!Number.isInteger(s.score) || s.score < 0 || s.score > s.max) {
      add('fail', 'range', `${s.name} is outside its range of 0 to ${s.max}.`);
    }
    if (s.quote && !shared.quoteInTranscript(s.quote, spoken)) {
      add('fail', 'quote', `${s.name} carries a quote that is not in the transcript.`);
    }
  }

  const sum = (obj, keys) => keys.reduce((n, k) => n + (obj && obj[k] ? obj[k].score : NaN), 0);
  if (parts.star && sum(parts.star, ['situation', 'action', 'result', 'takeaway']) !== parts.star.score) {
    add('fail', 'sum', 'The four structure parts do not add up to the structure mark.');
  }
  if (parts.answersQuestion && sum(parts.answersQuestion, ['direct', 'onTopic', 'complete']) !== parts.answersQuestion.score) {
    add('fail', 'sum', 'The three "answering the question" parts do not add up to that mark.');
  }
  const partSum = sum(parts, ['star', 'answersQuestion', 'fluency', 'values', 'role']);
  const notes = Array.isArray(report.notes) ? report.notes : [];
  const capped = notes.some((n) => /off topic/i.test(n));
  if (!Number.isInteger(report.total) || report.total < 0 || report.total > 100) {
    add('fail', 'total', 'The total is not a whole number from 0 to 100.');
  } else if (!(report.total === partSum || (capped && report.total === Math.min(partSum, 40)))) {
    add('fail', 'total', `The total (${report.total}) is not the sum of the parts (${partSum}).`);
  }

  if (notes.some((n) => /could not be found in your transcript/i.test(n))) {
    add('warn', 'quote-capped', 'The model made up at least one quote. The app removed it and capped that mark at half.');
  }
  if (capped) add('warn', 'off-topic', 'The answer was judged off topic and capped at 40. Check that is right for this recording.');
  if (report.injectionDetected) add('warn', 'injection', 'The answer was flagged as containing instructions to the scorer.');
  return findings;
}

// Checks that need more than one report: strong against weak, and what recording 3 should show.
function compareReports(byRole, maxSpread) {
  const findings = [];
  const add = (level, code, why) => findings.push({ level, code, why });
  const usable = (r) => r && r.report && !r.report.insufficient;
  const { strong, weak, fillers } = byRole;
  if (usable(strong) && usable(weak)) {
    const gap = strong.report.total - weak.report.total;
    if (gap <= 0) {
      add('fail', 'order', `The weak recording scored ${-gap === 0 ? 'the same as' : `${-gap} above`} the strong one.`);
    } else if (gap <= maxSpread) {
      add('warn', 'order', `Strong beat weak by only ${gap}, which is inside the ${maxSpread}-point wobble allowed between runs.`);
    }
  }
  if (usable(fillers)) {
    const f = fillers.report.parts.fluency || {};
    if (!f.fillerCount) {
      add('warn', 'fillers', 'Recording 3 shows 0 fillers. The speech tool may be dropping "um" and "uh"; fluency marks would then be too kind.');
    }
    if (!f.longPauses) {
      add('warn', 'pauses', 'Recording 3 shows 0 long pauses. If you left a 4-second silence, the pause rule (gaps over 3 seconds) needs adjusting.');
    }
  }
  return findings;
}

function verdictOf(findings) {
  return findings.some((f) => f.level === 'fail') ? 'NO-GO' : 'GO';
}

async function main(argv, log = console.log, deps = {}) {
  const opts = parseArgs(argv);

  if (!deps.skipEnv) {
    try {
      require(path.join(ROOT, 'server', 'index.js')).loadEnv();
    } catch {
      // No .env is fine: the mode check below handles it.
    }
  }
  const llm = deps.llm || require(path.join(ROOT, 'server', 'providers', 'llm.js'));
  const tr = deps.tr || require(path.join(ROOT, 'server', 'providers', 'transcribe.js'));
  const { scoreAnswer } = require(path.join(ROOT, 'server', 'scoring', 'score.js'));
  const { describeFailure } = require(path.join(ROOT, 'scripts', 'score-file.js'));
  const consistency = require(path.join(ROOT, 'scripts', 'consistency.js'));
  const { reportToText } = require(path.join(ROOT, 'server', 'report-markdown.js'));

  const recordings = opts.files.map(readRecording);
  const questions = pickQuestions(opts.questions, opts.files.length, loadQuestions());
  if (opts.reports) {
    let isDir = false;
    try {
      isDir = fs.statSync(path.resolve(opts.reports)).isDirectory();
    } catch {
      // handled below
    }
    if (!isDir) throw new UserError(`--reports: "${opts.reports}" is not an existing folder. Create it first.`);
  }

  const demo = llm.mode === 'mock' || tr.mode === 'mock';
  const count = recordings.length;
  log(`Providers: transcription ${tr.mode}, scoring ${llm.mode}.`);
  if (demo && !opts.demo) {
    throw new UserError(
      'A key is missing, so this would not be a real test. Add OPENAI_API_KEY and ANTHROPIC_API_KEY to .env ' +
        '(docs/real-test-checklist.md section 1). To try the script with sample scores, add --demo.',
    );
  }
  if (demo) log('DEMO: sample scores. Nothing below says anything about real marking.');
  else {
    log(`This will make ${count} transcription call${count === 1 ? '' : 's'} on your OpenAI key and ${count + opts.runs} scoring calls on your Anthropic key.`);
    if (!opts.yes) {
      throw new UserError('Nothing was sent. Check both spend caps are set, then run the same command again with --yes.');
    }
  }
  if (opts.questions.length < count) {
    log(`Note: ${count - opts.questions.length} recording${count - opts.questions.length === 1 ? ' is' : 's are'} scored against the first bank question. ` +
      'If you answered a different one, pass --questions with the ids, or "answering the question" marks mean little.');
  }

  const findings = [];
  const byRole = {};
  for (let i = 0; i < count; i++) {
    const role = ROLES[i];
    let transcript;
    try {
      transcript = await tr.transcribe(recordings[i].bytes, recordings[i].mime);
    } catch (err) {
      throw new UserError(describeFailure(`Recording ${i + 1}: transcription`, err), 2);
    }
    let report;
    try {
      report = await scoreAnswer(
        { question: questions[i], company: null, jobDescription: '', transcript, limitSec: LIMIT_SEC },
        { callLLM: llm.callLLM },
      );
    } catch (err) {
      throw new UserError(describeFailure(`Recording ${i + 1}: scoring`, err), 2);
    }
    byRole[role] = { report, transcript };
    const own = checkReport(report, transcript).map((f) => ({ ...f, why: `Recording ${i + 1} (${role}): ${f.why}` }));
    findings.push(...own);
    const f = (report.parts && report.parts.fluency) || {};
    const summary = report.insufficient
      ? 'not scored'
      : `total ${report.total}, fluency ${f.score}/${f.maxScore}, fillers ${f.fillerCount}, long pauses ${f.longPauses}`;
    log(`Recording ${i + 1} (${role}): ${summary}. Mechanical checks: ${own.some((x) => x.level === 'fail') ? 'FAILED' : 'passed'}.`);
    if (opts.reports) {
      const text = reportToText(report, { transcript, question: questions[i].text, company: null, format: 'markdown', full: true });
      try {
        fs.writeFileSync(path.join(path.resolve(opts.reports), `first-run-${i + 1}-${role}.md`), text, 'utf8');
      } catch {
        throw new UserError(`Could not write into ${opts.reports}.`, 2);
      }
    }
  }

  findings.push(...compareReports(byRole, consistency.MAX_SPREAD));

  // Spread: recording 1 again, already transcribed, scored opts.runs times.
  if (byRole.strong.report.insufficient) {
    findings.push({ level: 'fail', code: 'spread', why: 'The spread check was skipped because recording 1 could not be scored.' });
  } else {
    log('');
    log(`Spread check: recording 1 scored ${opts.runs} times.`);
    let spread;
    try {
      spread = await consistency.run(opts.runs, {
        callLLM: llm.callLLM,
        sampleTranscript: byRole.strong.transcript,
        question: questions[0],
        log,
      });
    } catch (err) {
      if (err instanceof consistency.UserError) throw new UserError(err.message, 2);
      throw new UserError(describeFailure('Spread check: scoring', err), 2);
    }
    if (!spread.ok) {
      findings.push({ level: 'fail', code: 'spread', why: `The same recording moved by ${spread.spread} points over ${opts.runs} runs. The limit is ${consistency.MAX_SPREAD}.` });
    }
    const fluency = spread.parts.find((p) => p.key === 'fluency');
    if (fluency && fluency.spread !== 0) {
      findings.push({ level: 'fail', code: 'fluency-moved', why: 'Fluency changed between runs of one transcript. It is worked out by fixed rules, so that is a bug.' });
    }
    if (!spread.advice.ok) {
      findings.push({ level: 'warn', code: 'similar', why: 'A part moved more than the retry panel calls "similar". See the advice line above.' });
    }
  }

  const fails = findings.filter((f) => f.level === 'fail');
  const warns = findings.filter((f) => f.level === 'warn');
  log('');
  for (const f of fails) log(`FAIL  ${f.why}`);
  for (const f of warns) log(`CHECK ${f.why}`);
  if (!fails.length && !warns.length) log('No mechanical problems found.');
  if (count < ROLES.length) {
    log(`Not covered: ${ROLES.slice(count).join(' and ')} recording${ROLES.length - count === 1 ? '' : 's'} not given, so ${count === 1 ? 'strong was not compared with weak, and ' : ''}fillers and pauses were not checked.`);
  }
  log('');

  if (demo) {
    log('DEMO RUN: no verdict. Sample scores were used, so this shows only that the script runs.');
    return 3;
  }
  const verdict = verdictOf(findings);
  if (verdict === 'NO-GO') {
    log(`NO-GO: ${fails.length} problem${fails.length === 1 ? '' : 's'} above. Bring this output to a Claude session before showing anyone.`);
  } else {
    log('GO on the mechanical checks' + (warns.length ? `, with ${warns.length} thing${warns.length === 1 ? '' : 's'} to look at above.` : '.'));
  }
  log('This script cannot tell whether the feedback is fair or useful. Before showing anyone:');
  log(opts.reports
    ? `  1. Read the reports saved in your --reports folder. Would the fixes help? Would any line embarrass you?`
    : '  1. Read the reports. They were not saved: run again with --reports <folder>, or use the app.');
  log('  2. Delete those report files when you are done; they contain what you said.');
  log('  3. Check both billing pages and write the spend in docs/demand-ledger.md (checklist section 5).');
  log('  4. Search your computer for new audio files; there should be none (checklist section 3).');
  return verdict === 'GO' ? 0 : 1;
}

module.exports = { main, parseArgs, pickQuestions, subScores, checkReport, compareReports, verdictOf, UserError, ROLES };

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => {
      process.stderr.write((err && err.message ? err.message : 'Unexpected error.') + '\n');
      process.exitCode = err && err.exitCode ? err.exitCode : 2;
    },
  );
}
