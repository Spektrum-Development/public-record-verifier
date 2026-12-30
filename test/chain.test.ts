import { describe, expect, it } from 'vitest';
import { verifyChain } from '../src/chain.js';
import {
  bodyOf,
  entryHash,
  EVENT_TYPES,
  GENESIS_PREVIOUS,
  IMPLEMENTED_VERSIONS,
  ITEM_EVENTS,
  nextEntry,
  SPEC_VERSION,
  type Entry,
  type EventType,
  type Identity,
} from '../src/entry.js';
import { HEX_DIGEST, sha256Hex } from '../src/hash.js';

/** A small deterministic generator, so a failing run can be reproduced from its seed. */
function pseudoRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

/** Narrows an indexed element, which strict indexing types as possibly undefined. */
function required<Value>(value: Value | undefined, what: string): Value {
  if (value === undefined) {
    throw new Error(`${what} expected`);
  }
  return value;
}

// Redactions are built explicitly below, so a random chain never redacts by accident
const RANDOM_ITEM_EVENTS = [...ITEM_EVENTS].filter((event) => event !== 'redaction');
const OPERATOR_EVENTS = ['gate', 'source-unavailable', 'launch'] as const;

const identityOf = (index: number): Identity => ({
  source: 'decidim.proposal',
  id: String(index),
  creationMarker: '2026-09-24T00:00:00.000Z',
});

/** A chain of `length` entries in a random mix of event types. */
function buildChain(length: number, seed = 1): Entry[] {
  const random = pseudoRandom(seed);
  const entries: Entry[] = [];
  let head: Entry | null = null;
  for (let index = 1; index <= length; index += 1) {
    const roll = random();
    let event: EventType;
    let identity: Identity | null = null;
    if (roll < 0.7) {
      event = required(
        RANDOM_ITEM_EVENTS[Math.floor(random() * RANDOM_ITEM_EVENTS.length)],
        'an event',
      );
      identity = identityOf(index);
    } else if (roll < 0.9) {
      event = 'private';
    } else {
      event = required(OPERATOR_EVENTS[Math.floor(random() * OPERATOR_EVENTS.length)], 'an event');
    }
    head = nextEntry(head, {
      event,
      identity,
      revision: identity === null ? null : '1',
      payload: sha256Hex(`payload ${index} ${roll}`),
      sourceTime: event === 'private' ? null : '2026-09-24T01:00:00.000Z',
      recordTime: event === 'private' ? '2026-09-24T00:00:00.000Z' : '2026-09-24T01:00:05.000Z',
    });
    entries.push(head);
  }
  return entries;
}

const ITEM = {
  event: 'item',
  identity: identityOf(1),
  revision: '1',
  payload: sha256Hex('x'),
  sourceTime: null,
  recordTime: '2026-09-24T00:00:00.000Z',
} as const;

describe('nextEntry', () => {
  it('starts at sequence 1 from the genesis previous hash and chains each hash to the next', () => {
    const [first, second] = buildChain(2);
    expect(first).toMatchObject({ spec: SPEC_VERSION, sequence: 1, previous: GENESIS_PREVIOUS });
    expect(second).toMatchObject({ sequence: 2, previous: first?.hash });
    expect(first?.hash).toMatch(HEX_DIGEST);
    const genesis = required(first, 'two entries');
    expect(entryHash(bodyOf(genesis))).toBe(genesis.hash);
  });

  it('refuses a payload that is not a SHA-256 hex digest and a time that is not normalised', () => {
    expect(() => nextEntry(null, { ...ITEM, payload: 'abc' })).toThrow(TypeError);
    expect(() => nextEntry(null, { ...ITEM, recordTime: '2026-09-24T00:00:00Z' })).toThrow(
      TypeError,
    );
    expect(() => nextEntry(null, { ...ITEM, recordTime: '2026-02-30T00:00:00.000Z' })).toThrow(
      TypeError,
    );
  });

  it('requires an identity and a revision for item events, and neither for private and operator events', () => {
    expect(() => nextEntry(null, { ...ITEM, identity: null })).toThrow(TypeError);
    expect(() => nextEntry(null, { ...ITEM, revision: null })).toThrow(TypeError);
    const operator = { ...ITEM, event: 'launch', identity: null, revision: null } as const;
    expect(nextEntry(null, operator).event).toBe('launch');
    expect(() => nextEntry(null, { ...operator, identity: identityOf(1) })).toThrow(TypeError);
    expect(() => nextEntry(null, { ...operator, revision: '1' })).toThrow(TypeError);
    const privateEntry = { ...operator, event: 'private' } as const;
    expect(nextEntry(null, privateEntry).event).toBe('private');
    expect(() =>
      nextEntry(null, { ...privateEntry, sourceTime: '2026-09-24T00:00:00.000Z' }),
    ).toThrow(TypeError);
  });
});

