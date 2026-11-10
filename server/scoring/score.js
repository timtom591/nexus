'use strict';

const { computeFluency } = require('./fluency');
const { buildPrompt, parseAndNormalise } = require('./rubric');

const MIN_WORDS = 20;
const DEFAULT_LIMIT_SEC = 120;

function wordCount(text) {
  if (typeof text !== 'string') return 0;
  const m = text.trim().match(/\S+/g);
  return m ? m.length : 0;
}

async function scoreAnswer({ question, company, jobDescription, transcript, limitSec } = {}, { callLLM } = {}) {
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
  const { system, user } = buildPrompt({ question, company, jobDescription, transcript, fluency });

  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await callLLM({ system, user });
    try {
      return parseAndNormalise(raw, { transcript, fluency });
    } catch (err) {
      if (!err || err.code !== 'BAD_MODEL_OUTPUT') throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

module.exports = { scoreAnswer };
