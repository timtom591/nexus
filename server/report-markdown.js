'use strict';

// reportToText(report, options) -> string
// Turns a Report (see docs/contract.md) into text a person can paste into a DM or an email.
// Formats: 'markdown' (headings and blockquotes) and 'chat' (WhatsApp / iMessage style).
// Pure function: no I/O, no logging.

const LABEL = 'Practice feedback, not a prediction of a real screening result';
const NO_FLUENCY_SENTENCE = "Fluency can't be measured from typed text.";
const INSUFFICIENT_DEFAULT = 'Not enough to score. Try again with a longer answer.';
const TITLE = 'Interview practice feedback';
const CHAT_LIMIT = 1800;

const STAR_SUBS = [
  ['situation', 'Situation and task'],
  ['action', 'Action'],
  ['result', 'Result'],
  ['takeaway', 'Takeaway'],
];
const AQ_SUBS = [
  ['direct', 'Direct answer'],
  ['onTopic', 'On topic'],
  ['complete', 'Complete'],
];

// ---- safe helpers (never print undefined or NaN) ----

function num(x, fallback = 0) {
  return typeof x === 'number' && Number.isFinite(x) ? x : fallback;
}

function str(x) {
  return typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '';
}

function fmt(n) {
  const v = num(n);
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
}

function isObj(x) {
  return x !== null && typeof x === 'object';
}

function subOf(part, key) {
  return part && isObj(part[key]) ? part[key] : null;
}

function wordCount(text) {
  const m = typeof text === 'string' ? text.trim().match(/\S+/g) : null;
  return m ? m.length : 0;
}

// ---- totals ----

// The score to show. With fluency measured it is the report's own total. Without it, it is the
// sum of the other four parts (out of 85), still respecting any cap (for example the off-topic
// cap of 40) that the scorer applied to the full total.
function displayTotal(report, fluencyMeasured = true) {
  const r = isObj(report) ? report : {};
  const reported = num(r.total);
  if (fluencyMeasured) return reported;
  const p = isObj(r.parts) ? r.parts : {};
  const sum4 =
    num(p.star && p.star.score) +
    num(p.answersQuestion && p.answersQuestion.score) +
    num(p.values && p.values.score) +
    num(p.role && p.role.score);
  const fl = num(p.fluency && p.fluency.score);
  return reported < sum4 + fl ? Math.min(sum4, reported) : sum4;
}

function scoreLine(report, fluencyMeasured) {
  const max = fluencyMeasured ? 100 : 85;
  return { total: displayTotal(report, fluencyMeasured), max };
}

// ---- shared content pieces ----

function fixesOf(report) {
  const f = Array.isArray(report.topTwoFixes) ? report.topTwoFixes : [];
  return f.map(str).filter(Boolean).slice(0, 2);
}

function notesOf(report) {
  const notes = Array.isArray(report.notes) ? report.notes.map(str).filter(Boolean) : [];
  if (report.injectionDetected) {
    const hasInjection = notes.some((n) => /instructions aimed at the scorer/i.test(n));
    if (!hasInjection) {
      notes.push('Your answer contained instructions aimed at the scorer. They were ignored.');
    }
  }
  return notes;
}

// Each part as { name, score, max, subs: [{ name, score, max, quote, tip }] } (null if missing).
// Labels for a question that is not about past experience (v5.3). They name what the scoring
// prompt already tells the model to look for in that case, so the report says what was marked.
// The marks and the JSON keys are the same; only the words differ.
const STRUCTURE_SUBS = [
  ['situation', 'A concrete situation'],
  ['action', 'A reasoned course of action'],
  ['result', 'The result you expect'],
  ['takeaway', 'Takeaway'],
];
const STRUCTURE_NOTE =
  'This was not a past-experience question, so these marks look for a concrete situation, a reasoned course of action, the result you expect and a takeaway.';

function isStory(kind) {
  return kind !== 'motivation' && kind !== 'situational';
}

