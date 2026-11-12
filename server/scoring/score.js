'use strict';

const { computeFluency } = require('./fluency');
const { computeDelivery } = require('./delivery');
const { buildPrompt, parseAndNormalise } = require('./rubric');
const { buildTechnicalPrompt, parseTechnical } = require('./technical');
const { detectInjection } = require('./injection');
const { TIMEOUT_MS: LLM_TIMEOUT_MS } = require('../providers/llm');

const INJECTION_NOTE = 'Your answer contained instructions aimed at the scorer. They were ignored.';

const MIN_WORDS = 20;
const DEFAULT_LIMIT_SEC = 120;

function wordCount(text) {
  if (typeof text !== 'string') return 0;
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}

// options.deadlineMs (optional, absolute epoch ms): the retry after bad model output is only made
// if a full model call (LLM_TIMEOUT_MS) still fits before the deadline. Otherwise the last
// BAD_MODEL_OUTPUT error is thrown, so the caller's overall time budget holds.
async function scoreAnswer(
  { question, company, jobDescription, transcript, limitSec, caseStudy, notes } = {},
  { callLLM, deadlineMs, now = Date.now } = {},
) {
  // A technical or case-study question is marked on its own scheme (server/scoring/technical.js).
  const technical = Boolean(question && typeof question === 'object' && question.kind === 'technical');
  if (wordCount(transcript && transcript.text) < MIN_WORDS) {
    return {
      total: 0,
      insufficient: true,
      parts: {},
      topTwoFixes: [],
      notes: ['Not enough to score. Try again with a longer answer.'],
    };
  }
  if (typeof callLLM !== 'function') throw new TypeError('callLLM is required');

  const fluency = computeFluency(transcript, { limitSec: limitSec || DEFAULT_LIMIT_SEC });
  const { system, user } = technical
    ? buildTechnicalPrompt({ question, caseStudy, notes, transcript, fluency })
    : buildPrompt({ question, company, jobDescription, transcript, fluency });

  const injection = detectInjection(transcript.text);

  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0 && Number.isFinite(deadlineMs) && deadlineMs - now() < LLM_TIMEOUT_MS) break;
    const raw = await callLLM({ system, user });
    try {
      const report = technical
        ? parseTechnical(raw, { transcript, fluency, notes })
        : parseAndNormalise(raw, { transcript, fluency });
      // Exact counts from the transcript, computed in code. Facts only: they never change a score.
      report.delivery = computeDelivery(transcript.text);
      if (injection.detected) {
        // Flag only. Nothing here can raise a score.
        report.injectionDetected = true;
        report.notes.push(INJECTION_NOTE);
      }
      return report;
    } catch (err) {
      if (!err || err.code !== 'BAD_MODEL_OUTPUT') throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

module.exports = { scoreAnswer };
