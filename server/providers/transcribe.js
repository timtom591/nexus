'use strict';

// transcribe(audioBuffer, mimeType) -> Transcript
// Audio stays in memory. Nothing here logs audio, transcripts or keys.

const { providerError, networkError, httpError } = require('./errors');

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

// Container (file extension) for each media type Whisper accepts. The extension must match the
// real container: iOS Safari records audio/mp4 (AAC), Chrome and Firefox record audio/webm (Opus).
const EXT_BY_TYPE = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'm4a',
  'audio/x-aac': 'm4a',
  'video/mp4': 'mp4',
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/ogg': 'ogg',
  'video/ogg': 'ogg',
  'application/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/wave': 'wav',
  'audio/x-wav': 'wav',
  'audio/vnd.wave': 'wav',
};

const TYPE_BY_EXT = {
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};

const FALLBACK_EXT = 'webm';

// Maps a media type to a file extension. Parameters such as ";codecs=opus" and letter case are
// ignored. Unknown, empty or missing types fall back to "webm" (what Chrome and Firefox send).
function extensionFor(mimeType) {
  const base = String(mimeType || '').split(';')[0].trim().toLowerCase();
  return EXT_BY_TYPE[base] || FALLBACK_EXT;
}

function hasKnownType(mimeType) {
  const base = String(mimeType || '').split(';')[0].trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(EXT_BY_TYPE, base);
}

// Looks at the first bytes of the file. Returns an extension or null if the container is not recognised.
function sniffExtension(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  if (buf.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  if (buf.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (buf.toString('latin1', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0)) return 'mp3';
  return null;
}

async function transcribeOpenAI(audioBuffer, mimeType) {
  const form = new FormData();
  // The real container wins. If the bytes are not recognisable, trust a known media type, else fall back.
  const sniffed = sniffExtension(audioBuffer);
  const ext = sniffed || extensionFor(mimeType);
  const type = !sniffed && hasKnownType(mimeType)
    ? String(mimeType).split(';')[0].trim().toLowerCase()
    : TYPE_BY_EXT[ext];
  form.append('file', new Blob([audioBuffer], { type }), `answer.${ext}`);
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
    throw networkError('Transcription', err);
  }
  if (!res.ok) throw await httpError('Transcription', res);
  let data;
  try {
    data = await res.json();
  } catch {
    throw providerError('Transcription provider returned unreadable data', 'PROVIDER_BAD_RESPONSE');
  }
  const text = String((data && data.text) || '').trim();
  // Fluency needs word timestamps. If the reply has text but no `words` array, the word-level
  // request was not honoured (wrong model or response format). fluency.js would then give 0/15
  // with "No speech detected", which is wrong and misleading, so fail with a clear code instead.
  // A reply with no text at all (silence) passes through; scoring then says "not enough to score".
  if (text && !Array.isArray(data.words)) {
    throw providerError('Transcription reply had no word timestamps', 'TRANSCRIPT_NO_WORDS');
  }
  const words = Array.isArray(data.words)
    ? data.words
        .filter((w) => w && typeof w.word === 'string')
        .map((w) => ({ word: w.word.trim(), start: Number(w.start) || 0, end: Number(w.end) || 0 }))
    : [];
  const lastEnd = words.length ? words[words.length - 1].end : 0;
  const durationSec = Number(data.duration) > 0 ? Number(data.duration) : lastEnd;
  return { text, durationSec, words };
}

async function transcribe(audioBuffer, mimeType) {
  if (process.env.OPENAI_API_KEY) return transcribeOpenAI(audioBuffer, mimeType);
  return mockTranscript();
}

module.exports = {
  transcribe,
  extensionFor,
  sniffExtension,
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
