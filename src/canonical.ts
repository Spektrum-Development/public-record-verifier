// RFC 8785 (JSON Canonicalization Scheme) as SPEC.md section 3 fixes it: object
// keys in UTF-16 code-unit order, strings as received, numbers as ECMAScript
// prints them. Anything the canonical form does not define is refused rather than
// coerced, so two implementations cannot quietly disagree.

/** A plain object: the only kind of object the canonical form covers. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Whether a plain object has exactly these own properties, no more and no fewer. */
export const hasExactly = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

export function canonicalize(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) {
        throw new TypeError(`the canonical form has no representation for ${value}`);
      }
      return JSON.stringify(value);
    case 'object': {
      if (value === null) {
        return 'null';
      }
      if (Array.isArray(value)) {
        const members = value.map((member) => {
          if (member === undefined) {
            throw new TypeError('the canonical form has no representation for undefined');
          }
          return canonicalize(member);
        });
        return `[${members.join(',')}]`;
      }
      if (!isPlainObject(value)) {
        throw new TypeError(
          `the canonical form covers plain objects only, not ${Object.prototype.toString.call(value)}`,
        );
      }
      // The default sort compares strings by UTF-16 code units, the order RFC 8785 requires
      const members = Object.keys(value)
        .filter((key) => value[key] !== undefined)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`);
      return `{${members.join(',')}}`;
    }
    default:
      throw new TypeError(`the canonical form has no representation for a ${typeof value}`);
  }
}
