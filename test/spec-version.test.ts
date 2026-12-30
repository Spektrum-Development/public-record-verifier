import { describe, expect, it } from 'vitest';
import { SPEC_VERSION } from '../src/index.js';

describe('specification version', () => {
  it('is a semantic version so every entry and checkpoint can carry it', () => {
    expect(SPEC_VERSION).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  });
});