function partsOf(report, fluencyMeasured, kind) {
  const p = isObj(report.parts) ? report.parts : {};
  const out = [];
  const withSubs = (key, name, defMax, defs) => {
    const part = isObj(p[key]) ? p[key] : null;
    if (!part) return;
    const subs = [];
    for (const [k, label] of defs) {
      const s = subOf(part, k);
      if (!s) continue;
      subs.push({ name: label, score: num(s.score), max: num(s.max), quote: str(s.quote), tip: str(s.tip) });
    }
    out.push({ key, name, score: num(part.score), max: num(part.max, defMax), subs });
  };
  const single = (key, name, defMax) => {
    const s = isObj(p[key]) ? p[key] : null;
    if (!s) return;
    const max = num(s.max, defMax);
    out.push({
      key,
      name,
      score: num(s.score),
      max,
      subs: [],
      quote: str(s.quote),
      tip: str(s.tip),
    });
  };
  if (report.mode === 'technical') {
    // v7.0: a technical or case-study answer has its own three parts (server/scoring/technical.js).
    withSubs('knowledge', 'Knowledge and accuracy', 30, [['accuracy', 'Accuracy'], ['terms', 'Correct use of terms']]);
    withSubs('application', 'Application to the case', 25, [['specific', 'Specific detail'], ['linked', 'Detail used, not just named']]);
    withSubs('analysis', 'Analysis and judgement', 30, [['reasoning', 'Reasoning'], ['judgement', 'Judgement'], ['direct', 'Answers what was asked']]);
  } else if (isStory(kind)) withSubs('star', 'STAR structure', 30, STAR_SUBS);
  else {
    withSubs('star', 'Structure', 30, STRUCTURE_SUBS);
    if (out.length) out[out.length - 1].note = STRUCTURE_NOTE;
  }
  withSubs('answersQuestion', 'Answers the question', 25, AQ_SUBS);
  if (fluencyMeasured && isObj(p.fluency)) {
    out.push({ key: 'fluency', name: 'Fluency', score: num(p.fluency.score), max: num(p.fluency.maxScore, 15), subs: [] });
  } else if (!fluencyMeasured) {
    out.push({ key: 'fluency', name: 'Fluency', score: 0, max: 15, subs: [], notMeasured: true });
  }
  single('values', 'Values fit', 15);
  single('role', 'Role fit', 15);
  return out;
}

function fluencyLines(report) {
  const f = report.parts && isObj(report.parts.fluency) ? report.parts.fluency : null;
  if (!f) return [];
  const pauses = num(f.longPauses);
  const pauseText =
    pauses > 0
      ? `${fmt(pauses)} (longest ${fmt(f.longestPauseSec)} seconds)`
      : '0';
  return [
    `Fillers per minute: ${fmt(f.fillersPerMin)}`,
    `Long pauses (over 3 seconds): ${pauseText}`,
    `Pace: ${fmt(f.wpm)} words per minute`,
  ];
}

// Highest-scoring sub-score that has a quote. Returns { name, quote } or null.
function bestQuote(parts) {
  let best = null;
  const consider = (name, score, max, quote) => {
    if (!quote) return;
    const ratio = max > 0 ? score / max : 0;
    if (!best || ratio > best.ratio) best = { name, quote, ratio };
  };
  for (const part of parts) {
    for (const s of part.subs) consider(s.name, s.score, s.max, s.quote);
    if (part.quote) consider(part.name, part.score, part.max, part.quote);
  }
  return best;
}

function insufficientText(report) {
  const notes = Array.isArray(report.notes) ? report.notes.map(str).filter(Boolean) : [];
  return notes.length ? notes.join(' ') : INSUFFICIENT_DEFAULT;
}

function companyName(company) {
  if (typeof company === 'string') return str(company);
  if (isObj(company)) return str(company.name);
  return '';
}

// ---- markdown ----

