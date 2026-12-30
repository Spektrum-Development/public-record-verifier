import { describe, expect, it } from 'vitest';
import {
  checkpointDay,
  isNormalisedTimestamp,
  normaliseInteger,
  normaliseTimestamp,
  numbersAsCommitted,
} from '../src/formats.js';

describe('normaliseTimestamp', () => {
  it('brings every zone and precision to UTC with milliseconds, so serialisations agree', () => {
    expect(normaliseTimestamp('2026-12-01T00:00:00Z')).toBe('2026-12-01T00:00:00.000Z');
    expect(normaliseTimestamp('2026-12-01T00:00:00.000+00:00')).toBe('2026-12-01T00:00:00.000Z');
    expect(normaliseTimestamp('2026-12-01T10:00:00+10:00')).toBe('2026-12-01T00:00:00.000Z');
    expect(normaliseTimestamp('2026-12-01T00:00:00+0000')).toBe('2026-12-01T00:00:00.000Z');
    expect(normaliseTimestamp('2026-11-30t19:30:00-04:30')).toBe('2026-12-01T00:00:00.000Z');
    expect(normaliseTimestamp('2026-12-01T00:00Z')).toBe('2026-12-01T00:00:00.000Z');
    // DSpace writes microseconds; they are beyond the record's precision
    expect(normaliseTimestamp('2026-09-23T01:09:30.104964Z')).toBe('2026-09-23T01:09:30.104Z');
  });

  it('reads an integer as Unix seconds, as Chatwoot gives its times', () => {
    expect(normaliseTimestamp(1727000000)).toBe(new Date(1727000000000).toISOString());
    expect(() => normaliseTimestamp(1.5)).toThrow(TypeError);
    // Beyond the year 9999 the ISO form changes shape, which the format does not define
    expect(() => normaliseTimestamp(253402300800)).toThrow(TypeError);
  });

  it('refuses a timestamp without an explicit zone, since its meaning depends on the machine', () => {
    expect(() => normaliseTimestamp('2026-12-01T00:00:00')).toThrow(TypeError);
    expect(() => normaliseTimestamp('2026-12-01')).toThrow(TypeError);
    expect(() => normaliseTimestamp('yesterday')).toThrow(TypeError);
    expect(() => normaliseTimestamp('')).toThrow(TypeError);
  });

  it('accepts the years below 0100, which Date.UTC alone would read as the 1900s', () => {
    expect(normaliseTimestamp('0099-12-31T23:59:59.999Z')).toBe('0099-12-31T23:59:59.999Z');
    expect(normaliseTimestamp('0000-01-01T00:00:00Z')).toBe('0000-01-01T00:00:00.000Z');
    expect(() => normaliseTimestamp('0099-02-29T00:00:00Z')).toThrow(/not a real date-time/);
  });

  it('refuses a date or time that does not exist instead of rolling it over', () => {
    expect(() => normaliseTimestamp('2026-02-30T00:00:00Z')).toThrow(TypeError);
    expect(() => normaliseTimestamp('2026-04-30T24:00:00Z')).toThrow(TypeError);
    expect(() => normaliseTimestamp('2026-06-30T23:59:60Z')).toThrow(TypeError);
    expect(() => normaliseTimestamp('2026-13-01T00:00:00Z')).toThrow(TypeError);
    expect(normaliseTimestamp('2028-02-29T00:00:00Z')).toBe('2028-02-29T00:00:00.000Z');
  });
});

describe('isNormalisedTimestamp', () => {
  it('holds only for the fixed format itself', () => {
    expect(isNormalisedTimestamp('2026-12-01T00:00:00.000Z')).toBe(true);
    expect(isNormalisedTimestamp('2026-12-01T00:00:00Z')).toBe(false);
    expect(isNormalisedTimestamp('+010000-01-01T00:00:00.000Z')).toBe(false);
    expect(isNormalisedTimestamp(1727000000)).toBe(false);
  });
});

describe('checkpointDay', () => {
  it('is the UTC midnight of the day a time falls in', () => {
    expect(checkpointDay('2026-12-01T23:59:59.999Z')).toBe('2026-12-01T00:00:00.000Z');
    expect(checkpointDay('2026-12-02T09:30:00+10:00')).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('normaliseInteger', () => {
  it('keeps a safe integer and refuses anything else, since the canonical form fixes numbers as integers', () => {
    expect(normaliseInteger(0)).toBe(0);
    expect(normaliseInteger(42)).toBe(42);
    expect(normaliseInteger('7')).toBe(7);
    expect(() => normaliseInteger(1.5)).toThrow(TypeError);
    expect(() => normaliseInteger(Number.MAX_SAFE_INTEGER + 1)).toThrow(TypeError);
    expect(() => normaliseInteger('seven')).toThrow(TypeError);
  });
});

describe('numbersAsCommitted', () => {
  it('turns a non-integer number at any depth into its ECMAScript string form and leaves the rest', () => {
    expect(
      numbersAsCommitted({ location: { coordinates: [151.21, -33.86, 0] }, score: 1e21 }),
    ).toEqual({
      location: { coordinates: ['151.21', '-33.86', 0] },
      score: '1e+21',
    });
    expect(numbersAsCommitted({ count: 5, name: 'x', flag: true, none: null })).toEqual({
      count: 5,
      name: 'x',
      flag: true,
      none: null,
    });
  });
});
