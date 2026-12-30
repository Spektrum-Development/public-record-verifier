import { createHash, createHmac } from 'node:crypto';

/** Every digest in the record is SHA-256 written as 64 lowercase hex characters. */
export const HEX_DIGEST = /^[0-9a-f]{64}$/;

export const isHexDigest = (value: unknown): value is string =>
  typeof value === 'string' && HEX_DIGEST.test(value);

export const sha256Hex = (input: string | Uint8Array): string =>
  createHash('sha256').update(input).digest('hex');

export const hmacSha256Hex = (key: Uint8Array, message: string): string =>
  createHmac('sha256', key).update(message).digest('hex');
