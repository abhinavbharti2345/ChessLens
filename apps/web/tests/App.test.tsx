import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '@/App';

vi.mock('@/database/gameRepository', () => ({
  countGames: vi.fn().mockResolvedValue(0),
  listGames: vi.fn().mockResolvedValue([]),
  getGameById: vi.fn().mockResolvedValue(undefined),
  getLatestGame: vi.fn().mockResolvedValue(undefined),
  saveGame: vi.fn().mockResolvedValue(1),
  saveGamesBulk: vi.fn().mockResolvedValue([1]),
  deleteGame: vi.fn().mockResolvedValue(undefined),
  toggleFavoriteGame: vi.fn().mockResolvedValue(true),
  listAnalysisAccuracies: vi.fn().mockResolvedValue({ byGameId: {}, byExternalId: {} }),
}));

vi.mock('@/database/puzzleRepository', () => ({
  countDuePuzzles: vi.fn().mockResolvedValue(0),
  listDuePuzzles: vi.fn().mockResolvedValue([]),
  listPuzzlesWithGames: vi.fn().mockResolvedValue({ puzzles: [], gamesById: {} }),
  savePuzzlesForGame: vi.fn().mockResolvedValue(0),
  markPuzzleAttempt: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/database/analysisRepository', () => ({
  getGameAnalysis: vi.fn().mockResolvedValue(undefined),
  listAllAnalyses: vi.fn().mockResolvedValue([]),
  saveGameAnalysis: vi.fn().mockResolvedValue(undefined),
}));

describe('ChessLens Web App', () => {
  it('renders the navigation shell and dashboard heading', async () => {
    render(<App />);
    expect(screen.getByText('ChessLens')).toBeInTheDocument();
    expect(await screen.findByText('ChessLens Dashboard')).toBeInTheDocument();
  });
});
