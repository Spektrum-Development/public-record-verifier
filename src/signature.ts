import { createPublicKey, verify } from 'node:crypto';
import { canonicalize, isPlainObject } from './canonical.js';
import type { Checkpoint } from './checkpoint.js';
import { SPEC_VERSION } from './entry.js';
import { isCheckpointDay } from './formats.js';
import { isHexDigest, sha256Hex } from './hash.js';

/** ECDSA over P-256 with SHA-256, the one signature algorithm of SPEC.md section 10.6. */
export const ALGORITHM = 'ES256';

/**
 * A key that signs checkpoints (SPEC.md section 10.7): its public half as
 * base64 of the DER SubjectPublicKeyInfo, named by the digest of those bytes,
 * and the first checkpoint day it signs.
 */
export interface KeyRecord {
  spec: string;
  keyId: string;
  algorithm: string;
  publicKey: string;
  from: string;
}

/** A hand-over from one key to the next, signed by both over the same statement (SPEC.md section 10.7). */
export interface Rotation {
  spec: string;
  from: string;
  to: string;
  /** The first checkpoint day the new key signs; the old key's last is the day before. */
  day: string;
  signatures: { from: string; to: string };
}

/** A checkpoint's signature, published beside it (SPEC.md section 10.6). */
export interface SignedCheckpoint {
  spec: string;
  checkpoint: string;
  keyId: string;
  algorithm: string;
  signature: string;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const bytesOf = (base64: string): Buffer | null =>
  typeof base64 === 'string' && base64.length > 0 && BASE64.test(base64)
    ? Buffer.from(base64, 'base64')
    : null;

/** What a key signs for a checkpoint: its purpose named, so a checkpoint signature never reads as anything else. */
export const checkpointStatement = (checkpointHash: string): string =>
  canonicalize({ purpose: 'dbc.checkpoint', spec: SPEC_VERSION, checkpoint: checkpointHash });

/** What both keys sign for a rotation: the hand-over, and the new key itself. */
export const rotationStatement = (
  rotation: Pick<Rotation, 'from' | 'to' | 'day'>,
  publicKey: string,
): string =>
  canonicalize({
    purpose: 'dbc.key-rotation',
    spec: SPEC_VERSION,
    from: rotation.from,
    to: rotation.to,
    day: rotation.day,
    publicKey,
  });

/** A key record for a public key: its id is the digest of the key's DER bytes. */
export function keyRecord(publicKey: string, from: string): KeyRecord {
  const der = bytesOf(publicKey);
  if (der === null) {
    throw new TypeError('a public key is base64 of its DER SubjectPublicKeyInfo');
  }
  return { spec: SPEC_VERSION, keyId: sha256Hex(der), algorithm: ALGORITHM, publicKey, from };
}

/** What is wrong with a key record as published, or null. */
export function keyRecordProblem(value: unknown): string | null {
  if (!isPlainObject(value)) {
    return 'a key record is a plain object';
  }
  const keys = Object.keys(value).sort().join(',');
  if (keys !== 'algorithm,from,keyId,publicKey,spec') {
    return `a key record has exactly spec, keyId, algorithm, publicKey and from, not ${keys}`;
  }
  if (value.algorithm !== ALGORITHM) {
    return `the algorithm must be ${ALGORITHM}`;
  }
  if (!isCheckpointDay(value.from)) {
    return 'from must be a checkpoint day: UTC midnight in the fixed timestamp format';
  }
  const der = typeof value.publicKey === 'string' ? bytesOf(value.publicKey) : null;
  if (der === null) {
    return 'publicKey must be base64 of a DER SubjectPublicKeyInfo';
  }
  try {
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      return 'publicKey must be a P-256 key';
    }
  } catch {
    return 'publicKey is not a key';
  }
  return value.keyId === sha256Hex(der) ? null : 'keyId must be the digest of the public key';
}

/** Whether `signature` (base64 of a DER ECDSA signature) is the key's over `statement`. */
export function verifyStatement(key: KeyRecord, statement: string, signature: string): boolean {
  const der = bytesOf(key.publicKey);
  const signed = bytesOf(signature);
  if (der === null || signed === null) {
    return false;
  }
  try {
    return verify(
      'sha256',
      Buffer.from(statement, 'utf8'),
      { key: createPublicKey({ key: der, format: 'der', type: 'spki' }), dsaEncoding: 'der' },
      signed,
    );
  } catch {
    return false;
  }
}

export type KeyHistory = { ok: true; keys: KeyRecord[] } | { ok: false; problem: string };

