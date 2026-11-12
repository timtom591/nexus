'use strict';

// v5.2: listen back to your answer. The last recording is replayed from the open tab. It must
// never be stored or sent again, must be dropped when another answer starts, and the sample
// report must not show a player.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');

function body(name) {
  const start = js.indexOf(`function ${name}(`);
  assert.ok(start !== -1, `${name} exists`);
  const next = js.indexOf('\n  function ', start + 10);
  return js.slice(start, next === -1 ? undefined : next);
}

test('the recording is kept when an answer is sent and dropped on every reset', () => {
  assert.match(body('submitAudio'), /keepPlayback\(blob\)/);
  assert.match(body('teardown'), /dropPlayback\(\)/);
  assert.match(body('goSetup'), /teardown\(\)/);
  assert.match(body('beginSession'), /teardown\(\)/);
  assert.match(js, /addEventListener\('pagehide', teardown\)/);
});

test('dropping the recording revokes its address and forgets the audio', () => {
  const drop = body('dropPlayback');
  assert.match(drop, /URL\.revokeObjectURL\(playback\.url\)/);
  assert.match(drop, /playback\.blob = null/);
  assert.match(body('keepPlayback'), /dropPlayback\(\)/);
});

test('the recording is never stored or sent again', () => {
  const playbackCode = body('keepPlayback') + body('dropPlayback') + body('appendKeep');
  assert.doesNotMatch(playbackCode, /localStorage|sessionStorage|indexedDB|document\.cookie|fetch\(|XMLHttpRequest|sendBeacon/);
  // playback.blob is read in exactly one place: to make the address for the player.
  assert.equal(js.match(/playback\.blob\b(?! = )/g).length, 2, 'the check and createObjectURL only');
});

test('the player sits on a real report only, and hides itself if the phone cannot play it', () => {
  const keep = body('appendKeep');
  assert.match(keep, /id: 'listen-back'/);
  assert.match(keep, /addEventListener\('error', function \(\) \{ listen\.hidden = true; \}\)/);
  assert.match(keep, /It is not stored or sent again/);
  assert.doesNotMatch(body('renderReport'), /listen-back|playback/, 'the sample report path has no player');
  // appendKeep is only called for a scored answer, never for the sample.
  assert.equal(js.match(/appendKeep\(/g).length, 3, 'the definition, a single report, and a mock interview answer');
  assert.match(js, /appendKeep\(r\.body, inner\)/, 'a mock interview answer gets the transcript only');
  assert.match(js, /appendKeep\(r\.body\)/);
});

test('the privacy page and the landing tile say where the audio lives', () => {
  const privacy = fs.readFileSync(path.join(ROOT, 'public', 'privacy.html'), 'utf8');
  assert.match(privacy, /On the server, audio exists only for the length of one request/);
  assert.match(privacy, /stays in the open tab so you can listen back/);
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  assert.match(html, /From our server, once it has been transcribed/);
});
