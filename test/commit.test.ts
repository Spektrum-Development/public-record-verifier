import { describe, expect, it } from 'vitest';
import { canonicalize } from '../src/canonical.js';
import {
  commitField,
  commitItem,
  committedForm,
  newSalt,
  payloadOf,
  redactionPayload,
  SALT_BYTES,
  saltFingerprint,
} from '../src/commit.js';
import { HEX_DIGEST, sha256Hex } from '../src/hash.js';

describe('newSalt', () => {
  it('is thirty-two random bytes, different every time', () => {
    const first = newSalt();
    expect(first).toHaveLength(SALT_BYTES);
    expect(Buffer.from(first).equals(Buffer.from(newSalt()))).toBe(false);
  });
});

describe('commitField', () => {
  const salt = Buffer.alloc(SALT_BYTES, 7);

  it('is a keyed hash over the field name and the value, so equal values in different fields differ', () => {
    expect(commitField(salt, 'email', 'a@example.org')).not.toBe(
      commitField(salt, 'phone', 'a@example.org'),
    );
    expect(commitField(salt, 'email', 'a@example.org')).toMatch(HEX_DIGEST);
  });

  it('differs per item, so the same email in two items never collides', () => {
    expect(commitField(newSalt(), 'email', 'a@example.org')).not.toBe(
      commitField(newSalt(), 'email', 'a@example.org'),
    );
  });

  it('recomputes with the salt, and is neither the plain digest nor stable under a salt change', () => {
    const commitment = commitField(salt, 'body', 'hola');
    expect(commitField(Buffer.from(salt), 'body', 'hola')).toBe(commitment);
    // A dictionary attack on a short body needs the salt: the unkeyed digest is another value
    expect(commitment).not.toBe(sha256Hex(canonicalize({ field: 'body', value: 'hola' })));
    expect(commitment).not.toBe(sha256Hex('hola'));
    const oneByteOff = Buffer.from(salt);
    oneByteOff[0] = (oneByteOff[0] ?? 0) ^ 1;
    expect(commitField(oneByteOff, 'body', 'hola')).not.toBe(commitment);
  });

  it('covers structured values through the canonical form', () => {
    expect(commitField(salt, 'meta', { beta: 1, alpha: 2 })).toBe(
      commitField(salt, 'meta', { alpha: 2, beta: 1 }),
    );
    expect(commitField(salt, 'meta', { alpha: 2 })).not.toBe(
      commitField(salt, 'meta', { alpha: 3 }),
    );
  });
});

describe('commitItem', () => {
  it('commits a whole item at once, as a private entry does', () => {
    const salt = newSalt();
    expect(commitItem(salt, { title: 'x', body: 'y' })).toBe(
      commitItem(salt, { body: 'y', title: 'x' }),
    );
    expect(commitItem(salt, { title: 'x' })).not.toBe(commitItem(newSalt(), { title: 'x' }));
  });
});

describe('saltFingerprint', () => {
  it('names a salt without revealing it, for the redaction event', () => {
    const salt = newSalt();
    expect(saltFingerprint(salt)).toBe(sha256Hex(salt));
    expect(saltFingerprint(salt)).not.toContain(Buffer.from(salt).toString('hex').slice(0, 8));
  });
});

describe('committedForm', () => {
  const allowlist = {
    componentId: 'as-is',
    publishedAt: 'timestamp',
    versionsCount: 'integer',
    fingerprint: 'as-is',
  } as const;
  const proposal = {
    componentId: '16',
    publishedAt: '2026-09-22T21:45:19+00:00',
    versionsCount: '3',
    fingerprint: null,
    title: 'A proposal',
    body: 'With a name in it',
    skipped: undefined,
  };

  it('keeps the allowlisted fields plain and normalised, and commits every other field', () => {
    const salt = Buffer.alloc(SALT_BYTES, 1);
    const form = committedForm('decidim.proposal', proposal, allowlist, salt);
    expect(form).toEqual({
      type: 'decidim.proposal',
      plain: {
        componentId: '16',
        publishedAt: '2026-09-22T21:45:19.000Z',
        versionsCount: 3,
        fingerprint: null,
      },
      committed: {
        title: commitField(salt, 'title', 'A proposal'),
        body: commitField(salt, 'body', 'With a name in it'),
      },
    });
    expect(payloadOf(form)).toBe(sha256Hex(canonicalize(form)));
  });

  it('carries no commitments and needs no salt once the item is erased', () => {
    const form = committedForm('decidim.proposal', proposal, allowlist, null);
    expect(form.committed).toBeNull();
    expect(Object.keys(form.plain)).toEqual([
      'componentId',
      'publishedAt',
      'versionsCount',
      'fingerprint',
    ]);
  });

  it('refuses a plain field that does not fit its format', () => {
    expect(() =>
      committedForm('decidim.proposal', { ...proposal, versionsCount: 'three' }, allowlist, null),
    ).toThrow(TypeError);
    expect(() =>
      committedForm('decidim.proposal', { ...proposal, componentId: 1.5 }, allowlist, null),
    ).toThrow(TypeError);
    expect(() =>
      committedForm(
        'decidim.proposal',
        { ...proposal, componentId: { nested: 1 } },
        allowlist,
        null,
      ),
    ).toThrow(TypeError);
  });

  it('commits a field named like an Object.prototype member instead of treating it as plain', () => {
    const salt = Buffer.alloc(SALT_BYTES, 2);
    const form = committedForm(
      'x',
      { componentId: '1', constructor: 'c', toString: 't' },
      allowlist,
      salt,
    );
    expect(form.plain).toEqual({ componentId: '1' });
    expect(Object.keys(form.committed ?? {}).sort()).toEqual(['constructor', 'toString']);
  });

  it('commits a non-integer number anywhere in a value as its string form', () => {
    const salt = Buffer.alloc(SALT_BYTES, 3);
    expect(commitField(salt, 'coordinates', [151.2, -33.9, 0])).toBe(
      commitField(salt, 'coordinates', ['151.2', '-33.9', 0]),
    );
    expect(commitItem(salt, { location: { coordinates: [151.2, -33.9] } })).toBe(
      commitItem(salt, { location: { coordinates: ['151.2', '-33.9'] } }),
    );
    expect(commitField(salt, 'score', 0.30000000000000004)).toMatch(HEX_DIGEST);
  });

  it('keeps an object of digests plain when the allowlist says so', () => {
    const digest = sha256Hex('audio bytes');
    const form = committedForm(
      'odk.submission',
      { attachments: { 'a.m4a': digest } },
      { attachments: 'digests' },
      null,
    );
    expect(form.plain).toEqual({ attachments: { 'a.m4a': digest } });
    expect(() =>
      committedForm(
        'odk.submission',
        { attachments: { 'a.m4a': 'nope' } },
        { attachments: 'digests' },
        null,
      ),
    ).toThrow(TypeError);
  });
});

describe('redactionPayload', () => {
  it('is the digest of the canonical object naming the salt fingerprint', () => {
    const salt = newSalt();
    expect(redactionPayload(saltFingerprint(salt))).toBe(
      sha256Hex(canonicalize({ saltFingerprint: saltFingerprint(salt) })),
    );
  });
});
