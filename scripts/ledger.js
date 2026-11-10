#!/usr/bin/env node
'use strict';

// Count pilot progress from your private tracking CSV. Reads one file, prints numbers.
// It sends nothing, contacts nobody and never writes a file.
//
// Usage:
//   node scripts/ledger.js <file.csv> [--today YYYY-MM-DD] [--json]
//
// CSV header (any column order, all nine required):
//   initials,first_contacted,replied,tried_it,second_go,paid,last_action,next_follow_up,notes
// Dates are YYYY-MM-DD. Yes/no columns accept yes/no/y/n/true/false/1/0 (any case); blank means no.
// `initials` is 1 to 4 letters only. Names, emails and phone numbers are rejected.
//
// Exit codes: 0 done, 2 missing file, bad arguments or bad data (the message names the row).

const fs = require('node:fs');
const path = require('node:path');

const COLUMNS = [
  'initials',
  'first_contacted',
  'replied',
  'tried_it',
  'second_go',
  'paid',
  'last_action',
  'next_follow_up',
  'notes',
];
const BOOL_COLUMNS = ['replied', 'tried_it', 'second_go', 'paid'];
const DATE_COLUMNS = ['first_contacted', 'last_action', 'next_follow_up'];
const TRUE_WORDS = new Set(['yes', 'y', 'true', '1']);
const FALSE_WORDS = new Set(['no', 'n', 'false', '0']);

const DEADLINE = '2026-12-07';
const TARGET_PAID = 20;
const TARGET_REPEAT = 100;
const NUDGE_AFTER_DAYS = 3;
const DAY_MS = 86400000;

const REMINDER = 'This file is your private notes. Keep it out of git and keep initials only.';
const USAGE = 'Usage: node scripts/ledger.js <file.csv> [--today YYYY-MM-DD] [--json]';

class UserError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.exitCode = code;
  }
}

// ---------- CSV ----------

// Returns an array of records (arrays of strings). Handles a UTF-8 BOM, CRLF or LF,
// quoted fields, commas, doubled quotes and line breaks inside quotes.
function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const records = [];
  let record = [];
  let field = '';
  let inQuotes = false;
  let wasQuoted = false;
  const endField = () => {
    record.push(field);
    field = '';
    wasQuoted = false;
  };
  const endRecord = () => {
    endField();
    records.push(record);
    record = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"' && field === '' && !wasQuoted) {
      inQuotes = true;
      wasQuoted = true;
    } else if (c === ',') {
      endField();
    } else if (c === '\r') {
      if (text[i + 1] === '\n') i++;
      endRecord();
    } else if (c === '\n') {
      endRecord();
    } else {
      field += c;
    }
  }
  if (inQuotes) throw new UserError('The file has a quoted field that never closes. Check for a stray quote mark.');
  if (field !== '' || wasQuoted || record.length) endRecord();
  // Drop completely blank lines.
  return records.filter((r) => !(r.length === 1 && r[0].trim() === ''));
}

// ---------- Dates ----------

function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return ms;
}

function todayLocal() {
  const n = new Date();
  const p = (v) => String(v).padStart(2, '0');
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
}

function daysBetween(fromMs, toMs) {
  return Math.round((toMs - fromMs) / DAY_MS);
}

// ---------- Validation ----------

