'use strict';

// Makes the "we keep nothing" claim checkable. Two parts:
//  1. A static scan of server/**/*.js (scanSources) that fails on filesystem writes, database or
//     storage clients, unexpected network destinations, direct stdout/stderr use, console.*
//     calls that mention request or answer data, and env values in output. The same scanner covers
//     scripts/**/*.js (scanScripts) with a scripts profile: printing the operator's report is allowed,
//     and the few findings that are fine are listed one by one in SCRIPT_ALLOWLIST. The scanner is
//     tested against planted violations for both.
//  2. A runtime check: send requests containing a unique marker through the real HTTP server and
//     assert the marker never reaches stdout or stderr.
//
// This proves something about THIS app's code only. It cannot see the host, OpenAI or Anthropic.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createServer } = require('../server/index');
const { createLimiter } = require('../server/limits');

const SERVER_DIR = path.join(__dirname, '..', 'server');
const SCRIPTS_DIR = path.join(__dirname, '..', 'scripts');

// ---------------------------------------------------------------------------------------------
// Allow-list. Everything the scanner tolerates is listed here, with the reason.
// ---------------------------------------------------------------------------------------------

// Reading is never flagged: server/index.js reads data/*.json (questions, companies) and public/
// files (static pages), which holds no user data. Only write-type calls are rules.

// console.* may mention the error code or HTTP status of a failure ("transcription failed (PROVIDER_HTTP)").
// These are fixed provider codes set by our own code, never user content. Only these exact property
// reads on an error-like variable are removed before the identifier check, so a bare `code` (a pass
// code) or `err.message` is still treated as sensitive/unknown.
const ALLOWED_ERROR_PROPS = /\b(?:err|error|e)\s*\.\s*(?:code|status)\b/g;

// The only outside web addresses server code may contain. Anything else could be a place data is sent
// to be stored. Interpolated hosts (`http://${host}`) cannot be resolved statically and are skipped;
// the only one is the startup banner, which prints our own listen address.
const ALLOWED_HOSTS = new Map([
  ['api.openai.com', 'transcription provider (OpenAI Whisper), named on the privacy page'],
  ['api.anthropic.com', 'scoring provider (Anthropic), named on the privacy page'],
  ['localhost', 'base for parsing the request URL with new URL(); never contacted'],
  ['127.0.0.1', 'loopback only'],
]);

// Words that mark request or answer data. An identifier is split into words (audioBase64 ->
// audio, base64) and flagged when any word is in this set. Used for console.* arguments only.
const SENSITIVE_WORDS = new Set([
  'body', 'transcript', 'audio', 'text', 'code', 'passcode', 'pass', 'header', 'headers', 'req', 'request',
  'raw', 'payload', 'buffer', 'chunk', 'chunks', 'input', 'data', 'question', 'answer', 'report',
  'description', 'jobdescription', 'jd', 'notes', 'casestudy', 'values', 'companyvalues', 'company', 'key', 'secret', 'token', 'cookie', 'authorization',
]);

// ---------------------------------------------------------------------------------------------
// scripts/ profile. Scripts are run by the operator from a terminal, so printing the report they
// asked for is their job. Differences from server/:
//  - process.stdout.write / process.stderr.write calls are allowed, but their arguments get the same
//    sensitive-data check as console.* (in server/ any stdout/stderr use fails).
//  - Naming a print function (`log = console.log`, `const stdout = (s) => process.stdout.write(s)`)
//    is allowed, and calls through that name get the same check. Any other console aliasing fails.
//  - A few more sensitive words (quotes, CSV rows and notes from the private ledger, env).
// Everything else (fs writes, databases, unknown hosts, env values in output) is the same as server/.
// ---------------------------------------------------------------------------------------------

const SCRIPT_EXTRA_WORDS = [
  'env', 'quote', 'quotes', 'excerpt', 'transcripts', 'answers', 'notes', 'note', 'row', 'rows', 'csv',
  'keys', 'secrets', 'tokens', 'codes',
];
const SCRIPT_SENSITIVE_WORDS = new Set([...SENSITIVE_WORDS, ...SCRIPT_EXTRA_WORDS]);

// The only scripts/ findings tolerated. Each entry is one occurrence: the file, the rule, the exact
// call (whitespace collapsed, comments removed, string contents kept) and why it is fine. An entry
// matches at most once, only in its own file, and an entry that no longer matches fails the test,
// so moving, copying or editing an allowed call needs a fresh review here.
const SCRIPT_ALLOWLIST = [
  {
    file: 'scripts/score-file.js',
    rule: 'fs-write',
    call: "fs.writeFileSync(path.resolve(opts.out), text, 'utf8')",
    reason: 'score-file.js --out: operator explicitly asked for the report file; it is the same report printed to stdout',
  },
  {
    file: 'scripts/score-file.js',
    rule: 'output-sensitive',
    call: "stdout(text.endsWith('\\n') ? text : text + '\\n')",
    reason: 'score-file.js prints the report the operator asked for to stdout (text is the report, not a log)',
  },
  {
    file: 'scripts/score-file.js',
    rule: 'output-sensitive',
    call:
      "stderr(`Providers: transcription ${isText ? 'not used (typed answer)' : tr.mode}, scoring ${llm.mode}.` + " +
      "(demo ? ' DEMO output: sample scores, not a real score of this answer.' : '') + '\\n', )",
    reason: 'score-file.js provider-mode note; isText is a boolean that picks a fixed phrase',
  },
  {
    file: 'scripts/consistency.js',
    rule: 'output-sensitive',
    call: "log(`Providers: transcription ${isVoiceNote ? tr.mode : 'not used (typed answer)'}, scoring ${llm.mode}.`)",
    reason: 'consistency.js provider-mode note; isVoiceNote is a boolean that picks a fixed phrase or the mode name',
  },
  {
    file: 'scripts/consistency.js',
    rule: 'output-sensitive',
    call: 'log(advice.text)',
    reason: 'consistency.js prints fixed threshold advice built from part spreads (thresholdAdvice), not answer text',
  },
  {
    file: 'scripts/first-run.js',
    rule: 'fs-write',
    call: "fs.writeFileSync(path.join(path.resolve(opts.reports), `first-run-${i + 1}-${role}.md`), text, 'utf8')",
    reason: 'first-run.js --reports: operator explicitly asked for the reports of their own test recordings, to read before anyone else sees the product; the script tells them to delete the files afterwards',
  },
];

