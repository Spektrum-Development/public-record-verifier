import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

const TIME_STAMPING = '1.3.6.1.5.5.7.3.8';
const CODE_SIGNING = '1.3.6.1.5.5.7.3.3';
const SHA256 = '2.16.840.1.101.3.4.2.1';
const TST_INFO = '1.2.840.113549.1.9.16.1.4';

export interface TestAuthorityOptions {
  name?: string;
  /** The certificate's purpose; a real authority's is time stamping. */
  purpose?: 'time-stamping' | 'code-signing';
  notBefore?: string;
  notAfter?: string;
}

export interface TokenOptions {
  /** The hash the token covers. */
  hash: string;
  /** The time the authority attests. */
  time: string;
  nonce?: Uint8Array;
  status?: number;
}

/**
 * A timestamp authority for the tests: a root, a signing certificate under it
 * and tokens signed for any hash at any time, so the checks that no honest
 * authority would let a test reach (a token dated too early, a certificate
 * issued for another purpose) can be reached. The real authorities' tokens
 * are fixtures beside this.
 */
export async function testAuthority({
  name = 'Test Timestamp Authority',
  purpose = 'time-stamping',
  notBefore = '2026-01-01T00:00:00Z',
  notAfter = '2030-01-01T00:00:00Z',
}: TestAuthorityOptions = {}) {
  const generate = () =>
    crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const named = (value: string) =>
    new pkijs.AttributeTypeAndValue({ type: '2.5.4.3', value: new asn1js.Utf8String({ value }) });

  // A root that only issues, and under it the certificate that signs tokens: as real ones are
  const rootKeys = await generate();
  const root = new pkijs.Certificate();
  root.version = 2;
  root.serialNumber = new asn1js.Integer({ value: 1 });
  root.issuer.typesAndValues.push(named(`${name} Root`));
  root.subject.typesAndValues.push(named(`${name} Root`));
  root.notBefore.value = new Date('2020-01-01T00:00:00Z');
  root.notAfter.value = new Date('2040-01-01T00:00:00Z');
  await root.subjectPublicKeyInfo.importKey(rootKeys.publicKey);
  const constraints = new pkijs.BasicConstraints({ cA: true });
  root.extensions = [
    new pkijs.Extension({
      extnID: '2.5.29.19',
      critical: true,
      extnValue: constraints.toSchema().toBER(false),
      parsedValue: constraints,
    }),
  ];
  await root.sign(rootKeys.privateKey, 'SHA-256');

  const keys = await generate();
  const certificate = new pkijs.Certificate();
  certificate.version = 2;
  certificate.serialNumber = new asn1js.Integer({ value: 2 });
  certificate.issuer.typesAndValues.push(named(`${name} Root`));
  certificate.subject.typesAndValues.push(named(name));
  certificate.notBefore.value = new Date(notBefore);
  certificate.notAfter.value = new Date(notAfter);
  await certificate.subjectPublicKeyInfo.importKey(keys.publicKey);
  const usage = new pkijs.ExtKeyUsage({
    keyPurposes: [purpose === 'time-stamping' ? TIME_STAMPING : CODE_SIGNING],
  });
  certificate.extensions = [
    new pkijs.Extension({
      extnID: '2.5.29.37',
      critical: true,
      extnValue: usage.toSchema().toBER(false),
      parsedValue: usage,
    }),
  ];
  await certificate.sign(rootKeys.privateKey, 'SHA-256');
  const der = new Uint8Array(root.toSchema().toBER());

  const bytesOfHex = (hex: string): ArrayBuffer =>
    Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16)).buffer;

  return {
    /** The authority's root certificate, DER-encoded. */
    certificate: der,
    /** Answers a DER-encoded request as an authority does: the same hash and nonce, at the time given. */
    async answer(request: Uint8Array, time: string): Promise<Uint8Array> {
      const asked = pkijs.TimeStampReq.fromBER(request);
      const hash = Array.from(asked.messageImprint.hashedMessage.valueBlock.valueHexView, (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      const nonce = asked.nonce?.valueBlock.valueHexView;
      return this.token({ hash, time, ...(nonce === undefined ? {} : { nonce }) });
    },
    /** A DER-encoded TimeStampResp for the hash, as the authority would answer a request. */
    async token({ hash, time, nonce, status = 0 }: TokenOptions): Promise<Uint8Array> {
      if (status !== 0) {
        return new Uint8Array(
          new pkijs.TimeStampResp({ status: new pkijs.PKIStatusInfo({ status }) })
            .toSchema()
            .toBER(),
        );
      }
      const info = new pkijs.TSTInfo({
        version: 1,
        policy: '1.2.3.4.1',
        messageImprint: new pkijs.MessageImprint({
          hashAlgorithm: new pkijs.AlgorithmIdentifier({ algorithmId: SHA256 }),
          hashedMessage: new asn1js.OctetString({ valueHex: bytesOfHex(hash) }),
        }),
        serialNumber: new asn1js.Integer({ value: 42 }),
        genTime: new Date(time),
        ...(nonce === undefined
          ? {}
          : { nonce: new asn1js.Integer({ valueHex: Uint8Array.from(nonce).buffer }) }),
      });
      const signed = new pkijs.SignedData({
        version: 3,
        encapContentInfo: new pkijs.EncapsulatedContentInfo({
          eContentType: TST_INFO,
          eContent: new asn1js.OctetString({ valueHex: info.toSchema().toBER() }),
        }),
        signerInfos: [
          new pkijs.SignerInfo({
            version: 1,
            sid: new pkijs.IssuerAndSerialNumber({
              issuer: certificate.issuer,
              serialNumber: certificate.serialNumber,
            }),
          }),
        ],
        certificates: [certificate],
      });
      // The library splits the content into a constructed string when it builds the structure;
      // every authority sends it whole, and the library's own check of a token expects that
      signed.encapContentInfo.eContent = new asn1js.OctetString({
        valueHex: info.toSchema().toBER(),
      });
      await signed.sign(keys.privateKey, 0, 'SHA-256');
      const content = new pkijs.ContentInfo({
        contentType: pkijs.ContentInfo.SIGNED_DATA,
        content: signed.toSchema(true),
      });
      return new Uint8Array(
        new pkijs.TimeStampResp({
          status: new pkijs.PKIStatusInfo({ status: 0 }),
          timeStampToken: new pkijs.ContentInfo({ schema: content.toSchema() }),
        })
          .toSchema()
          .toBER(),
      );
    },
  };
}

export type TestAuthority = Awaited<ReturnType<typeof testAuthority>>;
