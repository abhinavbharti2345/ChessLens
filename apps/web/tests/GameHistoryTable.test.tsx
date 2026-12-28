import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { GameHistoryTable, type GameTableRow } from '@/components/GameHistoryTable';

const sampleGames: GameTableRow[] = [
  {
    id: 1,
    source: 'chesscom',
    pgn: '[TimeControl "600+5"]\n1. e4 e5 2. Nf3 Nc6',
    initialFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    whiteName: 'M3STAA',
    blackName: 'Zer1x_04',
    whiteElo: 320,
    blackElo: 265,
    result: '1-0',
    playedAt: Date.UTC(2026, 11, 28),
    importedAt: Date.UTC(2026, 11, 28),
    userSide: 'b',
    tags: ['rapid'],
  },
  {
    id: 2,
    source: 'chesscom',
    pgn: '[TimeControl "600+5"]\n1. e4 e5',
    initialFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    whiteName: 'Hrithik219',
    blackName: 'Zer1x_04',
    whiteElo: 367,
    blackElo: 278,
    result: '0-1',
    playedAt: Date.UTC(2026, 11, 27),
    importedAt: Date.UTC(2026, 11, 27),
    userSide: 'b',
    tags: ['rapid'],
  },
];

describe('GameHistoryTable', () => {
  it('renders Chess.com-style columns, accuracies for reviewed games, and Review button for unreviewed games', () => {
    const onSelect = vi.fn();
    render(
      <MemoryRouter>
        <GameHistoryTable
          games={sampleGames}
          accuraciesByGameId={{ 2: { white: 72.1, black: 73.9 } }}
          onSelectGame={onSelect}
        />
      </MemoryRouter>
    );

    expect(screen.getByText('M3STAA')).toBeInTheDocument();
    expect(screen.getByText('72.1')).toBeInTheDocument();
    expect(screen.getByText('73.9')).toBeInTheDocument();
    expect(screen.getAllByText('10 + 5').length).toBe(2);

    const reviewBtn = screen.getByRole('button', { name: 'Review' });
    fireEvent.click(reviewBtn);
    expect(onSelect).toHaveBeenCalledWith(sampleGames[0]);
  });
});
