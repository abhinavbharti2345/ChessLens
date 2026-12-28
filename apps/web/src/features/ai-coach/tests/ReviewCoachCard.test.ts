import { describe, expect, it } from 'vitest';
import { isKeyMomentClassification } from '../store/useCoachStore';

describe('isKeyMomentClassification', () => {
  it('identifies turning points as key moments and skips routine moves', () => {
    expect(isKeyMomentClassification('blunder')).toBe(true);
    expect(isKeyMomentClassification('mistake')).toBe(true);
    expect(isKeyMomentClassification('inaccuracy')).toBe(true);
    expect(isKeyMomentClassification('great')).toBe(true);
    expect(isKeyMomentClassification('brilliant')).toBe(true);

    expect(isKeyMomentClassification('book')).toBe(false);
    expect(isKeyMomentClassification('good')).toBe(false);
    expect(isKeyMomentClassification('excellent')).toBe(false);
    expect(isKeyMomentClassification('best')).toBe(false);
  });
});