function checkInitials(value, row) {
  const v = value.trim();
  const fail = (what) => {
    throw new UserError(`Row ${row}: the initials column ${what}. Use 1 to 4 letters only, like AB.`);
  };
  if (v === '') fail('is empty');
  if (/^[A-Za-z]{1,4}$/.test(v)) return v.toUpperCase();
  if (v.includes('@')) fail('looks like an email address');
  const digits = (v.match(/\d/g) || []).length;
  if (digits >= 5 || /^\+?[\d\s().-]+$/.test(v)) fail('looks like a phone number');
  if (digits > 0) fail('has numbers in it');
  if (/\s/.test(v) || /^[A-Za-z][A-Za-z'’.-]*$/.test(v)) fail('looks like a name');
  fail('has characters other than letters');
  return v;
}

function parseBool(value, column, row) {
  const v = value.trim().toLowerCase();
  if (v === '') return false;
  if (TRUE_WORDS.has(v)) return true;
  if (FALSE_WORDS.has(v)) return false;
  throw new UserError(`Row ${row}: "${column}" must be yes or no (also y, n, true, false, 1, 0), or blank.`);
}

function parseDateField(value, column, row) {
  const v = value.trim();
  if (v === '') return null;
  const ms = parseDate(v);
  if (ms === null) throw new UserError(`Row ${row}: "${column}" must be a real date as YYYY-MM-DD, or blank.`);
  return { text: v, ms };
}

// Turns CSV text into checked rows. Row numbers count the header as row 1.
function loadLedger(text) {
  const records = parseCsv(text);
  if (!records.length) throw new UserError('The file is empty. It needs a header row: ' + COLUMNS.join(','));
  const header = records[0].map((h) => h.trim().toLowerCase());
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) {
    throw new UserError(`Row 1: the header is missing: ${missing.join(', ')}. Expected: ${COLUMNS.join(',')}`);
  }
  const index = Object.fromEntries(COLUMNS.map((c) => [c, header.indexOf(c)]));

  const rows = [];
  for (let r = 1; r < records.length; r++) {
    const rec = records[r];
    const row = r + 1;
    if (rec.length > header.length) {
      throw new UserError(`Row ${row}: has ${rec.length} fields but the header has ${header.length}. Quote any notes that contain commas.`);
    }
    const get = (c) => (rec[index[c]] === undefined ? '' : rec[index[c]]);
    const entry = { row, initials: checkInitials(get('initials'), row), notes: get('notes').trim() };
    for (const c of DATE_COLUMNS) entry[c] = parseDateField(get(c), c, row);
    for (const c of BOOL_COLUMNS) entry[c] = parseBool(get(c), c, row);
    rows.push(entry);
  }
  return rows;
}

// ---------- Numbers ----------

function pct(num, den) {
  return den === 0 ? null : Math.round((num / den) * 100);
}

function fmtPct(v) {
  return v === null ? 'n/a' : `${v}%`;
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

function pace(count, target, daysLeft) {
  const remaining = Math.max(0, target - count);
  let perWeek = null;
  if (remaining === 0) perWeek = 0;
  else if (daysLeft > 0) perWeek = Math.round(((remaining * 7) / daysLeft) * 10) / 10;
  return { remaining, perWeek };
}

function followUps(rows, todayMs) {
  const list = [];
  for (const p of rows) {
    const reasons = [];
    let overdue = -Infinity;
    const add = (reason, days) => {
      reasons.push(reason);
      overdue = Math.max(overdue, days);
    };
    if (p.next_follow_up && p.next_follow_up.ms <= todayMs) {
      const d = daysBetween(p.next_follow_up.ms, todayMs);
      add(d === 0 ? 'follow-up date is today' : `follow-up date was ${p.next_follow_up.text}`, d);
    }
    const since = p.last_action || p.first_contacted;
    if (since) {
      const age = daysBetween(since.ms, todayMs);
      if (age >= NUDGE_AFTER_DAYS) {
        if (p.replied && !p.tried_it) add(`replied but has not tried it (${plural(age, 'day', 'days')} since last action)`, age - NUDGE_AFTER_DAYS);
        if (p.tried_it && !p.second_go) add(`tried it but no second go yet (${plural(age, 'day', 'days')} since last action)`, age - NUDGE_AFTER_DAYS);
      }
    }
    if (reasons.length) list.push({ initials: p.initials, row: p.row, reason: reasons.join('; '), daysOverdue: overdue });
  }
  list.sort((a, b) => b.daysOverdue - a.daysOverdue || a.row - b.row);
  return list;
}

function summarise(rows, todayText) {
  const todayMs = parseDate(todayText);
  const deadlineMs = parseDate(DEADLINE);
  const daysLeft = daysBetween(todayMs, deadlineMs);

  const funnel = {
    contacted: rows.filter((p) => p.first_contacted || p.replied || p.tried_it || p.second_go || p.paid).length,
    replied: rows.filter((p) => p.replied).length,
    triedIt: rows.filter((p) => p.tried_it).length,
    secondGo: rows.filter((p) => p.second_go).length,
    paid: rows.filter((p) => p.paid).length,
  };
  const conversion = {
    contactedToReplied: pct(funnel.replied, funnel.contacted),
    repliedToTriedIt: pct(funnel.triedIt, funnel.replied),
    triedItToSecondGo: pct(funnel.secondGo, funnel.triedIt),
    secondGoToPaid: pct(funnel.paid, funnel.secondGo),
  };
  const progress = {
    paid: { count: funnel.paid, target: TARGET_PAID, percent: pct(funnel.paid, TARGET_PAID) },
    repeatUsers: { count: funnel.secondGo, target: TARGET_REPEAT, percent: pct(funnel.secondGo, TARGET_REPEAT) },
  };
  return {
    today: todayText,
    deadline: DEADLINE,
    daysLeft,
    people: rows.length,
    funnel,
    conversion,
    progress,
    pace: {
      paid: pace(funnel.paid, TARGET_PAID, daysLeft),
      repeatUsers: pace(funnel.secondGo, TARGET_REPEAT, daysLeft),
    },
    followUps: followUps(rows, todayMs).map(({ initials, reason, daysOverdue }) => ({ initials, reason, daysOverdue })),
  };
}

// ---------- Output ----------

function paceLine(label, p, daysLeft) {
  if (p.remaining === 0) return `${label}: target reached.`;
  if (daysLeft <= 0) return `${label}: ${p.remaining} short and the deadline has passed.`;
  return `${label}: ${p.remaining} to go, about ${p.perWeek} per week.`;
}

function render(s) {
  const f = s.funnel;
  const c = s.conversion;
  const lines = [];
  lines.push(`Pilot tracker as of ${s.today} (${plural(s.people, 'person', 'people')} in the file)`);
  lines.push('');
  lines.push('Funnel');
  lines.push(`  Contacted:  ${f.contacted}`);
  lines.push(`  Replied:    ${f.replied}`);
  lines.push(`  Tried it:   ${f.triedIt}`);
  lines.push(`  Second go:  ${f.secondGo}`);
  lines.push(`  Paid:       ${f.paid}`);
  lines.push('');
  lines.push('Conversion');
  lines.push(`  Contacted to replied:  ${fmtPct(c.contactedToReplied)}`);
  lines.push(`  Replied to tried it:   ${fmtPct(c.repliedToTriedIt)}`);
  lines.push(`  Tried it to second go: ${fmtPct(c.triedItToSecondGo)}`);
  lines.push(`  Second go to paid:     ${fmtPct(c.secondGoToPaid)}`);
  lines.push('');
  lines.push('Kill rule: about 20 paying users OR about 100 repeat users by 7 Dec 2026');
  const pg = s.progress;
  lines.push(
    `Paid: ${pg.paid.count} of about ${pg.paid.target} (${pg.paid.percent}%). ` +
      `Repeat users: ${pg.repeatUsers.count} of about ${pg.repeatUsers.target} (${pg.repeatUsers.percent}%).`,
  );
  lines.push('');
  if (s.daysLeft > 0) {
    lines.push(`Days left until 7 Dec 2026: ${s.daysLeft} (${Math.round((s.daysLeft / 7) * 10) / 10} weeks)`);
  } else if (s.daysLeft === 0) {
    lines.push('7 Dec 2026 is today.');
  } else {
    lines.push(`7 Dec 2026 was ${plural(-s.daysLeft, 'day', 'days')} ago.`);
  }
  lines.push('Pace needed');
  lines.push('  ' + paceLine('Paying users', s.pace.paid, s.daysLeft));
  lines.push('  ' + paceLine('Repeat users', s.pace.repeatUsers, s.daysLeft));
  lines.push('');
  lines.push('Follow up (most overdue first)');
  if (!s.followUps.length) {
    lines.push('  Nobody to follow up today.');
  } else {
    for (const u of s.followUps) {
      const od = u.daysOverdue === 0 ? 'due today' : `${plural(u.daysOverdue, 'day', 'days')} overdue`;
      lines.push(`  ${u.initials}  ${od}  ${u.reason}`);
    }
  }
  return lines.join('\n') + '\n';
}

// ---------- CLI ----------

function parseArgs(argv) {
  const opts = { file: null, today: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') {
      opts.json = true;
    } else if (a === '--today') {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new UserError(`--today needs a value like 2026-11-10.\n${USAGE}`);
      if (parseDate(v) === null) throw new UserError(`--today must be a real date as YYYY-MM-DD.`);
      opts.today = v;
      i++;
    } else if (a.startsWith('--')) {
      throw new UserError(`Unknown option ${a}.\n${USAGE}`);
    } else if (opts.file === null) {
      opts.file = a;
    } else {
      throw new UserError(`Only one file at a time.\n${USAGE}`);
    }
  }
  if (opts.file === null) throw new UserError(`Give me a CSV file.\n${USAGE}`);
  return opts;
}

function main(argv, io = {}) {
  const stdout = io.stdout || ((s) => process.stdout.write(s));
  const stderr = io.stderr || ((s) => process.stderr.write(s));

  const opts = parseArgs(argv);
  stderr(REMINDER + '\n');

  let text;
  try {
    text = fs.readFileSync(path.resolve(opts.file), 'utf8');
  } catch {
    throw new UserError(`Could not read the file: ${opts.file}`);
  }
  const rows = loadLedger(text);
  const summary = summarise(rows, opts.today || todayLocal());
  stdout(opts.json ? JSON.stringify(summary, null, 2) + '\n' : render(summary));
  return 0;
}

module.exports = { main, parseArgs, parseCsv, loadLedger, summarise, followUps, DEADLINE };

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UserError) {
      process.stderr.write(err.message + '\n');
      process.exitCode = err.exitCode;
    } else {
      process.stderr.write('Unexpected error.\n');
      process.exitCode = 1;
    }
  }
}