// ---------------------------------------------------------------------------------------------
// Rule tables
// ---------------------------------------------------------------------------------------------

// Write-type fs names that are unambiguous on their own (flagged even when destructured).
const FS_BARE = [
  'writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'createWriteStream', 'copyFile',
  'copyFileSync', 'mkdir', 'mkdirSync', 'mkdtemp', 'mkdtempSync', 'renameSync', 'truncateSync',
  'ftruncateSync', 'writeSync', 'writevSync', 'cpSync', 'symlinkSync', 'linkSync',
];
// Names that are common words elsewhere (a text `truncate` helper, `res.write`), so only flagged as
// members of an fs object (fs.rename, fsp.truncate, fs.promises.cp ...).
const FS_MEMBER = ['rename', 'truncate', 'ftruncate', 'write', 'writev', 'cp', 'symlink', 'link'];
const FS_MODULE = '[\'"](?:node:)?fs(?:\\/promises)?[\'"]';

const STORAGE_CLIENTS = new RegExp(
  '^(?:node:)?sqlite$|^(?:pg|pg-promise|postgres|mysql2?|mongodb|mongoose|redis|ioredis|sqlite3?|' +
    'better-sqlite3|knex|sequelize|typeorm|prisma|nedb|lowdb|level|levelup|memcached|cassandra-driver|' +
    'couchbase|nano|dynamoose|aws-sdk|cloudinary|libsql|firebase|firebase-admin)$|' +
    '^(?:@redis|@aws-sdk|@google-cloud|@azure|@supabase|@firebase|@upstash|@planetscale|@neondatabase|' +
    '@libsql|@elastic|@prisma)\\/|^pouchdb|^firebase\\/|^@vercel\\/(?:blob|kv|postgres)',
);

const WRITE_FLAG =
  /['"`](?:r[s]?\+|[wa][xs]{0,2}\+?)['"`]|\bO_(?:WRONLY|RDWR|APPEND|CREAT|TRUNC|EXCL)\b/;

// ---------------------------------------------------------------------------------------------
// Scanner
// ---------------------------------------------------------------------------------------------

const REGEX_PREV_WORDS = new Set([
  'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'void', 'delete', 'throw', 'new', 'instanceof',
  'yield', 'await',
]);
const REGEX_PREV_CHARS = '(,=:[!&|?{};+-*%<>~^';

// Returns two strings the same length as the source (so indexes and line numbers line up):
//   keep: comments blanked, string contents kept (for module names, URLs, open() flags)
//   mask: comments, string contents, template text and regex bodies blanked; code inside ${...} kept
function scrub(src) {
  const keep = src.split('');
  const mask = src.split('');
  const blank = (arr, from, to) => {
    for (let k = from; k < to && k < arr.length; k++) if (arr[k] !== '\n' && arr[k] !== '\r') arr[k] = ' ';
  };
  const stack = [{ type: 'code', depth: 0 }];
  const n = src.length;
  let lastSig = '';
  let lastWord = '';
  let i = 0;
  while (i < n) {
    const top = stack[stack.length - 1];
    const ch = src[i];
    if (top.type === 'tpl') {
      if (ch === '\\') {
        blank(mask, i, i + 2);
        i += 2;
      } else if (ch === '`') {
        stack.pop();
        lastSig = '`';
        i++;
      } else if (ch === '$' && src[i + 1] === '{') {
        stack.push({ type: 'code', depth: 0 });
        lastSig = '{';
        lastWord = '';
        i += 2;
      } else {
        blank(mask, i, i + 1);
        i++;
      }
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      let j = src.indexOf('\n', i);
      if (j < 0) j = n;
      blank(keep, i, j);
      blank(mask, i, j);
      i = j;
    } else if (ch === '/' && src[i + 1] === '*') {
      let j = src.indexOf('*/', i + 2);
      j = j < 0 ? n : j + 2;
      blank(keep, i, j);
      blank(mask, i, j);
      i = j;
    } else if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < n && src[j] !== ch && src[j] !== '\n') {
        if (src[j] === '\\') j++;
        j++;
      }
      blank(mask, i + 1, j);
      i = j + 1;
      lastSig = ch;
      lastWord = '';
    } else if (ch === '`') {
      stack.push({ type: 'tpl' });
      lastWord = '';
      i++;
    } else if (ch === '/') {
      const regexOk =
        lastSig === '' ||
        REGEX_PREV_CHARS.includes(lastSig) ||
        (/[\w$]/.test(lastSig) && REGEX_PREV_WORDS.has(lastWord));
      if (regexOk) {
        let j = i + 1;
        let inClass = false;
        while (j < n && src[j] !== '\n') {
          const c = src[j];
          if (c === '\\') {
            j += 2;
            continue;
          }
          if (c === '[') inClass = true;
          else if (c === ']') inClass = false;
          else if (c === '/' && !inClass) break;
          j++;
        }
        blank(mask, i + 1, j);
        j++;
        while (j < n && /[a-z]/i.test(src[j])) j++;
        i = j;
        lastSig = ')';
      } else {
        lastSig = '/';
        i++;
      }
      lastWord = '';
    } else if (ch === '{') {
      top.depth++;
      lastSig = '{';
      lastWord = '';
      i++;
    } else if (ch === '}') {
      if (top.depth === 0 && stack.length > 1) {
        stack.pop();
        lastSig = ')';
      } else {
        if (top.depth > 0) top.depth--;
        lastSig = '}';
      }
      lastWord = '';
      i++;
    } else if (/\s/.test(ch)) {
      i++;
    } else if (/[\w$]/.test(ch)) {
      let j = i;
      while (j < n && /[\w$]/.test(src[j])) j++;
      lastWord = src.slice(i, j);
      lastSig = 'a';
      i = j;
    } else {
      lastSig = ch;
      lastWord = '';
      i++;
    }
  }
  return { keep: keep.join(''), mask: mask.join('') };
}

