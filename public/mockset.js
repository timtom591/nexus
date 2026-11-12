(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.NexusMockSet = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Mock interview (v6.0): three questions answered back to back, then one summary.
  // Pure and dependency free. The summary only points at where marks were lost in each answer
  // and what came up more than once. It never adds answers together, averages them, ranks the
  // set or says anything about a real interview: the marking is practice feedback only.

  var SET_SIZE = 3;
  // A part counts as "low" in an answer when it got under this share of its marks.
  var LOW_RATIO = 0.6;

  var PARTS = [
    ['star', 'Structure'],
    ['answersQuestion', 'Answering the question'],
    ['fluency', 'Fluency'],
    ['values', 'Values fit'],
    ['role', 'Role fit']
  ];

  function finite(n) {
    return typeof n === 'number' && isFinite(n);
  }

  // [{ key, label, score, max, ratio }] for every part of a report that has usable numbers.
  function partRatios(report) {
    var out = [];
    var parts = report && typeof report === 'object' && report.parts && typeof report.parts === 'object' ? report.parts : null;
    if (!parts || report.insufficient === true) return out;
    for (var i = 0; i < PARTS.length; i++) {
      var p = parts[PARTS[i][0]];
      if (!p || typeof p !== 'object') continue;
      var max = finite(p.max) ? p.max : p.maxScore;
      if (!finite(p.score) || !finite(max) || max <= 0) continue;
      var score = Math.max(0, Math.min(max, p.score));
      out.push({ key: PARTS[i][0], label: PARTS[i][1], score: score, max: max, ratio: score / max });
    }
    return out;
  }

  // Picks up to SET_SIZE questions from the list on offer. The first is the one the person had
  // selected (if it is in the list). The rest are chosen so the kinds differ where possible, the
  // way a real set mixes past-experience, motivation and what-would-you-do questions.
  // rand is injectable so tests are repeatable.
  function pickQuestions(list, firstId, rand) {
    var random = typeof rand === 'function' ? rand : Math.random;
    var pool = [];
    var seen = {};
    (Array.isArray(list) ? list : []).forEach(function (q) {
      if (!q || typeof q.text !== 'string' || !q.text || q.id == null || seen[String(q.id)]) return;
      seen[String(q.id)] = true;
      pool.push(q);
    });
    var picked = [];
    var take = function (index) { picked.push(pool.splice(index, 1)[0]); };
    var firstIndex = -1;
    for (var i = 0; i < pool.length; i++) {
      if (String(pool[i].id) === String(firstId)) { firstIndex = i; break; }
    }
    if (firstIndex !== -1) take(firstIndex);
    while (picked.length < SET_SIZE && pool.length) {
      var usedKinds = {};
      picked.forEach(function (q) { usedKinds[q.kind || 'other'] = true; });
      var fresh = [];
      for (var j = 0; j < pool.length; j++) {
        if (!usedKinds[pool[j].kind || 'other']) fresh.push(j);
      }
      var from = fresh.length ? fresh : pool.map(function (_, k) { return k; });
      var r = random();
      if (!finite(r) || r < 0 || r >= 1) r = 0;
      take(from[Math.floor(r * from.length)]);
    }
    return picked;
  }

  // results: [{ question: string, report: Report | null }], in the order answered. An entry with
  // no report is an answer that could not be scored.
  // Returns {
  //   asked, answered,
  //   perAnswer: [{ number, question, scored, insufficient, weakest: { label, score, max } | null, firstFix }],
  //   recurring: [{ label, count }]   parts that were low in two or more answers
  // }
  function summarise(results) {
    var list = Array.isArray(results) ? results : [];
    var perAnswer = [];
    var lowCounts = {};
    var answered = 0;
    list.forEach(function (item, index) {
      var report = item && item.report && typeof item.report === 'object' ? item.report : null;
      var entry = {
        number: index + 1,
        question: item && typeof item.question === 'string' ? item.question : '',
        scored: !!report,
        insufficient: !!(report && report.insufficient === true),
        weakest: null,
        firstFix: ''
      };
      if (report) {
        answered += 1;
        var ratios = partRatios(report);
        var weakest = null;
        ratios.forEach(function (p) {
          if (!weakest || p.ratio < weakest.ratio) weakest = p;
          if (p.ratio < LOW_RATIO) lowCounts[p.label] = (lowCounts[p.label] || 0) + 1;
        });
        if (weakest) entry.weakest = { label: weakest.label, score: weakest.score, max: weakest.max };
        var fixes = Array.isArray(report.topTwoFixes) ? report.topTwoFixes : [];
        if (typeof fixes[0] === 'string') entry.firstFix = fixes[0].trim();
      }
      perAnswer.push(entry);
    });
    var recurring = [];
    PARTS.forEach(function (p) {
      if (lowCounts[p[1]] >= 2) recurring.push({ label: p[1], count: lowCounts[p[1]] });
    });
    return { asked: list.length, answered: answered, perAnswer: perAnswer, recurring: recurring };
  }

  // One text file of every scored answer, for a single download. items: [{ question, markdown }].
  function joinMarkdown(items) {
    var kept = (Array.isArray(items) ? items : []).filter(function (it) {
      return it && typeof it.markdown === 'string' && it.markdown.trim();
    });
    if (!kept.length) return '';
    var out = ['# Mock interview practice: ' + kept.length + (kept.length === 1 ? ' answer' : ' answers'), '',
      '*Practice feedback, not a prediction of a real screening result. Each answer is marked on its own.*', ''];
    kept.forEach(function (it, i) {
      out.push('---', '', '# Answer ' + (i + 1) + ' of ' + kept.length, '');
      // Push each report's own headings down one level so the file has one title.
      out.push(it.markdown.trim().replace(/^(#{1,5}) /gm, '#$1 '), '');
    });
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  return {
    SET_SIZE: SET_SIZE,
    LOW_RATIO: LOW_RATIO,
    partRatios: partRatios,
    pickQuestions: pickQuestions,
    summarise: summarise,
    joinMarkdown: joinMarkdown
  };
});
