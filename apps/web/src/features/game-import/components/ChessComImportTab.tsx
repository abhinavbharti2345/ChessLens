import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import type { StoredGameRecord } from '@/database/db';
import { fetchChessComArchives, fetchChessComMonthlyGames } from '../services/chessComClient';
import { ImportedGamesList } from './ImportedGamesList';

interface ChessComImportTabProps {
  onSelectGame: (game: Omit<StoredGameRecord, 'id'>) => void;
  onImportAll: (games: Array<Omit<StoredGameRecord, 'id'>>) => void;
}

export function ChessComImportTab({ onSelectGame, onImportAll }: ChessComImportTabProps) {
  const [username, setUsername] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [games, setGames] = useState<Array<Omit<StoredGameRecord, 'id'>>>([]);

  const handleFetch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const archives = await fetchChessComArchives(username);
      if (archives.length === 0) {
        setGames([]);
        setError('No public game archives found for this user.');
        return;
      }
      const latestArchive = archives[archives.length - 1]!;
      const loaded = await fetchChessComMonthlyGames(latestArchive, username);
      setGames(loaded.slice(0, 30));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch Chess.com games.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={handleFetch} className="flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="Enter Chess.com username (e.g. Hikaru)"
          className="flex-1 rounded-control border border-borderSubtle bg-canvas px-3 py-2 text-sm text-textPrimary placeholder:text-textSecondary focus:border-accentPrimary focus:outline-none"
        />
        <Button type="submit" disabled={loading || !username.trim()}>
          {loading ? 'Fetching...' : 'Fetch Latest Games'}
        </Button>
      </form>

      {error && <p className="text-xs text-classification-blunder">{error}</p>}

      <ImportedGamesList
        games={games}
        onImportGame={onSelectGame}
        onImportAll={() => onImportAll(games)}
      />
    </div>
  );
}
