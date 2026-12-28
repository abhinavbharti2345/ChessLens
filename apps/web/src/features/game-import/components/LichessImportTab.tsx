import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import type { StoredGameRecord } from '@/database/db';
import { fetchLichessGames } from '../services/lichessClient';
import { ImportedGamesList } from './ImportedGamesList';

interface LichessImportTabProps {
  onSelectGame: (game: Omit<StoredGameRecord, 'id'>) => void;
  onImportAll: (games: Array<Omit<StoredGameRecord, 'id'>>) => void;
}

export function LichessImportTab({ onSelectGame, onImportAll }: LichessImportTabProps) {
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
      const loaded = await fetchLichessGames(username, 25);
      setGames(loaded);
      if (loaded.length === 0) {
        setError('No public games found for this Lichess user.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch Lichess games.');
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
          placeholder="Enter Lichess username (e.g. DrNykterstein)"
          className="flex-1 rounded-control border border-borderSubtle bg-canvas px-3 py-2 text-sm text-textPrimary placeholder:text-textSecondary focus:border-accentPrimary focus:outline-none"
        />
        <Button type="submit" disabled={loading || !username.trim()}>
          {loading ? 'Streaming...' : 'Fetch Games'}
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
