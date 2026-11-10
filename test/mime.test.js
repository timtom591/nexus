'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { extensionFor, sniffExtension, transcribe } = require('../server/providers/transcribe');

test('extensionFor maps each supported container', () => {
  assert.equal(extensionFor('audio/mp4'), 'm4a');
  assert.equal(extensionFor('audio/x-m4a'), 'm4a');
  assert.equal(extensionFor('video/mp4'), 'mp4');
  assert.equal(extensionFor('audio/webm'), 'webm');
  assert.equal(extensionFor('audio/ogg'), 'ogg');
  assert.equal(extensionFor('audio/mpeg'), 'mp3');
  assert.equal(extensionFor('audio/wav'), 'wav');
  assert.equal(extensionFor('audio/x-wav'), 'wav');
});

test('extensionFor ignores the codecs suffix and letter case', () => {
  assert.equal(extensionFor('audio/webm;codecs=opus'), 'webm');
  assert.equal(extensionFor('audio/webm; codecs=opus'), 'webm');
  assert.equal(extensionFor('audio/mp4;codecs=mp4a.40.2'), 'm4a');
  assert.equal(extensionFor('audio/ogg;codecs=opus'), 'ogg');
  assert.equal(extensionFor('AUDIO/MP4'), 'm4a');
  assert.equal(extensionFor('Audio/WebM;Codecs=Opus'), 'webm');
  assert.equal(extensionFor('  audio/mpeg  '), 'mp3');
});

test('extensionFor falls back to webm for empty, missing and unknown input', () => {
  assert.equal(extensionFor(''), 'webm');
  assert.equal(extensionFor(undefined), 'webm');
  assert.equal(extensionFor(null), 'webm');
  assert.equal(extensionFor('audio/x-unknown'), 'webm');
  assert.equal(extensionFor('text/plain'), 'webm');
  assert.equal(extensionFor(42), 'webm');
  assert.equal(extensionFor('toString'), 'webm', 'no prototype keys');
});

test('sniffExtension recognises real containers from their first bytes', () => {
  const pad = Buffer.alloc(16);
  assert.equal(sniffExtension(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), pad])), 'webm');
  assert.equal(sniffExtension(Buffer.concat([Buffer.from('OggS'), pad])), 'ogg');
  assert.equal(sniffExtension(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), pad])), 'm4a');
  assert.equal(sniffExtension(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), pad])), 'wav');
  assert.equal(sniffExtension(Buffer.concat([Buffer.from('ID3'), pad])), 'mp3');
  assert.equal(sniffExtension(Buffer.from('fake audio bytes')), null);
  assert.equal(sniffExtension(Buffer.from('x')), null);
  assert.equal(sniffExtension(undefined), null);
});

async function uploadedFile(buffer, mimeType) {
  const savedKey = process.env.OPENAI_API_KEY;
  const savedFetch = global.fetch;
  let form;
  process.env.OPENAI_API_KEY = 'sk-test-not-real';
  global.fetch = async (url, init) => {
    form = init.body;
    return { ok: true, json: async () => ({ text: 'hello', duration: 1, words: [] }) };
  };
  try {
    await transcribe(buffer, mimeType);
    return form.get('file');
  } finally {
    global.fetch = savedFetch;
    if (savedKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = savedKey;
  }
}

test('Whisper upload is named after the real container (iOS mp4 vs Chrome webm)', async () => {
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(16)]);
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(16)]);

  const a = await uploadedFile(mp4, 'audio/mp4');
  assert.equal(a.name, 'answer.m4a');
  assert.equal(a.type, 'audio/mp4');

  const b = await uploadedFile(webm, 'audio/webm');
  assert.equal(b.name, 'answer.webm');

  // The bytes win over a wrong label.
  const c = await uploadedFile(mp4, 'audio/webm');
  assert.equal(c.name, 'answer.m4a');

  // Unrecognisable bytes: trust a known type, otherwise fall back to webm.
  const junk = Buffer.from('not a real container at all');
  assert.equal((await uploadedFile(junk, 'audio/ogg')).name, 'answer.ogg');
  assert.equal((await uploadedFile(junk, 'audio/x-whatever')).name, 'answer.webm');
  assert.equal((await uploadedFile(junk, undefined)).name, 'answer.webm');
});