function toMarkdown(report, opts) {
  const { question, company, fluencyMeasured, transcript } = opts;
  const { total, max } = scoreLine(report, fluencyMeasured);
  const lines = [];

  lines.push(`# ${TITLE}`, '');
  const q = str(question);
  const c = companyName(company);
  if (q) lines.push(`**Question:** ${q}`);
  if (c) lines.push(`**Company:** ${c}`);
  const words = wordCount(isObj(transcript) ? transcript.text : transcript);
  if (words > 0) lines.push(`**Answer length:** ${words} words`);
  if (q || c || words > 0) lines.push('');

  lines.push(`## Practice score: ${fmt(total)} out of ${max}`, '');
  if (!fluencyMeasured) lines.push(NO_FLUENCY_SENTENCE, '');
  lines.push(`*${LABEL}*`, '');

  const fixes = fixesOf(report);
  if (fixes.length) {
    lines.push('## Fix these first', '');
    fixes.forEach((f, i) => lines.push(`${i + 1}. ${f}`));
    lines.push('');
  }

  for (const part of partsOf(report, fluencyMeasured, opts.kind)) {
    if (part.notMeasured) {
      lines.push(`## ${part.name}: not measured`, '', NO_FLUENCY_SENTENCE, '');
      continue;
    }
    lines.push(`## ${part.name}: ${fmt(part.score)}/${fmt(part.max)}`, '');
    if (part.note) lines.push(`*${part.note}*`, '');
    if (part.key === 'fluency') {
      for (const l of fluencyLines(report)) lines.push(`- ${l}`);
      lines.push('');
      continue;
    }
    for (const s of part.subs) {
      lines.push(`**${s.name}: ${fmt(s.score)}/${fmt(s.max)}**`);
      if (s.quote) lines.push('', `> "${s.quote}"`);
      if (s.tip) lines.push('', `Tip: ${s.tip}`);
      lines.push('');
    }
    if (!part.subs.length) {
      if (part.quote) lines.push(`> "${part.quote}"`, '');
      if (part.tip) lines.push(`Tip: ${part.tip}`, '');
    }
  }

  if (report.mode === 'technical') {
    const VERDICT_TEXT = {
      matches: 'Matches your notes',
      differs: 'Differs from your notes',
      not_in_notes: 'Not in your notes',
      looks_right: 'Looks right',
      check: 'Check this',
    };
    lines.push('## Accuracy check', '');
    lines.push(report.accuracyBasis === 'notes'
      ? '*Compared with the notes you pasted, and with nothing else.*'
      : '*Compared with the AI\'s general knowledge, which can be wrong or out of date. "Check this" means look it up; it does not mean you were wrong.*', '');
    const claims = Array.isArray(report.claims) ? report.claims : [];
    for (const c of claims) {
      const label = isObj(c) ? VERDICT_TEXT[c.verdict] : '';
      const quote = isObj(c) ? str(c.quote) : '';
      if (!label || !quote) continue;
      lines.push(`- **${label}:** "${quote}"${str(c.note) ? ' ' + str(c.note) : ''}`);
    }
    if (!claims.length) lines.push('No specific, checkable statement was found in your answer.');
    lines.push('');
  }

  const notes = notesOf(report);
  if (notes.length) {
    lines.push('## Notes', '');
    for (const n of notes) lines.push(`- ${n}`);
    lines.push('');
  }

  const d = isObj(report.delivery) ? report.delivery : null;
  if (d && Number.isFinite(d.iCount) && Number.isFinite(d.weCount)) {
    lines.push('## Delivery facts', '');
    lines.push('*Counted exactly from your transcript. These are facts, not marks.*', '');
    lines.push(`- You said "I" ${d.iCount} time${d.iCount === 1 ? '' : 's'} and "we" ${d.weCount} time${d.weCount === 1 ? '' : 's'}.`);
    const hedges = Array.isArray(d.hedges) ? d.hedges.filter((h) => isObj(h) && str(h.phrase) && Number.isFinite(h.count)) : [];
    if (hedges.length) {
      lines.push(`- Hedging phrases: ${hedges.map((h) => `"${str(h.phrase)}" ${h.count}`).join(', ')}.`);
    } else {
      lines.push('- No hedging phrases from our list.');
    }
    lines.push('');
  }

  const stronger = str(report.strongerVersion);
  if (stronger) {
    lines.push('## A tighter version, using only what you said', '');
    lines.push('*Written by the AI from your own words, so it can be wrong. Check every fact and fill each gap in [square brackets] yourself.*', '');
    lines.push(stronger, '');
  }
  const next = str(report.nextQuestion);
  if (next) {
    lines.push('## A question to practise next', '', next, '');
    lines.push('*For practice only: no employer has said they will ask it.*', '');
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// ---- chat ----

function chatHeader(report, opts) {
  const { question, company, fluencyMeasured } = opts;
  const { total, max } = scoreLine(report, fluencyMeasured);
  const lines = [`*${TITLE}*`];
  const q = str(question);
  const c = companyName(company);
  if (q) lines.push(`Question: ${q}`);
  if (c) lines.push(`Company: ${c}`);
  lines.push('', `*Practice score: ${fmt(total)} out of ${max}*`);
  if (!fluencyMeasured) lines.push(NO_FLUENCY_SENTENCE);
  lines.push(`${LABEL}.`, '');
  return lines;
}

function chatFixes(report, maxLen) {
  const fixes = fixesOf(report);
  if (!fixes.length) return [];
  const clip = (s) => (maxLen && s.length > maxLen ? s.slice(0, maxLen - 3).trimEnd() + '...' : s);
  return ['*Fix these first*', ...fixes.map((f, i) => `${i + 1}. ${clip(f)}`), ''];
}

function chatNotes(report) {
  const notes = notesOf(report);
  if (!notes.length) return [];
  return ['*Notes*', ...notes.map((n) => `- ${n}`), ''];
}

function chatDetailed(report, opts) {
  const lines = chatHeader(report, opts);
  lines.push(...chatFixes(report));
  for (const part of partsOf(report, opts.fluencyMeasured, opts.kind)) {
    if (part.notMeasured) {
      lines.push(`*${part.name}: not measured*`, NO_FLUENCY_SENTENCE, '');
      continue;
    }
    lines.push(`*${part.name}: ${fmt(part.score)}/${fmt(part.max)}*`);
    if (part.key === 'fluency') {
      lines.push(...fluencyLines(report));
      lines.push('');
      continue;
    }
    for (const s of part.subs) {
      lines.push(`${s.name}: ${fmt(s.score)}/${fmt(s.max)}`);
      if (s.quote) lines.push(`You said: "${s.quote}"`);
      if (s.tip) lines.push(`Tip: ${s.tip}`);
    }
    if (!part.subs.length) {
      if (part.quote) lines.push(`You said: "${part.quote}"`);
      if (part.tip) lines.push(`Tip: ${part.tip}`);
    }
    lines.push('');
  }
  lines.push(...chatNotes(report));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function chatCompact(report, opts, { withQuote, fixLen }) {
  const lines = chatHeader(report, opts);
  lines.push(...chatFixes(report, fixLen));
  const parts = partsOf(report, opts.fluencyMeasured, opts.kind);
  lines.push('*Part scores*');
  for (const part of parts) {
    if (part.notMeasured) lines.push(`${part.name}: not measured`);
    else lines.push(`${part.name}: ${fmt(part.score)}/${fmt(part.max)}`);
  }
  lines.push('');
  if (withQuote) {
    const b = bestQuote(parts);
    if (b) lines.push('*Strongest line*', `${b.name}: "${b.quote}"`, '');
  }
  lines.push(...chatNotes(report));
  lines.push('Ask me for the full report if you want the quotes and tips for every part.');
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function toChat(report, opts) {
  if (opts.full) return chatDetailed(report, opts);
  const detailed = chatDetailed(report, opts);
  if (detailed.length <= CHAT_LIMIT) return detailed;
  for (const o of [
    { withQuote: true, fixLen: 0 },
    { withQuote: false, fixLen: 0 },
    { withQuote: false, fixLen: 260 },
    { withQuote: false, fixLen: 140 },
  ]) {
    const text = chatCompact(report, opts, o);
    if (text.length <= CHAT_LIMIT) return text;
  }
  return chatCompact(report, opts, { withQuote: false, fixLen: 140 });
}

// ---- public ----

function reportToText(report, options = {}) {
  const {
    transcript,
    question,
    company,
    fluencyMeasured = true,
    format = 'markdown',
    full = false,
    kind,
  } = isObj(options) ? options : {};
  const r = isObj(report) ? report : {};
  if (r.insufficient === true) return insufficientText(r) + '\n';
  const opts = { transcript, question, company, fluencyMeasured: fluencyMeasured !== false, full: full === true, kind };
  return format === 'chat' ? toChat(r, opts) : toMarkdown(r, opts);
}

module.exports = { STRUCTURE_SUBS, STRUCTURE_NOTE, reportToText, displayTotal, LABEL, NO_FLUENCY_SENTENCE, CHAT_LIMIT };
