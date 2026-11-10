(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.NexusCompare = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Compares two practice reports for the SAME question. Pure and dependency free.
  // Deliberately small: the scoring model is not validated and can move between runs for
  // the same answer, so this reports per-part movement only. It never produces a total
  // difference or any single combined "improvement" figure.

  var CAVEAT = 'Scores can move between attempts even when the answer is about the same, so treat small changes as noise.';

  // A difference of this many points or fewer counts as "similar".
  var SIMILAR_MAX_DIFF = 1;

  var PART_DEFS = [
    { key: 'star', label: 'Structure' },
    { key: 'answersQuestion', label: 'Answering the question' },
    { key: 'fluency', label: 'Fluency' },
    { key: 'values', label: 'Company fit' },
    { key: 'role', label: 'Role fit' }
  ];

  var FLUENCY_METRICS = ['fillersPerMin', 'longPauses', 'wpm'];

  function isObject(x) {
    return x !== null && typeof x === 'object';
  }

  function num(x) {
    return typeof x === 'number' && isFinite(x) ? x : null;
  }

  function partScore(p) {
    return isObject(p) ? num(p.score) : null;
  }

  function partMax(p, fallback) {
    if (!isObject(p)) return fallback;
    var m = num(p.max);
    if (m === null) m = num(p.maxScore);
    return m === null ? fallback : m;
  }

  function changeFor(previous, current) {
    var diff = current - previous;
    if (Math.abs(diff) <= SIMILAR_MAX_DIFF) return 'similar';
    return diff > 0 ? 'up' : 'down';
  }

  function hasId(x) {
    return x !== undefined && x !== null && x !== '';
  }

  function metric(prevFluency, curFluency, name) {
    return {
      previous: isObject(prevFluency) && num(prevFluency[name]) !== null ? prevFluency[name] : null,
      current: isObject(curFluency) && num(curFluency[name]) !== null ? curFluency[name] : null
    };
  }

  // Returns null when a comparison would not be meaningful.
  function compareReports(previous, current, opts) {
    if (!isObject(previous) || !isObject(current)) return null;
    if (previous.insufficient || current.insufficient) return null;
    var o = opts || {};
    if (!hasId(o.previousQuestionId) || !hasId(o.currentQuestionId)) return null;
    if (String(o.previousQuestionId) !== String(o.currentQuestionId)) return null;

    var pp = isObject(previous.parts) ? previous.parts : {};
    var cp = isObject(current.parts) ? current.parts : {};

    var parts = [];
    PART_DEFS.forEach(function (def) {
      var a = partScore(pp[def.key]);
      var b = partScore(cp[def.key]);
      if (a === null || b === null) return;
      var max = partMax(cp[def.key], partMax(pp[def.key], null));
      parts.push({
        key: def.key,
        label: def.label,
        previous: a,
        current: b,
        max: max,
        change: changeFor(a, b)
      });
    });
    if (!parts.length) return null;

    var pf = pp.fluency;
    var cf = cp.fluency;
    var fluency = {};
    FLUENCY_METRICS.forEach(function (name) { fluency[name] = metric(pf, cf, name); });

    return { parts: parts, fluency: fluency, caveat: CAVEAT };
  }

  // Plain-English sentence, e.g. "Structure: 23 out of 30 last time, 26 now (up)."
  function describeChange(part) {
    if (!isObject(part)) return '';
    var of = part.max != null ? ' out of ' + part.max : '';
    return part.label + ': ' + part.previous + of + ' last time, ' + part.current + ' now (' + part.change + ').';
  }

  // The part whose score moved the most (by points, either direction).
  // Returns null if nothing moved by more than the "similar" threshold. Ties go to the first part.
  function mostMovedPart(parts) {
    if (!Array.isArray(parts)) return null;
    var best = null;
    var bestSize = 0;
    parts.forEach(function (p) {
      if (!isObject(p) || p.change === 'similar') return;
      var size = Math.abs(p.current - p.previous);
      if (size > SIMILAR_MAX_DIFF && size > bestSize) {
        best = p;
        bestSize = size;
      }
    });
    return best;
  }

  // Neutral wording: points at where to look, with no verdict on whether it is good or bad.
  function describeMostMoved(parts) {
    var p = mostMovedPart(parts);
    if (!p) return '';
    return p.label + ' changed the most between the two attempts. It is the first place to look when you listen back.';
  }

  return {
    compareReports: compareReports,
    describeChange: describeChange,
    mostMovedPart: mostMovedPart,
    describeMostMoved: describeMostMoved,
    CAVEAT: CAVEAT,
    SIMILAR_MAX_DIFF: SIMILAR_MAX_DIFF
  };
});
