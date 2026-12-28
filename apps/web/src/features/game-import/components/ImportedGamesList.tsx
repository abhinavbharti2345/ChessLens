import { GameHistoryTable } from '@/components/GameHistoryTable';
import { Button } from '@/components/ui/Button';
import type { StoredGameRecord } from '@/database/db';

interface ImportedGamesListProps {
  games: Array<Omit<StoredGameRecord, 'id'>>;
  onImportGame: (game: Omit<StoredGameRecord, 'id'>) => void;
  onImportAll: () => void;
}

export function ImportedGamesList({
  games,
  onImportGame,
  onImportAll,
}: ImportedGamesListProps) {
  if (games.length === 0) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-textSecondary">
          Found {games.length} completed {games.length === 1 ? 'game' : 'games'}
        </p>
        <Button size="sm" variant="secondary" onClick={onImportAll}>
          Save All to Library
        </Button>
      </div>

      <GameHistoryTable
        games={games}
        maxHeightClassName="max-h-80"
        onSelectGame={(g) => onImportGame(g)}
      />
    </div>
  );
}
