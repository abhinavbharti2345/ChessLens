import { useState } from 'react';
import { Bookmark, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { StoredGameRecord } from '@/database/db';
import { useSavedUsernamesStore } from '@/stores/useSavedUsernamesStore';
import { cn } from '@/utils/cn';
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
  const { savedUsernames, saveUsername, removeUsername, isSaved } = useSavedUsernamesStore();
  const savedChessCom = savedUsernames.filter((u) => u.platform === 'chesscom');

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
        {username.trim() && (
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              isSaved('chesscom', username)
                ? removeUsername('chesscom', username)
                : saveUsername('chesscom', username)
            }
          >
            <Bookmark className={cn('h-3.5 w-3.5', isSaved('chesscom', username) && 'fill-current')} />
            <span>{isSaved('chesscom', username) ? 'Saved' : 'Save'}</span>
          </Button>
        )}
        <Button type="submit" disabled={loading || !username.trim()}>
          {loading ? 'Fetching...' : 'Fetch Latest Games'}
        </Button>
      </form>

      {savedChessCom.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-textSecondary">Saved:</span>
          {savedChessCom.map((u) => (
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
                onClick={() => removeUsername('chesscom', u.username)}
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