function lineOf(text, index) {
  let line = 1;
  for (let k = 0; k < index && k < text.length; k++) if (text[k] === '\n') line++;
  return line;
}

function snippetAt(text, index) {
  const start = text.lastIndexOf('\n', index - 1) + 1;
  let end = text.indexOf('\n', index);
  if (end < 0) end = text.length;
  return text.slice(start, end).trim().slice(0, 140);
}

// Names that refer to the fs module in this file (fs, fsp, fs.promises aliases, destructured names).
function fsNames(keep) {
  const objs = new Set(['fs', 'fsp', 'fsPromises']);
  const bare = new Set();
  const decl = '(?:const|let|var)\\s+';
  const req = `=\\s*(?:await\\s+)?require\\(\\s*${FS_MODULE}\\s*\\)`;
  for (const m of keep.matchAll(new RegExp(`${decl}([A-Za-z_$][\\w$]*)\\s*${req}`, 'g'))) objs.add(m[1]);
  for (const m of keep.matchAll(new RegExp(`import\\s+(?:\\*\\s+as\\s+)?([A-Za-z_$][\\w$]*)\\s+from\\s+${FS_MODULE}`, 'g'))) {
    objs.add(m[1]);
  }
  for (const m of keep.matchAll(new RegExp(`${decl}([A-Za-z_$][\\w$]*)\\s*=\\s*(?:${[...objs].join('|')})\\s*\\.\\s*promises\\b`, 'g'))) {
    objs.add(m[1]);
  }
  for (const m of keep.matchAll(new RegExp(`${decl}\\{([^}]*)\\}\\s*${req}`, 'g'))) {
    for (const part of m[1].split(',')) {
      const [orig, alias] = part.split(':').map((s) => s.trim());
      if (!orig) continue;
      if (orig === 'promises') objs.add(alias || orig);
      else bare.add(alias || orig);
    }
  }
  return { objs: [...objs], bare };
}

// Finds the text between the parenthesis at openIndex and its match (mask view, so strings are blanked).
function argsFrom(mask, openIndex) {
  let depth = 0;
  for (let k = openIndex; k < mask.length; k++) {
    if (mask[k] === '(') depth++;
    else if (mask[k] === ')') {
      depth--;
      if (depth === 0) return mask.slice(openIndex + 1, k);
    }
  }
  return mask.slice(openIndex + 1);
}

function wordsOf(identifier) {
  return identifier
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[_\s$]+/)
    .filter(Boolean);
}

// Presence tests on an env value print true/false or a fixed phrase, never the value:
// !process.env.X, Boolean(process.env.X), process.env.X ? 'set' : 'missing', 'X' in process.env.
const ENV_MEMBER = 'process\\s*\\.\\s*env\\s*(?:\\.\\s*[\\w$]+|\\[[^\\]]*\\])';
const ENV_PRESENCE = new RegExp(
  `(?:!+\\s*|\\bBoolean\\s*\\(\\s*)${ENV_MEMBER}|${ENV_MEMBER}\\s*\\?(?![.?])|['"][^'"\\n]*['"]\\s+in\\s+process\\s*\\.\\s*env\\b`,
  'g',
);
const ENV_REF = /\bprocess\s*\.\s*env\b/;

