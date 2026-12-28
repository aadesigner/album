import { describe, expect, it } from 'vitest';
import { isMissingImageStatus } from './imageGuard';

describe('isMissingImageStatus', () => {
  it('treats gone uploads as permanent so the fallback can show immediately', () => {
    expect(isMissingImageStatus(404)).toBe(true);
    expect(isMissingImageStatus(410)).toBe(true);
    expect(isMissingImageStatus(500)).toBe(false);
    expect(isMissingImageStatus(0)).toBe(false);
  });
});
