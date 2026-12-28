import { Badge } from '@/components/ui/Badge';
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

      <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
        {games.map((g, idx) => (
          <div
            key={g.externalId ?? idx}
            className="flex items-center justify-between gap-3 rounded-control border border-borderSubtle bg-elevated/60 px-3 py-2 text-xs"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="truncate font-medium text-textPrimary">
                {g.whiteName} {g.whiteElo ? `(${g.whiteElo})` : ''} vs {g.blackName}{' '}
                {g.blackElo ? `(${g.blackElo})` : ''}
              </div>
              <div className="flex items-center gap-2 text-textSecondary">
                <span>{g.result}</span>
                {g.tags.map((t) => (
                  <Badge key={t} className="px-1.5 py-0 text-[10px]">
                    {t}
                  </Badge>
                ))}
              </div>
            </div>
            <Button size="sm" onClick={() => onImportGame(g)}>
              Review
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
