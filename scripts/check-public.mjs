// Refuses anything that could be personal data in this repository: real emails, identity card or
// phone numbers, network addresses, files of any unexpected kind, and any long code not listed
// here. A one-way code of an identity number looks like any other digest, so every digest must be
// known; a new one is added below only once someone has established what it is.
//   node scripts/check-public.mjs [--local] [folder]
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import process from 'node:process';
import { TextDecoder } from 'node:util';

const KNOWN_CODES = new Set([
  // Consulta Abierta's first signing key, public
  '6b0979a389670193375fa9b10eab45a2f848514024402aac89f12feade69387c',
  // Test values: zeros, the digest of nothing, an empty checkpoint, a counting pattern, a serial
  '0'.repeat(64),
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  '7c08fda7362de0487221b92425c8e088807bb91f6715f22126016888ef2ef50a',
  '00112233445566778899aabbccddeeff',
  '6de349e70b76d093b3e233cd974f2060',
]);
/** The only binary files, by their own digest: two timestamps of the empty test checkpoint. */
const KNOWN_BINARIES = new Set([
  '60605d8972aacf96be77b46fcb8a7d2b258d4986d83604d1a8b949f42981ed28',
  '3cf725fef30b531d4eb97536037aa77262004f5f410afe8295d3f277a5effe07',
]);
const ALLOWED = [
  /^(?:LICENSE|README\.md|SPEC\.md|package\.json|npm-shrinkwrap\.json|tsconfig\.build\.json|\.gitignore)$/,
  /^(?:src|test|test\/support)\/[a-z0-9-]+(?:\.test)?\.ts$/,
  /^test\/fixtures\/timestamp-(?:checkpoint\.json|digicert\.tsr|sectigo\.tsr)$/,
  /^scripts\/check-public\.mjs$/,
  /^\.github\/workflows\/[a-z-]+\.yml$/,
];
/** A few patterns allow for a value joined to other text: too many matches is the safe mistake. */
const PATTERNS = [
  [
    'an email address',
    /[\w.+-]+@(?!example\.(?:org|com)\b)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi,
  ],
  [
    'an identity card number',
    /(?<!\d)(?:\d{1,2}(?:-?(?:AV|PI|NT))?|PE|E|N)-\d{1,4}-\d{3,6}(?!\d)/gi,
  ],
  ['a phone number', /\+507[\s-]?\d{3,4}[\s-]?\d{4}|(?<!\d)6\d{3}-\d{4}(?!\d)/g],
  ['a personal folder', /\/(?:Users|home)\/\w+/g],
  ['a network address', /(?<![\d.])(?!2\.5\.)(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g],
  ['a code in base64', /[A-Za-z0-9+/_-]{43}=(?!=)/g],
  // Without its closing "=", capitals and small letters together tell it from a path or a hex code
  [
    'a code in base64',
    /(?<![A-Za-z0-9+/_-])(?=[a-z0-9+/_-]*[A-Z])(?=[A-Z0-9+/_-]*[a-z])[A-Za-z0-9+/_-]{43}(?![A-Za-z0-9+/_=-])/g,
  ],
];
// 31 or more, so a code cut short by one is still seen
const CODE = /[0-9a-f]{31,}/gi;
// eslint-disable-next-line no-control-regex -- finding them is the point
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/;

/** An escaped character, such as \n, \x2d or \u002d. */
const ESCAPE = /\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2})|[nrtbfv0])/gi;

/** A GitHub action pinned to a commit: `uses: actions/name@<commit>`. */
const isPinnedAction = (text, code) =>
  code.length === 40 && new RegExp(`uses: actions/[a-z-]+@${code}\\b`).test(text);

/** What a text holds that it should not: kinds and counts, never the values, as this output is public too. */
function findingsIn(text) {
  const hyphens = (each) => each.replace(/[\u2010-\u2015\u2212]/g, '-');
  const spaced = text.replace(ESCAPE, ' ');
  const decoded = text.replace(ESCAPE, (escape, braced, four, two) => {
    const code = Number.parseInt(braced ?? four ?? two ?? '20', 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  });
  // As written, with each escape as a space, and with each escape as the character it stands for
  const readings = [text, hyphens(spaced), hyphens(decoded)];
  const count = (pattern, keep = () => true) =>
    Math.max(...readings.map((each) => (each.match(pattern) ?? []).filter(keep).length));
  const unknown = (code) =>
    !KNOWN_CODES.has(code.toLowerCase()) &&
    !KNOWN_BINARIES.has(code.toLowerCase()) &&
    !isPinnedAction(text, code);
  return [
    ...PATTERNS.map(([what, pattern]) => [what, count(pattern)]),
    ['an unknown code', count(CODE, unknown)],
  ]
    .filter(([, found]) => found > 0)
    .map(([what, found]) => `${found} × ${what}`);
}

/** What is wrong with a file, by its name from the root and its bytes; empty when nothing is. */
export function problemsIn(name, bytes) {
  // A name can itself be personal data, so one that is not expected is never repeated
  if (!ALLOWED.some((pattern) => pattern.test(name)) || findingsIn(name).length > 0) {
    return ['a file whose name is not one this repository holds'];
  }
  if (name.endsWith('.tsr')) {
    const digest = createHash('sha256').update(bytes).digest('hex');
    return KNOWN_BINARIES.has(digest) ? [] : [`${name}: not the known file`];
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return [`${name}: not plain UTF-8 text`];
  }
  return CONTROL.test(text)
    ? [`${name}: not plain UTF-8 text`]
    : findingsIn(text).map((finding) => `${name}: ${finding}`);
}

/**
 * Checks every file under a folder but Git's own. `local` also leaves out what npm and the build
 * put at the root of a working copy; the export and GitHub never pass it.
 */
export function check(root, { local = false } = {}) {
  const skipped = new Set(local ? ['.git', 'node_modules', 'dist'] : ['.git']);
  const problems = [];
  let files = 0;
  const walk = (folder) => {
    for (const each of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, each.name);
      const name = relative(root, path).split(sep).join('/');
      if (each.isDirectory()) {
        if (!skipped.has(name)) {
          walk(path);
        }
      } else if (each.isFile()) {
        files += 1;
        problems.push(...problemsIn(name, readFileSync(path)));
      } else {
        problems.push('a link, not a file');
      }
    }
  };
  walk(root);
  return { files, problems };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const local = args.includes('--local');
  const { files, problems } = check(args.find((each) => each !== '--local') ?? '.', { local });
  // An empty folder or an old Node must not pass for a clean repository
  if (files === 0) {
    problems.push('no files to check');
  }
  if (problems.length > 0) {
    process.stderr.write(`Not safe to publish:\n${problems.join('\n')}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`${files} files, nothing personal found.\n`);
  }
}
