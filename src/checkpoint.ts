import { canonicalize, hasExactly, isPlainObject } from './canonical.js';
import {
  bodyOf,
  entryHash,
  GENESIS_PREVIOUS,
  IMPLEMENTED_VERSIONS,
  SPEC_VERSION,
  specProblem,
  type Entry,
} from './entry.js';
import { checkpointDay } from './formats.js';
import { isHexDigest, sha256Hex } from './hash.js';
import { merkleRoot } from './merkle.js';

/** A checkpoint closes a range of sequences and is named by it (SPEC.md section 10.2). */
export interface CheckpointBody {
  spec: string;
  /** The first sequence of the range: the previous checkpoint's `to` plus one, or 1. */
  from: number;
  /** The last sequence of the range; `from` minus one when the day had no entries. */
  to: number;
  /** The checkpoint day the range closes on. */
  day: string;
  /** The hash of the checkpoint before, or null for the first. */
  previous: string | null;
  /**
   * The hash of the last entry in the range, or the head the range inherited
   * when it is empty: where the entry chain stood when the day closed, which
   * the root of an empty range cannot say.
   */
  head: string;
  /** The Merkle root of the entry hashes in the range (section 10.1). */
  root: string;
}

export interface Checkpoint extends CheckpointBody {
  hash: string;
}

const CHECKPOINT_KEYS = ['day', 'from', 'hash', 'head', 'previous', 'root', 'spec', 'to'] as const;

export const checkpointHash = (body: CheckpointBody): string => sha256Hex(canonicalize(body));

const bodyOfCheckpoint = ({
  spec,
  from,
  to,
  day,
  previous,
  head,
  root,
}: Checkpoint): CheckpointBody => ({ spec, from, to, day, previous, head, root });

/** The checkpoint that closes `entries`, which must be the whole range following `previous`. */
export function buildCheckpoint(
  previous: Checkpoint | null,
  entries: readonly Entry[],
  day: string,
): Checkpoint {
  if (checkpointDay(day) !== day) {
    throw new TypeError(`not a checkpoint day: ${day}`);
  }
  const from = previous === null ? 1 : previous.to + 1;
  entries.forEach((entry, index) => {
    if (entry.sequence !== from + index) {
      throw new RangeError(`entry ${entry.sequence} is not the entry ${from + index} of the range`);
    }
  });
  const body: CheckpointBody = {
    spec: SPEC_VERSION,
    from,
    to: from + entries.length - 1,
    day,
    previous: previous === null ? null : previous.hash,
    head: entries.at(-1)?.hash ?? previous?.head ?? GENESIS_PREVIOUS,
    root: merkleRoot(entries.map((entry) => entry.hash)),
  };
  return { ...body, hash: checkpointHash(body) };
}

/** What is wrong with a checkpoint on its own: shape, version and hash (SPEC.md section 10.4). */
export function checkpointShapeProblem(
  value: unknown,
  versions: readonly string[] = IMPLEMENTED_VERSIONS,
): string | null {
  if (!isPlainObject(value)) {
    return 'a checkpoint is a plain object';
  }
  if (!hasExactly(value, CHECKPOINT_KEYS)) {
    return `a checkpoint has exactly the properties ${CHECKPOINT_KEYS.join(', ')}`;
  }
  const { spec, from, to, day, previous, head, root, hash } = value;
  const unimplemented = specProblem(spec, versions);
  if (unimplemented !== null) {
    return unimplemented;
  }
  if (!Number.isSafeInteger(from) || (from as number) < 1) {
    return 'from must be a positive integer';
  }
  if (!Number.isSafeInteger(to) || (to as number) < (from as number) - 1) {
    return 'to must be an integer no less than from minus one';
  }
  if (typeof day !== 'string' || checkpointDay(day) !== day) {
    return 'day must be a checkpoint day';
  }
  if (previous !== null && !isHexDigest(previous)) {
    return 'previous must be null or a SHA-256 hex digest';
  }
  if (!isHexDigest(head) || !isHexDigest(root) || !isHexDigest(hash)) {
    return 'head, root and hash must be SHA-256 hex digests';
  }
  const checkpoint = value as unknown as Checkpoint;
  return checkpointHash(bodyOfCheckpoint(checkpoint)) === hash
    ? null
    : 'checkpoint hash does not match its content';
}

/** What is wrong with a checkpoint as the successor of `previous` (null for the first). */
export function checkpointProblem(
  value: unknown,
  previous: Checkpoint | null,
  versions: readonly string[] = IMPLEMENTED_VERSIONS,
): string | null {
  if (!isPlainObject(value)) {
    return 'a checkpoint is a plain object';
  }
  // The links are named before the shape, so a broken link reads as one and not as a wrong hash
  const expectedFrom = previous === null ? 1 : previous.to + 1;
  if (value.from !== expectedFrom) {
    return `range must start at ${expectedFrom}`;
  }
  const expectedPrevious = previous === null ? null : previous.hash;
  if (value.previous !== expectedPrevious) {
    return 'previous does not match the checkpoint before';
  }
  const shape = checkpointShapeProblem(value, versions);
  if (shape !== null) {
    return shape;
  }
  const checkpoint = value as unknown as Checkpoint;
  if (previous !== null && checkpoint.day <= previous.day) {
    return 'day must be later than the checkpoint before';
  }
  // An empty range has no entries to check the head against, so the head must be the one carried forward
  const inherited = previous === null ? GENESIS_PREVIOUS : previous.head;
  if (checkpoint.to === checkpoint.from - 1 && checkpoint.head !== inherited) {
    return 'head of an empty range must carry forward from the checkpoint before';
  }
  return null;
}

/** What is wrong with `entries` as the range a checkpoint closes; the entry hashes are recomputed, not trusted. */
export function coversRange(checkpoint: Checkpoint, entries: readonly Entry[]): string | null {
  if (entries.length !== checkpoint.to - checkpoint.from + 1) {
    return `the range holds ${checkpoint.to - checkpoint.from + 1} entries, not ${entries.length}`;
  }
  const hashes: string[] = [];
  for (const [index, entry] of entries.entries()) {
    if (entry.sequence !== checkpoint.from + index) {
      return `entry ${entry.sequence} is not the entry ${checkpoint.from + index} of the range`;
    }
    hashes.push(entryHash(bodyOf(entry)));
  }
  const head = hashes.at(-1);
  if (head !== undefined && head !== checkpoint.head) {
    return 'head does not match the last entry of the range';
  }
  return merkleRoot(hashes) === checkpoint.root
    ? null
    : 'root does not match the entries of the range';
}