describe('verifyChain', () => {
  it('accepts 1,000 entries in a random order of event types, from genesis', () => {
    const entries = buildChain(1000, 42);
    expect(new Set(entries.map((entry) => entry.event)).size).toBeGreaterThan(5);
    expect(verifyChain(entries)).toEqual({
      ok: true,
      entries: 1000,
      head: entries[999]?.hash,
      redactions: 0,
    });
  });

  it('fails at entry 500 when one byte of it is flipped', () => {
    const entries = buildChain(1000, 7);
    const target = required(entries[499], 'entry 500');
    const flipped = `${target.payload[0] === 'a' ? 'b' : 'a'}${target.payload.slice(1)}`;
    entries[499] = { ...target, payload: flipped };
    expect(verifyChain(entries)).toMatchObject({ ok: false, sequence: 500, reason: 'hash' });
  });

  it('fails at a sequence gap and at a broken previous hash', () => {
    const gapped = buildChain(1000, 9);
    gapped.splice(499, 1);
    expect(verifyChain(gapped)).toMatchObject({ ok: false, sequence: 501, reason: 'sequence' });

    const broken = buildChain(10);
    const tenth = required(broken[9], 'ten entries');
    // A re-sealed entry pointing at the wrong predecessor: its own hash is fine, the link is not
    const detached = { ...bodyOf(tenth), previous: sha256Hex('elsewhere') };
    broken[9] = { ...detached, hash: entryHash(detached) };
    expect(verifyChain(broken)).toMatchObject({ ok: false, sequence: 10, reason: 'previous' });
  });

  it('fails on a specification version it does not implement, an unknown event, or a malformed entry', () => {
    const entry = required(buildChain(1)[0], 'one entry');
    expect(verifyChain([{ ...entry, spec: '9.9.9' }])).toMatchObject({
      ok: false,
      sequence: 1,
      reason: 'spec',
    });
    // A version the caller declares as implemented passes the version check and fails only on its hash
    expect(verifyChain([{ ...entry, spec: '9.9.9' }], { versions: ['9.9.9'] })).toMatchObject({
      reason: 'hash',
    });
    expect(IMPLEMENTED_VERSIONS).toContain(SPEC_VERSION);
    expect(verifyChain([{ ...entry, event: 'bogus' as EventType }])).toMatchObject({
      ok: false,
      sequence: 1,
      reason: 'shape',
    });
    expect(verifyChain([{ ...entry, sequence: 2 }])).toMatchObject({
      ok: false,
      sequence: 2,
      reason: 'sequence',
    });
    expect(verifyChain([])).toEqual({ ok: true, entries: 0, head: null, redactions: 0 });
  });

  it('fails, never throws, on an export whose entries are not what the specification shapes', () => {
    const [genesis] = buildChain(1);
    expect(verifyChain([null])).toMatchObject({ ok: false, sequence: 1, reason: 'spec' });
    expect(verifyChain(['entry'])).toMatchObject({ ok: false, sequence: 1, reason: 'spec' });
    expect(verifyChain([{ spec: SPEC_VERSION }])).toMatchObject({
      ok: false,
      sequence: 1,
      reason: 'shape',
    });
    const withoutIdentity: Record<string, unknown> = { ...required(genesis, 'genesis') };
    delete withoutIdentity.identity;
    expect(verifyChain([withoutIdentity])).toMatchObject({ ok: false, reason: 'shape' });
    // A property outside the body is not covered by the hash, so it must not verify
    expect(verifyChain([{ ...genesis, note: 'injected' }])).toMatchObject({
      ok: false,
      sequence: 1,
      reason: 'shape',
    });
    expect(verifyChain([{ ...genesis, sequence: 'one' }])).toMatchObject({
      ok: false,
      sequence: 1,
      reason: 'shape',
    });
  });

  it('verifies a chain that continues from a known head, as an export of one day does', () => {
    const entries = buildChain(20);
    const later = entries.slice(10);
    expect(verifyChain(later, { after: entries[9] })).toMatchObject({ ok: true, entries: 10 });
    expect(verifyChain(later)).toMatchObject({ ok: false, sequence: 11 });
  });

  it('counts redactions and keeps verifying after them', () => {
    const entries = buildChain(5);
    const redaction = nextEntry(entries[4] ?? null, {
      ...ITEM,
      event: 'redaction',
      payload: sha256Hex('salt fingerprint'),
      recordTime: '2026-09-25T00:00:00.000Z',
    });
    const afterwards = nextEntry(redaction, {
      ...ITEM,
      revision: '2',
      payload: sha256Hex('structural only'),
      sourceTime: '2026-09-25T00:00:00.000Z',
      recordTime: '2026-09-25T00:00:01.000Z',
    });
    expect(verifyChain([...entries, redaction, afterwards])).toEqual({
      ok: true,
      entries: 7,
      head: afterwards.hash,
      redactions: 1,
    });
  });

  it('knows every event type the specification names', () => {
    expect(EVENT_TYPES).toContain('source-change-declared');
    expect(EVENT_TYPES).toContain('publishing-approval');
    expect(EVENT_TYPES).toContain('erasure-approved');
    expect(EVENT_TYPES).toContain('de-anonymisation');
    expect(EVENT_TYPES).toHaveLength(16);
  });
});
