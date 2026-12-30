import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { canonicalize, hasExactly, isPlainObject } from './canonical.js';
import { checkpointHash, type Checkpoint } from './checkpoint.js';
import { isHexDigest } from './hash.js';

// The object identifiers this module reads (RFC 3161, RFC 5652, RFC 5280)
const SHA256 = '2.16.840.1.101.3.4.2.1';
const SIGNED_DATA = '1.2.840.113549.1.7.2';
const TST_INFO = '1.2.840.113549.1.9.16.1.4';
const EXTENDED_KEY_USAGE = '2.5.29.37';
const TIME_STAMPING = '1.3.6.1.5.5.7.3.8';

const bytesOfHex = (hex: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));

const hexOf = (bytes: ArrayBuffer | Uint8Array): string =>
  Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  left.length === right.length && left.every((byte, index) => byte === right[index]);

/** A nonce as an ASN.1 integer reads it: without the sign padding an encoder may add. */
const unpadded = (bytes: Uint8Array): Uint8Array => {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) {
    start += 1;
  }
  return bytes.subarray(start);
};

/**
 * The RFC 3161 request for a checkpoint (SPEC.md section 10.8): the imprint
 * is SHA-256 with the 32 bytes of the checkpoint's hash as the hashed
 * message, so the token proves the time of the checkpoint's canonical body.
 * The nonce ties the answer to this request; the authority is asked to
 * include its certificates, so the token can be checked on its own.
 */
export function timestampRequest(checkpointHash: string, nonce: Uint8Array): Uint8Array {
  if (!isHexDigest(checkpointHash)) {
    throw new Error('a timestamp covers a checkpoint hash: sixty-four hexadecimal characters');
  }
  // DER wants the shortest positive integer: no leading zeros, and one only where the first
  // byte's high bit would otherwise make it negative. A strict authority refuses anything else.
  const digits = unpadded(nonce);
  const positive = new Uint8Array(digits.length + ((digits[0] ?? 0) >= 0x80 ? 1 : 0));
  positive.set(digits, positive.length - digits.length);
  const request = new pkijs.TimeStampReq({
    version: 1,
    messageImprint: new pkijs.MessageImprint({
      hashAlgorithm: new pkijs.AlgorithmIdentifier({ algorithmId: SHA256 }),
      hashedMessage: new asn1js.OctetString({ valueHex: bytesOfHex(checkpointHash).buffer }),
    }),
    nonce: new asn1js.Integer({ valueHex: positive.buffer }),
    certReq: true,
  });
  return new Uint8Array(request.toSchema().toBER());
}

export interface TimestampOptions {
  /** The authority's answer: a DER-encoded TimeStampResp. */
  response: Uint8Array;
  /** The checkpoint the token must cover. */
  checkpoint: Checkpoint;
  /** The nonce of the request, when the checker made the request itself. */
  nonce?: Uint8Array;
  /**
   * The authority's root certificates, DER-encoded, known from somewhere
   * other than the token. With them the signer's certificate must chain to
   * one; without them the token is checked against the certificate it
   * carries, and the result says so.
   */
  roots?: readonly Uint8Array[];
}

export type TimestampCheck =
  | {
      ok: true;
      /** The time the authority attests, as the specification writes timestamps. */
      time: string;
      /** The token's serial number, which the authority issues once. */
      serial: string;
      /** The subject of the certificate that signed the token. */
      signer: string;
      /** Whether the signer's certificate chained to a root the checker was given. */
      anchored: boolean;
    }
  | { ok: false; problem: string };

const refuse = (problem: string): TimestampCheck => ({ ok: false, problem });

const subjectOf = (certificate: pkijs.Certificate): string =>
  certificate.subject.typesAndValues.map((part) => String(part.value.valueBlock.value)).join(', ');

const isTimestampingCertificate = (certificate: pkijs.Certificate): boolean => {
  const usage = certificate.extensions?.find(
    (extension) => extension.extnID === EXTENDED_KEY_USAGE,
  );
  const purposes = (usage?.parsedValue as pkijs.ExtKeyUsage | undefined)?.keyPurposes ?? [];
  return purposes.includes(TIME_STAMPING);
};

/**
 * Checks an RFC 3161 token against a checkpoint, offline (SPEC.md section
 * 10.8): the authority granted it, it covers exactly the checkpoint's hash,
 * it answers the request's nonce when one is given, and its signature holds
 * under a certificate issued for timestamping, valid at the attested time.
 */
