// Refuses anything that could be personal data in this repository: real emails, identity card or
// phone numbers, network addresses, files of any unexpected kind, and any long code not listed
// here. A one-way code of an identity number looks like any other digest, so every digest must be
// known; a new one is added below only once someone has established what it is.
//   node scripts/check-public.mjs [folder]
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import process from 'node:process';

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
const SKIPPED = new Set(['node_modules', 'dist', '.git']);
const PATTERNS = [
  [
    'an email address',
    /[\w.+-]+@(?!example\.(?:org|com)\b)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi,
  ],
  [
    'an identity card number',
    /(?<![\w.-])(?:\d{1,2}(?:-?(?:AV|PI|NT))?|PE|E|N)-\d{1,4}-\d{3,6}(?![\w-])/gi,
  ],
  ['a phone number', /\+507[\s-]?\d{3,4}[\s-]?\d{4}|(?<![\w-])6\d{3}-\d{4}(?![\w-])/g],
  ['a personal folder', /\/(?:Users|home)\/\w+/g],
  ['a network address', /(?<![\d.])(?!2\.5\.)(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g],
];

/** What is wrong with a file, by its name from the root and its bytes; empty when nothing is. */
export function problemsIn(name, bytes) {
  if (!ALLOWED.some((pattern) => pattern.test(name))) {
    return [`${name}: not a file this repository holds`];
  }
  if (name.endsWith('.tsr')) {
    const digest = createHash('sha256').update(bytes).digest('hex');
    return KNOWN_BINARIES.has(digest) ? [] : [`${name}: not the known file`];
  }
  const text = bytes.toString('utf8');
  // Never repeats what it found: this output is public too
  const problems = PATTERNS.flatMap(([what, pattern]) => {
    const found = text.match(pattern) ?? [];
    return found.length === 0 ? [] : [`${name}: ${found.length} × ${what}`];
  });
  // 31 or more, so a code cut short by one is still seen
  const codes = (text.match(/(?<![0-9a-z])[0-9a-f]{31,}(?![0-9a-z])/gi) ?? []).filter(
    (code) =>
      !KNOWN_CODES.has(code.toLowerCase()) &&
      !KNOWN_BINARIES.has(code) &&
      !isPinnedAction(text, code),
  );
  return codes.length === 0
    ? problems
    : [...problems, `${name}: ${codes.length} × an unknown code`];
}

/** A GitHub action pinned to a commit: `uses: owner/name@<commit>`. */
const isPinnedAction = (text, code) =>
  code.length === 40 && new RegExp(`uses: actions/[a-z-]+@${code}\\b`).test(text);

export function check(root) {
  const problems = [];
  let files = 0;
  const walk = (folder) => {
    for (const each of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, each.name);
      const name = relative(root, path).split(sep).join('/');
      if (each.isDirectory()) {
        if (!SKIPPED.has(each.name)) {
          walk(path);
        }
      } else if (each.isFile()) {
        files += 1;
        problems.push(...problemsIn(name, readFileSync(path)));
      } else {
        problems.push(`${name}: a link, not a file`);
      }
    }
  };
  walk(root);
  return { files, problems };
}

if (import.meta.main) {
  const { files, problems } = check(process.argv[2] ?? '.');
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
