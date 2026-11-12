'use strict';

// callLLM({ system, user }) -> Promise<string>  (raw model text; scoring parses it)
// Never logs prompts, responses or keys.

const { providerError, networkError, httpError } = require('./errors');

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_MODEL = 'claude-sonnet-5-5';
// Thinking runs by default on current models and counts against max_tokens, so leave room for it
// plus the JSON report. 16000 is the recommended ceiling for a non-streaming request.
const MAX_TOKENS = 16000;
// A 16000-token reply with thinking can take a few minutes to generate on a non-streaming request,
// so 90s would abort good replies. 180s covers it while still failing a hung connection.
const TIMEOUT_MS = 180000;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

// Effort goes in output_config (not top level). Unknown values fall back to 'medium'.
function effort() {
  const v = process.env.ANTHROPIC_EFFORT;
  return EFFORTS.includes(v) ? v : 'medium';
}

// ---- mock (offline demo mode) ----
// Shape follows the contract's Report fields: star, answersQuestion, values, role, topTwoFixes.
// Agent B's prompt decides the final shape, so adjust here once rubric.js is settled.

function sub(score, quote, tip) {
  return { score, quote, tip };
}

function mockResponse() {
  const { MOCK_QUOTES: q } = require('./transcribe');
  return {
    star: {
      situation: sub(5, q.situation, 'Good context. Say what was at stake for you in one short line.'),
      action: sub(9, q.action, 'Say what you did yourself, step by step, rather than what the team did.'),
      result: sub(6, q.result, 'You gave numbers. Link them back to the original goal.'),
      takeaway: sub(3, q.takeaway, 'Name one concrete thing you would do differently next time.'),
    },
    answersQuestion: {
      direct: sub(7, q.task, 'Open with a one-sentence answer to the question, then tell the story.'),
      onTopic: sub(7, q.situation, 'Stayed on topic. Keep every detail tied to the question.'),
      complete: sub(5, q.result, 'Cover the whole question, including what you learned.'),
    },
    values: sub(10, q.action, 'Show how your choices match what the company says it values.'),
    role: sub(10, q.result, 'Connect this example to a task you would do in the role.'),
    offTopic: false,
    topTwoFixes: [
      'Start with a direct one-sentence answer before the story.',
      'End with one specific lesson and how you would use it in this role.',
    ],
    // Uses only numbers that are in the mock transcript, so it passes the same check as a real reply.
    strongerVersion:
      'Three weeks before our flagship careers fair, our biggest sponsor pulled out. ' +
      'As treasurer, my task was to keep the event running without cutting the quality for students. ' +
      'I personally wrote to twelve local firms and offered a cheaper bronze package with a stall and a short talk. ' +
      'We raised three thousand eight hundred pounds and the fair went ahead with over two hundred students. ' +
      '[say how that compared with what the sponsor had promised] ' +
      'It taught me to build a backup plan before a problem appears, and in this role I would [say where you would use that].',
    nextQuestion: 'Tell me about a time you had to change your plan at short notice. What did you do first?',
  };
}

async function callAnthropic({ system, user }) {
  let res;
  try {
    res = await fetch(ANTHROPIC_URL, {
      method: 'POST',
      headers: {
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
        // No temperature/top_p/top_k: current models reject non-default sampling values with a 400.
        // No thinking field: the model's default (adaptive) applies; {type:"disabled"} is a 400.
        max_tokens: MAX_TOKENS,
        output_config: { effort: effort() },
        system,
        messages: [{ role: 'user', content: user }],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw networkError('Model', err);
  }
  if (!res.ok) throw await httpError('Model', res);
  let data;
  try {
    data = await res.json();
  } catch {
    throw providerError('Model provider returned unreadable data', 'PROVIDER_BAD_RESPONSE');
  }
  // A reply cut off at max_tokens is half a JSON object. Without this check it would fail parsing
  // as BAD_MODEL_OUTPUT, be retried by score.js and fail the same way, hiding the real cause and
  // paying twice. score.js retries only BAD_MODEL_OUTPUT, so MODEL_TRUNCATED and MODEL_REFUSED are
  // deliberately NOT retried: with the same prompt and max_tokens, a retry would usually stop at
  // about the same place (or refuse again), and it doubles the spend. The fix for truncation is a
  // larger max_tokens or lower effort, not another call. Sampling is no longer pinned (no
  // temperature 0), so scores can vary between runs; scripts/consistency.js measures that. Provider errors (429, 529, 5xx) are not retried either; the
  // person can try again, and we never silently double spend.
  if (data && data.stop_reason === 'max_tokens') {
    throw providerError('Model reply was cut off at the token limit', 'MODEL_TRUNCATED');
  }
  if (data && data.stop_reason === 'refusal') {
    throw providerError('Model declined to score this answer', 'MODEL_REFUSED');
  }
  const blocks = Array.isArray(data.content) ? data.content : [];
  return blocks
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('');
}

async function callLLM(prompt) {
  if (process.env.ANTHROPIC_API_KEY) return callAnthropic(prompt);
  // Demo mode: a technical question gets a technical-shaped sample reply.
  const technical = require('../scoring/technical');
  if (prompt && typeof prompt.system === 'string' && prompt.system.startsWith(technical.TECHNICAL_MARKER)) {
    const hasNotes = typeof prompt.user === 'string' && prompt.user.includes(technical.NOTES_START);
    return JSON.stringify(technical.mockTechnicalResponse(hasNotes));
  }
  return JSON.stringify(mockResponse());
}

module.exports = { callLLM, TIMEOUT_MS };

Object.defineProperty(module.exports, 'mode', {
  enumerable: true,
  get() {
    return process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'mock';
  },
});
