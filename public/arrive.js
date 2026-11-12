(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.NexusArrive = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // How a student arrives (v7.2). Pure and dependency free.
  //
  // 1. Most first visits come from a link tapped inside a chat or social app. Those apps open
  //    the page in their own built-in browser, where the microphone is often blocked. We can
  //    tell which app it is from the browser's name string and say how to open the page in a
  //    real browser. This only reads the name string; nothing is sent anywhere.
  // 2. A pass code can arrive in the link itself, after the # sign (for example
  //    https://site/#pass=NX1-...). The part after # is never sent to the server by the browser,
  //    so a pass link is not written to any server log.

  var APPS = [
    ['Instagram', /Instagram/i],
    ['Facebook', /\bFBAN\b|\bFBAV\b|FB_IAB|FBIOS/i],
    ['Messenger', /MessengerForiOS|Messenger\//i],
    ['WhatsApp', /WhatsApp/i],
    ['TikTok', /musical_ly|Bytedance|BytedanceWebview|TikTok/i],
    ['Snapchat', /Snapchat/i],
    ['LinkedIn', /LinkedInApp/i],
    ['Line', /\bLine\//i],
    ['WeChat', /MicroMessenger/i],
    ['Telegram', /Telegram/i]
  ];

  // The name of the app whose built-in browser this is, or '' for an ordinary browser.
  // An Android "wv" marker with no known app name is reported as 'an app'.
  function inAppBrowser(userAgent) {
    var ua = typeof userAgent === 'string' ? userAgent : '';
    if (!ua) return '';
    for (var i = 0; i < APPS.length; i++) {
      if (APPS[i][1].test(ua)) return APPS[i][0];
    }
    if (/Android/i.test(ua) && /; wv\)/i.test(ua)) return 'an app';
    return '';
  }

  // What to tell the student. isApple chooses Safari or Chrome in the wording.
  function openInBrowserAdvice(appName, userAgent) {
    if (!appName) return '';
    var apple = /iPhone|iPad|iPod/i.test(typeof userAgent === 'string' ? userAgent : '');
    var real = apple ? 'Safari' : 'Chrome';
    var where = appName === 'an app' ? 'inside an app' : 'inside ' + appName;
    return 'You opened this ' + where + ', where the microphone often does not work. ' +
      'Open it in ' + real + ' instead: tap the menu (⋯ or ⋮) and choose "Open in ' + real + '" or "Open in browser". ' +
      'Or copy the link and paste it into ' + real + '.';
  }

  var PASS_CODE_RE = /^[A-Za-z0-9._-]{1,400}$/;

  // Reads a pass code from the part of a link after the # sign. Returns '' if there is none or
  // it is not shaped like a code. Accepts "#pass=CODE" with other "&key=value" parts around it.
  function passFromHash(hash) {
    var h = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
    if (!h) return '';
    var parts = h.split('&');
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if (eq === -1 || parts[i].slice(0, eq) !== 'pass') continue;
      var code = parts[i].slice(eq + 1);
      try { code = decodeURIComponent(code); } catch (e) { return ''; }
      return PASS_CODE_RE.test(code) ? code : '';
    }
    return '';
  }

  // The link a pass holder can bookmark or send to themselves. origin is like "https://site".
  function passLink(origin, code) {
    if (typeof origin !== 'string' || !/^https?:\/\/[^/\s]+$/i.test(origin)) return '';
    if (typeof code !== 'string' || !PASS_CODE_RE.test(code)) return '';
    return origin + '/#pass=' + encodeURIComponent(code);
  }

  // A mailto: link that opens the person's own mail app with the pass link in the body.
  // No address is filled in: they send it to themselves. Nothing passes through our server.
  function passMailto(link) {
    if (!link) return '';
    var subject = 'My interview practice pass';
    var body = 'Open this link to use my interview practice pass on any device:\n\n' + link +
      '\n\nKeep it private. Anyone with this link can use the pass.';
    return 'mailto:?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
  }

  return {
    inAppBrowser: inAppBrowser,
    openInBrowserAdvice: openInBrowserAdvice,
    passFromHash: passFromHash,
    passLink: passLink,
    passMailto: passMailto
  };
});
