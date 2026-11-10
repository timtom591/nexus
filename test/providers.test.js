'use strict';

// Real-mode provider error handling, with globalThis.fetch stubbed. No network, no real keys.
// Shapes guessed from public API docs; check against a real response on the first real-key run.

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { callLLM } = require('../server/providers/llm');
const { transcribe } = require('../server/providers/transcribe');
const { computeFluency } = require('../server/scoring/fluency');
const { scoreAnswer } = require('../server/scoring/score');

const realFetch = globalThis.fetch;
const savedEnv = {};
const ENV_KEYS = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_EFFORT'];
let calls;

beforeEach(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  // A key in the environment switches each provider from mock to real mode.
  process.env.ANTHROPIC_API_KEY = 'test-not-a-real-key';
  process.env.OPENAI_API_KEY = 'test-not-a-real-key';
  calls = 0;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

function stub(status, body) {
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
}

const PROMPT = { system: 's', user: 'u' };

// Shapes guessed from public API docs; check against a real response on the first real-key run.
const TRUNCATED = {
  type: 'message', role: 'assistant', stop_reason: 'max_tokens',
  content: [{ type: 'text', text: '{"star": {"situation": {"score": 5, "quo' }],
};
const REFUSAL = { type: 'message', role: 'assistant', stop_reason: 'refusal', content: [] };
const ERR = (type) => ({ type: 'error', error: { type, message: 'canned' } });
const WHISPER_NO_WORDS = { task: 'transcribe', language: 'english', duration: 12.5, text: 'Hello there, this is my answer.' };

test('truncated reply -> MODEL_TRUNCATED, and score.js does not retry it', async () => {
  stub(200, TRUNCATED);
  await assert.rejects(callLLM(PROMPT), (e) => e.code === 'MODEL_TRUNCATED');
  calls = 0;
  const transcript = { text: Array(30).fill('word').join(' '), durationSec: 20, words: [] };
  await assert.rejects(
    scoreAnswer({ question: 'q', transcript }, { callLLM }),
    (e) => e.code === 'MODEL_TRUNCATED',
  );
  assert.equal(calls, 1, 'truncation must not be retried');
});

test('refusal -> MODEL_REFUSED', async () => {
  stub(200, REFUSAL);
  await assert.rejects(callLLM(PROMPT), (e) => e.code === 'MODEL_REFUSED');
});

test('HTTP 401 / 429 / 529 map to distinct codes with status, and leak no key', async () => {
  const cases = [
    [401, ERR('authentication_error'), 'PROVIDER_AUTH'],
    [429, ERR('rate_limit_error'), 'PROVIDER_RATE_LIMIT'],
    [529, ERR('overloaded_error'), 'PROVIDER_OVERLOADED'],
  ];
  for (const [status, body, code] of cases) {
    stub(status, body);
    await assert.rejects(callLLM(PROMPT), (e) => {
      assert.equal(e.code, code);
      assert.equal(e.status, status);
      assert.ok(!e.message.includes('test-not-a-real-key'));
      return true;
    });
  }
  stub(401, ERR('authentication_error'));
  await assert.rejects(transcribe(Buffer.alloc(16), 'audio/webm'), (e) => e.code === 'PROVIDER_AUTH' && e.status === 401);
});

test('transcription reply without words -> TRANSCRIPT_NO_WORDS; fluency stays sane on empty words', async () => {
  stub(200, WHISPER_NO_WORDS);
  await assert.rejects(transcribe(Buffer.alloc(16), 'audio/webm'), (e) => e.code === 'TRANSCRIPT_NO_WORDS');

  // Silence (no text, no words) is not an error: it reaches scoring as an empty transcript.
  stub(200, { text: '', duration: 3 });
  const t = await transcribe(Buffer.alloc(16), 'audio/webm');
  assert.deepEqual(t.words, []);
  const f = computeFluency(t, { limitSec: 120 });
  assert.equal(f.score, 0);
  assert.ok(Object.values(f).every((v) => typeof v !== 'number' || Number.isFinite(v)));
});

test('scoring request body fits current models: no sampling params, no thinking, room for thinking, effort', async () => {
  const OK = { type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] };
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify(OK), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  delete process.env.ANTHROPIC_EFFORT;
  await callLLM(PROMPT);
  process.env.ANTHROPIC_EFFORT = 'high';
  await callLLM(PROMPT);
  process.env.ANTHROPIC_EFFORT = 'turbo';
  await callLLM(PROMPT);

  for (const b of bodies) {
    for (const k of ['temperature', 'top_p', 'top_k', 'thinking']) assert.ok(!(k in b), `${k} must not be sent`);
    assert.ok(b.max_tokens >= 16000);
    assert.ok(!('effort' in b), 'effort belongs in output_config');
  }
  assert.deepEqual(bodies.map((b) => b.output_config.effort), ['medium', 'high', 'medium']);
});
