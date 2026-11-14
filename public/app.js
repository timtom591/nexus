(function () {
  'use strict';

  // ---------- helpers ----------
  var $ = function (id) { return document.getElementById(id); };

  var VIEWS = ['loading', 'setup', 'prep', 'recording', 'scoring', 'error', 'report'];
  // Chrome, Edge and Firefox record webm (Opus); iOS Safari records mp4 (AAC). The first supported type wins.
  var MIME_CANDIDATES = [
    'audio/webm;codecs=opus', 'audio/webm',
    'audio/mp4;codecs=mp4a.40.2', 'audio/mp4',
    'audio/ogg;codecs=opus'
  ];
  // Must exceed SERVER_BUDGET_MS in server/index.js (300000) plus upload time, so the browser
  // never gives up on a run the server finishes and counts. test/score.test.js checks this.
  var SCORE_TIMEOUT_MS = 330000;
  var MAX_BASE64_CHARS = 11 * 1024 * 1024;

  var config = null;
  var selection = null; // { question, questionId, ownQuestion, companyId, companyValues, jobDescription }
  var OWN = '__own'; // dropdown value for "type my own question" and "type the values myself"

  // Everything that must be cleaned up lives here.
  var run = {
    id: 0,              // bumped on every cancel/new session so stale async work can bail out
    stream: null,
    recorder: null,
    chunks: [],
    discard: false,
    prepTimer: null,
    recTimer: null,
    abort: null,
    abortTimer: null,
    mimeType: '',
    micPending: false,  // true while the microphone permission request is open
    startedAt: 0,       // Date.now() when the recorder actually started
    hiddenStop: false,  // true when we stopped the recorder because the page was hidden
    wakeLock: null,     // screen wake lock while recording (where supported)
    pendingPayload: null // kept in memory only, so a failed request can be retried without re-recording
  };
  var sampleBusy = false;

  // Retry coach: the previous attempt's scores, kept in this variable only. Never written to
  // localStorage, sessionStorage, cookies, IndexedDB or the server. It holds numbers only (no
  // transcript text, no quotes), and is cleared when the person goes back to the start, picks
  // another question, or reloads the page.
  var lastAttempt = null; // { questionId, report } | null

  // Anonymous repeat-use count: how many real answers this page visit has scored. Sent to the
  // server as one number ("attempt") so it can count visits that came back for a second go. Held
  // in this variable only, so it resets on reload. No identifier is sent with it.
  var scoredThisVisit = 0;

  // Free answers left today, from the X-Free-Remaining header of the last successful free score.
  // Held in this variable only (never localStorage, sessionStorage or cookies; see ADR 0002/0005),
  // so it is forgotten on reload. null means unknown, or the answer was scored with a pass.
  var freeRemaining = null;
  var FREE_USED_TEXT = 'Today\'s free answer is used. It resets at midnight UTC.';

  // Reads the X-Free-Remaining header value: a whole number of 0 or more, else null.
  function parseFreeRemaining(v) {
    if (typeof v !== 'string' || !/^\s*\d{1,9}\s*$/.test(v)) return null;
    return parseInt(v, 10);
  }

  // Season pass state. passCode is held in memory; localStorage is only a convenience.
  var PASS_KEY = 'interview-practice-pass-code';
  var PASS_CODE_RE = /^[A-Za-z0-9._-]{1,400}$/;
  var passCode = null;
  var passRemaining = null; // answers left today on the active pass, when the server has said
  // Mock interview in progress: { index, questions: [selection...], results: [{ question, body }] } | null
  var mock = null;
  var passSeq = 0; // bumped on every check/remove so stale responses are ignored

  function el(tag, opts, children) {
    var node = document.createElement(tag);
    if (opts) {
      if (opts.className) node.className = opts.className;
      if (opts.text != null) node.textContent = String(opts.text);
      if (opts.attrs) {
        Object.keys(opts.attrs).forEach(function (k) { node.setAttribute(k, opts.attrs[k]); });
      }
    }
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }

  function announce(msg) {
    var live = $('live');
    live.textContent = '';
    // Small delay so repeated identical messages are still announced.
    setTimeout(function () { live.textContent = msg; }, 50);
  }

  function fmt(sec) {
    sec = Math.max(0, Math.ceil(sec));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function show(name, focusHeading) {
    VIEWS.forEach(function (v) { $('view-' + v).hidden = (v !== name); });
    if (focusHeading !== false) {
      var h = document.querySelector('#view-' + name + ' h1');
      if (h) h.focus({ preventScroll: false });
    }
    window.scrollTo(0, 0);
  }

  // ---------- cleanup ----------
  function clearTimers() {
    if (run.prepTimer) { clearInterval(run.prepTimer); run.prepTimer = null; }
    if (run.recTimer) { clearInterval(run.recTimer); run.recTimer = null; }
    if (run.abortTimer) { clearTimeout(run.abortTimer); run.abortTimer = null; }
  }

  function stopStream() {
    if (run.stream) {
      run.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* ignore */ } });
      run.stream = null;
    }
  }

  // Stops everything in flight. Safe to call at any time.
  // Listen back (v5.2): the last recording, held in this tab only so it can be replayed on the
  // report. Never stored, never sent again. Dropped when another answer starts, on going back
  // to the start, and when the page closes.
  var playback = { blob: null, url: '' };
  function keepPlayback(blob) {
    dropPlayback();
    playback.blob = blob;
  }
  function dropPlayback() {
    if (playback.url) { try { URL.revokeObjectURL(playback.url); } catch (e) { /* ignore */ } }
    playback.url = '';
    playback.blob = null;
  }

  function teardown() {
    run.id += 1;
    clearTimers();
    if (run.abort) { try { run.abort.abort(); } catch (e) { /* ignore */ } run.abort = null; }
    var rec = run.recorder;
    run.recorder = null;
    if (rec) {
      run.discard = true;
      rec.ondataavailable = null;
      rec.onerror = null;
      rec.onstop = null;
      if (rec.state !== 'inactive') { try { rec.stop(); } catch (e) { /* ignore */ } }
    }
    run.chunks = [];
    dropPlayback();
    run.micPending = false;
    run.startedAt = 0;
    run.hiddenStop = false;
    releaseWakeLock();
    stopStream();
  }

  // Keeps the screen awake while recording so the phone does not lock mid-answer.
  // Best effort only: unsupported or refused requests are ignored.
  function requestWakeLock() {
    try {
      if (navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
        navigator.wakeLock.request('screen').then(function (lock) {
          if (run.recorder) run.wakeLock = lock;
          else { try { lock.release(); } catch (e) { /* ignore */ } }
        }, function () { /* not allowed right now */ });
      }
    } catch (e) { /* ignore */ }
  }

  function releaseWakeLock() {
    var lock = run.wakeLock;
    run.wakeLock = null;
    if (lock) { try { lock.release(); } catch (e) { /* ignore */ } }
  }

  // ---------- messages ----------
  function showError(text, retryLabel, retryFn, title) {
    teardown();
    $('h-error').textContent = title || 'Something went wrong';
    $('error-text').textContent = text;
    var btn = $('btn-error-retry');
    if (retryFn) {
      btn.hidden = false;
      btn.textContent = retryLabel || 'Try again';
      btn.onclick = retryFn;
    } else {
      btn.hidden = true;
      btn.onclick = null;
    }
    show('error');
    announce('Error. ' + text);
  }

  // ---------- config ----------
  function loadConfig() {
    show('loading', false);
    $('loading-text').hidden = false;
    $('loading-error').hidden = true;
    $('btn-reload').hidden = true;
    fetch('/api/config', { headers: { 'Accept': 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('config ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (!data || !Array.isArray(data.questions) || !data.questions.length) throw new Error('empty config');
        config = data;
        buildSetup();
        show('setup', false);
      })
      .catch(function () {
        $('loading-text').hidden = true;
        $('loading-error').textContent = 'We could not load the questions. Check your connection and try again.';
        $('loading-error').hidden = false;
        $('btn-reload').hidden = false;
      });
  }

  function isMock(mode) {
    return !!mode && (mode.transcribe === 'mock' || mode.llm === 'mock');
  }

  // ---------- season pass ----------
  function passesOn() {
    return !!(config && config.passes && config.passes.enabled === true);
  }

  function payUrl() {
    var u = config && config.passes && config.passes.paymentUrl;
    return (typeof u === 'string' && /^https:\/\//i.test(u)) ? u : '';
  }

  function readStoredCode() {
    try {
      var v = window.localStorage.getItem(PASS_KEY);
      return (typeof v === 'string' && PASS_CODE_RE.test(v)) ? v : null;
    } catch (e) { return null; }
  }

  function storeCode(code) {
    try {
      if (code) window.localStorage.setItem(PASS_KEY, code);
      else window.localStorage.removeItem(PASS_KEY);
    } catch (e) { /* storage unavailable: the page still works for this visit */ }
  }

  function setPassStatus(text, kind) {
    var s = $('pass-status');
    if (!text) { s.textContent = ''; s.hidden = true; return; }
    s.className = 'message ' + (kind || 'info');
    s.textContent = text;
    s.hidden = false;
  }

  // Mark the pass code field as rejected (true) or clear that state (false).
  function setPassInvalid(bad) {
    var input = $('pass-code');
    if (bad) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', 'pass-status');
    } else {
      input.removeAttribute('aria-invalid');
    }
  }

  function formatPassDate(iso) {
    var s = String(iso || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    try {
      return new Date(s + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    } catch (e) { return s; }
  }

  function passReasonText(reason, saved) {
    var lead = saved ? 'Your saved pass code ' : 'That pass code ';
    if (reason === 'expired') return lead + 'has expired.' + (saved ? ' We removed it.' : '');
    if (reason === 'disabled') return 'Season passes are not available right now.';
    if (reason === 'revoked') return 'This pass has been cancelled. If you think this is a mistake, contact us.' + (saved ? ' We removed it.' : '');
    return saved
      ? 'Your saved pass code was not recognised, so we removed it.'
      : 'That pass code was not recognised. Check it for typing mistakes and try again.';
  }

  function updatePassButtons() {
    $('btn-pass-remove').hidden = !passCode;
    // v7.2: a pass link the holder can bookmark or email to themselves, so the pass survives the
    // browser forgetting it. Built in the page; the code never goes anywhere new.
    var link = currentPassLink();
    $('pass-keep').hidden = !link;
    $('pass-keep-status').textContent = '';
    $('pass-mailto').href = link ? window.NexusArrive.passMailto(link) : '#';
  }

  function currentPassLink() {
    if (!passCode || !window.NexusArrive) return '';
    return window.NexusArrive.passLink(window.location.origin, passCode);
  }

  // A pass code that arrived in the link (after the # sign). It is read once and then taken out
  // of the address bar, so it is not left in a screenshot or a shared screen.
  function takePassFromLink() {
    if (!window.NexusArrive) return '';
    var code = window.NexusArrive.passFromHash(window.location.hash);
    if (code && window.history && typeof window.history.replaceState === 'function') {
      try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch (e) { /* ignore */ }
    }
    return code;
  }

  // v7.2: say so when the page is inside a chat or social app's built-in browser, where the
  // microphone is often blocked. Advice only: Start still works if the app allows recording.
  function buildInAppNotice() {
    if (!window.NexusArrive) return;
    var ua = navigator.userAgent || '';
    var app = window.NexusArrive.inAppBrowser(ua);
    $('inapp-text').textContent = window.NexusArrive.openInBrowserAdvice(app, ua);
    $('inapp-notice').hidden = !app;
  }

  function setActivePass(code, body) {
    passCode = code;
    storeCode(code);
    $('pass-code').value = '';
    var text = 'Pass active until ' + formatPassDate(body.expires);
    var n = Number(body.remainingToday);
    passRemaining = null;
    if (body.remainingToday != null && Number.isFinite(n)) {
      text += ', ' + n + (n === 1 ? ' answer' : ' answers') + ' left today';
      passRemaining = n;
    }
    setPassStatus(text + '.', 'success');
    setPassInvalid(false);
    updatePassButtons();
  }

  // Forget the code everywhere. message (optional) is shown in the pass panel.
  function dropPass(message, kind) {
    passSeq += 1;
    passCode = null;
    passRemaining = null;
    storeCode(null);
    $('btn-pass-use').disabled = false;
    setPassStatus(message || '', kind || 'info');
    setPassInvalid(false);
    updatePassButtons();
  }

  // source: 'manual' (Use code), 'load' (saved code on page load) or 'refresh' (after a scored answer).
  function checkPass(code, source) {
    var mySeq = ++passSeq;
    if (source !== 'refresh') {
      setPassStatus('Checking your code…', 'info');
    }
    if (source === 'manual') $('btn-pass-use').disabled = true;

    return fetch('/api/pass/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ code: code })
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        return { status: res.status, body: body };
      });
    }).then(function (r) {
      if (mySeq !== passSeq) return;
      $('btn-pass-use').disabled = false;
      var b = r.body;
      if (b && b.valid === true) {
        setActivePass(code, b);
        if (source === 'manual') announce($('pass-status').textContent);
        return;
      }
      if (b && b.valid === false) {
        var msg = passReasonText(b.reason, source !== 'manual');
        if (source === 'manual') {
          // Keep what was typed so a typo can be fixed, and keep any earlier active code.
          setPassStatus(msg, 'error');
          setPassInvalid(true);
          if (passCode) updatePassButtons();
        } else {
          dropPass(msg, 'error');
        }
        if (source === 'manual') announce(msg);
        return;
      }
      throw new Error('pass check ' + r.status);
    }).catch(function () {
      if (mySeq !== passSeq) return;
      $('btn-pass-use').disabled = false;
      if (source === 'manual') {
        setPassStatus('We could not check that code. Check your connection and try again.', 'error');
      } else if (source === 'load') {
        setPassStatus('We could not check your saved pass code just now. It will still be tried when you score an answer.', 'info');
      }
    });
  }

  function onPassSubmit(ev) {
    ev.preventDefault();
    var code = $('pass-code').value.trim();
    if (!code) {
      setPassStatus('Type or paste your pass code first.', 'error');
      setPassInvalid(true);
      return;
    }
    if (!PASS_CODE_RE.test(code)) {
      setPassStatus(passReasonText('malformed', false), 'error');
      setPassInvalid(true);
      return;
    }
    checkPass(code, 'manual');
  }

  function onPassRemove() {
    $('pass-code').value = '';
    dropPass('Pass code removed. You are using the free daily limit.', 'info');
    announce('Pass code removed.');
  }

  // v7.1: say plainly what is free and what a pass costs, before anyone clicks a payment link.
  // The numbers come from the server's own limits, so the page cannot disagree with them.
  function answersText(n) {
    return n + (n === 1 ? ' answer' : ' answers') + ' a day';
  }

  function buildPlainFacts() {
    var a = config && config.allowance;
    var free = a && Number.isFinite(Number(a.freePerDay)) ? Number(a.freePerDay) : null;
    var pass = a && Number.isFinite(Number(a.passPerDay)) ? Number(a.passPerDay) : null;
    var freeLine = $('free-line');
    if (free != null && free > 0) {
      freeLine.textContent = 'Free: ' + answersText(free) + '. No sign-up and no card.' +
        (isMock(config.mode) ? ' (Demo mode: the live site may allow fewer.)' : '');
      freeLine.hidden = false;
    } else {
      freeLine.hidden = true;
    }
    if ($('question-count') && Array.isArray(config.questions)) $('question-count').textContent = String(config.questions.length);
    if (!passesOn() || pass == null) return;
    var price = typeof config.passes.priceLabel === 'string' ? config.passes.priceLabel.trim() : '';
    $('pass-facts').textContent =
      (free != null ? 'Free practice is ' + answersText(free) + '. ' : '') +
      'A season pass is ' + (price ? price + ', paid once, for' : 'one payment for') + ' up to ' + answersText(pass) +
      ' through the application season. It also unlocks the 3-question mock interview.';
  }

  function buildPassPanel() {
    buildPlainFacts();
    var on = passesOn();
    $('pass-panel').hidden = !on;
    if (!on) {
      // Passes are off: never send a stored code.
      passSeq += 1;
      passCode = null;
      return;
    }

    var url = payUrl();
    $('pass-buy').hidden = !url;
    if (url) {
      var label = typeof config.passes.priceLabel === 'string' ? config.passes.priceLabel.trim() : '';
      var link = $('pass-buy-link');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Get a season pass' + (label ? ' (' + label + ')' : '');
    }

    // A code in the link wins over a stored one: the person just opened their pass link.
    var linked = takePassFromLink();
    if (linked) {
      checkPass(linked, 'manual');
    } else if (!passCode) {
      var stored = readStoredCode();
      if (stored) {
        passCode = stored;
        checkPass(stored, 'load');
      }
    }
    updatePassButtons();
  }

  function buildFooter() {
    var email = config && typeof config.contactEmail === 'string' ? config.contactEmail.trim() : '';
    var p = $('footer-contact');
    if (!email) { p.hidden = true; return; }
    var a = $('footer-contact-link');
    a.textContent = email;
    if (/^[^\s@<>"'()]+@[^\s@<>"'()]+$/.test(email)) {
      a.href = 'mailto:' + email;
    } else {
      a.removeAttribute('href');
    }
    p.hidden = false;
  }

  function buildSetup() {
    $('mode-banner').hidden = !isMock(config.mode);
    buildPassPanel();
    buildInAppNotice();
    buildFooter();

    // Type of role: only shown when the bank has questions outside the general track.
    var tSel = $('track');
    var trackLabels = { general: 'Any role (general questions)', finance: 'Banking and finance', consulting: 'Consulting', law: 'Law', audit: 'Audit and accounting', technology: 'Technology' };
    var tracks = [];
    config.questions.forEach(function (q) {
      var t = q.track || 'general';
      if (t !== 'general' && tracks.indexOf(t) === -1) tracks.push(t);
    });
    tSel.textContent = '';
    ['general'].concat(tracks).forEach(function (t) {
      var o = document.createElement('option');
      o.value = t;
      o.textContent = trackLabels[t] || t;
      tSel.appendChild(o);
    });
    $('track-field').hidden = tracks.length === 0;
    fillQuestions();

    var cSel = $('company');
    while (cSel.options.length > 1) cSel.remove(1);
    (config.companies || []).forEach(function (c) {
      var o = document.createElement('option');
      o.value = String(c.id);
      o.textContent = c.name;
      cSel.appendChild(o);
    });
    var ownV = document.createElement('option');
    ownV.value = OWN;
    ownV.textContent = 'Type the values myself';
    cSel.appendChild(ownV);
    syncOwnFields();
  }

  // Fills the question list for the chosen type of role: that track's questions first, then the
  // general ones, grouped by kind. Keeps the current pick if it is still in the list.
  function fillQuestions() {
    var qSel = $('question');
    var keep = qSel.value;
    var track = $('track').value || 'general';
    var list = config.questions.filter(function (q) { return (q.track || 'general') === track; });
    if (track !== 'general') {
      list = list.concat(config.questions.filter(function (q) { return (q.track || 'general') === 'general'; }));
    }
    qSel.textContent = '';
    var groups = {};
    var order = [];
    list.forEach(function (q) {
      var kind = q.kind || 'other';
      if (!groups[kind]) { groups[kind] = []; order.push(kind); }
      groups[kind].push(q);
    });
    var kindLabels = { behavioural: 'Behavioural', motivation: 'Motivation', situational: 'Situational', technical: 'Technical and case study', other: 'Other' };
    order.forEach(function (kind) {
      var og = document.createElement('optgroup');
      og.label = kindLabels[kind] || kind;
      groups[kind].forEach(function (q) {
        var o = document.createElement('option');
        o.value = String(q.id);
        o.textContent = q.text;
        og.appendChild(o);
      });
      qSel.appendChild(og);
    });
    var ownQ = document.createElement('option');
    ownQ.value = OWN;
    ownQ.textContent = 'Type my own question';
    qSel.appendChild(ownQ);
    if (keep) {
      for (var i = 0; i < qSel.options.length; i++) {
        if (qSel.options[i].value === keep) { qSel.value = keep; break; }
      }
    }
    syncOwnFields();
  }

  // Shows the text boxes only when "type my own" is picked in the matching dropdown.
  function syncOwnFields() {
    var own = $('question').value === OWN;
    $('own-question-field').hidden = !own;
    $('own-values-field').hidden = $('company').value !== OWN;
    // Technical answers (v7.0): the case study name and notes boxes show for a technical question.
    $('own-technical-field').hidden = !own;
    $('technical-fields').hidden = !isTechnicalPick();
  }

  // True when the chosen question is a technical or case-study one: a bank question of that kind,
  // or a typed question the person has ticked as technical.
  function isTechnicalPick() {
    if ($('question').value === OWN) return $('own-technical').checked;
    var q = questionById($('question').value);
    return !!(q && q.kind === 'technical');
  }

  // "Integrity, Client focus" -> ['Integrity', 'Client focus']. Returns { values } or { error }.
  // The server applies the same rules again; this only gives a quicker, clearer message.
  function parseOwnValues(text) {
    var seen = {};
    var out = [];
    var parts = String(text || '').split(/[,;\n]+/);
    for (var i = 0; i < parts.length; i++) {
      var v = parts[i].trim().replace(/\s+/g, ' ');
      if (!v) continue;
      if (v.length > 40) return { error: 'Each value can be at most 40 characters. Type short values such as "Client focus".' };
      if (!/^[A-Za-zÀ-ɏ][A-Za-zÀ-ɏ '’-]*$/.test(v)) {
        return { error: 'Values can only contain letters, spaces and hyphens. Separate them with commas.' };
      }
      if (seen[v.toLowerCase()]) continue;
      seen[v.toLowerCase()] = true;
      out.push(v);
    }
    if (!out.length) return { error: 'Type at least one value, or choose None.' };
    if (out.length > 6) return { error: 'Type at most 6 values.' };
    return { values: out };
  }

  function questionById(id) {
    for (var i = 0; i < config.questions.length; i++) {
      if (String(config.questions[i].id) === String(id)) return config.questions[i];
    }
    return null;
  }

  // ---------- flow ----------
  function supportCheck() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof window.MediaRecorder === 'undefined') {
      return 'This browser cannot record audio. Try a recent version of Chrome, Edge, Firefox or Safari, and make sure the page is opened over https or on localhost.';
    }
    return null;
  }

  function pickMimeType() {
    if (typeof MediaRecorder.isTypeSupported !== 'function') return '';
    for (var i = 0; i < MIME_CANDIDATES.length; i++) {
      if (MediaRecorder.isTypeSupported(MIME_CANDIDATES[i])) return MIME_CANDIDATES[i];
    }
    return '';
  }

  function setupFail(msg) {
    $('setup-error').textContent = msg;
    $('setup-error').hidden = false;
  }

  // Reads and checks the setup form. Returns a selection, or null after showing what is wrong.
  function readSetup() {
    if (!$('consent').checked) { setupFail('Please tick the consent box before you start.'); return null; }
    var q;
    var ownQuestion = $('question').value === OWN;
    if (ownQuestion) {
      var typed = $('own-question').value.trim().replace(/\s+/g, ' ');
      if (typed.length < 10) { setupFail('Type your question in full (at least 10 characters).'); return null; }
      if (typed.length > 300) { setupFail('Your question can be at most 300 characters.'); return null; }
      q = { id: OWN + ':' + typed, text: typed };
    } else {
      q = questionById($('question').value);
    }
    if (!q) { setupFail('Please choose a question.'); return null; }
    var companyId = $('company').value;
    var companyValues = null;
    if (companyId === OWN) {
      var parsed = parseOwnValues($('own-values').value);
      if (parsed.error) { setupFail(parsed.error); return null; }
      companyValues = parsed.values;
      companyId = '';
    }
    var technical = isTechnicalPick();
    var caseStudy = '';
    var notes = '';
    if (technical) {
      caseStudy = $('case-study').value.trim().replace(/\s+/g, ' ');
      if (caseStudy.length > 80) { setupFail('The case study name can be at most 80 characters.'); return null; }
      if (caseStudy && !/^[A-Za-z0-9À-ɏ][A-Za-z0-9À-ɏ .,&'()\/:’-]*$/.test(caseStudy)) {
        setupFail('The case study name can only contain letters, numbers and simple punctuation.'); return null;
      }
      notes = $('case-notes').value.trim();
      if (notes.length > 4000) { setupFail('Your notes can be at most 4000 characters. Paste the key facts only.'); return null; }
    }
    $('setup-error').hidden = true;
    return {
      question: q.text,
      questionId: String(q.id),
      ownQuestion: ownQuestion,
      companyId: companyId,
      companyValues: companyValues,
      jobDescription: $('jd').value.trim(),
      technical: technical,
      caseStudy: caseStudy,
      notes: notes
    };
  }

  function onSetupSubmit(ev) {
    ev.preventDefault();
    var sel = readSetup();
    if (!sel) return;
    mock = null;
    if (lastAttempt && lastAttempt.questionId !== sel.questionId) lastAttempt = null;
    selection = sel;
    beginSession();
  }

  // ---------- mock interview (v6.0) ----------
  // Three questions back to back, one take each, no report in between. Each answer is sent for
  // marking as soon as it is recorded, through the same path as a single answer, strictly one at
  // a time. The reports wait in this page until the end. Nothing is stored.

  // The questions on offer for the chosen type of role (the same list the dropdown shows).
  function questionsOnOffer() {
    var track = $('track').value || 'general';
    var list = config.questions.filter(function (q) { return (q.track || 'general') === track; });
    if (track !== 'general') {
      list = list.concat(config.questions.filter(function (q) { return (q.track || 'general') === 'general'; }));
    }
    return list;
  }

  // A set uses three answers, so it needs a pass with at least three left today. Demo mode
  // (no API keys) allows it too, so it can be tried before paying.
  function mockBlockedReason() {
    if (!window.NexusMockSet) return 'The mock interview could not load. Reload the page and try again.';
    var need = window.NexusMockSet.SET_SIZE;
    if (passesOn() && passCode) {
      if (passRemaining != null && passRemaining < need) {
        return 'A mock interview uses ' + need + ' answers, and your pass has fewer than ' + need + ' left today. The count resets at midnight UTC.';
      }
      return '';
    }
    if (isMock(config.mode)) {
      if (freeRemaining != null && freeRemaining < need) return 'A mock interview uses ' + need + ' answers, and there are fewer than ' + need + ' left today.';
      return '';
    }
    return 'A mock interview uses ' + need + ' answers in one sitting, so it needs a season pass.' +
      (payUrl() ? ' There is a "Get a season pass" button on this page.' : '');
  }

  function onMockStart() {
    var blocked = mockBlockedReason();
    $('mock-blocked').textContent = blocked;
    $('mock-blocked').hidden = !blocked;
    if (blocked) return;
    var sel = readSetup();
    if (!sel) return;
    if (sel.technical) { setupFail('A mock interview uses interview questions. Choose a question that is not technical to start one.'); return; }
    var M = window.NexusMockSet;
    // Technical questions are marked on their own scheme, so they stay out of a mock interview.
    var offer = questionsOnOffer().filter(function (q) { return q.kind !== 'technical'; });
    var picked = sel.ownQuestion
      ? [{ id: sel.questionId, text: sel.question, own: true }].concat(M.pickQuestions(offer, null).slice(0, M.SET_SIZE - 1))
      : M.pickQuestions(offer, sel.questionId);
    if (picked.length < M.SET_SIZE) { setupFail('There are not enough questions for a mock interview. Choose another type of role.'); return; }
    mock = {
      index: 0,
      results: [],
      questions: picked.map(function (q) {
        return {
          question: q.text,
          questionId: String(q.id),
          ownQuestion: !!q.own,
          companyId: sel.companyId,
          companyValues: sel.companyValues,
          jobDescription: sel.jobDescription
        };
      })
    };
    lastAttempt = null;
    selection = mock.questions[0];
    beginSession();
  }

  function setMockStep() {
    var text = mock ? 'Mock interview: question ' + (mock.index + 1) + ' of ' + mock.questions.length : '';
    ['mock-step-prep', 'mock-step-rec'].forEach(function (id) {
      $(id).textContent = text;
      $(id).hidden = !text;
    });
    $('btn-stop').textContent = mock ? (mock.index + 1 < mock.questions.length ? 'Stop and go to the next question' : 'Stop and finish') : 'Stop and score';
  }

  // One answer of the set has been marked: keep its report and move on.
  function mockScored(body) {
    mock.results.push({ question: selection.question, body: body });
    mock.index += 1;
    if (mock.index >= mock.questions.length) { mockFinish(''); return; }
    if (freeRemaining === 0 && !(passesOn() && passCode)) { mockFinish(FREE_USED_TEXT); return; }
    lastAttempt = null;
    selection = mock.questions[mock.index];
    announce('Answer saved. Next question.');
    beginSession();
  }

  // Leaving part-way (Cancel, Back to start): show what was scored instead of throwing it away.
  function leaveSession() {
    if (mock && mock.results.length) mockFinish('You stopped the mock interview early, so only the answers below were marked.');
    else { mock = null; goSetup(); }
  }

  // Ends the set and shows a summary plus every report. note says why it ended early, if it did.
  function mockFinish(note) {
    var set = mock;
    mock = null;
    if (!set || !set.results.length) {
      if (note) showError(note, null, null); else goSetup();
      return;
    }
    teardown();
    run.pendingPayload = null;
    var M = window.NexusMockSet;
    var body = $('report-body');
    body.textContent = '';
    setReportMode(false);
    $('btn-again').hidden = true;
    $('btn-new').hidden = true;
    $('btn-free-back').hidden = false;
    $('h-report').textContent = 'Your mock interview';

    var all = set.questions.map(function (q, i) {
      var r = set.results[i];
      return { question: q.question, report: r ? r.body.report : null };
    });
    var s = M.summarise(all);
    var card = el('section', { className: 'card callout' }, [
      el('h2', { text: 'Summary' }),
      el('p', { className: 'hint', text: 'Each answer is marked on its own. Nothing here adds them together, and none of it says how a real interview would go.' })
    ]);
    if (note) card.appendChild(el('p', { className: 'message info', text: note }));
    card.appendChild(el('p', { text: 'You answered ' + s.answered + ' of ' + s.asked + ' questions.' }));
    var list = el('ol', { className: 'fix-list' });
    s.perAnswer.forEach(function (a) {
      var line;
      if (!a.scored) line = 'Not marked.';
      else if (a.insufficient || !a.weakest) line = 'Too short to mark.';
      else line = 'Lost most marks on ' + a.weakest.label + ' (' + a.weakest.score + ' out of ' + a.weakest.max + ').' + (a.firstFix ? ' First fix: ' + a.firstFix : '');
      list.appendChild(el('li', null, [el('strong', { text: a.question }), el('br'), document.createTextNode(line)]));
    });
    card.appendChild(list);
    if (s.recurring.length) {
      card.appendChild(el('h3', { text: 'Came up in more than one answer' }));
      var rl = el('ul', { className: 'report-list' });
      s.recurring.forEach(function (r) { rl.appendChild(el('li', { text: r.label + ' was low in ' + r.count + ' answers. Work on this first.' })); });
      card.appendChild(rl);
    } else if (s.answered > 1) {
      card.appendChild(el('p', { text: 'No part was low in more than one answer.' }));
    }
    var joined = M.joinMarkdown(set.results.map(function (r) { return { question: r.question, markdown: r.body.markdown }; }));
    if (joined) {
      var status = el('p', { className: 'hint', attrs: { role: 'status', 'aria-live': 'polite' } });
      var dl = el('button', { className: 'btn', text: 'Download all the reports', attrs: { type: 'button', id: 'btn-download-set' } });
      dl.addEventListener('click', function () {
        try { downloadText(joined, 'mock-interview-practice.md'); status.textContent = 'Downloaded as one text file, saved to your device only.'; }
        catch (e) { status.textContent = 'Could not download. Open each answer below and copy what you need.'; }
      });
      card.appendChild(el('p', { className: 'hint', text: 'We do not store your reports. When you leave this page they are gone.' }));
      card.appendChild(el('div', { className: 'actions' }, [dl]));
      card.appendChild(status);
    }
    body.appendChild(card);

    set.results.forEach(function (r, i) {
      var inner = el('div', { className: 'mock-answer' });
      var block = el('details', { className: 'card', attrs: { id: 'mock-answer-' + (i + 1) } }, [
        el('summary', null, [el('strong', { text: 'Answer ' + (i + 1) + ': ' + r.question })]),
        inner
      ]);
      if (i === 0) block.setAttribute('open', '');
      renderReport(r.body.report, { into: inner, kind: r.body.questionKind, n: i + 1 });
      appendKeep(r.body, inner);
      body.appendChild(block);
    });
    show('report');
    announce('Mock interview finished. ' + s.answered + ' of ' + s.asked + ' answers marked. The summary and each report are below.');
  }

  // Starts the prep countdown. The microphone is NOT requested here: it is only
  // requested when recording starts (see startRecording).
  function beginSession() {
    // Today's free answer is used and there is no pass: a new recording would only be refused
    // after the person had prepared and spoken, so stop here and say so. Covers every way in:
    // Start, "Try the same question again" and "Practise this question".
    if (freeRemaining === 0 && !(passesOn() && passCode)) {
      $('setup-error').textContent = FREE_USED_TEXT + (payUrl() ? ' If you want to keep practising, there is a "Get a season pass" button on this page.' : '');
      $('setup-error').hidden = false;
      show('setup', false);
      return;
    }
    var problem = supportCheck();
    if (problem) {
      $('setup-error').textContent = problem;
      $('setup-error').hidden = false;
      show('setup', false);
      return;
    }
    teardown();
    startPrep(run.id);
  }

  function micErrorMessage(err) {
    var name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
      return 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then try again.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
      return 'No microphone was found. Plug one in or check your device settings, then try again.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Your microphone is being used by another app. Close it and try again.';
    }
    return 'We could not start the microphone. Please try again.';
  }

  // Timings the person picked to match their interview. Only the listed values are accepted;
  // anything else falls back to the server's defaults.
  var PREP_CHOICES = [30, 60];
  var ANSWER_CHOICES = [60, 90, 120];
  function pickedTime(id, choices, fallback) {
    var node = $(id);
    var n = node ? Number(node.value) : NaN;
    return choices.indexOf(n) !== -1 ? n : fallback;
  }

  function startPrep(myId) {
    var prepSec = pickedTime('prep-time', PREP_CHOICES, Number(config.prepSec) > 0 ? Number(config.prepSec) : 30);
    $('prep-status').hidden = true;
    $('prep-status').textContent = '';
    $('btn-skip-prep').disabled = false;
    $('btn-skip-prep').textContent = 'I am ready, start now';
    $('prep-label').textContent = 'Time to prepare';
    $('prep-question').textContent = selection.question;
    setMockStep();
    $('prep-timer').textContent = fmt(prepSec);
    show('prep');
    announce('Question: ' + selection.question + '. You have ' + prepSec + ' seconds to prepare. Then tap Start recording.');

    var end = Date.now() + prepSec * 1000;
    var lastShown = prepSec;
    run.prepTimer = setInterval(function () {
      if (myId !== run.id) return;
      var left = (end - Date.now()) / 1000;
      if (left <= 0) {
        clearInterval(run.prepTimer);
        run.prepTimer = null;
        prepFinished(myId);
        return;
      }
      var shown = Math.ceil(left);
      if (shown !== lastShown) {
        lastShown = shown;
        $('prep-timer').textContent = fmt(shown);
        if (shown === 10 || shown === 5) announce(shown + ' seconds of preparation left.');
      }
    }, 250);
  }

  // Prep time is over. The microphone stays off until the person taps the button: phones (iOS Safari
  // especially) want the microphone request to come from a tap, and a timer callback is not one.
  function prepFinished(myId) {
    if (myId !== run.id) return;
    $('prep-timer').textContent = fmt(0);
    $('prep-label').textContent = 'Preparation time is over';
    var btn = $('btn-skip-prep');
    btn.textContent = 'Start recording';
    btn.disabled = false;
    $('prep-status').textContent = 'Tap "Start recording" when you are ready. Your microphone is still off.';
    $('prep-status').hidden = false;
    announce('Preparation time is over. Tap Start recording when you are ready.');
    try { btn.focus(); } catch (e) { /* ignore */ }
  }

  // Recording start: this is the only place the microphone is requested.
  function startRecording(myId) {
    if (myId !== run.id || run.micPending || run.recorder || run.stream) return;
    if (run.prepTimer) { clearInterval(run.prepTimer); run.prepTimer = null; }
    run.micPending = true;
    $('btn-skip-prep').disabled = true;
    $('prep-status').textContent = 'Starting your microphone. If your browser asks, choose Allow.';
    $('prep-status').hidden = false;
    announce('Asking for microphone access.');

    var p;
    try {
      p = navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      run.micPending = false;
      showError(micErrorMessage(e), 'Try again', beginSession);
      return;
    }
    p.then(function (stream) {
      if (myId !== run.id) {
        // Cancelled while the permission prompt was open: release immediately.
        stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* ignore */ } });
        return;
      }
      run.micPending = false;
      run.stream = stream;
      beginRecorder(myId);
    }, function (err) {
      if (myId !== run.id) return;
      run.micPending = false;
      showError(micErrorMessage(err), 'Try again', beginSession);
    });
  }

  function beginRecorder(myId) {
    if (myId !== run.id || !run.stream) { stopStream(); return; }

    var limitSec = pickedTime('answer-time', ANSWER_CHOICES, Number(config.defaultLimitSec) > 0 ? Number(config.defaultLimitSec) : 120);
    var mime = pickMimeType();
    var recorder;
    try {
      recorder = mime ? new MediaRecorder(run.stream, { mimeType: mime }) : new MediaRecorder(run.stream);
    } catch (e) {
      showError('This browser could not start recording audio. Try a recent version of Chrome, Edge, Firefox or Safari.', null, null);
      return;
    }
    run.recorder = recorder;
    run.chunks = [];
    run.discard = false;
    run.mimeType = mime || recorder.mimeType || '';

    recorder.ondataavailable = function (e) {
      if (e.data && e.data.size > 0) run.chunks.push(e.data);
    };
    recorder.onerror = function () {
      if (myId !== run.id) return;
      showError('Recording stopped unexpectedly. Please try again.', 'Record again', beginSession);
    };
    recorder.onstop = function () {
      // Tracks are always released once the recorder has stopped.
      stopStream();
      if (myId !== run.id || run.discard) { run.chunks = []; return; }
      var chunks = run.chunks;
      var wasHidden = run.hiddenStop || document.hidden;
      run.chunks = [];
      run.recorder = null;
      run.hiddenStop = false;
      releaseWakeLock();

      // Too-short recordings are stopped here, before anything is uploaded.
      var minSec = config && config.limits ? Number(config.limits.minAudioSec) : 0;
      var heardSec = run.startedAt ? (Date.now() - run.startedAt) / 1000 : 0;
      if (minSec > 0 && heardSec < minSec) {
        showError('That recording was too short (about ' + Math.max(1, Math.round(heardSec)) + ' seconds). ' +
          'Please speak for at least ' + Math.ceil(minSec) + ' seconds so there is enough to score.',
        'Record again', beginSession);
        return;
      }

      // Prefer what the recorder really produced (iOS Safari: audio/mp4), then what we asked for.
      var type = (recorder.mimeType || (chunks[0] && chunks[0].type) || run.mimeType || 'audio/webm');
      var blob = new Blob(chunks, { type: type });

      if (wasHidden && blob.size) {
        // The page was hidden (screen locked, app switched). Keep the answer and let the person decide,
        // instead of silently scoring it (which uses a practice run) or throwing it away.
        showError('Recording stopped because the page was hidden or the screen turned off. ' +
          'We kept what you recorded (about ' + Math.max(1, Math.round(heardSec)) + ' seconds). ' +
          'You can score it now, or record the answer again.',
        'Score what I recorded', function () { submitAudio(blob, limitSec, run.id); },
        'Recording paused');
        return;
      }
      submitAudio(blob, limitSec, myId);
    };

    $('rec-question').textContent = selection.question;
    setMockStep();
    $('rec-timer').textContent = fmt(limitSec);
    $('rec-progress').value = 0;
    show('recording');
    announce('Recording started. You have ' + Math.round(limitSec / 60 * 10) / 10 + ' minutes at most.');

    try {
      recorder.start();
    } catch (e) {
      showError('This browser could not start recording audio. Please try again.', 'Try again', beginSession);
      return;
    }

    var startedAt = Date.now();
    run.startedAt = startedAt;
    requestWakeLock();
    var lastShown = limitSec;
    run.recTimer = setInterval(function () {
      if (myId !== run.id) return;
      var elapsed = (Date.now() - startedAt) / 1000;
      var left = limitSec - elapsed;
      $('rec-progress').value = Math.min(100, (elapsed / limitSec) * 100);
      if (left <= 0) {
        $('rec-timer').textContent = fmt(0);
        announce('Time is up. Stopping the recording.');
        stopRecording();
        return;
      }
      var shown = Math.ceil(left);
      if (shown !== lastShown) {
        lastShown = shown;
        $('rec-timer').textContent = fmt(shown);
        if (shown === 30 || shown === 10) announce(shown + ' seconds left.');
      }
    }, 250);
  }

  function stopRecording() {
    if (run.recTimer) { clearInterval(run.recTimer); run.recTimer = null; }
    var rec = run.recorder;
    if (rec && rec.state !== 'inactive') {
      try { rec.stop(); } catch (e) { stopStream(); }
    }
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var s = String(reader.result || '');
        var i = s.indexOf(',');
        resolve(i >= 0 ? s.slice(i + 1) : s);
      };
      reader.onerror = function () { reject(reader.error || new Error('read failed')); };
      reader.readAsDataURL(blob);
    });
  }

  function submitAudio(blob, limitSec, myId) {
    show('scoring');
    announce('Scoring your answer.');
    if (!blob.size) {
      showError('No audio was captured. Check your microphone and try again.', 'Record again', beginSession);
      return;
    }
    keepPlayback(blob);
    blobToBase64(blob).then(function (b64) {
      if (myId !== run.id) return;
      if (b64.length > MAX_BASE64_CHARS) {
        showError('That recording is too large to send. Please try a shorter answer.', 'Record again', beginSession);
        return;
      }
      var baseType = (blob.type || run.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
      run.pendingPayload = {
        question: selection.question,
        companyId: selection.companyId || undefined,
        companyValues: selection.companyValues || undefined,
        jobDescription: selection.jobDescription || undefined,
        // Technical answers: the flag is only needed for a typed question (a bank question's kind
        // is known to the server). The case study name and notes are optional.
        technical: (selection.technical && selection.ownQuestion) ? true : undefined,
        caseStudy: (selection.technical && selection.caseStudy) || undefined,
        notes: (selection.technical && selection.notes) || undefined,
        audioBase64: b64,
        mimeType: baseType,
        limitSec: limitSec,
        attempt: scoredThisVisit + 1
      };
      sendPayload(myId);
    }).catch(function () {
      if (myId !== run.id) return;
      showError('We could not read the recording. Please try again.', 'Record again', beginSession);
    });
  }

  function sendPayload(myId) {
    var payload = run.pendingPayload;
    if (!payload) return;
    show('scoring');
    announce('Scoring your answer.');

    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    run.abort = ctrl;
    run.abortTimer = setTimeout(function () { if (ctrl) ctrl.abort(); }, SCORE_TIMEOUT_MS);

    var retry = function () { sendPayload(run.id); };

    var headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
    var sentCode = passesOn() && passCode ? passCode : null;
    if (sentCode) headers['x-pass-code'] = sentCode;

    fetch('/api/score', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        var free = null;
        try { free = res.headers && res.headers.get ? res.headers.get('X-Free-Remaining') : null; } catch (e) { free = null; }
        return { status: res.status, ok: res.ok, body: body, freeRemaining: free };
      });
    }).then(function (r) {
      if (myId !== run.id) return;
      if (run.abortTimer) { clearTimeout(run.abortTimer); run.abortTimer = null; }
      run.abort = null;

      if (r.ok && r.body && r.body.report) {
        run.pendingPayload = null; // audio no longer needed in memory
        // Pass holders get their count from the pass check instead, so ignore the free header then.
        freeRemaining = sentCode ? null : parseFreeRemaining(r.freeRemaining);
        if (mock) {
          // Mock interview: no report now. Keep it for the end and go to the next question.
          scoredThisVisit++;
          if (sentCode && sentCode === passCode) checkPass(sentCode, 'refresh');
          mockScored(r.body);
          return;
        }
        renderReport(r.body.report, { kind: r.body.questionKind });
        appendKeep(r.body);
        if (sentCode && sentCode === passCode) checkPass(sentCode, 'refresh'); // update "answers left today"
        return;
      }
      var serverMsg = r.body && typeof r.body.error === 'string' ? r.body.error : '';
      if (r.status === 401 && sentCode) {
        // Keep the recording so it can be sent again without the pass.
        if (sentCode === passCode) {
          dropPass('Your saved pass code is no longer valid, so we removed it.', 'error');
        }
        showError('Your pass code is no longer valid (it may have expired), so it has been removed. ' +
          'You can send this recording again as free practice, or go back to the start and enter a different code.',
        'Send again without a pass', retry);
      } else if (r.status === 429 && /already have an answer being scored/i.test(serverMsg)) {
        // Temporary: another answer (e.g. a second tab) is still being scored. Keep the recording.
        showError(serverMsg + ' Your recording is still here, so you can send it again once that one has finished.', 'Send again', retry);
      } else if (r.status === 429) {
        run.pendingPayload = null;
        var pointer = payUrl()
          ? ' If you want to keep practising, there is a "Get a season pass" button on the start page.'
          : '';
        var limitMsg;
        if (/too many attempts/i.test(serverMsg)) {
          limitMsg = serverMsg;
        } else if (sentCode) {
          limitMsg = 'You have used all the answers your pass allows for today. The count resets at midnight UTC, so please come back tomorrow.';
        } else if (/busy/i.test(serverMsg)) {
          limitMsg = serverMsg + pointer;
        } else {
          limitMsg = 'You have used all your free practice runs for today. Please come back tomorrow.' + pointer;
        }
        // In a mock interview, a daily limit ends the set but keeps the answers already marked.
        if (mock) mockFinish(limitMsg); else showError(limitMsg, null, null);
      } else if (r.status === 413) {
        run.pendingPayload = null;
        showError('That recording was too large to send. Please try a shorter answer.', 'Record again', beginSession);
      } else if (r.status === 400) {
        run.pendingPayload = null;
        showError('We could not use that recording' + (serverMsg ? ': ' + serverMsg.replace(/[.\s]+$/, '') + '.' : '.') + ' Please record again.', 'Record again', beginSession);
      } else if (r.status === 503 && /busy/i.test(serverMsg)) {
        showError(serverMsg + ' Your recording is still here, so you can send it again.', 'Send again', retry);
      } else if (r.status >= 500) {
        showError('The scoring service had a problem. Your recording is still here, so you can try sending it again.', 'Send again', retry);
      } else {
        showError('Something went wrong while scoring' + (serverMsg ? ': ' + serverMsg : '.'), 'Send again', retry);
      }
    }).catch(function (err) {
      if (myId !== run.id) return;
      var timedOut = err && err.name === 'AbortError';
      showError(timedOut
        ? 'Scoring took too long. Your recording is still here, so you can try sending it again.'
        : 'We could not reach the server. Check your connection, then send your recording again.',
      'Send again', retry);
    });
  }

  // ---------- report ----------
  function scoreText(score, max) {
    return (Number.isFinite(Number(score)) ? Number(score) : 0) + ' / ' + max;
  }

  function subBlock(label, sub) {
    var wrap = el('div', { className: 'sub' });
    if (!sub) return wrap;
    var head = el('div', { className: 'sub-head' }, [
      el('h3', { text: label }),
      el('span', { className: 'sub-score', text: scoreText(sub.score, sub.max) })
    ]);
    wrap.appendChild(head);
    if (sub.quote) {
      wrap.appendChild(el('blockquote', { text: sub.quote }));
    } else {
      wrap.appendChild(el('p', { className: 'no-quote', text: 'No matching quote from your answer for this mark.' }));
    }
    if (sub.tip) {
      wrap.appendChild(el('p', { className: 'tip' }, [
        el('strong', { text: 'Tip: ' }),
        document.createTextNode(String(sub.tip))
      ]));
    }
    return wrap;
  }

  function partCard(title, score, max, subs) {
    var card = el('section', { className: 'card' });
    card.appendChild(el('div', { className: 'part-head' }, [
      el('h2', { text: title }),
      el('span', { className: 'part-score', text: scoreText(score, max) })
    ]));
    subs.forEach(function (s) { card.appendChild(subBlock(s[0], s[1])); });
    return card;
  }

  function fluencyCard(f) {
    var card = el('section', { className: 'card' });
    card.appendChild(el('div', { className: 'part-head' }, [
      el('h2', { text: 'Fluency' }),
      el('span', { className: 'part-score', text: scoreText(f.score, f.maxScore || 15) })
    ]));
    var stats = [
      ['Filler words', f.fillerCount],
      ['Fillers per minute', f.fillersPerMin],
      ['Long pauses (over 3 s)', f.longPauses],
      ['Longest pause', f.longestPauseSec != null ? f.longestPauseSec + ' s' : null],
      ['Words per minute', f.wpm],
      ['Time used', f.usedFraction != null ? Math.round(Number(f.usedFraction) * 100) + '%' : null]
    ];
    var dl = el('dl', { className: 'stats' });
    stats.forEach(function (s) {
      if (s[1] == null) return;
      dl.appendChild(el('div', { className: 'stat' }, [
        el('dt', { text: s[0] }),
        el('dd', { text: s[1] })
      ]));
    });
    card.appendChild(dl);
    if (Array.isArray(f.deductions) && f.deductions.length) {
      card.appendChild(el('h3', { text: 'Where marks were lost' }));
      var ul = el('ul', { className: 'report-list' });
      f.deductions.forEach(function (d) {
        ul.appendChild(el('li', { text: String(d.reason) + ' (minus ' + d.points + ')' }));
      });
      card.appendChild(ul);
    } else {
      card.appendChild(el('p', { className: 'cap', text: 'No marks were lost on fluency.' }));
    }
    card.appendChild(el('p', { className: 'cap', text: 'Fluency uses timing and a short list of filler words only. It does not judge accent or pronunciation.' }));
    return card;
  }

  // ---------- retry coach ----------
  // Keeps only the numbers needed for a comparison. No quotes, tips or transcript text.
  function slimReport(report) {
    var p = (report && report.parts) || {};
    function sc(x) { return x ? { score: x.score, max: x.max } : undefined; }
    var f = p.fluency;
    return {
      insufficient: !!(report && report.insufficient),
      parts: {
        star: sc(p.star),
        answersQuestion: sc(p.answersQuestion),
        fluency: f ? { score: f.score, maxScore: f.maxScore, fillersPerMin: f.fillersPerMin, longPauses: f.longPauses, wpm: f.wpm } : undefined,
        values: sc(p.values),
        role: sc(p.role)
      }
    };
  }

  function fmtMetric(v, unit) {
    return v == null ? 'not available' : String(v) + (unit || '');
  }

  function compareRow(part) {
    var arrows = { up: '↑', down: '↓', similar: '→' };
    var tag = el('span', { className: 'compare-tag ' + part.change }, [
      el('span', { className: 'compare-arrow', text: arrows[part.change] || '', attrs: { 'aria-hidden': 'true' } }),
      el('span', { text: part.change })
    ]);
    var max = part.max != null ? ' out of ' + part.max : '';
    return el('li', { className: 'compare-row' }, [
      el('span', { className: 'compare-name', text: part.label }),
      el('span', { className: 'compare-nums', text: 'Last time ' + part.previous + max + ', now ' + part.current }),
      tag
    ]);
  }

  // Returns the "Compared with your last attempt" card, or null when there is nothing to show.
  function compareCard(cmp) {
    var C = window.NexusCompare;
    if (!cmp || !C) return null;
    var card = el('section', { className: 'card compare-card', attrs: { 'aria-labelledby': 'compare-title' } }, [
      el('h2', { text: 'Compared with your last attempt', attrs: { id: 'compare-title' } })
    ]);

    var list = el('ul', { className: 'compare-list' });
    cmp.parts.forEach(function (part) { list.appendChild(compareRow(part)); });
    card.appendChild(list);

    var moved = C.describeMostMoved(cmp.parts);
    if (moved) card.appendChild(el('p', { className: 'compare-moved', text: moved }));

    var fl = cmp.fluency || {};
    var items = [
      ['Fillers per minute', fl.fillersPerMin, ''],
      ['Long pauses (over 3 s)', fl.longPauses, ''],
      ['Pace (words per minute)', fl.wpm, '']
    ];
    card.appendChild(el('h3', { text: 'Fluency numbers', className: 'compare-sub' }));
    var fl2 = el('ul', { className: 'compare-fluency' });
    items.forEach(function (it) {
      var m = it[1] || {};
      fl2.appendChild(el('li', { text: it[0] + ': ' + fmtMetric(m.previous, it[2]) + ' last time, ' + fmtMetric(m.current, it[2]) + ' now' }));
    });
    card.appendChild(fl2);

    if (isMock(config && config.mode)) {
      card.appendChild(el('p', { className: 'compare-demo', text: 'Demo mode: these changes are not real.' }));
    }
    card.appendChild(el('p', { className: 'compare-caveat', text: cmp.caveat }));
    return card;
  }

  // Compares with the previous attempt on the same question (if any), then remembers this one.
  function takeComparison(report) {
    // A technical answer has different parts, so there is nothing like-for-like to compare.
    if (report && report.mode === 'technical') { lastAttempt = null; return null; }
    var cmp = null;
    var qid = selection ? String(selection.questionId) : '';
    if (lastAttempt && window.NexusCompare) {
      try {
        cmp = window.NexusCompare.compareReports(lastAttempt.report, slimReport(report), {
          previousQuestionId: lastAttempt.questionId,
          currentQuestionId: qid
        });
      } catch (e) { cmp = null; }
    }
    lastAttempt = qid ? { questionId: qid, report: slimReport(report) } : null;
    return cmp;
  }

  // Switches the report view between "your report" and the fixed sample.
  function setReportMode(isSample) {
    $('sample-banner').hidden = !isSample;
    $('btn-sample-back').hidden = !isSample;
    // After the last free answer of the day, offer no new recording (it would only be refused).
    var used = !isSample && freeRemaining === 0;
    $('btn-again').hidden = isSample || used;
    $('btn-new').hidden = isSample || used;
    $('free-used').hidden = !used;
    $('btn-free-back').hidden = !used;
    var url = used ? payUrl() : '';
    $('free-used-pass').hidden = !url;
    if (url) $('free-used-pass-link').href = url;
    $('h-report').textContent = isSample ? 'Sample report' : 'Your report';
  }

  // Keep your report: what you said, plus Copy and Download. The text comes with the report and
  // lives in this page only. Nothing is written to browser storage or sent anywhere.
  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var ta = el('textarea', { attrs: { readonly: '', 'aria-hidden': 'true' } });
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (ok) resolve(); else reject(new Error('copy failed'));
    });
  }

  function downloadText(text, filename) {
    var url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    var a = el('a', { attrs: { href: url, download: filename } });
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // into (mock interview): only "What you said" is added, inside that answer's box. The player
  // and the Copy and Download buttons belong to a single report; a set has one download of its own.
  function appendKeep(data, into) {
    var body = into || $('report-body');
    var said = data && data.transcript && typeof data.transcript.text === 'string' ? data.transcript.text.trim() : '';
    if (said) {
      var ans = el('section', { className: 'card sample-answer' }, [el('h2', { text: 'What you said' })]);
      ans.appendChild(el('p', { className: 'hint', text: 'This is the text the marking was based on. If words are wrong here, the recording was hard to hear.' }));
      ans.appendChild(el('p', { text: said }));
      body.appendChild(ans);
    }
    if (into) return;
    if (playback.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      try {
        if (!playback.url) playback.url = URL.createObjectURL(playback.blob);
        var player = el('audio', { attrs: { controls: '', preload: 'metadata', id: 'listen-back', 'aria-label': 'Your recorded answer' } });
        var listen = el('section', { className: 'card' }, [
          el('h2', { text: 'Listen back' }),
          el('p', { className: 'hint', text: 'Hear your pace and tone, which the text cannot show. Your recording stays in this tab only. It is not stored or sent again, and it is deleted when you start another answer or close the tab.' }),
          player
        ]);
        // Some phones cannot replay their own recording format: hide the card, show no error.
        player.addEventListener('error', function () { listen.hidden = true; });
        player.src = playback.url;
        body.appendChild(listen);
      } catch (e) { /* no player; the report is unaffected */ }
    }
    var markdown = data && typeof data.markdown === 'string' ? data.markdown : '';
    if (!markdown) return;
    var status = el('p', { className: 'hint', attrs: { role: 'status', 'aria-live': 'polite' } });
    var copyBtn = el('button', { className: 'btn', text: 'Copy report', attrs: { type: 'button', id: 'btn-copy-report' } });
    var dlBtn = el('button', { className: 'btn', text: 'Download report', attrs: { type: 'button', id: 'btn-download-report' } });
    copyBtn.addEventListener('click', function () {
      copyText(markdown).then(function () {
        status.textContent = 'Copied. Paste it into your notes.';
      }).catch(function () {
        status.textContent = 'Could not copy. Use Download report instead.';
      });
    });
    dlBtn.addEventListener('click', function () {
      try {
        downloadText(markdown, 'interview-practice-report.md');
        status.textContent = 'Downloaded as a text file.';
      } catch (e) {
        status.textContent = 'Could not download. Use Copy report instead.';
      }
    });
    var keep = el('section', { className: 'card' }, [
      el('h2', { text: 'Keep this report' }),
      el('p', { className: 'hint', text: 'We do not store your report. When you leave this page it is gone, so copy or download it now if you want to keep it.' }),
      el('div', { className: 'actions' }, [copyBtn, dlBtn]),
      status
    ]);
    body.appendChild(keep);
  }

  // Starts a new answer on the suggested question, as an own question. The company values and
  // job description stay as chosen. It is a new question, so there is nothing to compare with.
  function practiseNext(text) {
    if (!selection || typeof text !== 'string') return;
    var q = text.trim().replace(/\s+/g, ' ').slice(0, 300);
    if (q.length < 10) return;
    run.pendingPayload = null;
    lastAttempt = null;
    selection = {
      question: q,
      questionId: OWN + ':' + q,
      ownQuestion: true,
      companyId: selection.companyId,
      companyValues: selection.companyValues,
      jobDescription: selection.jobDescription
    };
    $('question').value = OWN;
    $('own-question').value = q;
    syncOwnFields();
    beginSession();
  }

  function renderReport(report, opts) {
    var isSample = !!(opts && opts.sample);
    // opts.into (mock interview): draw this report inside the given box, as one of several on the
    // page. The page-level work (clearing, buttons, comparison, counting, announcing) is skipped.
    var into = (opts && opts.into) || null;
    var idSuffix = into ? '-' + (opts.n || 0) : '';
    var body = into || $('report-body');
    if (!into) {
      body.textContent = '';
      setReportMode(isSample);
    }
    var cmp = (isSample || into) ? null : takeComparison(report);
    if (!isSample && !into) scoredThisVisit++;

    if (isSample && opts.transcript && typeof opts.transcript.text === 'string' && opts.transcript.text) {
      var ans = el('section', { className: 'card sample-answer' }, [el('h2', { text: 'The sample answer' })]);
      ans.appendChild(el('p', { text: opts.transcript.text }));
      body.appendChild(ans);
    }

    if (report.insufficient) {
      var msg = (Array.isArray(report.notes) && report.notes[0]) || 'Not enough to score. Try again with a longer answer.';
      body.appendChild(el('div', { className: 'message info', text: msg }));
      body.appendChild(el('p', { text: 'Aim for at least a few sentences, and speak for most of the time you have.' }));
      if (into) return;
      show('report');
      announce('Not enough to score. ' + msg + freeUsedSuffix(isSample));
      return;
    }

    var total = Math.max(0, Math.min(100, Math.round(Number(report.total) || 0)));
    var meter = el('progress', { className: 'meter', attrs: { max: '100', value: String(total), id: 'total-meter' + idSuffix, 'aria-labelledby': 'total-label' + idSuffix } });
    meter.setAttribute('aria-valuetext', total + ' out of 100');
    var totalCard = el('section', { className: 'card total-card' }, [
      el('h2', { className: 'sr-only', text: 'Practice score' }),
      el('p', { className: 'total-line' }, [
        el('span', { className: 'total-num', text: total }),
        el('span', { className: 'total-of', text: 'out of 100' })
      ]),
      el('p', { className: 'meter-label', text: 'Practice score, not a prediction', attrs: { id: 'total-label' + idSuffix } }),
      meter,
      el('p', { className: 'meter-scale', attrs: { 'aria-hidden': 'true' } }, [
        el('span', { text: '0' }), el('span', { text: '50' }), el('span', { text: '100' })
      ])
    ]);
    body.appendChild(totalCard);

    var fixes = (report.topTwoFixes || []).filter(Boolean);
    if (fixes.length) {
      var fixCard = el('section', { className: 'card callout' }, [el('h2', { text: 'Your top two fixes' })]);
      var ol = el('ol', { className: 'fix-list' });
      fixes.forEach(function (f) { ol.appendChild(el('li', { text: f })); });
      fixCard.appendChild(ol);
      body.appendChild(fixCard);
    }

    var cmpCard = compareCard(cmp);
    if (cmpCard) body.appendChild(cmpCard);

    // v4.1: delivery facts. Exact counts computed by the server from the transcript; not marks.
    var dv = report.delivery;
    if (dv && typeof dv.iCount === 'number' && typeof dv.weCount === 'number' && report.mode !== 'technical') {
      var dList = el('ul', { className: 'facts' });
      dList.appendChild(el('li', { text: 'You said "I" ' + dv.iCount + (dv.iCount === 1 ? ' time' : ' times') + ' and "we" ' + dv.weCount + (dv.weCount === 1 ? ' time.' : ' times.') }));
      if (dv.weCount > dv.iCount) {
        dList.appendChild(el('li', { text: 'More "we" than "I": make sure it is clear what you did yourself.' }));
      }
      var hedges = Array.isArray(dv.hedges) ? dv.hedges.filter(function (h) { return h && typeof h.phrase === 'string' && typeof h.count === 'number'; }) : [];
      if (hedges.length) {
        dList.appendChild(el('li', { text: 'Hedging phrases: ' + hedges.map(function (h) { return '"' + h.phrase + '" ' + h.count; }).join(', ') + '.' }));
      } else {
        dList.appendChild(el('li', { text: 'No hedging phrases from our list.' }));
      }
      body.appendChild(el('section', { className: 'card', attrs: { id: 'delivery-card' + idSuffix } }, [
        el('h2', { text: 'Delivery facts' }),
        el('p', { className: 'hint', text: 'Counted exactly from your transcript by fixed rules. These are facts, not marks: they do not change your score.' }),
        dList
      ]));
    }

    // v4.0: a tighter version of the answer and a question to practise next. Both are optional
    // and arrive already checked by the server; they are shown as text only.
    if (typeof report.strongerVersion === 'string' && report.strongerVersion) {
      body.appendChild(el('section', { className: 'card' }, [
        el('h2', { text: 'A tighter version, using only what you said' }),
        el('p', { className: 'hint', text: 'Written by the AI from your own words, so it can be wrong. Check every fact, and fill each gap in [square brackets] yourself. It shows a structure to aim for. It is not a script to learn by heart, and it says nothing about how an employer would mark you.' }),
        el('p', { text: report.strongerVersion })
      ]));
    }
    if (typeof report.nextQuestion === 'string' && report.nextQuestion) {
      var nextCard = el('section', { className: 'card' }, [
        el('h2', { text: 'A question to practise next' }),
        el('p', { className: 'question', text: report.nextQuestion }),
        el('p', { className: 'hint', text: 'Picked by the AI to work on your weakest part. It is for practice only: no employer has said they will ask it.' })
      ]);
      if (!isSample && selection && freeRemaining !== 0 && !into) {
        var practiseBtn = el('button', { className: 'btn', text: 'Practise this question', attrs: { type: 'button', id: 'btn-practise-next' } });
        practiseBtn.addEventListener('click', function () { practiseNext(report.nextQuestion); });
        nextCard.appendChild(el('div', { className: 'actions' }, [practiseBtn]));
      }
      body.appendChild(nextCard);
    }

    if (Array.isArray(report.notes) && report.notes.length) {
      var noteCard = el('section', { className: 'card note-card' }, [el('h2', { text: 'Notes' })]);
      var nl = el('ul', { className: 'report-list' });
      report.notes.forEach(function (n) { nl.appendChild(el('li', { text: n })); });
      noteCard.appendChild(nl);
      body.appendChild(noteCard);
    }

    var p = report.parts || {};
    if (report.mode === 'technical') {
      // v7.0: a technical or case-study answer. First what was checked for accuracy and against
      // what, then the three marked parts. The basis line is always shown, with or without claims.
      var withNotes = report.accuracyBasis === 'notes';
      var VERDICT_TEXT = {
        matches: 'Matches your notes',
        differs: 'Differs from your notes',
        not_in_notes: 'Not in your notes',
        looks_right: 'Looks right',
        check: 'Check this'
      };
      var accCard = el('section', { className: 'card', attrs: { id: 'accuracy-card' + idSuffix } }, [
        el('h2', { text: 'Accuracy check' }),
        el('p', { className: 'hint', text: withNotes
          ? 'These statements from your answer were compared with the notes you pasted, and with nothing else. If your notes are wrong, this cannot tell.'
          : 'You gave no notes, so these statements were compared with the AI\'s general knowledge. It cannot see your case study and it can be wrong or out of date. "Check this" means look it up; it does not mean you were wrong.' })
      ]);
      var claims = Array.isArray(report.claims) ? report.claims : [];
      if (claims.length) {
        var cl = el('ul', { className: 'report-list' });
        claims.forEach(function (c) {
          var label = VERDICT_TEXT[c.verdict];
          if (!label || typeof c.quote !== 'string') return;
          cl.appendChild(el('li', null, [
            el('strong', { text: label + ': ' }),
            document.createTextNode('"' + c.quote + '"' + (c.note ? ' ' + c.note : ''))
          ]));
        });
        accCard.appendChild(cl);
      } else {
        accCard.appendChild(el('p', { text: 'No specific, checkable statement was found in your answer. Add a figure, a date or a name from your case.' }));
      }
      body.appendChild(accCard);
      if (p.knowledge) {
        body.appendChild(partCard('Knowledge and accuracy', p.knowledge.score, p.knowledge.max || 30, [
          ['Accuracy', p.knowledge.accuracy],
          ['Correct use of terms', p.knowledge.terms]
        ]));
      }
      if (p.application) {
        body.appendChild(partCard('Application to the case', p.application.score, p.application.max || 25, [
          ['Specific detail', p.application.specific],
          ['Detail used, not just named', p.application.linked]
        ]));
      }
      if (p.analysis) {
        body.appendChild(partCard('Analysis and judgement', p.analysis.score, p.analysis.max || 30, [
          ['Reasoning', p.analysis.reasoning],
          ['Judgement', p.analysis.judgement],
          ['Answers what was asked', p.analysis.direct]
        ]));
      }
    }
    if (p.star) {
      // v5.3: a motivation or situational question is not a past-experience story, so the labels
      // name what the marking looked for in that case. Same marks, same order; only the words differ.
      var kind = opts && opts.kind;
      if (kind === 'motivation' || kind === 'situational') {
        var structCard = partCard('Structure', p.star.score, p.star.max || 30, [
          ['A concrete situation', p.star.situation],
          ['A reasoned course of action', p.star.action],
          ['The result you expect', p.star.result],
          ['Takeaway', p.star.takeaway]
        ]);
        structCard.appendChild(el('p', { className: 'hint', text: 'This was not a past-experience question, so these marks look for a concrete situation, a reasoned course of action, the result you expect and a takeaway.' }));
        body.appendChild(structCard);
      } else {
        body.appendChild(partCard('STAR structure', p.star.score, p.star.max || 30, [
          ['Situation and task', p.star.situation],
          ['Action', p.star.action],
          ['Result', p.star.result],
          ['Takeaway', p.star.takeaway]
        ]));
      }
    }
    if (p.answersQuestion) {
      body.appendChild(partCard('Answers the question', p.answersQuestion.score, p.answersQuestion.max || 25, [
        ['Direct', p.answersQuestion.direct],
        ['On topic', p.answersQuestion.onTopic],
        ['Complete', p.answersQuestion.complete]
      ]));
    }
    if (p.fluency) body.appendChild(fluencyCard(p.fluency));
    if (p.values) body.appendChild(partCard('Values fit', p.values.score, p.values.max || 15, [['Evidence of values', p.values]]));
    if (p.role) body.appendChild(partCard('Role fit', p.role.score, p.role.max || 15, [['Evidence for the role', p.role]]));

    if (into) return;
    show('report');
    announce((isSample ? 'Sample report, not your answer. ' : 'Report ready. ') + 'Practice score ' + total + ' out of 100.' + (cmpCard ? ' A comparison with your last attempt is included.' : '') + freeUsedSuffix(isSample));
  }

  function freeUsedSuffix(isSample) {
    return (!isSample && freeRemaining === 0) ? ' ' + FREE_USED_TEXT : '';
  }

  function showSample() {
    if (sampleBusy) return;
    var myId = run.id;
    sampleBusy = true;
    $('btn-sample').disabled = true;
    $('setup-error').hidden = true;
    announce('Loading the sample report.');
    fetch('/api/sample-report', { headers: { 'Accept': 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('sample ' + res.status);
        return res.json();
      })
      .then(function (data) {
        sampleBusy = false;
        $('btn-sample').disabled = false;
        if (myId !== run.id) return;
        if (!data || !data.report || typeof data.report !== 'object') throw new Error('bad sample');
        renderReport(data.report, { sample: true, transcript: data.transcript });
      })
      .catch(function () {
        sampleBusy = false;
        $('btn-sample').disabled = false;
        if (myId !== run.id) return;
        $('setup-error').textContent = 'We could not load the sample report. Check your connection and try again.';
        $('setup-error').hidden = false;
      });
  }

  // ---------- wiring ----------
  function goSetup() {
    mock = null;
    lastAttempt = null; // back to the start: forget the previous attempt
    teardown();
    $('free-used').hidden = true;
    $('btn-free-back').hidden = true;
    $('btn-start').disabled = !$('consent').checked;
    show('setup');
  }

  function init() {
    $('consent').addEventListener('change', function () {
      var ok = $('consent').checked;
      $('btn-start').disabled = !ok;
      $('start-hint').hidden = ok;
      if (ok) $('btn-start').removeAttribute('aria-describedby');
      else $('btn-start').setAttribute('aria-describedby', 'start-hint');
      if (ok) $('setup-error').hidden = true;
    });
    $('setup-form').addEventListener('submit', onSetupSubmit);
    $('track').addEventListener('change', fillQuestions);
    $('question').addEventListener('change', syncOwnFields);
    $('own-technical').addEventListener('change', syncOwnFields);
    $('company').addEventListener('change', syncOwnFields);
    $('btn-reload').addEventListener('click', loadConfig);
    $('btn-sample').addEventListener('click', showSample);
    $('btn-sample-2').addEventListener('click', showSample);
    $('btn-sample-back').addEventListener('click', goSetup);
    $('btn-free-back').addEventListener('click', goSetup);
    $('pass-form').addEventListener('submit', onPassSubmit);
    $('btn-pass-remove').addEventListener('click', onPassRemove);
    $('pass-code').addEventListener('input', function () { setPassInvalid(false); });

    $('btn-skip-prep').addEventListener('click', function () { startRecording(run.id); });
    $('btn-cancel-prep').addEventListener('click', leaveSession);
    $('btn-stop').addEventListener('click', stopRecording);
    $('btn-cancel-rec').addEventListener('click', leaveSession);

    $('btn-error-back').addEventListener('click', leaveSession);
    $('btn-mock').addEventListener('click', onMockStart);
    $('btn-copy-link').addEventListener('click', function () {
      copyText(window.location.origin + window.location.pathname).then(function () {
        $('inapp-status').textContent = 'Link copied. Paste it into Safari or Chrome.';
      }).catch(function () {
        $('inapp-status').textContent = 'Could not copy. Type this address into Safari or Chrome: ' + window.location.host;
      });
    });
    $('btn-copy-pass-link').addEventListener('click', function () {
      var link = currentPassLink();
      if (!link) return;
      copyText(link).then(function () {
        $('pass-keep-status').textContent = 'Pass link copied. Save it somewhere only you can see.';
      }).catch(function () {
        $('pass-keep-status').textContent = 'Could not copy. Use "Email it to myself" instead.';
      });
    });
    // Closing the tab part-way through a mock interview loses the answers already marked.
    window.addEventListener('beforeunload', function (ev) {
      if (mock && mock.results.length) { ev.preventDefault(); ev.returnValue = ''; }
    });
    $('btn-again').addEventListener('click', function () {
      if (!selection) { goSetup(); return; }
      run.pendingPayload = null;
      beginSession();
    });
    $('btn-new').addEventListener('click', function () {
      run.pendingPayload = null;
      if (selection) $('question').value = selection.ownQuestion ? OWN : selection.questionId;
      syncOwnFields();
      goSetup();
    });

    // Release the microphone if the page is closed or navigated away.
    window.addEventListener('pagehide', teardown);

    // Phones lock the screen or switch apps and then pause or kill the microphone. If that happens
    // mid-recording, stop now so the audio recorded so far is kept (see recorder.onstop).
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && run.recorder && run.recorder.state === 'recording') {
        run.hiddenStop = true;
        stopRecording();
      }
    });

    loadConfig();
  }

  init();
})();
