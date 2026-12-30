import { verifyChain } from './chain.js';
import { checkpointProblem, coversRange, type Checkpoint } from './checkpoint.js';
import { IMPLEMENTED_VERSIONS, type Entry, type Identity } from './entry.js';
import { timestampRecordProblem, verifyTimestamp, type TimestampRecord } from './timestamp.js';
import {
  checkpointSignatureProblem,
  keyHistory,
  type KeyRecord,
  type Rotation,
} from './signature.js';

/** An export as a verifier reads it: a folder on disk, a download, anything that lists and reads names. */
export interface ExportFiles {
  names(): Iterable<string>;
  read(name: string): string | null;
}

export type ExportFailureKind =
  | 'shape'
  | 'spec'
  | 'sequence'
  | 'previous'
  | 'hash'
  | 'checkpoint'
  | 'range'
  | 'signature'
  | 'keys'
  | 'redaction'
  | 'timestamp';

export interface ExportFailure {
  /** The day's folder, `keys` or `rotations`. */
  where: string;
  kind: ExportFailureKind;
  detail: string;
}

export interface DayReport {
  day: string;
  from: number;
  to: number;
  entries: number;
  /** `unsigned`: no signature published yet, which a record retrying its signing can show for a while. */
  signature: 'valid' | 'unsigned';
}

export interface ExportReport {
  ok: boolean;
  entries: number;
  days: DayReport[];
  /** Calendar days between two checkpoints with none of their own: a fact to report, not a failure. */
  calendarGaps: string[];
  /** The redaction entries, each naming the item whose salt was destroyed. */
  redacted: { sequence: number; identity: Identity }[];
  keys: number;
  /** Whether the first key matched one the verifier was told to trust; otherwise it trusted what it was given. */
  firstKeyAnchored: boolean;
  failures: ExportFailure[];
}

export interface VerifyExportOptions {
  /** The first signing key's id, known from somewhere other than the export itself. */
  trustedKey?: string | undefined;
  versions?: readonly string[] | undefined;
}

