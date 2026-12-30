import { canonicalize, hasExactly, isPlainObject } from './canonical.js';
import { isNormalisedTimestamp } from './formats.js';
import { isHexDigest, sha256Hex } from './hash.js';

/** Carried by every entry and checkpoint; SPEC.md section 1 says what a change to it means. */
export const SPEC_VERSION = '1.0.0-draft';

/** The versions this verifier implements; anything written under another fails with kind `spec`. */
export const IMPLEMENTED_VERSIONS: readonly string[] = [SPEC_VERSION];

/** What is wrong with a `spec` value, or null when it names an implemented version. */
export const specProblem = (spec: unknown, versions: readonly string[]): string | null =>
  typeof spec === 'string' && versions.includes(spec)
    ? null
    : `specification ${String(spec)} is not implemented`;

/** The events that speak about one item and therefore carry its identity and revision. */
const ITEM_EVENT_LIST = [
  'item',
  'superseded',
  'tombstone',
  'reinstated',
  'redaction',
  'divergence',
] as const;

/** The events an operator appends (SPEC.md section 5.2): about no item, and never private. */
export const OPERATOR_EVENTS = [
  'gate',
  'publishing-approval',
  'source-unavailable',
  'source-change-declared',
  'record-restored',
  'key-rotation',
  'launch',
  'erasure-approved',
  'de-anonymisation',
] as const;

/** Every event type, as one partition: item events, the private entry, operator events. */
export const EVENT_TYPES = [...ITEM_EVENT_LIST, 'private', ...OPERATOR_EVENTS] as const;

export type EventType = (typeof EVENT_TYPES)[number];
export type ItemEvent = (typeof ITEM_EVENT_LIST)[number];
export type OperatorEvent = (typeof OPERATOR_EVENTS)[number];

export const isOperatorEvent = (value: unknown): value is OperatorEvent =>
  typeof value === 'string' && (OPERATOR_EVENTS as readonly string[]).includes(value);

export const ITEM_EVENTS: ReadonlySet<EventType> = new Set<EventType>(ITEM_EVENT_LIST);

/** What names an item across every entry about it (SPEC.md section 5.3); a reused id with another creation marker is another item. */
export interface Identity {
  source: string;
  id: string;
  creationMarker: string;
}

export interface EntryBody {
  spec: string;
  /** 1 for the genesis entry, then previous plus one, with no gap ever. */
  sequence: number;
  /** The hash of the entry before, or sixty-four zeros for the genesis entry. */
  previous: string;
  event: EventType;
  identity: Identity | null;
  /** The product's version marker for the observed state; null when the entry speaks about no item. */
  revision: string | null;
  /** SHA-256 of the canonical committed item, or the whole-item commitment of a private entry. */
  payload: string;
  /** The product's own time for the change; null when the product has none or the entry is private. */
  sourceTime: string | null;
  /** When the record appended; for a private entry, the checkpoint day. */
  recordTime: string;
}

export interface Entry extends EntryBody {
  hash: string;
}

export const GENESIS_PREVIOUS = '0'.repeat(64);

const BODY_KEYS = [
  'event',
  'identity',
  'payload',
  'previous',
  'recordTime',
  'revision',
  'sequence',
  'sourceTime',
  'spec',
] as const;
const IDENTITY_KEYS = ['creationMarker', 'id', 'source'] as const;

/** The body of a published entry: everything but its hash. */
export const bodyOf = (entry: Entry): EntryBody => ({
  spec: entry.spec,
  sequence: entry.sequence,
  previous: entry.previous,
  event: entry.event,
  identity: entry.identity,
  revision: entry.revision,
  payload: entry.payload,
  sourceTime: entry.sourceTime,
  recordTime: entry.recordTime,
});

/** The entry hash covers the whole body, previous hash included, so each entry seals the one before. */
export const entryHash = (body: EntryBody): string => sha256Hex(canonicalize(body));

const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value !== '';

const identityProblem = (value: unknown): string | null => {
  if (!isPlainObject(value) || !hasExactly(value, IDENTITY_KEYS)) {
    return `an identity has exactly the properties ${IDENTITY_KEYS.join(', ')}`;
  }
  return IDENTITY_KEYS.every((key) => nonEmpty(value[key]))
    ? null
    : 'every identity property is a non-empty string';
};

