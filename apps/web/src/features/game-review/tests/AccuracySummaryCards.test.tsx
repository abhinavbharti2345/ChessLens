import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AnalyzedPly } from '@chesslens/shared-types';
import { AccuracySummaryCards } from '../components/AccuracySummaryCards';

function makePly(ply: number, side: 'w' | 'b', classification: AnalyzedPly['classification']): AnalyzedPly {
  return {
    ply,
    moveNumber: Math.ceil(ply / 2),
    side,
    san: 'e4',
    uci: 'e2e4',
    fenBefore: '8/8/8/8/8/8/8/8 w - - 0 1',
    fenAfter: '8/8/8/8/8/8/8/8 b - - 0 1',
    evalBefore: { type: 'cp', value: 0 },
    evalAfter: { type: 'cp', value: 0 },
    winProbBefore: 50,
    winProbAfter: 50,
    winProbLoss: 0,
    centipawnLoss: 0,
    accuracy: 95,
    classification,
    bestMoveUci: 'e2e4',
    bestMoveSan: 'e4',
    tacticalPatterns: [],
  };
}

describe('AccuracySummaryCards', () => {
  it.each([3, 12])('shows accuracy and classifications without a numerical rating for %i moves', (count) => {
    const plies = Array.from({ length: count }, (_, i) => makePly(i + 1, i % 2 ? 'b' : 'w', 'best'));
    render(
      <AccuracySummaryCards
        whiteName="Alice"
        blackName="Bob"
        whiteAccuracy={95}
        blackAccuracy={84.3}
        plies={plies}
      />
    );
    expect(screen.getByText('Estimated rating unavailable')).toBeInTheDocument();
    expect(screen.getByText(/too little evidence/)).toBeInTheDocument();
    expect(screen.getByText('95.0%')).toBeInTheDocument();
    expect(screen.getByText('84.3%')).toBeInTheDocument();
    expect(screen.getByText('Best')).toBeInTheDocument();
    expect(screen.queryByText(/EPR/)).not.toBeInTheDocument();
  });

  it('waits for both accuracy values before presenting a summary', () => {
    const { container } = render(
      <AccuracySummaryCards whiteName="Alice" blackName="Bob" whiteAccuracy={95} blackAccuracy={null} plies={[]} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