const DAY_FOLDER = /^(\d{4}-\d{2}-\d{2})\/checkpoint\.json$/;
const KEY_FILE = /^keys\/[0-9a-f]{64}\.json$/;
const ROTATION_FILE = /^rotations\/\d{4}-\d{2}-\d{2}\.json$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const parse = (text: string | null): unknown => {
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

const identityKey = (identity: Identity): string =>
  JSON.stringify([identity.source, identity.id, identity.creationMarker]);

/** The calendar days strictly between two checkpoint days, as dates. */
function daysBetween(earlier: string, later: string): string[] {
  const gaps: string[] = [];
  for (let at = Date.parse(earlier) + DAY_MS; at < Date.parse(later); at += DAY_MS) {
    gaps.push(new Date(at).toISOString().slice(0, 10));
  }
  return gaps;
}

/**
 * Verifies a whole export offline (SPEC.md sections 9 to 10.8): the key
 * history and its rotations, then day by day the checkpoint against the one
 * before, the entries against the chain so far and against the checkpoint's
 * range, and the checkpoint's signature against the key of its day; each
 * redaction must name an item observed before it. It reads only what it is
 * given and asks nothing of any network. A failure in the chain ends the
 * walk, since nothing after it can be trusted.
 */
export function verifyExport(
  files: ExportFiles,
  { trustedKey, versions = IMPLEMENTED_VERSIONS }: VerifyExportOptions = {},
): ExportReport {
  const report: ExportReport = {
    ok: false,
    entries: 0,
    days: [],
    calendarGaps: [],
    redacted: [],
    keys: 0,
    firstKeyAnchored: false,
    failures: [],
  };
  const fail = (where: string, kind: ExportFailureKind, detail: string): ExportReport => {
    report.failures.push({ where, kind, detail });
    return report;
  };
  const names = [...files.names()].sort();

  const keys = names.filter((name) => KEY_FILE.test(name)).map((name) => parse(files.read(name)));
  const rotations = names
    .filter((name) => ROTATION_FILE.test(name))
    .map((name) => parse(files.read(name)));
  let history: KeyRecord[] = [];
  if (keys.length > 0) {
    const verdict = keyHistory(keys as KeyRecord[], rotations as Rotation[], trustedKey);
    if (!verdict.ok) {
      return fail('keys', 'keys', verdict.problem);
    }
    history = verdict.keys;
    report.keys = history.length;
    report.firstKeyAnchored = trustedKey !== undefined;
  } else if (trustedKey !== undefined) {
    return fail('keys', 'keys', `the export publishes no key, not even the trusted ${trustedKey}`);
  }

  // Every item observed so far, so a redaction can be checked against what came before it
  const seen = new Set<string>();
  let previous: Checkpoint | null = null;
  let lastEntry: Entry | null = null;
  for (const name of names) {
    const date = DAY_FOLDER.exec(name)?.[1];
    if (date === undefined) {
      continue;
    }
    const checkpoint = parse(files.read(name));
    if (checkpoint === undefined) {
      return fail(date, 'shape', 'checkpoint.json is not JSON');
    }
    const problem = checkpointProblem(checkpoint, previous, versions);
    if (problem !== null) {
      return fail(date, 'checkpoint', problem);
    }
    const current = checkpoint as Checkpoint;
    if (current.day.slice(0, 10) !== date) {
      return fail(
        date,
        'checkpoint',
        `the checkpoint closes ${current.day}, not the day of its folder`,
      );
    }

    const text = files.read(`${date}/entries.ndjson`) ?? '';
    const lines = text.split('\n').filter((line) => line.trim() !== '');
    const entries: unknown[] = [];
    for (const line of lines) {
      const entry = parse(line);
      if (entry === undefined) {
        return fail(date, 'shape', 'entries.ndjson holds a line that is not JSON');
      }
      entries.push(entry);
    }
    const chain = verifyChain(entries, { after: lastEntry, versions });
    if (!chain.ok) {
      return fail(date, chain.reason, `entry ${chain.sequence}: ${chain.detail}`);
    }
    const range = coversRange(current, entries as Entry[]);
    if (range !== null) {
      return fail(date, 'range', range);
    }
    for (const entry of entries as Entry[]) {
      if (entry.identity === null) {
        continue;
      }
      const key = identityKey(entry.identity);
      if (entry.event === 'redaction') {
        if (!seen.has(key)) {
          return fail(
            date,
            'redaction',
            `entry ${entry.sequence} redacts an item the chain never observed before it`,
          );
        }
        report.redacted.push({ sequence: entry.sequence, identity: entry.identity });
      } else {
        seen.add(key);
      }
    }

    let signature: DayReport['signature'] = 'unsigned';
    const signed = parse(files.read(`${date}/signature.json`));
    if (signed === undefined) {
      return fail(date, 'shape', 'signature.json is not JSON');
    }
    if (signed !== null) {
      const signatureProblem = checkpointSignatureProblem(signed, current, history);
      if (signatureProblem !== null) {
        return fail(date, 'signature', signatureProblem);
      }
      signature = 'valid';
    }

    if (previous !== null) {
      report.calendarGaps.push(...daysBetween(previous.day, current.day));
    }
    report.days.push({
      day: current.day,
      from: current.from,
      to: current.to,
      entries: entries.length,
      signature,
    });
    report.entries += entries.length;
    lastEntry = (entries as Entry[]).at(-1) ?? lastEntry;
    previous = current;
  }
  // Only the latest checkpoint may still be waiting for its signature (SPEC 10.6): an earlier one
  // left unsigned would let a rewritten or fabricated chain pass as long as nobody signs it
  const waiting = report.days.slice(0, -1).find((each) => each.signature === 'unsigned');
  if (waiting !== undefined) {
    return fail(
      waiting.day.slice(0, 10),
      'signature',
      'the checkpoint is unsigned but later checkpoints follow it; only the latest may wait for its signature',
    );
  }
  report.ok = true;
  return report;
}

const TIMESTAMP_FILE = /^(\d{4}-\d{2}-\d{2})\/timestamp-([a-z0-9-]+)\.json$/;

/** How far an authority's clock and the record's may differ before a token counts as too early. */
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;

export interface DayTimestamps {
  day: string;
  timestamps: {
    authority: string;
    /** The time the authority attests. */
    time: string;
    signer: string;
    /** Whether the token's certificate chained to a root the verifier was given. */
    anchored: boolean;
  }[];
}

export interface TimestampReport {
  ok: boolean;
  days: DayTimestamps[];
  /** Checkpoint days with fewer than two valid timestamps: a fact to report, since the record retries. */
  short: string[];
  failures: ExportFailure[];
}

export interface VerifyTimestampsOptions {
  /** The authorities' root certificates, DER-encoded, known from somewhere other than the export. */
  roots?: readonly Uint8Array[];
}

/**
 * Checks every timestamp an export publishes (SPEC.md section 10.8), offline:
 * each token covers its day's checkpoint, its signature holds, and it attests
 * a time after the day it closes had ended, since a checkpoint cannot exist
 * before its day is over. Run beside verifyExport, which checks the
 * checkpoints themselves; a timestamp that fails is a failure of the export.
 */
export async function verifyExportTimestamps(
  files: ExportFiles,
  { roots = [] }: VerifyTimestampsOptions = {},
): Promise<TimestampReport> {
  const report: TimestampReport = { ok: false, days: [], short: [], failures: [] };
  const fail = (where: string, detail: string): void => {
    report.failures.push({ where, kind: 'timestamp', detail });
  };
  const names = [...files.names()].sort();
  for (const name of names) {
    const date = DAY_FOLDER.exec(name)?.[1];
    if (date === undefined) {
      continue;
    }
    const checkpoint = parse(files.read(name));
    // A checkpoint that is not one is verifyExport's failure to report; nothing can be checked
    // against it here. Whether it carries its own hash is checked with each token.
    if (!isCheckpointShaped(checkpoint)) {
      continue;
    }
    const current = checkpoint as Checkpoint;
    const day: DayTimestamps = { day: current.day, timestamps: [] };
    for (const file of names) {
      const match = TIMESTAMP_FILE.exec(file);
      if (match?.[1] !== date) {
        continue;
      }
      const authority = match[2] ?? '';
      const published = parse(files.read(file));
      const shape =
        published === undefined
          ? 'the timestamp is not JSON'
          : timestampRecordProblem(published, current);
      if (shape !== null) {
        fail(date, `${authority}: ${shape}`);
        continue;
      }
      const record = published as TimestampRecord;
      if (record.authority !== authority) {
        fail(date, `${authority}: the timestamp names another authority than its file`);
        continue;
      }
      const check = await verifyTimestamp({
        response: Uint8Array.from(Buffer.from(record.response, 'base64')),
        checkpoint: current,
        roots,
      });
      if (!check.ok) {
        fail(date, `${authority}: ${check.problem}`);
        continue;
      }
      if (Date.parse(check.time) + CLOCK_TOLERANCE_MS < Date.parse(current.day) + DAY_MS) {
        fail(
          date,
          `${authority}: the token attests ${check.time}, before the day it closes had ended`,
        );
        continue;
      }
      day.timestamps.push({
        authority,
        time: check.time,
        signer: check.signer,
        anchored: check.anchored,
      });
    }
    report.days.push(day);
    if (day.timestamps.length < 2) {
      report.short.push(date);
    }
  }
  report.ok = report.failures.length === 0;
  return report;
}

const isCheckpointShaped = (value: unknown): value is Checkpoint =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Checkpoint).hash === 'string' &&
  typeof (value as Checkpoint).day === 'string';