/**
 * The keys in the order they signed, from the first to the current, each
 * handed over to the next by a rotation both signed. The first key is the one
 * no rotation leads to; `trusted` anchors it on a key id known from elsewhere,
 * without which a verifier can only report that it trusted the first key it
 * was given.
 */
export function keyHistory(
  keys: readonly KeyRecord[],
  rotations: readonly Rotation[],
  trusted?: string,
): KeyHistory {
  for (const key of keys) {
    const problem = keyRecordProblem(key);
    if (problem !== null) {
      const name = isPlainObject(key) ? String(key.keyId) : 'record';
      return { ok: false, problem: `key ${name}: ${problem}` };
    }
  }
  const byId = new Map(keys.map((key) => [key.keyId, key]));
  const successor = new Map<string, Rotation>();
  const handedTo = new Set<string>();
  for (const rotation of rotations) {
    if (!isPlainObject(rotation)) {
      return { ok: false, problem: 'a rotation is a plain object' };
    }
    const from = byId.get(rotation.from);
    const to = byId.get(rotation.to);
    if (from === undefined || to === undefined) {
      return {
        ok: false,
        problem: `rotation ${rotation.from} → ${rotation.to} names a key not published`,
      };
    }
    if (successor.has(rotation.from) || handedTo.has(rotation.to)) {
      return {
        ok: false,
        problem: `rotation ${rotation.from} → ${rotation.to}: a key is handed over once`,
      };
    }
    if (rotation.day !== to.from) {
      return {
        ok: false,
        problem: `rotation to ${rotation.to} must take effect on the new key's first day`,
      };
    }
    if (!(rotation.day > from.from)) {
      return {
        ok: false,
        problem: `rotation to ${rotation.to} must take effect later than the key it replaces`,
      };
    }
    const statement = rotationStatement(rotation, to.publicKey);
    if (
      !isPlainObject(rotation.signatures) ||
      !verifyStatement(from, statement, rotation.signatures.from)
    ) {
      return {
        ok: false,
        problem: `rotation ${rotation.from} → ${rotation.to} is not signed by the key it replaces`,
      };
    }
    if (!verifyStatement(to, statement, rotation.signatures.to)) {
      return {
        ok: false,
        problem: `rotation ${rotation.from} → ${rotation.to} is not signed by the new key`,
      };
    }
    successor.set(rotation.from, rotation);
    handedTo.add(rotation.to);
  }
  const firsts = keys.filter((key) => !handedTo.has(key.keyId));
  if (firsts.length !== 1) {
    return {
      ok: false,
      problem: `the history must have one first key, the one no rotation leads to; it has ${firsts.length}`,
    };
  }
  const [first] = firsts as [KeyRecord];
  if (trusted !== undefined && first.keyId !== trusted) {
    return { ok: false, problem: `the first key is ${first.keyId}, not the trusted ${trusted}` };
  }
  const ordered: KeyRecord[] = [first];
  let current = first;
  for (
    let next = successor.get(current.keyId);
    next !== undefined;
    next = successor.get(current.keyId)
  ) {
    current = byId.get(next.to) as KeyRecord;
    ordered.push(current);
  }
  if (ordered.length !== keys.length) {
    return {
      ok: false,
      problem: 'every published key must be reached from the first by rotations',
    };
  }
  return { ok: true, keys: ordered };
}

/** The key that signs checkpoints of `day`: the last whose first day is not after it. */
export const keyForDay = (history: readonly KeyRecord[], day: string): KeyRecord | undefined =>
  history.findLast((key) => key.from <= day);

/** What is wrong with a checkpoint's signature against the key history, or null when it holds. */
export function checkpointSignatureProblem(
  value: unknown,
  checkpoint: Checkpoint,
  history: readonly KeyRecord[],
): string | null {
  if (!isPlainObject(value)) {
    return 'a signature is a plain object';
  }
  if (value.checkpoint !== checkpoint.hash || !isHexDigest(value.checkpoint)) {
    return 'the signature names another checkpoint';
  }
  if (value.algorithm !== ALGORITHM) {
    return `the algorithm must be ${ALGORITHM}`;
  }
  const key = history.find((each) => each.keyId === value.keyId);
  if (key === undefined) {
    return 'the signing key is not in the key history';
  }
  const expected = keyForDay(history, checkpoint.day);
  if (expected?.keyId !== key.keyId) {
    return key.from > checkpoint.day
      ? 'the signing key is not the key of that day: it took over later'
      : 'the signing key is not the key of that day: it was retired before it';
  }
  return typeof value.signature === 'string' &&
    verifyStatement(key, checkpointStatement(checkpoint.hash), value.signature)
    ? null
    : 'the signature does not verify';
}
