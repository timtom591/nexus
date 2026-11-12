'use strict';

// v7.2 and v7.2: how a student arrives.
// v7.2: a link tapped inside a chat or social app opens in that app's built-in browser, where the
//       microphone is often blocked. The page says so and how to open it in a real browser.
// v7.2: a pass code lives only in browser storage, which an iPhone can clear after about a week.
//       A pass link (the code after the # sign) restores it, and can be emailed to oneself.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const A = require('../public/arrive.js');

const ROOT = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

const UA = {
  safari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  chromeAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  chromeDesktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0',
  instagramIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 337.0.0.27.95 (iPhone15,2; iOS 17_5; en_GB)',
  instagramAndroid: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 Instagram 337.0.0.0',
  facebook: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/470.0.0.31.109;FBBV/1]',
  whatsapp: 'Mozilla/5.0 (Linux; Android 14; SM-S911B Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36 WhatsApp/2.24.12.78',
  tiktok: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_34.5.0 JsSdk/2.0 BytedanceWebview/d8a21c6',
  linkedin: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.29.1',
  snapchat: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/12.90.0.42',
  unknownWebview: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36',
};

test('ordinary browsers are never flagged', () => {
  for (const key of ['safari', 'chromeAndroid', 'chromeDesktop', 'firefox']) {
    assert.equal(A.inAppBrowser(UA[key]), '', key);
    assert.equal(A.openInBrowserAdvice(A.inAppBrowser(UA[key]), UA[key]), '');
  }
  for (const bad of [undefined, null, '', 7, {}]) assert.equal(A.inAppBrowser(bad), '');
});

test('chat and social app browsers are named', () => {
  assert.equal(A.inAppBrowser(UA.instagramIos), 'Instagram');
  assert.equal(A.inAppBrowser(UA.instagramAndroid), 'Instagram');
  assert.equal(A.inAppBrowser(UA.facebook), 'Facebook');
  assert.equal(A.inAppBrowser(UA.whatsapp), 'WhatsApp');
  assert.equal(A.inAppBrowser(UA.tiktok), 'TikTok');
  assert.equal(A.inAppBrowser(UA.linkedin), 'LinkedIn');
  assert.equal(A.inAppBrowser(UA.snapchat), 'Snapchat');
  assert.equal(A.inAppBrowser(UA.unknownWebview), 'an app');
});

test('the advice names the right real browser for the phone', () => {
  const ios = A.openInBrowserAdvice('Instagram', UA.instagramIos);
  assert.match(ios, /^You opened this inside Instagram, where the microphone often does not work\./);
  assert.match(ios, /Open it in Safari instead/);
  assert.doesNotMatch(ios, /Chrome/);
  const android = A.openInBrowserAdvice('WhatsApp', UA.whatsapp);
  assert.match(android, /inside WhatsApp/);
  assert.match(android, /Open it in Chrome instead/);
  assert.match(A.openInBrowserAdvice('an app', UA.unknownWebview), /You opened this inside an app,/);
});

test('the notice is advice only: it never blocks Start, and reads nothing but the browser name', () => {
  const build = js.slice(js.indexOf('function buildInAppNotice'), js.indexOf('function buildInAppNotice') + 500);
  assert.match(build, /navigator\.userAgent/);
  assert.doesNotMatch(build, /disabled|fetch\(|localStorage/);
  assert.match(html, /<div id="inapp-notice" class="message info" role="status" hidden>/);
  assert.match(html, /id="btn-copy-link"/);
});

test('a pass code is read from the part of the link after the # sign', () => {
  assert.equal(A.passFromHash('#pass=NX1-abc.DEF_123'), 'NX1-abc.DEF_123');
  assert.equal(A.passFromHash('pass=NX1-abc'), 'NX1-abc');
  assert.equal(A.passFromHash('#x=1&pass=NX1-abc&y=2'), 'NX1-abc');
  assert.equal(A.passFromHash('#pass=NX1%2Dabc'), 'NX1-abc');
  for (const bad of ['', '#', '#pass=', '#pass', '#password=NX1', '#pass=<script>', '#pass=a b', '#pass=%E0%A4%A', `#pass=${'x'.repeat(401)}`, undefined, null, 5]) {
    assert.equal(A.passFromHash(bad), '', String(bad).slice(0, 30));
  }
});

test('a pass link round-trips and is only built for a real site address and a real code', () => {
  const link = A.passLink('https://practice.example.org', 'NX1-abc.DEF_123');
  assert.equal(link, 'https://practice.example.org/#pass=NX1-abc.DEF_123');
  assert.equal(A.passFromHash(new URL(link).hash), 'NX1-abc.DEF_123');
  assert.equal(A.passLink('http://localhost:3000', 'NX1-a'), 'http://localhost:3000/#pass=NX1-a');
  assert.equal(A.passLink('https://x.org/path', 'NX1-a'), '');
  assert.equal(A.passLink('javascript:alert(1)', 'NX1-a'), '');
  assert.equal(A.passLink('https://x.org', 'bad code'), '');
  assert.equal(A.passLink('https://x.org', ''), '');
});

test('the email link opens the person\'s own mail app, with no address filled in', () => {
  const link = A.passLink('https://practice.example.org', 'NX1-abc');
  const mailto = A.passMailto(link);
  assert.ok(mailto.startsWith('mailto:?subject='));
  assert.ok(decodeURIComponent(mailto).includes(link));
  assert.match(decodeURIComponent(mailto), /Anyone with this link can use the pass/);
  assert.equal(A.passMailto(''), '');
});

test('the pass in a link never reaches the server, and is taken out of the address bar', () => {
  // The browser does not send the part after # to any server; the page must not send it either.
  const take = js.slice(js.indexOf('function takePassFromLink'), js.indexOf('function buildInAppNotice'));
  assert.match(take, /window\.location\.hash/);
  assert.match(take, /history\.replaceState\(null, '', window\.location\.pathname \+ window\.location\.search\)/);
  assert.doesNotMatch(take, /fetch\(|console\./);
  // It is checked the same way a typed code is, through the one existing pass check.
  assert.match(js, /var linked = takePassFromLink\(\);\s*if \(linked\) \{\s*checkPass\(linked, 'manual'\);/);
  assert.equal(js.match(/fetch\('\/api\/pass\/check'/g).length, 1);
});

test('the page offers to keep the pass, with the warning, and loads the module first', () => {
  assert.match(html, /id="pass-keep" class="pass-keep" hidden/);
  assert.match(html, /an iPhone clears it after about a week away/);
  assert.match(html, /anyone with the link can use your pass/);
  assert.match(html, /id="btn-copy-pass-link"/);
  assert.match(html, /<a id="pass-mailto" class="btn" href="#">Email it to myself<\/a>/);
  assert.ok(html.indexOf('<script src="arrive.js"></script>') < html.indexOf('<script src="app.js"></script>'));
});
