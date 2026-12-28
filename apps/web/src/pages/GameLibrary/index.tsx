import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, Search, Trash2 } from 'lucide-react';
import type { GameResult, GameSource } from '@chesslens/shared-types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type { StoredGameRecord } from '@/database/db';
import { deleteGame, listGames } from '@/database/gameRepository';

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function GameLibraryPage() {
  const [games, setGames] = useState<StoredGameRecord[]>([]);
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | GameSource>('all');
  const [resultFilter, setResultFilter] = useState<'all' | GameResult>('all');
  const navigate = useNavigate();

  const refresh = async () => {
    setGames(await listGames(500));
  };

  useEffect(() => {
    void refresh();
  }, []);

  const filteredGames = useMemo(() => {
    const q = query.trim().toLowerCase();
    return games.filter((g) => {
      if (sourceFilter !== 'all' && g.source !== sourceFilter) return false;
      if (resultFilter !== 'all' && g.result !== resultFilter) return false;
      if (!q) return true;
      return (
        g.whiteName.toLowerCase().includes(q) ||
        g.blackName.toLowerCase().includes(q) ||
        (g.eco?.toLowerCase().includes(q) ?? false) ||
        (g.openingName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [games, query, sourceFilter, resultFilter]);

  const handleDelete = async (id: number) => {
    await deleteGame(id);
    await refresh();
  };

  const handleExportJson = () => {
    triggerDownload(
      `chesslens-library-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(filteredGames, null, 2),
      'application/json'
    );
  };

  const handleExportPgn = () => {
    const combined = filteredGames.map((g) => g.pgn.trim()).join('\n\n');
    triggerDownload(
      `chesslens-games-${new Date().toISOString().slice(0, 10)}.pgn`,
      combined,
      'application/x-chess-pgn'
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Game Library</h1>
          <p className="text-sm text-textSecondary">
            {filteredGames.length} of {games.length} local games shown.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {filteredGames.length > 0 && (
            <>
              <Button size="sm" variant="secondary" onClick={handleExportPgn}>
                <Download className="h-3.5 w-3.5" />
                <span>Export PGN</span>
              </Button>
              <Button size="sm" variant="secondary" onClick={handleExportJson}>
                <Download className="h-3.5 w-3.5" />
                <span>Export JSON</span>
              </Button>
            </>
          )}
          <Link to="/import">
            <Button size="sm">Import Games</Button>
          </Link>
        </div>
      </div>

      <Card className="flex flex-wrap items-center gap-3 p-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-textSecondary" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search player, ECO, or opening..."
            className="w-full rounded-control border border-borderSubtle bg-canvas py-1.5 pl-8 pr-3 text-xs text-textPrimary placeholder:text-textSecondary focus:border-accentPrimary focus:outline-none"
          />
        </div>

        <select
          aria-label="Filter by source"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value as 'all' | GameSource)}
          className="rounded-control border border-borderSubtle bg-canvas px-2.5 py-1.5 text-xs text-textPrimary"
        >
          <option value="all">All Sources</option>
          <option value="chesscom">Chess.com</option>
          <option value="lichess">Lichess</option>
          <option value="pgn">PGN</option>
        </select>

        <select
          aria-label="Filter by result"
          value={resultFilter}
          onChange={(e) => setResultFilter(e.target.value as 'all' | GameResult)}
          className="rounded-control border border-borderSubtle bg-canvas px-2.5 py-1.5 text-xs text-textPrimary"
        >
          <option value="all">All Results</option>
          <option value="1-0">White Won (1-0)</option>
          <option value="0-1">Black Won (0-1)</option>
          <option value="1/2-1/2">Draw (1/2-1/2)</option>
        </select>
      </Card>

      {filteredGames.length === 0 ? (
        <Card className="space-y-3">
          <p className="text-sm text-textSecondary">
            {games.length === 0
              ? 'Your local game library is empty.'
              : 'No games match your current search/filters.'}
          </p>
          {games.length === 0 && (
            <Link to="/import">
              <Button size="sm">Import Your First Game</Button>
            </Link>
          )}
        </Card>
      ) : (
        <div className="space-y-2">
          {filteredGames.map((g) => (
            <Card
              key={g.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0 space-y-1">
                <div className="text-sm font-medium">
                  {g.whiteName} {g.whiteElo ? `(${g.whiteElo})` : ''} vs {g.blackName}{' '}
                  {g.blackElo ? `(${g.blackElo})` : ''}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-textSecondary">
                  <Badge>{g.source}</Badge>
                  <span>{g.result}</span>
                  {g.eco && <span className="font-mono">ECO {g.eco}</span>}
                  {g.openingName && <span>{g.openingName}</span>}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => navigate(`/review/${g.id}`)}>
                  Review
                </Button>
                {g.id !== undefined && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Delete game"
                    onClick={() => void handleDelete(g.id!)}
                  >
                    <Trash2 className="h-4 w-4 text-classification-blunder" />
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
