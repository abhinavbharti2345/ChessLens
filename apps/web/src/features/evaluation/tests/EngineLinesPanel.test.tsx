import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { EngineLinesPanel } from '../components/EngineLinesPanel';
import { useEngineStore } from '../store/useEngineStore';

describe('EngineLinesPanel terminal positions', () => {
  beforeEach(() => {
    useEngineStore.setState({
      status: 'idle',
      activeFen: null,
      currentEval: null,
      liveLines: [],
      error: null,
      autoAnalyze: true,
    });
  });

  it('resolves checkmate immediately without showing Evaluating position', async () => {
    // Fool's mate: 1. f3 e5 2. g4 Qh4# (White to move, checkmated -> Black wins)
    const foolsMateFen = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
    await useEngineStore.getState().analyzeFen(foolsMateFen, { showArrows: false });

    const state = useEngineStore.getState();
    expect(state.status).toBe('idle');
    expect(state.liveLines).toHaveLength(1);
    expect(state.liveLines[0]?.score).toEqual({ type: 'mate', value: -1, isCheckmate: true });

    render(<EngineLinesPanel />);
    expect(screen.getByText(/terminal \|/)).toBeInTheDocument();
    expect(screen.getByText('Checkmate — Black wins (0-1)')).toBeInTheDocument();
    expect(screen.queryByText(/Evaluating position/)).not.toBeInTheDocument();
    expect(screen.queryByText('1T')).not.toBeInTheDocument();
  });

  it('resolves stalemate immediately as a draw', async () => {
    // Black king on h8 stalemated by Queen on g6 and King on f6 (Black to move)
    const stalemateFen = '7k/8/5KQ1/8/8/8/8/8 b - - 0 1';
    await useEngineStore.getState().analyzeFen(stalemateFen, { showArrows: false });

    const state = useEngineStore.getState();
    expect(state.status).toBe('idle');
    expect(state.liveLines[0]?.score).toEqual({ type: 'cp', value: 0 });

    render(<EngineLinesPanel />);
    expect(screen.getByText('Stalemate — Draw (½-½)')).toBeInTheDocument();
    expect(screen.queryByText(/Evaluating position/)).not.toBeInTheDocument();
  });
});
