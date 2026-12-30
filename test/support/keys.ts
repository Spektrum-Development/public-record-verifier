import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import {
  checkpointStatement,
  keyRecord,
  rotationStatement,
  type KeyRecord,
  type Rotation,
  type SignedCheckpoint,
} from '../../src/signature.js';
import type { Checkpoint } from '../../src/checkpoint.js';

/** A signing key as a key service holds it: the private half stays here, the public half is published. */
export interface TestKey {
  privateKey: KeyObject;
  record: KeyRecord;
}

export function testKey(from: string): TestKey {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const der = publicKey.export({ type: 'spki', format: 'der' });
  return { privateKey, record: keyRecord(der.toString('base64'), from) };
}

export const signed = (key: TestKey, statement: string): string =>
  sign('sha256', Buffer.from(statement, 'utf8'), {
    key: key.privateKey,
    dsaEncoding: 'der',
  }).toString('base64');

export const signCheckpoint = (key: TestKey, checkpoint: Checkpoint): SignedCheckpoint => ({
  spec: checkpoint.spec,
  checkpoint: checkpoint.hash,
  keyId: key.record.keyId,
  algorithm: 'ES256',
  signature: signed(key, checkpointStatement(checkpoint.hash)),
});

/** A rotation from one key to the next, signed by both as the specification requires. */
export function rotate(from: TestKey, to: TestKey): Rotation {
  const body = { from: from.record.keyId, to: to.record.keyId, day: to.record.from };
  const statement = rotationStatement(body, to.record.publicKey);
  return {
    ...body,
    spec: to.record.spec,
    signatures: { from: signed(from, statement), to: signed(to, statement) },
  };
}
