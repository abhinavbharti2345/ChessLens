import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReviewSetupCard } from '../components/ReviewSetupCard';

describe('ReviewSetupCard', () => {
  it('defaults to Fixed Depth and allows opting into Adaptive Two-Pass mode', () => {
    const onChangeAnalysisMode = vi.fn();
    render(
      <ReviewSetupCard
        plyCount={60}
        engineVariant="lite"
        preset="standard"
        analysisMode="fixed"
        isMultiThreaded
        hasExistingReview={false}
        onChangeEngineVariant={vi.fn()}
        onChangePreset={vi.fn()}
        onChangeAnalysisMode={onChangeAnalysisMode}
        onStartReview={vi.fn()}
      />
    );

    expect(screen.getByText('Fixed Depth (Default)')).toBeInTheDocument();
    const adaptiveBtn = screen.getByRole('button', { name: /Adaptive Two-Pass/i });
    fireEvent.click(adaptiveBtn);
    expect(onChangeAnalysisMode).toHaveBeenCalledWith('adaptive');
  });
});
