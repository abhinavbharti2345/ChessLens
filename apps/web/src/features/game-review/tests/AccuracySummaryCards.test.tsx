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
  it('labels EPR as experimental and shows N/A when unrated or sample size is under 5 moves', () => {
    const plies = [
      ...Array.from({ length: 5 }, (_, i) => makePly(i * 2 + 1, 'w', 'best')),
      ...Array.from({ length: 3 }, (_, i) => makePly(i * 2 + 2, 'b', 'best')),
    ];

    const { rerender } = render(
      <AccuracySummaryCards
        whiteName="Alice"
        blackName="Bob"
        whiteAccuracy={95.0}
        blackAccuracy={95.0}
        whiteEPR={1900}
        blackEPR={1850}
        whiteOpponentRated
        blackOpponentRated
        plies={plies}
      />
    );

    expect(screen.getByText('Exp. EPR: 1900')).toBeInTheDocument();
    expect(screen.getByText('Exp. EPR: N/A')).toBeInTheDocument();

    rerender(
      <AccuracySummaryCards
        whiteName="Alice"
        blackName="Bob"
        whiteAccuracy={95.0}
        blackAccuracy={95.0}
        whiteEPR={1900}
        blackEPR={1850}
        whiteOpponentRated={false}
        blackOpponentRated={false}
        plies={plies}
      />
    );

    expect(screen.getAllByText('Exp. EPR: N/A')).toHaveLength(2);
  });
});