/**
 * What is wrong with the shape of an entry as read from an export, or null
 * when nothing is (SPEC.md section 5). `sealed` entries carry a `hash`;
 * unsealed bodies do not. Nothing is trusted: a verifier reads what anyone
 * published.
 */
export function shapeProblem(value: unknown, sealed = false): string | null {
  if (!isPlainObject(value)) {
    return 'an entry is a plain object';
  }
  const keys = sealed ? [...BODY_KEYS, 'hash'].sort() : [...BODY_KEYS];
  if (!hasExactly(value, keys)) {
    return `an entry has exactly the properties ${keys.join(', ')}`;
  }
  const { event, sequence, previous, payload, hash, recordTime, sourceTime, identity, revision } =
    value;
  if (typeof value.spec !== 'string') {
    return 'spec must be a string';
  }
  if (typeof event !== 'string' || !EVENT_TYPES.includes(event as EventType)) {
    return `unknown event type ${JSON.stringify(event)}`;
  }
  if (!Number.isSafeInteger(sequence) || (sequence as number) < 1) {
    return `sequence must be a positive integer, got ${JSON.stringify(sequence)}`;
  }
  if (!isHexDigest(previous)) {
    return 'previous must be a SHA-256 hex digest';
  }
  if (!isHexDigest(payload)) {
    return 'payload must be a SHA-256 hex digest';
  }
  if (sealed && !isHexDigest(hash)) {
    return 'hash must be a SHA-256 hex digest';
  }
  if (!isNormalisedTimestamp(recordTime)) {
    return 'recordTime must be a normalised timestamp';
  }
  if (sourceTime !== null && !isNormalisedTimestamp(sourceTime)) {
    return 'sourceTime must be null or a normalised timestamp';
  }
  if (ITEM_EVENTS.has(event as EventType)) {
    const problem = identityProblem(identity);
    if (problem !== null) {
      return `a ${event} entry needs an identity: ${problem}`;
    }
    if (!nonEmpty(revision)) {
      return `a ${event} entry needs a revision`;
    }
  } else if (identity !== null || revision !== null) {
    return `a ${event} entry carries no identity or revision`;
  }
  if (event === 'private' && sourceTime !== null) {
    return 'a private entry carries no source time';
  }
  return null;
}

export interface EntryProblem {
  kind: 'spec' | 'shape' | 'hash';
  detail: string;
}

/** What is wrong with a published entry's version or shape (SPEC.md section 9, steps 1 and 2). */
export function entryShapeProblem(
  value: unknown,
  versions: readonly string[] = IMPLEMENTED_VERSIONS,
): EntryProblem | null {
  const unimplemented = specProblem(isPlainObject(value) ? value.spec : undefined, versions);
  if (unimplemented !== null) {
    return { kind: 'spec', detail: unimplemented };
  }
  const shape = shapeProblem(value, true);
  return shape === null ? null : { kind: 'shape', detail: shape };
}

/** What is wrong with a published entry on its own: version, shape and hash (section 9, steps 1, 2 and 5). */
export function entryProblem(
  value: unknown,
  versions: readonly string[] = IMPLEMENTED_VERSIONS,
): EntryProblem | null {
  const problem = entryShapeProblem(value, versions);
  if (problem !== null) {
    return problem;
  }
  const entry = value as Entry;
  return entryHash(bodyOf(entry)) === entry.hash
    ? null
    : { kind: 'hash', detail: 'entry hash does not match its content' };
}

export type EntryFields = Pick<
  EntryBody,
  'event' | 'identity' | 'revision' | 'payload' | 'sourceTime' | 'recordTime'
>;

/** The entry that follows `head` (null for the genesis entry), sealed with its hash. */
export function nextEntry(head: Entry | null, fields: EntryFields): Entry {
  // Picked one by one: a spread would let a caller's stray property into the hashed body
  const body: EntryBody = {
    spec: SPEC_VERSION,
    sequence: head === null ? 1 : head.sequence + 1,
    previous: head === null ? GENESIS_PREVIOUS : head.hash,
    event: fields.event,
    identity: fields.identity,
    revision: fields.revision,
    payload: fields.payload,
    sourceTime: fields.sourceTime,
    recordTime: fields.recordTime,
  };
  const problem = shapeProblem(body);
  if (problem !== null) {
    throw new TypeError(problem);
  }
  return { ...body, hash: entryHash(body) };
}