export async function verifyTimestamp({
  response,
  checkpoint,
  nonce,
  roots = [],
}: TimestampOptions): Promise<TimestampCheck> {
  // The bytes the checkpoint's hash is the digest of: its canonical body (section 10.2)
  const { hash, ...body } = checkpoint;
  if (!isHexDigest(hash) || checkpointHash(body) !== hash) {
    return refuse('the checkpoint does not carry its own hash');
  }
  const preimage = new TextEncoder().encode(canonicalize(body));
  let signed: pkijs.SignedData;
  let info: pkijs.TSTInfo;
  try {
    const answer = pkijs.TimeStampResp.fromBER(response);
    // 0 is granted, 1 granted with modifications; anything else carries no token
    if (answer.status.status !== 0 && answer.status.status !== 1) {
      return refuse(`the authority refused the request (status ${answer.status.status})`);
    }
    const token = answer.timeStampToken;
    if (token === undefined || token.contentType !== SIGNED_DATA) {
      return refuse('the answer carries no signed token');
    }
    signed = new pkijs.SignedData({ schema: token.content });
    const encapsulated = signed.encapContentInfo;
    if (encapsulated.eContentType !== TST_INFO || encapsulated.eContent === undefined) {
      return refuse('the token does not carry timestamp information');
    }
    info = pkijs.TSTInfo.fromBER(encapsulated.eContent.getValue());
  } catch {
    return refuse('the answer is not a well-formed timestamp response');
  }

  const imprint = info.messageImprint;
  if (
    imprint.hashAlgorithm.algorithmId !== SHA256 ||
    hexOf(imprint.hashedMessage.valueBlock.valueHexView) !== hash
  ) {
    return refuse('the token covers something other than this checkpoint');
  }
  if (nonce !== undefined) {
    const answered = info.nonce?.valueBlock.valueHexView;
    if (answered === undefined || !sameBytes(unpadded(answered), unpadded(nonce))) {
      return refuse('the token does not answer the nonce of the request');
    }
  }

  // Only a root is an anchor. A bundle handed over with intermediates in it is read for its
  // self-issued certificates; the token carries the intermediates it needs itself.
  const given = roots.map((root) => pkijs.Certificate.fromBER(root));
  const selfIssued = given.filter((certificate) => certificate.issuer.isEqual(certificate.subject));
  const trusted = selfIssued.length > 0 ? selfIssued : given;
  try {
    const verdict = await signed.verify({
      signer: 0,
      // What the imprint is the digest of: checked again by the library against the token
      data: preimage.buffer,
      trustedCerts: trusted,
      checkChain: trusted.length > 0,
      // The certificate must have been valid when the token was made, not today: a token
      // outlives the certificate that signed it
      checkDate: info.genTime,
      extendedMode: true,
    });
    if (verdict.signatureVerified !== true || !verdict.signerCertificate) {
      return refuse('the signature on the token does not hold');
    }
    if (trusted.length > 0 && verdict.signerCertificateVerified !== true) {
      return refuse('the certificate that signed the token does not lead to a trusted root');
    }
    if (!isTimestampingCertificate(verdict.signerCertificate)) {
      return refuse('the certificate that signed the token is not one issued for timestamping');
    }
    const { notBefore, notAfter } = verdict.signerCertificate;
    if (info.genTime < notBefore.value || info.genTime > notAfter.value) {
      return refuse('the certificate that signed the token was not valid at the attested time');
    }
    return {
      ok: true,
      time: info.genTime.toISOString(),
      serial: hexOf(info.serialNumber.valueBlock.valueHexView),
      signer: subjectOf(verdict.signerCertificate),
      anchored: trusted.length > 0,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return refuse(`the signature on the token does not hold: ${reason}`);
  }
}

/** The certificates a PEM text holds, DER-encoded: how a root is handed to the verifier. */
export const certificatesInPem = (pem: string): Uint8Array[] =>
  [...pem.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g)].map(
    (match) => Uint8Array.from(Buffer.from((match[1] ?? '').replace(/\s+/g, ''), 'base64')),
  );

/** A timestamp as the export publishes it (SPEC.md section 10.8). */
export interface TimestampRecord {
  spec: string;
  /** The hash of the checkpoint the token covers. */
  checkpoint: string;
  /** The authority's name, as the file is named. */
  authority: string;
  /** Where the request was sent. */
  url: string;
  /** The authority's answer, a DER-encoded TimeStampResp, in base64. */
  response: string;
}

/** An authority's name as it appears in a file name: lower-case letters, digits and hyphens. */
export const isAuthorityName = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);

export const timestampName = (date: string, authority: string): string =>
  `${date}/timestamp-${authority}.json`;

const TIMESTAMP_KEYS = ['authority', 'checkpoint', 'response', 'spec', 'url'] as const;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** What is wrong with a published timestamp's shape, before its token is checked; null when nothing is. */
export function timestampRecordProblem(value: unknown, checkpoint: Checkpoint): string | null {
  if (!isPlainObject(value) || !hasExactly(value, TIMESTAMP_KEYS)) {
    return 'the timestamp is not an object of exactly the specified properties';
  }
  if (value.spec !== checkpoint.spec) {
    return 'the timestamp is of another specification version than its checkpoint';
  }
  if (value.checkpoint !== checkpoint.hash) {
    return 'the timestamp names another checkpoint';
  }
  if (!isAuthorityName(value.authority) || typeof value.url !== 'string') {
    return 'the timestamp does not name its authority';
  }
  if (typeof value.response !== 'string' || value.response === '' || !BASE64.test(value.response)) {
    return 'the timestamp carries no response in base64';
  }
  return null;
}

/** The certificates a token carries, DER-encoded, the signer's among them: for an operator choosing what to trust. */
export function timestampCertificates(response: Uint8Array): Uint8Array[] {
  const token = pkijs.TimeStampResp.fromBER(response).timeStampToken;
  if (token === undefined) {
    return [];
  }
  const signed = new pkijs.SignedData({ schema: token.content });
  return (signed.certificates ?? [])
    .filter(
      (certificate): certificate is pkijs.Certificate => certificate instanceof pkijs.Certificate,
    )
    .map((certificate) => new Uint8Array(certificate.toSchema().toBER()));
}
