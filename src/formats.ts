// The fixed formats of SPEC.md section 4: a product upgrade that changes how a
// timestamp or a number is written must not change a hash, and what does not fit
// a format is refused rather than coerced.
import { isPlainObject } from './canonical.js';

/** The zoned ISO 8601 date-time grammar SPEC.md section 4.1 accepts. */
const ZONED_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(?:[Zz]|([+-])(\d{2})(?::?(\d{2}))?)$/;

const toIso = (milliseconds: number): string => {
  let iso: string;
  try {
    iso = new Date(milliseconds).toISOString();
  } catch {
    throw new TypeError(`not a representable time: ${milliseconds}`);
  }
  // Outside the years 0000 to 9999 the ISO form grows a sign and two digits the format does not define
  if (iso.length !== 24) {
    throw new TypeError(`not a time within the years 0000 to 9999: ${milliseconds}`);
  }
  return iso;
};

/**
 * UTC with millisecond precision, `YYYY-MM-DDTHH:mm:ss.sssZ`. A zoned ISO 8601
 * date-time is converted; finer precision is truncated; an impossible date or
 * time is refused, never rolled over. An integer is Unix seconds, as Chatwoot
 * gives its times.
 */
export function normaliseTimestamp(value: string | number): string {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new TypeError(`not Unix seconds: ${value}`);
    }
    return toIso(value * 1000);
  }
  const match = ZONED_DATE_TIME.exec(value);
  if (match === null) {
    throw new TypeError(`not a zoned ISO 8601 date-time: ${JSON.stringify(value)}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? '0');
  const millisecond = Number((match[7] ?? '').padEnd(3, '0').slice(0, 3));
  const offsetHours = Number(match[9] ?? '0');
  const offsetMinutes = Number(match[10] ?? '0');
  const inRange =
    hour <= 23 && minute <= 59 && second <= 59 && offsetHours <= 23 && offsetMinutes <= 59;
  // Date.UTC reads a year below 100 as 1900 plus it, so the year is set on its own afterwards
  const calendar = new Date(Date.UTC(2000, month - 1, day, hour, minute, second, millisecond));
  calendar.setUTCFullYear(year, month - 1, day);
  const local = calendar.getTime();
  const realDate =
    calendar.getUTCFullYear() === year &&
    calendar.getUTCMonth() === month - 1 &&
    calendar.getUTCDate() === day;
  if (!inRange || !realDate) {
    throw new TypeError(`not a real date-time: ${JSON.stringify(value)}`);
  }
  const offset = (match[8] === '-' ? -1 : 1) * (offsetHours * 60 + offsetMinutes);
  return toIso(local - offset * 60_000);
}

/** The fixed form of a time a product may not have given: null stays null. */
export const normaliseOptionalTimestamp = (value: string | number | null): string | null =>
  value === null ? null : normaliseTimestamp(value);

/** Already in the fixed format: what an entry must carry. */
export const isNormalisedTimestamp = (value: unknown): boolean => {
  try {
    return typeof value === 'string' && normaliseTimestamp(value) === value;
  } catch {
    return false;
  }
};

/** The UTC midnight of the day a time falls in: the record time of every private entry. */
export const checkpointDay = (value: string | number): string =>
  `${normaliseTimestamp(value).slice(0, 10)}T00:00:00.000Z`;

/** Whether a value is a checkpoint day already: UTC midnight, in the fixed format. */
export const isCheckpointDay = (value: unknown): value is string =>
  isNormalisedTimestamp(value) && typeof value === 'string' && checkpointDay(value) === value;

/** A safe integer, from a number or its decimal string; the canonical form fixes numbers as integers. */
export function normaliseInteger(value: unknown): number {
  const parsed = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isSafeInteger(parsed)) {
    throw new TypeError(`not a safe integer: ${JSON.stringify(value)}`);
  }
  return parsed;
}

/**
 * A committed value with every number that is not a safe integer replaced by
 * its ECMAScript string form, at any depth (SPEC.md section 4.2): a product's
 * coordinate or score is committed as text, and no float ever reaches the
 * canonical form.
 */
export function numbersAsCommitted(value: unknown): unknown {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) ? value : String(value);
  }
  if (Array.isArray(value)) {
    return value.map(numbersAsCommitted);
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, numbersAsCommitted(entry)]),
    );
  }
  return value;
}
