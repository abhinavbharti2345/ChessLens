import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ReviewSetupCard } from '../components/ReviewSetupCard';

function renderSetupCard(overrides: Partial<Parameters<typeof ReviewSetupCard>[0]> = {}) {
  const onChangeAnalysisMode = vi.fn();
  const utils = render(
    <MemoryRouter>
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
        {...overrides}
      />
    </MemoryRouter>
  );
  return { ...utils, onChangeAnalysisMode };
}

describe('ReviewSetupCard', () => {
  it('defaults to Fixed Depth and allows opting into Adaptive Two-Pass mode', () => {
    const { onChangeAnalysisMode } = renderSetupCard();

    expect(screen.getByText('Fixed Depth (Default)')).toBeInTheDocument();
    const adaptiveBtn = screen.getByRole('button', { name: /^Adaptive Two-Pass/i });
    fireEvent.click(adaptiveBtn);
    expect(onChangeAnalysisMode).toHaveBeenCalledWith('adaptive');
  });

  it('opens and closes each strategy Info popover independently without changing strategy', () => {
    const { onChangeAnalysisMode } = renderSetupCard({ preset: 'standard', analysisMode: 'fixed' });

    const fixedInfoBtn = screen.getByRole('button', { name: 'Info about Fixed Depth strategy' });
    const adaptiveInfoBtn = screen.getByRole('button', {
      name: 'Info about Adaptive Two-Pass strategy',
    });

    fireEvent.click(fixedInfoBtn);
    expect(screen.getByRole('dialog', { name: 'Fixed Depth review strategy details' })).toBeVisible();
    expect(fixedInfoBtn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/1 pass · d=18 · MultiPV 2/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Read more in Guide/i })).toHaveAttribute(
      'href',
      '/guide#strategy-fixed'
    );
    expect(onChangeAnalysisMode).not.toHaveBeenCalled();

    // Switching to Adaptive info closes Fixed info without changing mode
    fireEvent.click(adaptiveInfoBtn);
    expect(
      screen.queryByRole('dialog', { name: 'Fixed Depth review strategy details' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('dialog', { name: 'Adaptive Two-Pass review strategy details' })
    ).toBeVisible();
    expect(screen.getByText(/Pass 1 d=12 \(MultiPV 2\) · Pass 2 d=18 \(MultiPV 2\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Read more in Guide/i })).toHaveAttribute(
      'href',
      '/guide#strategy-adaptive'
    );
    expect(onChangeAnalysisMode).not.toHaveBeenCalled();

    // Escape closes the popover and returns focus to its trigger button
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(
      screen.queryByRole('dialog', { name: 'Adaptive Two-Pass review strategy details' })
    ).not.toBeInTheDocument();
    expect(adaptiveInfoBtn).toHaveAttribute('aria-expanded', 'false');
    expect(adaptiveInfoBtn).toHaveFocus();
  });

  it('notes Pass 1 only for Adaptive Two-Pass when Quick preset is selected', () => {
    renderSetupCard({ preset: 'quick', analysisMode: 'adaptive' });
    fireEvent.click(screen.getByRole('button', { name: 'Info about Adaptive Two-Pass strategy' }));
    expect(screen.getByText(/Pass 1 d=12 \(MultiPV 2\) only/)).toBeInTheDocument();
  });
});
