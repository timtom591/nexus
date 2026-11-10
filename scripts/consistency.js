#!/usr/bin/env node
'use strict';

// Scoring consistency check.
//
// Usage:  node scripts/consistency.js [runs=5]
//
// Scores one built-in sample transcript N times through the configured LLM
// (server/providers/llm.js: the real model when ANTHROPIC_API_KEY is set, the
// deterministic mock otherwise) and prints each total plus min, max, mean and
// spread (max - min). Exits with code 1 if the spread is more than 8 points,
// 2 on bad arguments or a scoring failure, 0 otherwise.
//
// The sample transcript is the same fixed answer the offline mock uses, so the
// script works with no API keys. It sends no personal data anywhere.

const path = require('node:path');

const MAX_SPREAD = 8;
const DEFAULT_RUNS = 5;
const MAX_RUNS = 50;

const SAMPLE_QUESTION = {
  id: 'consistency-sample',
  text: 'Tell me about a time you solved a problem under pressure.',
  skill: 'problem solving',
  kind: 'behavioural',
};

function parseRuns(arg) {
  if (arg === undefined) return DEFAULT_RUNS;
  const cleaned = String(arg).replace(/^runs=/i, '');
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return n >= 1 && n <= MAX_RUNS ? n : null;
}

function stats(totals) {
  const min = Math.min(...totals);
  const max = Math.max(...totals);
  const mean = totals.reduce((a, b) => a + b, 0) / totals.length;
  return { min, max, mean, spread: max - min };
}

async function run(runs, { callLLM, sampleTranscript, log = console.log } = {}) {
  const { scoreAnswer } = require(path.join('..', 'server', 'scoring', 'score'));
  const llm = callLLM || require(path.join('..', 'server', 'providers', 'llm')).callLLM;
  const transcript = sampleTranscript || require(path.join('..', 'server', 'providers', 'transcribe')).mockTranscript();

  const totals = [];
  for (let i = 1; i <= runs; i++) {
    const report = await scoreAnswer(
      { question: SAMPLE_QUESTION, company: null, jobDescription: '', transcript, limitSec: 120 },
      { callLLM: llm },
    );
    totals.push(report.total);
    log(`run ${i}: ${report.total}`);
  }
  const s = stats(totals);
  log(`min ${s.min}  max ${s.max}  mean ${s.mean.toFixed(1)}  spread ${s.spread}`);
  const ok = s.spread <= MAX_SPREAD;
  log(ok ? `OK: spread is within ${MAX_SPREAD} points.` : `FAIL: spread ${s.spread} exceeds ${MAX_SPREAD} points.`);
  return { totals, ...s, ok };
}

async function main(argv) {
  const runs = parseRuns(argv[0]);
  if (runs === null) {
    console.error(`Usage: node scripts/consistency.js [runs=${DEFAULT_RUNS}]  (1 to ${MAX_RUNS})`);
    return 2;
  }
  const llm = require(path.join('..', 'server', 'providers', 'llm'));
  console.log(`LLM mode: ${llm.mode}. Scoring the sample answer ${runs} time${runs === 1 ? '' : 's'}.`);
  try {
    const result = await run(runs);
    return result.ok ? 0 : 1;
  } catch (err) {
    console.error(`Scoring failed: ${err && err.code ? err.code : 'error'}`);
    return 2;
  }
}

module.exports = { run, stats, parseRuns, MAX_SPREAD };

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
