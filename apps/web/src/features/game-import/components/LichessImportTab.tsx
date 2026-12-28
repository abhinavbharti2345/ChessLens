import { useState } from 'react';
import { Bookmark, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { StoredGameRecord } from '@/database/db';
import { useSavedUsernamesStore } from '@/stores/useSavedUsernamesStore';
import { cn } from '@/utils/cn';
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
  const { savedUsernames, saveUsername, removeUsername, isSaved } = useSavedUsernamesStore();
  const savedLichess = savedUsernames.filter((u) => u.platform === 'lichess');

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
        {username.trim() && (
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              isSaved('lichess', username)
                ? removeUsername('lichess', username)
                : saveUsername('lichess', username)
            }
          >
            <Bookmark className={cn('h-3.5 w-3.5', isSaved('lichess', username) && 'fill-current')} />
            <span>{isSaved('lichess', username) ? 'Saved' : 'Save'}</span>
          </Button>
        )}
        <Button type="submit" disabled={loading || !username.trim()}>
          {loading ? 'Streaming...' : 'Fetch Games'}
        </Button>
      </form>

      {savedLichess.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-textSecondary">Saved:</span>
          {savedLichess.map((u) => (
            <span
              key={u.username}
              className="inline-flex items-center overflow-hidden rounded-full border border-borderSubtle bg-elevated"
            >
              <button
                type="button"
                onClick={() => setUsername(u.username)}
                className="px-2.5 py-1 text-white hover:bg-[#2a2926]"
              >
                {u.username}
              </button>
              <button
                type="button"
                aria-label={`Remove ${u.username}`}
                onClick={() => removeUsername('lichess', u.username)}
                className="px-1.5 py-1 text-textSecondary hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {error && <p className="text-xs text-classification-blunder">{error}</p>}

      <ImportedGamesList
        games={games}
        onImportGame={onSelectGame}
        onImportAll={() => onImportAll(games)}
      />
    </div>
  );
}
