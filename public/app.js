(function () {
  'use strict';

  // ---------- helpers ----------
  var $ = function (id) { return document.getElementById(id); };

  var VIEWS = ['loading', 'setup', 'prep', 'recording', 'scoring', 'error', 'report'];
  var MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  var SCORE_TIMEOUT_MS = 150000;
  var MAX_BASE64_CHARS = 11 * 1024 * 1024;

  var config = null;
  var selection = null; // { question, companyId, jobDescription }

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
    pendingPayload: null // kept in memory only, so a failed request can be retried without re-recording
  };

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
    stopStream();
  }

  // ---------- messages ----------
  function showError(text, retryLabel, retryFn) {
    teardown();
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

  function buildSetup() {
    $('mode-banner').hidden = !isMock(config.mode);

    var qSel = $('question');
    qSel.textContent = '';
    var groups = {};
    var order = [];
    config.questions.forEach(function (q) {
      var kind = q.kind || 'other';
      if (!groups[kind]) { groups[kind] = []; order.push(kind); }
      groups[kind].push(q);
    });
    var kindLabels = { behavioural: 'Behavioural', motivation: 'Motivation', situational: 'Situational', other: 'Other' };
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

    var cSel = $('company');
    while (cSel.options.length > 1) cSel.remove(1);
    (config.companies || []).forEach(function (c) {
      var o = document.createElement('option');
      o.value = String(c.id);
      o.textContent = c.name;
      cSel.appendChild(o);
    });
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

  function onSetupSubmit(ev) {
    ev.preventDefault();
    if (!$('consent').checked) {
      $('setup-error').textContent = 'Please tick the consent box before you start.';
      $('setup-error').hidden = false;
      return;
    }
    var q = questionById($('question').value);
    if (!q) {
      $('setup-error').textContent = 'Please choose a question.';
      $('setup-error').hidden = false;
      return;
    }
    $('setup-error').hidden = true;
    selection = {
      question: q.text,
      questionId: String(q.id),
      companyId: $('company').value,
      jobDescription: $('jd').value.trim()
    };
    beginSession();
  }

  // Ask for the microphone (audio only), then start the prep countdown.
  function beginSession() {
    var problem = supportCheck();
    if (problem) {
      $('setup-error').textContent = problem;
      $('setup-error').hidden = false;
      show('setup', false);
      return;
    }
    teardown();
    var myId = run.id;

    $('btn-start').disabled = true;
    announce('Asking for microphone access.');

    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      if (myId !== run.id) {
        // Cancelled while the permission prompt was open.
        stream.getTracks().forEach(function (t) { t.stop(); });
        return;
      }
      $('btn-start').disabled = !$('consent').checked;
      run.stream = stream;
      startPrep(myId);
    }).catch(function (err) {
      if (myId !== run.id) return;
      $('btn-start').disabled = !$('consent').checked;
      var name = err && err.name;
      var msg;
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
        msg = 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then try again.';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
        msg = 'No microphone was found. Plug one in or check your device settings, then try again.';
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        msg = 'Your microphone is being used by another app. Close it and try again.';
      } else {
        msg = 'We could not start the microphone. Please try again.';
      }
      showError(msg, 'Try again', beginSession);
    });
  }

  function startPrep(myId) {
    var prepSec = Number(config.prepSec) > 0 ? Number(config.prepSec) : 30;
    $('prep-question').textContent = selection.question;
    $('prep-timer').textContent = fmt(prepSec);
    show('prep');
    announce('Question: ' + selection.question + '. Recording starts in ' + prepSec + ' seconds.');

    var end = Date.now() + prepSec * 1000;
    var lastShown = prepSec;
    run.prepTimer = setInterval(function () {
      if (myId !== run.id) return;
      var left = (end - Date.now()) / 1000;
      if (left <= 0) {
        clearInterval(run.prepTimer);
        run.prepTimer = null;
        startRecording(myId);
        return;
      }
      var shown = Math.ceil(left);
      if (shown !== lastShown) {
        lastShown = shown;
        $('prep-timer').textContent = fmt(shown);
        if (shown === 10 || shown === 5) announce(shown + ' seconds until recording.');
      }
    }, 250);
  }

  function startRecording(myId) {
    if (myId !== run.id || !run.stream) return;
    if (run.prepTimer) { clearInterval(run.prepTimer); run.prepTimer = null; }

    var limitSec = Number(config.defaultLimitSec) > 0 ? Number(config.defaultLimitSec) : 120;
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
      run.chunks = [];
      run.recorder = null;
      var type = (recorder.mimeType || run.mimeType || (chunks[0] && chunks[0].type) || 'audio/webm');
      var blob = new Blob(chunks, { type: type });
      submitAudio(blob, limitSec, myId);
    };

    $('rec-question').textContent = selection.question;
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
        jobDescription: selection.jobDescription || undefined,
        audioBase64: b64,
        mimeType: baseType,
        limitSec: limitSec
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

    fetch('/api/score', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        return { status: res.status, ok: res.ok, body: body };
      });
    }).then(function (r) {
      if (myId !== run.id) return;
      if (run.abortTimer) { clearTimeout(run.abortTimer); run.abortTimer = null; }
      run.abort = null;

      if (r.ok && r.body && r.body.report) {
        run.pendingPayload = null; // audio no longer needed in memory
        renderReport(r.body.report);
        return;
      }
      var serverMsg = r.body && typeof r.body.error === 'string' ? r.body.error : '';
      if (r.status === 429) {
        run.pendingPayload = null;
        showError('You have used all your free practice runs for today. Please come back tomorrow.', null, null);
      } else if (r.status === 413) {
        run.pendingPayload = null;
        showError('That recording was too large to send. Please try a shorter answer.', 'Record again', beginSession);
      } else if (r.status === 400) {
        run.pendingPayload = null;
        showError('We could not use that recording' + (serverMsg ? ': ' + serverMsg : '.') + ' Please record again.', 'Record again', beginSession);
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

  function renderReport(report) {
    var body = $('report-body');
    body.textContent = '';

    if (report.insufficient) {
      var msg = (Array.isArray(report.notes) && report.notes[0]) || 'Not enough to score. Try again with a longer answer.';
      body.appendChild(el('div', { className: 'message info', text: msg }));
      body.appendChild(el('p', { text: 'Aim for at least a few sentences, and speak for most of the time you have.' }));
      show('report');
      announce('Not enough to score. ' + msg);
      return;
    }

    var total = Math.max(0, Math.min(100, Math.round(Number(report.total) || 0)));
    var meter = el('progress', { className: 'meter', attrs: { max: '100', value: String(total), id: 'total-meter', 'aria-labelledby': 'total-label' } });
    meter.setAttribute('aria-valuetext', total + ' out of 100');
    var totalCard = el('section', { className: 'card total-card' }, [
      el('p', { className: 'total-line' }, [
        el('span', { className: 'total-num', text: total }),
        el('span', { className: 'total-of', text: 'out of 100' })
      ]),
      el('p', { className: 'meter-label', text: 'Practice score, not a prediction', attrs: { id: 'total-label' } }),
      meter
    ]);
    body.appendChild(totalCard);

    var fixes = (report.topTwoFixes || []).filter(Boolean);
    if (fixes.length) {
      var fixCard = el('section', { className: 'card' }, [el('h2', { text: 'Your top two fixes' })]);
      var ol = el('ol', { className: 'report-list' });
      fixes.forEach(function (f) { ol.appendChild(el('li', { text: f })); });
      fixCard.appendChild(ol);
      body.appendChild(fixCard);
    }

    if (Array.isArray(report.notes) && report.notes.length) {
      var noteCard = el('section', { className: 'card' }, [el('h2', { text: 'Notes' })]);
      var nl = el('ul', { className: 'report-list' });
      report.notes.forEach(function (n) { nl.appendChild(el('li', { text: n })); });
      noteCard.appendChild(nl);
      body.appendChild(noteCard);
    }

    var p = report.parts || {};
    if (p.star) {
      body.appendChild(partCard('STAR structure', p.star.score, p.star.max || 30, [
        ['Situation and task', p.star.situation],
        ['Action', p.star.action],
        ['Result', p.star.result],
        ['Takeaway', p.star.takeaway]
      ]));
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

    show('report');
    announce('Report ready. Practice score ' + total + ' out of 100.');
  }

  // ---------- wiring ----------
  function goSetup() {
    teardown();
    $('btn-start').disabled = !$('consent').checked;
    show('setup');
  }

  function init() {
    $('consent').addEventListener('change', function () {
      var ok = $('consent').checked;
      $('btn-start').disabled = !ok;
      $('start-hint').hidden = ok;
      if (ok) $('setup-error').hidden = true;
    });
    $('setup-form').addEventListener('submit', onSetupSubmit);
    $('btn-reload').addEventListener('click', loadConfig);

    $('btn-skip-prep').addEventListener('click', function () { startRecording(run.id); });
    $('btn-cancel-prep').addEventListener('click', goSetup);
    $('btn-stop').addEventListener('click', stopRecording);
    $('btn-cancel-rec').addEventListener('click', goSetup);

    $('btn-error-back').addEventListener('click', goSetup);
    $('btn-again').addEventListener('click', function () {
      if (!selection) { goSetup(); return; }
      run.pendingPayload = null;
      beginSession();
    });
    $('btn-new').addEventListener('click', function () {
      run.pendingPayload = null;
      if (selection) $('question').value = selection.questionId;
      goSetup();
    });

    // Release the microphone if the page is closed or navigated away.
    window.addEventListener('pagehide', teardown);

    loadConfig();
  }

  init();
})();
