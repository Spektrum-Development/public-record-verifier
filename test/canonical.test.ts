import { describe, expect, it } from 'vitest';
import { canonicalize } from '../src/canonical.js';

describe('canonicalize (RFC 8785)', () => {
  it('orders object keys by UTF-16 code units at every level and keeps array order', () => {
    // The ordering example of RFC 8785 section 3.2.3
    const value = Object.fromEntries([
      ['\u20ac', 'Euro Sign'],
      ['\r', 'Carriage Return'],
      ['\u{1f602}', 'Smiling Face with Tears of Joy'],
      ['1', 'One'],
      ['\u0080', 'Control'],
      ['\u00f6', 'Latin Small Letter O With Diaeresis'],
      ['\ufb33', 'Hebrew Letter Dalet With Dagesh'],
      ['</script>', 'Browser Challenge'],
      ['nested', { zeta: [3, 1, { beta: true, alpha: null }], alpha: 'a' }],
    ]);
    expect(canonicalize(value)).toBe(
      '{"\\r":"Carriage Return","1":"One","</script>":"Browser Challenge","nested":{"alpha":"a","zeta":[3,1,{"alpha":null,"beta":true}]},"\u0080":"Control","ö":"Latin Small Letter O With Diaeresis","€":"Euro Sign","😂":"Smiling Face with Tears of Joy","דּ":"Hebrew Letter Dalet With Dagesh"}',
    );
  });

  it('serialises strings as received, escaping only what JSON must', () => {
    expect(canonicalize('café "quoted" \\ \n\t\u0001')).toBe(
      '"café \\"quoted\\" \\\\ \\n\\t\\u0001"',
    );
    // No Unicode normalisation: composed and decomposed forms stay distinct
    expect(canonicalize('é')).not.toBe(canonicalize('é'));
  });

  it('serialises numbers as ECMAScript does and drops undefined properties', () => {
    expect(canonicalize({ count: 1, big: 1e21, small: 1e-7, zero: -0, gone: undefined })).toBe(
      '{"big":1e+21,"count":1,"small":1e-7,"zero":0}',
    );
  });

  it('refuses what the canonical form does not define', () => {
    expect(() => canonicalize(Number.NaN)).toThrow(TypeError);
    expect(() => canonicalize(Number.POSITIVE_INFINITY)).toThrow(TypeError);
    expect(() => canonicalize(undefined)).toThrow(TypeError);
    expect(() => canonicalize(10n)).toThrow(TypeError);
    expect(() => canonicalize(new Date(0))).toThrow(TypeError);
    expect(() => canonicalize(new Map())).toThrow(TypeError);
    expect(() => canonicalize([undefined])).toThrow(TypeError);
    expect(() => canonicalize(() => 1)).toThrow(TypeError);
    expect(() => canonicalize(Object.create(Object.create(null)))).toThrow(/plain objects only/);
  });
});
