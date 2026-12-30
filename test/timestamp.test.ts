import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCheckpoint, type Checkpoint } from '../src/checkpoint.js';
import { verifyExportTimestamps, type ExportFiles } from '../src/export.js';
import {
  certificatesInPem,
  isAuthorityName,
  timestampCertificates,
  timestampName,
  timestampRecordProblem,
  timestampRequest,
  verifyTimestamp,
  type TimestampRecord,
} from '../src/timestamp.js';
import { testAuthority } from './support/authority.js';

const fixture = (name: string): Uint8Array =>
  Uint8Array.from(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

// A checkpoint and the answers two public authorities gave for it on 13 November 2026
const CHECKPOINT = JSON.parse(
  readFileSync(new URL('./fixtures/timestamp-checkpoint.json', import.meta.url), 'utf8'),
) as Checkpoint;
const NONCE = Uint8Array.from(Buffer.from('00112233445566778899aabbccddeeff', 'hex'));
const DIGICERT = fixture('timestamp-digicert.tsr');
const SECTIGO = fixture('timestamp-sectigo.tsr');

const openssl = (() => {
  try {
    return execFileSync('openssl', ['version'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
})();

describe('a timestamp token', () => {
  it('verifies as two public authorities issued it, for the checkpoint and the nonce of the request', async () => {
    expect(
      await verifyTimestamp({ response: DIGICERT, checkpoint: CHECKPOINT, nonce: NONCE }),
    ).toEqual({
      ok: true,
      time: '2026-11-13T02:54:41.000Z',
      serial: '6de349e70b76d093b3e233cd974f2060',
      signer: 'US, DigiCert, Inc., DigiCert SHA256 RSA4096 Timestamp Responder 2026 1',
      anchored: false,
    });
    expect(
      await verifyTimestamp({ response: SECTIGO, checkpoint: CHECKPOINT, nonce: NONCE }),
    ).toMatchObject({
      ok: true,
      time: '2026-11-13T02:54:42.000Z',
      signer: expect.stringContaining('Sectigo Public Time Stamping Signer'),
    });
    // Without the nonce, as anyone reading the export checks it
    expect((await verifyTimestamp({ response: SECTIGO, checkpoint: CHECKPOINT })).ok).toBe(true);
  });

  it('is refused for any other checkpoint, and for a checkpoint that does not carry its own hash', async () => {
    const other = buildCheckpoint(null, [], '2026-11-11T00:00:00.000Z');
    expect(await verifyTimestamp({ response: DIGICERT, checkpoint: other })).toEqual({
      ok: false,
      problem: 'the token covers something other than this checkpoint',
    });
    // The token's own hash under another body: the day moved, the hash kept
    expect(
      await verifyTimestamp({
        response: DIGICERT,
        checkpoint: { ...other, hash: CHECKPOINT.hash },
      }),
    ).toEqual({ ok: false, problem: 'the checkpoint does not carry its own hash' });
  });

  it('is refused when it answers another nonce', async () => {
    const wrong = Uint8Array.from(NONCE).fill(7);
    expect(
      await verifyTimestamp({ response: DIGICERT, checkpoint: CHECKPOINT, nonce: wrong }),
    ).toEqual({
      ok: false,
      problem: 'the token does not answer the nonce of the request',
    });
  });

  it('is refused once a single byte of it has changed, wherever the byte is', async () => {
    for (const at of [DIGICERT.length - 1, DIGICERT.length - 200, 120]) {
      const altered = Uint8Array.from(DIGICERT);
      altered[at] = (altered[at] ?? 0) ^ 0x01;
      const check = await verifyTimestamp({ response: altered, checkpoint: CHECKPOINT });
      expect(check.ok, `byte ${at}`).toBe(false);
    }
  });

  it('is refused when it is not a response, or the authority refused the request', async () => {
    expect(
      await verifyTimestamp({ response: new Uint8Array([1, 2, 3]), checkpoint: CHECKPOINT }),
    ).toEqual({
      ok: false,
      problem: 'the answer is not a well-formed timestamp response',
    });
    const authority = await testAuthority();
    const refused = await authority.token({
      hash: CHECKPOINT.hash,
      time: '2026-11-13T03:00:00Z',
      status: 2,
    });
    expect(await verifyTimestamp({ response: refused, checkpoint: CHECKPOINT })).toEqual({
      ok: false,
      problem: 'the authority refused the request (status 2)',
    });
  });

  it('is anchored when its certificate leads to a root the checker was given, and refused under another root', async () => {
    // The certificates DigiCert sent with the token: the signer's first, the topmost last. The
    // topmost stands in for the root an operator would fetch from DigiCert itself.
    const chain = timestampCertificates(DIGICERT);
    expect(chain).toHaveLength(3);
    const top = chain.at(-1) ?? new Uint8Array();
    expect(
      await verifyTimestamp({ response: DIGICERT, checkpoint: CHECKPOINT, roots: [top] }),
    ).toMatchObject({ ok: true, anchored: true });
    const elsewhere = await testAuthority({ name: 'Another Authority' });
    const check = await verifyTimestamp({
      response: DIGICERT,
      checkpoint: CHECKPOINT,
      roots: [elsewhere.certificate],
    });
    expect(check.ok).toBe(false);
  });

  it('is refused when its certificate was not issued for timestamping, or was not valid at the attested time', async () => {
    const codeSigner = await testAuthority({ purpose: 'code-signing' });
    expect(
      await verifyTimestamp({
        response: await codeSigner.token({ hash: CHECKPOINT.hash, time: '2026-11-13T03:00:00Z' }),
        checkpoint: CHECKPOINT,
      }),
    ).toEqual({
      ok: false,
      problem: 'the certificate that signed the token is not one issued for timestamping',
    });
    const expired = await testAuthority({ notAfter: '2026-06-01T00:00:00Z' });
    const late = await verifyTimestamp({
      response: await expired.token({ hash: CHECKPOINT.hash, time: '2026-11-13T03:00:00Z' }),
      checkpoint: CHECKPOINT,
    });
    expect(late.ok).toBe(false);
  });

  it("verifies a test authority's token against its own root", async () => {
    const authority = await testAuthority();
    expect(
      await verifyTimestamp({
        response: await authority.token({
          hash: CHECKPOINT.hash,
          time: '2026-11-13T03:00:00Z',
          nonce: NONCE,
        }),
        checkpoint: CHECKPOINT,
        nonce: NONCE,
        roots: [authority.certificate],
      }),
    ).toEqual({
      ok: true,
      time: '2026-11-13T03:00:00.000Z',
      serial: '2a',
      signer: 'Test Timestamp Authority',
      anchored: true,
    });
  });
});

describe('a timestamp request', () => {
  it('refuses anything but a checkpoint hash', () => {
    expect(() => timestampRequest('abc', NONCE)).toThrow('sixty-four hexadecimal');
  });

  it('encodes the nonce as the shortest positive integer, whatever its first bytes', () => {
    const lengthOf = (nonce: number[]) =>
      timestampRequest(CHECKPOINT.hash, Uint8Array.from(nonce)).length;
    // Leading zeros are dropped; a high first bit costs one byte of padding
    expect(lengthOf([0, 0, 0x11, 0x22])).toBe(lengthOf([0x11, 0x22]));
    expect(lengthOf([0x80, 0x22])).toBe(lengthOf([0x11, 0x22]) + 1);
  });

  it.skipIf(openssl === null)(
    "reads in OpenSSL as it was built, and OpenSSL reads the authority's answer as this does",
    () => {
      const folder = mkdtempSync(join(tmpdir(), 'dbc-ts-'));
      try {
        writeFileSync(join(folder, 'request.tsq'), timestampRequest(CHECKPOINT.hash, NONCE));
        writeFileSync(join(folder, 'answer.tsr'), DIGICERT);
        const hexIn = (text: string): string =>
          [...text.matchAll(/^\s+[0-9a-f]{4} - ((?:[0-9a-f]{2}[ -]){1,16})/gm)]
            .map((match) => (match[1] ?? '').replace(/[ -]/g, ''))
            .join('');
        const request = execFileSync(
          'openssl',
          ['ts', '-query', '-in', join(folder, 'request.tsq'), '-text'],
          {
            encoding: 'utf8',
          },
        );
        expect(hexIn(request)).toBe(CHECKPOINT.hash);
        expect(request).toMatch(/Hash Algorithm: sha256/);
        expect(request).toMatch(/Certificate required: yes/);
        expect(request.toLowerCase()).toContain('nonce: 0x112233445566778899aabbccddeeff');
        const answer = execFileSync(
          'openssl',
          ['ts', '-reply', '-in', join(folder, 'answer.tsr'), '-text'],
          {
            encoding: 'utf8',
          },
        );
        expect(hexIn(answer)).toBe(CHECKPOINT.hash);
        expect(answer).toMatch(/Status: Granted/);
        expect(answer.toLowerCase()).toContain('serial number: 0x6de349e70b76d093b3e233cd974f2060');
        expect(answer).toMatch(/Time stamp: Nov 13 02:54:41 2026 GMT/);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
  );
});

describe('a published timestamp', () => {
  const record = (overrides: Partial<TimestampRecord> = {}): TimestampRecord => ({
    spec: CHECKPOINT.spec,
    checkpoint: CHECKPOINT.hash,
    authority: 'digicert',
    url: 'http://timestamp.digicert.com',
    response: Buffer.from(DIGICERT).toString('base64'),
    ...overrides,
  });

  it('has exactly the specified properties, for its checkpoint', () => {
    expect(timestampRecordProblem(record(), CHECKPOINT)).toBeNull();
    for (const wrong of [
      { ...record(), extra: true },
      record({ spec: '0.0.1' }),
      record({ checkpoint: 'f'.repeat(64) }),
      record({ authority: 'Digi Cert' }),
      record({ response: '' }),
      record({ response: 'not base64!' }),
      'a token',
    ]) {
      expect(
        timestampRecordProblem(wrong, CHECKPOINT),
        JSON.stringify(wrong).slice(0, 80),
      ).not.toBeNull();
    }
    expect(isAuthorityName('free-tsa-2')).toBe(true);
    expect(isAuthorityName('../etc')).toBe(false);
    expect(timestampName('2026-11-12', 'digicert')).toBe('2026-11-12/timestamp-digicert.json');
  });

  const exportOf = (files: Record<string, string>): ExportFiles => ({
    names: () => Object.keys(files),
    read: (name) => files[name] ?? null,
  });
  const DAY = '2026-11-12';
  const published = (authority: string, response: Uint8Array, checkpoint = CHECKPOINT) =>
    JSON.stringify(
      record({
        authority,
        checkpoint: checkpoint.hash,
        response: Buffer.from(response).toString('base64'),
      }),
    );

  it('is checked across an export: two authorities for the day, each after the day had ended', async () => {
    const report = await verifyExportTimestamps(
      exportOf({
        [`${DAY}/checkpoint.json`]: JSON.stringify(CHECKPOINT),
        [`${DAY}/timestamp-digicert.json`]: published('digicert', DIGICERT),
        [`${DAY}/timestamp-sectigo.json`]: published('sectigo', SECTIGO),
      }),
    );
    expect(report).toEqual({
      ok: true,
      short: [],
      failures: [],
      days: [
        {
          day: CHECKPOINT.day,
          timestamps: [
            expect.objectContaining({
              authority: 'digicert',
              time: '2026-11-13T02:54:41.000Z',
              anchored: false,
            }),
            expect.objectContaining({ authority: 'sectigo', time: '2026-11-13T02:54:42.000Z' }),
          ],
        },
      ],
    });
  });

  it('reports a day with fewer than two, without failing: the record retries', async () => {
    const report = await verifyExportTimestamps(
      exportOf({
        [`${DAY}/checkpoint.json`]: JSON.stringify(CHECKPOINT),
        [`${DAY}/timestamp-digicert.json`]: published('digicert', DIGICERT),
        '2026-11-11/checkpoint.json': JSON.stringify(
          buildCheckpoint(null, [], '2026-11-11T00:00:00.000Z'),
        ),
      }),
    );
    expect(report).toMatchObject({ ok: true, short: ['2026-11-11', DAY], failures: [] });
  });

  it('fails a token for another checkpoint, a file named for another authority, and one that is not JSON', async () => {
    const other = buildCheckpoint(null, [], '2026-11-11T00:00:00.000Z');
    const report = await verifyExportTimestamps(
      exportOf({
        '2026-11-11/checkpoint.json': JSON.stringify(other),
        // DigiCert's answer for the 12th, presented as the 11th's
        '2026-11-11/timestamp-digicert.json': published('digicert', DIGICERT, other),
        '2026-11-11/timestamp-sectigo.json': published('digicert', SECTIGO, other),
        '2026-11-11/timestamp-other.json': '{broken',
      }),
    );
    expect(report.ok).toBe(false);
    expect(report.failures.map((failure) => [failure.kind, failure.detail])).toEqual([
      ['timestamp', 'digicert: the token covers something other than this checkpoint'],
      ['timestamp', 'other: the timestamp is not JSON'],
      ['timestamp', 'sectigo: the timestamp names another authority than its file'],
    ]);
  });

  it('fails a token that attests a time before the day it closes had ended', async () => {
    const authority = await testAuthority();
    const early = await authority.token({ hash: CHECKPOINT.hash, time: '2026-11-12T18:00:00Z' });
    const onTime = await authority.token({ hash: CHECKPOINT.hash, time: '2026-11-12T23:57:00Z' });
    const files = (response: Uint8Array) =>
      exportOf({
        [`${DAY}/checkpoint.json`]: JSON.stringify(CHECKPOINT),
        [`${DAY}/timestamp-test.json`]: published('test', response),
      });
    const report = await verifyExportTimestamps(files(early), { roots: [authority.certificate] });
    expect(report.failures).toEqual([
      {
        where: DAY,
        kind: 'timestamp',
        detail:
          'test: the token attests 2026-11-12T18:00:00.000Z, before the day it closes had ended',
      },
    ]);
    // Within the five minutes two honest clocks may differ by
    expect(
      (await verifyExportTimestamps(files(onTime), { roots: [authority.certificate] })).ok,
    ).toBe(true);
  });

  it('reads the roots an operator supplies as PEM', () => {
    const [der] = timestampCertificates(DIGICERT);
    const pem = `-----BEGIN CERTIFICATE-----\n${Buffer.from(der ?? [])
      .toString('base64')
      .replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`;
    expect(certificatesInPem(`${pem}\nsome text\n${pem}`)).toEqual([der, der]);
    expect(certificatesInPem('no certificate here')).toEqual([]);
  });
});
