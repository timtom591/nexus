'use strict';

// callLLM({ system, user }) -> Promise<string>  (raw model text; scoring parses it)
// Never logs prompts, responses or keys.

const { providerError, networkError, httpError } = require('./errors');

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const DEFAULT_MODEL = 'claude-sonnet-5-5';
const TIMEOUT_MS = 90000;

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
        temperature: 0,
        max_tokens: 1500,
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
  // deliberately NOT retried: at temperature 0 with the same prompt and max_tokens, a retry would
  // almost certainly stop at the same place (or refuse again). The fix for truncation is a larger
  // max_tokens, not another call. Provider errors (429, 529, 5xx) are not retried either; the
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
  return JSON.stringify(mockResponse());
}

module.exports = { callLLM };

Object.defineProperty(module.exports, 'mode', {
  enumerable: true,
  get() {
    return process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'mock';
  },
});
