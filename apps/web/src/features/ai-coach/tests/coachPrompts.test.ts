import { describe, expect, it } from 'vitest';
import { buildCoachSystemPrompt } from '@chesslens/shared-config';

describe('buildCoachSystemPrompt', () => {
  it('includes evaluation perspective, PV anchor, move-grounding, and mode guidance', () => {
    const prompt = buildCoachSystemPrompt('intermediate', 'what_if');
    expect(prompt).toContain('evalBeforeText and evalAfterText');
    expect(prompt).toContain('bestLineNumbered starts from fenBefore');
    expect(prompt).toContain('principalVariations[].pvNumbered start from fenAfter');
    expect(prompt).toContain('Mention only moves that appear in the context');
    expect(prompt).toContain('Mode (what_if):');
    expect(prompt).toContain('Target player level (intermediate):');
  });
});
