import { describe, expect, it } from 'vitest';
import { useGameReviewStore } from '../store/useGameReviewStore';

describe('useGameReviewStore', () => {
  it('resets isAnalyzing cleanly when stopFullAnalysis is called', () => {
    useGameReviewStore.setState({ isAnalyzing: true, progress: 45 });
    useGameReviewStore.getState().stopFullAnalysis();
    expect(useGameReviewStore.getState().isAnalyzing).toBe(false);
  });
});
