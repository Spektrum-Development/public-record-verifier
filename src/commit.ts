import { randomBytes } from 'node:crypto';
import { canonicalize, isPlainObject } from './canonical.js';
import { normaliseInteger, normaliseTimestamp, numbersAsCommitted } from './formats.js';
import { hmacSha256Hex, isHexDigest, sha256Hex } from './hash.js';

/** One salt per item, held only by the record; destroying it is what erasure means. */
export const SALT_BYTES = 32;

export const newSalt = (): Uint8Array => randomBytes(SALT_BYTES);

/**
 * A keyed commitment over a field name and its value (SPEC.md section 6.3).
 * The field name is the domain tag, so equal values in different fields never
 * collide; the salt is the key, so nothing recomputes a value without it.
 */
export function commitField(salt: Uint8Array, field: string, value: unknown): string {
  return hmacSha256Hex(salt, canonicalize({ field, value: numbersAsCommitted(value) }));
}

/** A keyed commitment over a whole item: the payload of a private entry (SPEC.md section 7). */
export function commitItem(salt: Uint8Array, item: unknown): string {
  return hmacSha256Hex(salt, canonicalize(numbersAsCommitted(item)));
}

/** Names a salt without revealing it, for the redaction event that records its destruction. */
export const saltFingerprint = (salt: Uint8Array): string => sha256Hex(salt);

/** The payload of a redaction entry (SPEC.md section 5.2), from the fingerprint that outlives the salt. */
export const redactionPayload = (saltFingerprint: string): string =>
  sha256Hex(canonicalize({ saltFingerprint }));

/**
 * How a plain field is normalised before it enters the committed form (SPEC.md
 * section 6.2): `as-is` keeps a string, boolean or null; `digests` keeps an
 * object of names to digests.
 */
export type PlainFormat = 'as-is' | 'timestamp' | 'integer' | 'digests';

/** The plain fields of one item type, each with its format; every other field is committed. */
export type Allowlist = Readonly<Record<string, PlainFormat>>;

export interface CommittedForm {
  type: string;
  plain: Record<string, unknown>;
  /** One commitment per remaining field, or null once the item's salt is destroyed. */
  committed: Record<string, string> | null;
}

function normalisePlain(field: string, value: unknown, format: PlainFormat): unknown {
  if (value === null) {
    return null;
  }
  switch (format) {
    case 'timestamp':
      return normaliseTimestamp(typeof value === 'number' ? value : String(value));
    case 'integer':
      return normaliseInteger(value);
    case 'digests':
      if (isPlainObject(value) && Object.values(value).every(isHexDigest)) {
        return { ...value };
      }
      throw new TypeError(`${field} must map names to SHA-256 hex digests`);
    default:
      if (typeof value === 'string' || typeof value === 'boolean') {
        return value;
      }
      throw new TypeError(`${field} must be a string, a boolean or null in the plain part`);
  }
}

/**
 * The committed form of an item (SPEC.md section 6.1): allowlisted fields in
 * the plain part, normalised; every other field committed under the item's
 * salt; no commitments at all for an erased item. A field whose value is
 * undefined is absent, as in the canonical form.
 */
export function committedForm(
  type: string,
  item: Readonly<Record<string, unknown>>,
  allowlist: Allowlist,
  salt: Uint8Array | null,
): CommittedForm {
  const plain: Record<string, unknown> = {};
  const committed: Record<string, string> = {};
  for (const [field, value] of Object.entries(item)) {
    if (value === undefined) {
      continue;
    }
    // Own properties only: a product field named `constructor` is not on any allowlist
    if (Object.hasOwn(allowlist, field)) {
      plain[field] = normalisePlain(field, value, allowlist[field] as PlainFormat);
    } else if (salt !== null) {
      committed[field] = commitField(salt, field, value);
    }
  }
  return { type, plain, committed: salt === null ? null : committed };
}

/** The payload of an item entry: the digest of the canonical committed form. */
export const payloadOf = (form: CommittedForm): string => sha256Hex(canonicalize(form));
