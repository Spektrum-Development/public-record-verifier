import { hasExactly, isPlainObject } from './canonical.js';
import { checkpointShapeProblem, type Checkpoint } from './checkpoint.js';
import {
  entryProblem,
  IMPLEMENTED_VERSIONS,
  SPEC_VERSION,
  specProblem,
  type Entry,
} from './entry.js';
import { isHexDigest } from './hash.js';
import { auditPath, verifyAuditPath } from './merkle.js';

/**
 * A receipt proves that an entry exists at its sequence under a checkpoint,
 * and nothing about its content beyond what the entry itself shows
 * (SPEC.md section 10.3).
 */
export interface Receipt {
  spec: string;
  entry: Entry;
  checkpoint: Checkpoint;
  /** The entry's audit path to the checkpoint's root (section 10.1). */
  path: string[];
}

/** The receipt for `entry` under `checkpoint`, given the hashes of the whole range in order. */
export function issueReceipt(
  entry: Entry,
  checkpoint: Checkpoint,
  rangeHashes: readonly string[],
): Receipt {
  const index = entry.sequence - checkpoint.from;
  if (entry.sequence < checkpoint.from || entry.sequence > checkpoint.to) {
    throw new RangeError(`entry ${entry.sequence} is outside ${checkpoint.from}..${checkpoint.to}`);
  }
  if (
    rangeHashes.length !== checkpoint.to - checkpoint.from + 1 ||
    rangeHashes[index] !== entry.hash
  ) {
    throw new RangeError('the range hashes do not hold this entry at its sequence');
  }
  return { spec: SPEC_VERSION, entry, checkpoint, path: auditPath(rangeHashes, index) };
}

export type ReceiptFailureReason = 'shape' | 'entry' | 'checkpoint' | 'range' | 'path';

export type ReceiptVerdict =
  { ok: true } | { ok: false; reason: ReceiptFailureReason; detail: string };

const RECEIPT_KEYS = ['checkpoint', 'entry', 'path', 'spec'] as const;

const failReceipt = (reason: ReceiptFailureReason, detail: string): ReceiptVerdict => ({
  ok: false,
  reason,
  detail,
});

/** Checks a receipt offline, from the receipt alone (SPEC.md section 10.4); signatures are the next revision's. */
export function verifyReceipt(
  value: unknown,
  versions: readonly string[] = IMPLEMENTED_VERSIONS,
): ReceiptVerdict {
  if (!isPlainObject(value) || !hasExactly(value, RECEIPT_KEYS)) {
    return failReceipt('shape', `a receipt has exactly the properties ${RECEIPT_KEYS.join(', ')}`);
  }
  const unimplemented = specProblem(value.spec, versions);
  if (unimplemented !== null) {
    return failReceipt('shape', unimplemented);
  }
  if (!Array.isArray(value.path) || !value.path.every(isHexDigest)) {
    return failReceipt('shape', 'path must be a list of SHA-256 hex digests');
  }
  // The entry is checked as section 9 checks it on its own: version, shape and hash
  const problem = entryProblem(value.entry, versions);
  if (problem !== null) {
    return failReceipt('entry', problem.detail);
  }
  const entry = value.entry as Entry;
  const checkpointProblem = checkpointShapeProblem(value.checkpoint, versions);
  if (checkpointProblem !== null) {
    return failReceipt('checkpoint', checkpointProblem);
  }
  const checkpoint = value.checkpoint as Checkpoint;
  if (entry.sequence < checkpoint.from || entry.sequence > checkpoint.to) {
    return failReceipt(
      'range',
      `entry ${entry.sequence} is outside ${checkpoint.from}..${checkpoint.to}`,
    );
  }
  const size = checkpoint.to - checkpoint.from + 1;
  return verifyAuditPath(
    entry.hash,
    entry.sequence - checkpoint.from,
    size,
    value.path,
    checkpoint.root,
  )
    ? { ok: true }
    : failReceipt('path', 'the audit path does not lead from the entry to the root');
}