// Text of the call that starts at index (callee through its closing parenthesis), comments removed,
// strings kept, whitespace collapsed. Used to match SCRIPT_ALLOWLIST entries exactly.
function callTextAt(keep, mask, index) {
  // Include the object the call is made on (fs.writeFileSync, not just writeFileSync).
  for (let m; (m = /([A-Za-z_$][\w$]*\s*\.\s*)$/.exec(mask.slice(Math.max(0, index - 80), index))); ) index -= m[1].length;
  const open = mask.indexOf('(', index);
  if (open < 0) return snippetAt(keep, index);
  let depth = 0;
  let end = mask.length - 1;
  for (let k = open; k < mask.length; k++) {
    if (mask[k] === '(') depth++;
    else if (mask[k] === ')' && --depth === 0) {
      end = k;
      break;
    }
  }
  return keep.slice(index, end + 1).replace(/\s+/g, ' ').replace(/\(\s/g, '(').trim();
}

// profile 'server' (default) or 'scripts'; see the scripts/ profile notes above.
function scanOne({ name, source }, profile = 'server') {
  const isScripts = profile === 'scripts';
  const words = isScripts ? SCRIPT_SENSITIVE_WORDS : SENSITIVE_WORDS;
  const out = [];
  const { keep, mask } = scrub(String(source));
  const add = (rule, index, text, detail) =>
    out.push({ file: name, line: lineOf(source, index), rule, snippet: detail || snippetAt(text, index), call: callTextAt(keep, mask, index) });

  // fs-write: filesystem writes, appends, directory creation, renames.
  const { objs, bare } = fsNames(keep);
  const bareNames = new Set(FS_BARE);
  for (const b of bare) if (FS_MEMBER.includes(b) || FS_BARE.includes(b)) bareNames.add(b);
  const objAlt = objs.map((o) => o.replace(/[$]/g, '\\$')).join('|');
  const memberAlt = FS_MEMBER.join('|');
  const bareRe = new RegExp(`\\b(?:${[...bareNames].join('|')})\\b`, 'g');
  const memberRe = new RegExp(`\\b(?:${objAlt})\\s*\\.\\s*(?:promises\\s*\\.\\s*)?(?:${memberAlt})\\b`, 'g');
  const requireMemberRe = new RegExp(`require\\(\\s*${FS_MODULE}\\s*\\)\\s*\\.\\s*(?:promises\\s*\\.\\s*)?(?:${memberAlt})\\b`, 'g');
  for (const m of mask.matchAll(bareRe)) add('fs-write', m.index, mask);
  for (const m of mask.matchAll(memberRe)) add('fs-write', m.index, mask);
  for (const m of keep.matchAll(requireMemberRe)) add('fs-write', m.index, keep);

  // fs-open-write: fs.open / openSync with a write flag.
  const openRe = new RegExp(
    `(?:\\b(?:${objAlt})\\s*\\.\\s*(?:promises\\s*\\.\\s*)?|\\b(?=openSync\\b|open\\b))open(?:Sync)?\\s*\\(([^)]*)\\)`,
    'g',
  );
  for (const m of keep.matchAll(openRe)) {
    const isMember = /\./.test(m[0].split('open')[0]);
    if (!isMember && !bare.has('open') && !bare.has('openSync')) continue;
    if (WRITE_FLAG.test(m[1])) add('fs-open-write', m.index, keep);
  }

  // storage-client: databases and hosted storage.
  const modRe = /(?:\brequire\s*\(\s*|\bimport\s*\(\s*|\bfrom\s+|\bimport\s+)['"]([^'"]+)['"]/g;
  for (const m of keep.matchAll(modRe)) {
    if (STORAGE_CLIENTS.test(m[1])) add('storage-client', m.index, keep, `module "${m[1]}"`);
  }

  // foreign-url: a web address that is not on the allow-list could be a storage or logging endpoint.
  for (const m of keep.matchAll(/\bhttps?:\/\/([^\s/'"`:?#\\)]*)/gi)) {
    const host = m[1].toLowerCase();
    if (!host || host.startsWith('$')) continue;
    if (!ALLOWED_HOSTS.has(host)) add('foreign-url', m.index, keep, `host "${host}"`);
  }

  // Output calls whose arguments are checked: console.*( always; in scripts/ also
  // process.stdout/stderr.write( and calls through a named print function.
  const sinks = [];
  for (const m of mask.matchAll(/\bconsole\s*\.\s*\w+\s*\(/g)) sinks.push({ m, rule: 'console-sensitive' });

  // stdio: in server/, writing to stdout or stderr directly bypasses the console check.
  const stdioRe = /\bprocess\s*\.\s*(?:stdout|stderr)\b(\s*\.\s*write\s*\()?/g;
  for (const m of mask.matchAll(stdioRe)) {
    if (isScripts && m[1]) sinks.push({ m, rule: 'output-sensitive' });
    else if (!(isScripts && isPrinterDecl(mask, m.index))) add('stdio', m.index, mask);
  }

  // Named print functions (scripts/ only): `log = console.log` or `const out = ... process.stdout ...`.
  const printers = new Set();
  const consoleAliasAt = new Set();
  if (isScripts) {
    for (const m of mask.matchAll(/([A-Za-z_$][\w$]*)\s*=\s*(console\s*\.\s*\w+)\b(?!\s*[.(])/g)) {
      printers.add(m[1]);
      consoleAliasAt.add(m.index + m[0].indexOf(m[2]));
    }
    for (const m of mask.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=[^;\n]*\bprocess\s*\.\s*(?:stdout|stderr)\b/g)) {
      printers.add(m[1]);
    }
    if (printers.size) {
      const callRe = new RegExp(`(?<![\\w$.])(?:${[...printers].map((p) => p.replace(/[$]/g, '\\$')).join('|')})\\s*\\(`, 'g');
      for (const m of mask.matchAll(callRe)) sinks.push({ m, rule: 'output-sensitive' });
    }
  }

  // console-alias: passing console.* around would dodge the argument check.
  for (const m of mask.matchAll(/\bconsole\b(?!\s*\.\s*\w+\s*\()/g)) {
    if (!consoleAliasAt.has(m.index)) add('console-alias', m.index, mask);
  }

  // env-print: an env value (API key, secret, token ...) in output. Presence tests are fine.
  // console-sensitive / output-sensitive: output arguments that mention request or answer data.
  for (const { m, rule } of sinks) {
    const args = argsFrom(mask, m.index + m[0].length - 1).replace(ALLOWED_ERROR_PROPS, '').replace(ENV_PRESENCE, '');
    if (ENV_REF.test(args)) add('env-print', m.index, mask, `${m[0].trim()}...) prints a process.env value`);
    const hits = [];
    for (const id of args.replace(/\bprocess\s*\.\s*env\b/g, '').match(/[A-Za-z_$][\w$]*/g) || []) {
      if (wordsOf(id).some((w) => words.has(w))) hits.push(id);
    }
    if (hits.length) add(rule, m.index, mask, `${m[0].trim()}...) mentions ${[...new Set(hits)].join(', ')}`);
  }
  return out;
}

// True when the process.stdout/stderr at index is inside a print-function declaration such as
// `const stdout = io.stdout || ((s) => process.stdout.write(s))` (scripts/ only; its calls are checked).
function isPrinterDecl(mask, index) {
  const lineStart = mask.lastIndexOf('\n', index - 1) + 1;
  return /\b(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=[^;]*$/.test(mask.slice(lineStart, index));
}

// files: [{ name, source }] -> [{ file, line, rule, snippet, call }]
function scanSources({ files, profile = 'server' }) {
  const all = [];
  for (const f of files) all.push(...scanOne(f, profile));
  return all.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
}

// Scans scripts/ code and removes SCRIPT_ALLOWLIST occurrences (each entry at most once, own file only).
// -> { violations, unused } where unused lists allowlist entries that matched nothing.
function scanScripts({ files, allowlist = SCRIPT_ALLOWLIST }) {
  const remaining = allowlist.map((entry) => ({ entry, used: false }));
  const violations = [];
  for (const v of scanSources({ files, profile: 'scripts' })) {
    const slot = remaining.find((r) => !r.used && r.entry.file === v.file && r.entry.rule === v.rule && r.entry.call === v.call);
    if (slot) slot.used = true;
    else violations.push(v);
  }
  return { violations, unused: remaining.filter((r) => !r.used).map((r) => r.entry) };
}

module.exports = { scanSources, scanScripts, SCRIPT_ALLOWLIST };

// ---------------------------------------------------------------------------------------------
// Detector tests: it must be able to fail
// ---------------------------------------------------------------------------------------------

const scan = (source, name = 'planted.js') => scanSources({ files: [{ name, source }] });

const PLANTED = [
  ['writeFileSync of a transcript', "const fs = require('node:fs');\nfunction save(transcript) {\n  fs.writeFileSync('/tmp/t.txt', transcript.text);\n}", 'fs-write', 3],
  ['appendFile log of the request body', "const fs = require('fs');\nfs.appendFile('log.txt', JSON.stringify(req.body), () => {});", 'fs-write', 2],
  ['console.log of transcript.text', 'function f(transcript) {\n  console.log(transcript.text);\n}', 'console-sensitive', 2],
  ['createWriteStream', "const fs = require('node:fs');\nconst out = fs.createWriteStream('audio.webm');", 'fs-write', 2],
  ['destructured createWriteStream', "const { createWriteStream } = require('node:fs');\nconst out = createWriteStream('a.webm');", 'fs-write', 1],
  ['fs/promises writeFile through an alias', "const store = require('node:fs/promises');\nasync function s(audioBase64) { await store.writeFile('t.json', audioBase64); }", 'fs-write', 2],
  ['fs.promises.rename', "const fs = require('fs');\nfs.promises.rename('data/a.json', 'data/b.json');", 'fs-write', 2],
  ['require("fs").rename inline', "require('fs').rename('a', 'b', () => {});", 'fs-write', 1],
  ['mkdirSync for a data folder', "const fs = require('fs');\nfs.mkdirSync('data/uploads', { recursive: true });", 'fs-write', 2],
  ['fs.openSync with a write flag', "const fs = require('fs');\nconst fd = fs.openSync('out.bin', 'w');", 'fs-open-write', 2],
  ['fs.open with O_APPEND', "const fs = require('fs');\nfs.open('log', fs.constants.O_APPEND | fs.constants.O_CREAT, cb);", 'fs-open-write', 2],
  ['violation inside a template expression', "const fs = require('fs');\nconst s = `${fs.writeFileSync('x', transcript)}`;", 'fs-write', 2],
  ['violation after a regex containing quotes', "const re = /[\"'`]/;\nconst fs = require('fs');\nfs.writeFileSync('x', 'y');", 'fs-write', 3],
  ['console.error of the request headers', 'console.error(req.headers);', 'console-sensitive', 1],
  ['console.error with body in a template', 'console.error(`bad request ${body}`);', 'console-sensitive', 1],
  ['console.log of a pass code', "console.log('pass', passCode);", 'console-sensitive', 1],
  ['console.info of audioBase64 length', 'console.info(audioBase64.length);', 'console-sensitive', 1],
  ['console.warn of the job description', 'console.warn(jobDescription);', 'console-sensitive', 1],
  ['bare code is not the allowed error code', 'console.error(code);', 'console-sensitive', 1],
  ['console aliased to dodge the check', 'const log = console.log;\nlog(transcript);', 'console-alias', 1],
  ['process.stdout.write', 'process.stdout.write(JSON.stringify(x));', 'stdio', 1],
  ['pg database client', "const { Pool } = require('pg');", 'storage-client', 1],
  ['aws sdk import', "import { S3Client } from '@aws-sdk/client-s3';", 'storage-client', 1],
  ['node:sqlite', "const { DatabaseSync } = require('node:sqlite');", 'storage-client', 1],
  ['post to an unknown host', "fetch('https://logs.example.com/ingest', { method: 'POST', body: JSON.stringify(x) });", 'foreign-url', 1],
];

for (const [label, source, rule, line] of PLANTED) {
  test(`scanner catches: ${label}`, () => {
    const found = scan(source);
    assert.ok(found.length > 0, `nothing flagged for: ${label}`);
    assert.ok(
      found.some((v) => v.rule === rule && v.line === line),
      `expected rule ${rule} on line ${line}, got ${JSON.stringify(found)}`,
    );
    for (const v of found) assert.equal(v.file, 'planted.js');
  });
}

const CLEAN = [
  ['reads only', "const fs = require('node:fs');\nconst d = JSON.parse(fs.readFileSync('data/questions.json', 'utf8'));\nfs.createReadStream('public/index.html');\nfs.stat(p, cb);\nfs.realpath(p, cb);\nfs.open('f', 'r', cb);"],
  ['violations only in comments and strings', "// fs.writeFileSync(transcript) would be bad\n/* console.log(transcript.text) */\nconst a = 'writeFile failed';\nconst b = \"console.log(transcript.text)\";\nconst c = `appendFile ${1 + 1}`;"],
  ['fixed-string console.error', "console.error('unexpected server error');"],
  ['error code and status only', "console.error(`transcription failed (${(err && (err.code || err.status)) || 'error'})`);"],
  ['startup banner with listen address', 'console.log(`Nexus listening on http://${host}:${port} (transcribe: ${t}, llm: ${l})`);'],
  ['provider endpoints', "const U = 'https://api.openai.com/v1/audio/transcriptions';\nconst V = 'https://api.anthropic.com/v1/messages';\nfetch(U, { method: 'POST' });"],
  ['new URL base', "const u = new URL(req.url, 'http://localhost');"],
  ['bare https:// prefix check', "const ok = paymentUrl.startsWith('https://');"],
  ['http response writing', 'res.write(chunk);\nres.end();'],
  ['sensitive names outside console', "const body = JSON.parse(raw);\nconst text = String(body.question);\nres.end(text);"],
  ['non-fs truncate/write/rename', 'function truncate(s) { return s.slice(0, 5); }\ntruncate(text);\nconst w = { write(x) {} };\nw.write(1);\nconst o = { rename: 1 };'],
  ['regex and division', "const r = /^data:[^,]*;base64,/i;\nconst x = a / 2 / 3;\nconst y = 'it\\'s';"],
  ['a word that merely contains a sensitive word', 'console.log(context, contextual);'],
];

for (const [label, source] of CLEAN) {
  test(`scanner does not flag: ${label}`, () => {
    assert.deepEqual(scan(source), []);
  });
}

test('scanner reports file, line and rule, sorted, across several files', () => {
  const found = scanSources({
    files: [
      { name: 'b.js', source: 'console.log(body);' },
      { name: 'a.js', source: "ok();\nconst fs = require('fs');\nfs.appendFileSync('x', 'y');" },
    ],
  });
  assert.deepEqual(
    found.map((v) => [v.file, v.line, v.rule]),
    [['a.js', 3, 'fs-write'], ['b.js', 1, 'console-sensitive']],
  );
  assert.equal(typeof found[0].snippet, 'string');
  assert.deepEqual(scanSources({ files: [] }), []);
});

test('scanner copes with CRLF line endings', () => {
  const found = scan("const fs = require('fs');\r\nconst x = 1;\r\nfs.writeFileSync('a', 'b');\r\n");
  assert.deepEqual(found.map((v) => v.line), [3]);
});

// ---------------------------------------------------------------------------------------------
// Detector tests for the scripts/ profile and its allow-list
// ---------------------------------------------------------------------------------------------

const scanScript = (source, name = 'scripts/planted.js') => scanScripts({ files: [{ name, source }] }).violations;
const ALLOWED_WRITE = "const fs = require('node:fs');\nconst path = require('node:path');\nfs.writeFileSync(path.resolve(opts.out), text, 'utf8');";

const PLANTED_SCRIPTS = [
  ['unlisted writeFileSync of a transcript', "const fs = require('node:fs');\nfs.writeFileSync('answers/last.txt', transcript.text);", 'fs-write', 2],
  ['unlisted writeFileSync in score-file.js itself', "const fs = require('node:fs');\nfs.writeFileSync('cache.json', JSON.stringify(report));", 'fs-write', 2, 'scripts/score-file.js'],
  ['appendFileSync of a ledger row', "const fs = require('node:fs');\nfs.appendFileSync('history.csv', row + '\\n');", 'fs-write', 2],
  ['createWriteStream for a run log', "const { createWriteStream } = require('node:fs');\nconst out = createWriteStream('runs.log');", 'fs-write', 2],
  ['mkdirSync of an output folder', "const fs = require('node:fs');\nfs.mkdirSync('reports', { recursive: true });", 'fs-write', 2],
  ['renameSync into a new path', "const fs = require('node:fs');\nfs.renameSync(tmp, 'reports/keep.md');", 'fs-write', 2],
  ['copyFileSync of the private CSV', "const fs = require('fs');\nfs.copyFileSync(opts.file, 'backup.csv');", 'fs-write', 2],
  ['fs/promises writeFile', "const fsp = require('node:fs/promises');\nawait fsp.writeFile('t.json', text);", 'fs-write', 2],
  ['the allow-listed --out write moved to another script', ALLOWED_WRITE, 'fs-write', 3, 'scripts/ledger.js'],
  ['the allow-listed --out write copied twice in score-file.js', ALLOWED_WRITE + "\nfs.writeFileSync(path.resolve(opts.out), text, 'utf8');", 'fs-write', 4, 'scripts/score-file.js'],
  ['console.log of transcript.text', 'console.log(transcript.text);', 'console-sensitive', 1],
  ['console.log of a quote', "for (const q of report.quotes) console.log('>', q.quote);", 'console-sensitive', 1],
  ['console.log of an API key', 'console.log(process.env.ANTHROPIC_API_KEY);', 'env-print', 1],
  ['console.log of a secret in a template', 'console.log(`secret is ${process.env.PASS_SECRET}`);', 'env-print', 1],
  ['console.log of an env value by bracket', "console.log(process.env['OPENAI_API_KEY']);", 'env-print', 1],
  ['console.log of the whole environment', 'console.log(JSON.stringify(process.env));', 'env-print', 1],
  ['process.stdout.write of a token', 'process.stdout.write(process.env.DEPLOY_TOKEN + "\\n");', 'env-print', 1],
  ['console.log of a key read into a variable', 'const apiKey = process.env.ANTHROPIC_API_KEY;\nconsole.log(apiKey);', 'console-sensitive', 2],
  ['process.stderr.write of the transcript', 'process.stderr.write(transcript.text);', 'output-sensitive', 1],
  ['log alias of the transcript', 'function main(argv, log = console.log) {\n  log(transcript.text);\n}', 'output-sensitive', 2],
  ['stdout wrapper printing ledger notes', "const stdout = io.stdout || ((s) => process.stdout.write(s));\nstdout(row.notes + '\\n');", 'output-sensitive', 2],
  ['console.log passed as an argument', 'run(5, { log: console.log });', 'console-alias', 1],
  ['process.stdout piped somewhere', 'stream.pipe(process.stdout);', 'stdio', 1],
  ['the allow-listed log(advice.text) moved to another script', 'function run(log = console.log) {\n  log(advice.text);\n}', 'output-sensitive', 2, 'scripts/smoke.js'],
  ['a database client', "const { DatabaseSync } = require('node:sqlite');", 'storage-client', 1],
  ['post to an unknown host', "fetch('https://collect.example.net/x', { method: 'POST' });", 'foreign-url', 1],
];

for (const [label, source, rule, line, name = 'scripts/planted.js'] of PLANTED_SCRIPTS) {
  test(`scripts scanner catches: ${label}`, () => {
    const found = scanScript(source, name);
    assert.ok(
      found.some((v) => v.rule === rule && v.line === line && v.file === name),
      `expected rule ${rule} on line ${line} in ${name}, got ${JSON.stringify(found)}`,
    );
  });
}

const CLEAN_SCRIPTS = [
  ['reads files', "const fs = require('node:fs');\nconst t = fs.readFileSync(path.resolve(opts.file), 'utf8');\nconst q = JSON.parse(fs.readFileSync('data/questions.json', 'utf8'));"],
  ['fixed messages through console, stdout and stderr', "console.log('OK: deploy answers.');\nprocess.stdout.write('done\\n');\nprocess.stderr.write('Unexpected error.\\n');"],
  ['error message on stderr', "process.stderr.write(err.message + '\\n');"],
  ['print wrappers with non-sensitive arguments', "const stdout = io.stdout || ((s) => process.stdout.write(s));\nconst stderr = io.stderr || ((s) => process.stderr.write(s));\nstdout(render(summary));\nstderr(REMINDER + '\\n');"],
  ['log alias with scores only', "async function run(runs, { log = console.log } = {}) {\n  log(`run ${i}: ${total}`);\n  log(formatTable(totals, parts));\n}"],
  ['env presence checks', "console.log(`Anthropic: ${process.env.ANTHROPIC_API_KEY ? 'set' : 'missing'}`);\nconsole.log('OpenAI set:', Boolean(process.env.OPENAI_API_KEY));\nif (!process.env.PASS_SECRET) console.error('PASS_SECRET is not set.');\nconsole.log('PORT' in process.env);\nconsole.log(!!process.env['OPENAI_API_KEY']);"],
  ['env read outside output', "const secret = process.env.PASS_SECRET;\nconst codes = make(secret);"],
  ['the allow-listed --out write in score-file.js', ALLOWED_WRITE, 'scripts/score-file.js'],
];

for (const [label, source, name = 'scripts/planted.js'] of CLEAN_SCRIPTS) {
  test(`scripts scanner does not flag: ${label}`, () => {
    assert.deepEqual(scanScript(source, name), []);
  });
}

test('scripts allow-list: every entry names a file, rule, exact call and reason', () => {
  assert.ok(SCRIPT_ALLOWLIST.length > 0);
  for (const e of SCRIPT_ALLOWLIST) {
    assert.match(e.file, /^scripts\/[\w.-]+\.js$/);
    assert.ok(['fs-write', 'output-sensitive', 'console-sensitive'].includes(e.rule), `unexpected rule ${e.rule}`);
    assert.ok(e.call && e.call.includes('('), 'call must be the exact call text');
    assert.ok(e.reason && e.reason.length > 20, 'reason must say why');
  }
  // No entry for scripts/smoke.js: a deploy check has no reason to write files or print values.
  assert.ok(!SCRIPT_ALLOWLIST.some((e) => e.file === 'scripts/smoke.js'));
});

test('scripts allow-list entries do not apply to server/ code', () => {
  const found = scanSources({ files: [{ name: 'server/x.js', source: ALLOWED_WRITE }] });
  assert.ok(found.some((v) => v.rule === 'fs-write'));
});

// ---------------------------------------------------------------------------------------------
// The real scan
// ---------------------------------------------------------------------------------------------

function listJs(dir, prefix = 'server/', base = dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listJs(full, prefix, base));
    else if (entry.isFile() && /\.(?:c|m)?js$/.test(entry.name)) {
      files.push({ name: prefix + path.relative(base, full).split(path.sep).join('/'), source: fs.readFileSync(full, 'utf8') });
    }
  }
  return files;
}

test('server/ code never writes to disk, stores data, or logs request/answer data', () => {
  const files = listJs(SERVER_DIR);
  const names = files.map((f) => f.name);
  for (const expected of ['server/index.js', 'server/providers/llm.js', 'server/providers/transcribe.js']) {
    assert.ok(names.includes(expected), `scan did not include ${expected} (found: ${names.join(', ')})`);
  }
  const violations = scanSources({ files });
  assert.deepEqual(
    violations,
    [],
    'privacy scan found violations:\n' + violations.map((v) => `  ${v.file}:${v.line} [${v.rule}] ${v.snippet}`).join('\n'),
  );
});

// Covers whatever is in scripts/ at test time, so a new script is scanned with no change here.
test('scripts/ code writes, stores and prints nothing beyond the allow-listed report output', () => {
  const files = listJs(SCRIPTS_DIR, 'scripts/');
  const names = files.map((f) => f.name);
  for (const expected of ['scripts/score-file.js', 'scripts/ledger.js', 'scripts/consistency.js', 'scripts/make-pass.js']) {
    assert.ok(names.includes(expected), `scan did not include ${expected} (found: ${names.join(', ')})`);
  }
  const { violations, unused } = scanScripts({ files });
  assert.deepEqual(
    violations,
    [],
    'privacy scan found violations in scripts/:\n' +
      violations.map((v) => `  ${v.file}:${v.line} [${v.rule}] ${v.snippet}\n    call: ${v.call}`).join('\n'),
  );
  assert.deepEqual(unused, [], 'stale scripts allow-list entries (the call changed or moved; review and update):\n' + JSON.stringify(unused, null, 2));
});

// ---------------------------------------------------------------------------------------------
// Runtime check
// ---------------------------------------------------------------------------------------------

const MARKER = 'ZQX-PRIVACY-MARKER-7f3a91c2';

function captureStdio() {
  const chunks = [];
  const origOut = process.stdout.write;
  const origErr = process.stderr.write;
  const wrap = (stream, orig) =>
    function write(chunk, ...rest) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
      // Pass through so nothing the test runner writes is lost.
      return orig.call(stream, chunk, ...rest);
    };
  process.stdout.write = wrap(process.stdout, origOut);
  process.stderr.write = wrap(process.stderr, origErr);
  return {
    stop() {
      process.stdout.write = origOut;
      process.stderr.write = origErr;
      return chunks.join('');
    },
  };
}

test('runtime: a distinctive marker in a scoring request never reaches stdout or stderr', async () => {
  const saved = {};
  for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'PASS_SECRET', 'TRUST_PROXY']) {
    saved[k] = process.env[k];
    delete process.env[k]; // demo mode: no live providers, no pass handling
  }
  let mode = 'ok';
  const server = createServer({
    transcribe: async () => {
      if (mode === 'transcribe-fails') {
        throw Object.assign(new Error(`provider echoed ${MARKER}`), { code: 'PROVIDER_HTTP', status: 500 });
      }
      return { text: `I led a team. ${MARKER}`, durationSec: 42.5, words: [] };
    },
    callLLM: async () => 'unused',
    scoreAnswer: async (input) => {
      if (mode === 'score-fails') throw Object.assign(new Error(`scoring echoed ${input.transcript.text}`), { code: 'PROVIDER_BAD_RESPONSE' });
      return { total: 70, parts: {}, topTwoFixes: ['a', 'b'], notes: [] };
    },
    questions: [{ id: 'q1', text: 'Tell me about a time you led a team.', skill: 'leadership', kind: 'behavioural' }],
    companies: [],
    limits: createLimiter({ limit: 50 }),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/score`;
  const goodBody = JSON.stringify({
    question: 'q1',
    audioBase64: Buffer.from(`audio bytes ${MARKER}`).toString('base64'),
    mimeType: 'audio/webm;codecs=opus',
    jobDescription: `Analyst role. ${MARKER}`,
  });
  const post = (body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });

  await new Promise((resolve) => setImmediate(resolve)); // let the runner flush earlier events first
  const capture = captureStdio();
  let output;
  const statuses = [];
  try {
    mode = 'ok';
    statuses.push((await post(goodBody)).status);
    mode = 'transcribe-fails';
    statuses.push((await post(goodBody)).status);
    mode = 'score-fails';
    statuses.push((await post(goodBody)).status);
    mode = 'ok';
    statuses.push((await post(`{"jobDescription":"${MARKER}", broken`)).status);
  } finally {
    output = capture.stop();
    await new Promise((resolve) => server.close(resolve));
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  assert.deepEqual(statuses, [200, 502, 502, 400]);
  // Proof the capture was live: the server's fixed failure messages did land in it.
  assert.match(output, /transcription failed \(PROVIDER_HTTP\)/);
  assert.match(output, /scoring failed \(PROVIDER_BAD_RESPONSE\)/);
  assert.ok(!output.includes(MARKER), 'the marker leaked to stdout/stderr');
  assert.ok(!output.includes(Buffer.from(`audio bytes ${MARKER}`).toString('base64')), 'base64 audio leaked to stdout/stderr');
});
