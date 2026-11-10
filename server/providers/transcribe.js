'use strict';

// transcribe(audioBuffer, mimeType) -> Transcript
// Audio stays in memory. Nothing here logs audio, transcripts or keys.

const OPENAI_URL = 'https://api.openai.com/v1/audio/transcriptions';
const TIMEOUT_MS = 90000;

// Whisper tends to clean up disfluencies. A prompt that contains them nudges it to keep them,
// so the filler count in the fluency score is not artificially clean.
const FILLER_PROMPT = 'Umm, let me think, uh, so, you know, hmm, okay. Um, well, I mean, yeah.';

// ---- mock transcript (offline demo mode) ----

// Each segment: text, and seconds of silence before it. Segments with a filler start with it.
const MOCK_SEGMENTS = [
  { t: "Last year I was treasurer of my university's finance society, and our biggest sponsor pulled out three weeks before our flagship careers fair.", gap: 0.3 },
  { t: 'Um, we suddenly had a four thousand pound gap and no obvious way to close it.', gap: 0.5 },
  { t: 'My task was to keep the event running without cutting the quality for students.', gap: 0.4 },
  { t: 'So I called every committee member and we split the sponsor list into small groups.', gap: 0.4 },
  { t: 'I personally wrote to twelve local firms and offered a cheaper bronze package with a stall and a short talk.', gap: 3.4 },
  { t: 'Uh, I also negotiated a lower venue fee by agreeing to a longer booking.', gap: 0.5 },
  { t: 'In the end we raised three thousand eight hundred pounds and the fair went ahead with over two hundred students.', gap: 0.4 },
  { t: 'Eleven of the firms said they would return next year.', gap: 0.4 },
  { t: 'Um, what I took from it is that early, honest communication with sponsors matters more than a perfect pitch.', gap: 0.5 },
  { t: 'And it taught me to build a backup plan before a problem appears.', gap: 0.4 },
];

// Sentences that contain no filler, safe to quote verbatim from the transcript text.
const MOCK_QUOTES = {
  situation: "Last year I was treasurer of my university's finance society, and our biggest sponsor pulled out three weeks before our flagship careers fair.",
  task: 'My task was to keep the event running without cutting the quality for students.',
  action: 'I personally wrote to twelve local firms and offered a cheaper bronze package with a stall and a short talk.',
  result: 'In the end we raised three thousand eight hundred pounds and the fair went ahead with over two hundred students.',
  takeaway: 'And it taught me to build a backup plan before a problem appears.',
};

const WORD_BASE_SEC = 0.16;
const WORD_PER_LETTER_SEC = 0.028;
const WORD_GAP_SEC = 0.04;

function round2(n) {
  return Math.round(n * 100) / 100;
}

function mockTranscript() {
  const words = [];
  const sentences = [];
  let clock = 0;
  for (const seg of MOCK_SEGMENTS) {
    clock += seg.gap;
    sentences.push(seg.t);
    for (const raw of seg.t.split(' ')) {
      const word = raw.replace(/[.,!?;:]+$/, '');
      const start = clock;
      const end = start + WORD_BASE_SEC + WORD_PER_LETTER_SEC * word.length;
      words.push({ word, start: round2(start), end: round2(end) });
      clock = end + WORD_GAP_SEC;
    }
  }
  const last = words[words.length - 1];
  return {
    text: sentences.join(' '),
    durationSec: round2(last.end + 0.3),
    words,
  };
}

// ---- OpenAI Whisper ----

function extensionFor(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  if (m.includes('webm')) return 'webm';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'mp4';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('wav')) return 'wav';
  return 'webm';
}

async function transcribeOpenAI(audioBuffer, mimeType) {
  const form = new FormData();
  const type = String(mimeType || 'audio/webm');
  form.append('file', new Blob([audioBuffer], { type }), `answer.${extensionFor(type)}`);
  form.append('model', 'whisper-1');
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'word');
  form.append('prompt', FILLER_PROMPT);

  let res;
  try {
    res = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const e = new Error('Transcription request failed');
    e.code = err && err.name === 'TimeoutError' ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK';
    throw e;
  }
  if (!res.ok) {
    const e = new Error(`Transcription provider returned ${res.status}`);
    e.code = 'PROVIDER_HTTP';
    e.status = res.status;
    throw e;
  }
  let data;
  try {
    data = await res.json();
  } catch {
    const e = new Error('Transcription provider returned unreadable data');
    e.code = 'PROVIDER_BAD_RESPONSE';
    throw e;
  }
  const words = Array.isArray(data.words)
    ? data.words
        .filter((w) => w && typeof w.word === 'string')
        .map((w) => ({ word: w.word.trim(), start: Number(w.start) || 0, end: Number(w.end) || 0 }))
    : [];
  const lastEnd = words.length ? words[words.length - 1].end : 0;
  const durationSec = Number(data.duration) > 0 ? Number(data.duration) : lastEnd;
  return { text: String(data.text || '').trim(), durationSec, words };
}

async function transcribe(audioBuffer, mimeType) {
  if (process.env.OPENAI_API_KEY) return transcribeOpenAI(audioBuffer, mimeType);
  return mockTranscript();
}

module.exports = {
  transcribe,
  mockTranscript,
  MOCK_QUOTES,
  FILLER_PROMPT,
};

Object.defineProperty(module.exports, 'mode', {
  enumerable: true,
  get() {
    return process.env.OPENAI_API_KEY ? 'openai' : 'mock';
  },
});
