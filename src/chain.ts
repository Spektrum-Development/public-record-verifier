import {
  bodyOf,
  entryHash,
  entryShapeProblem,
  GENESIS_PREVIOUS,
  IMPLEMENTED_VERSIONS,
  type Entry,
} from './entry.js';

export type ChainFailureReason = 'spec' | 'shape' | 'sequence' | 'previous' | 'hash';

export type ChainVerdict =
  | { ok: true; entries: number; head: string | null; redactions: number }
  | { ok: false; sequence: number; reason: ChainFailureReason; detail: string };

export interface VerifyChainOptions {
  /** The entry the export continues from, when it does not start at genesis. */
  after?: Entry | null | undefined;
  /** The specification versions to accept; every implemented one by default. */
  versions?: readonly string[] | undefined;
}

const failure = (sequence: number, reason: ChainFailureReason, detail: string): ChainVerdict => ({
  ok: false,
  sequence,
  reason,
  detail,
});

/**
 * Walks the entries of an export in order, trusting nothing about their
 * shape, and checks each against SPEC.md section 9: the specification
 * version, the shape, the sequence, the link to the entry before and the
 * entry's own hash. The first failure names the sequence of the entry at
 * fault, or the position expected when the entry has no usable sequence, and
 * why.
 */
export function verifyChain(
  entries: Iterable<unknown>,
  { after = null, versions = IMPLEMENTED_VERSIONS }: VerifyChainOptions = {},
): ChainVerdict {
  let expectedSequence = after === null ? 1 : after.sequence + 1;
  let expectedPrevious = after === null ? GENESIS_PREVIOUS : after.hash;
  let head: string | null = after === null ? null : after.hash;
  let count = 0;
  let redactions = 0;
  for (const value of entries) {
    const problem = entryShapeProblem(value, versions);
    if (problem !== null) {
      return failure(expectedSequence, problem.kind, problem.detail);
    }
    const entry = value as Entry;
    const body = bodyOf(entry);
    if (body.sequence !== expectedSequence) {
      return failure(body.sequence, 'sequence', `expected sequence ${expectedSequence}`);
    }
    if (body.previous !== expectedPrevious) {
      return failure(body.sequence, 'previous', 'previous hash does not match the entry before');
    }
    if (entryHash(body) !== entry.hash) {
      return failure(body.sequence, 'hash', 'entry hash does not match its content');
    }
    if (body.event === 'redaction') {
      redactions += 1;
    }
    expectedSequence += 1;
    expectedPrevious = entry.hash;
    head = entry.hash;
    count += 1;
  }
  return { ok: true, entries: count, head, redactions };
}
