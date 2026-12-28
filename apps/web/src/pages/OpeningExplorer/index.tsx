import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen } from 'lucide-react';
import { Chess } from 'chess.js';
import { OPENING_BOOK } from '@chesslens/chess-core';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type { StoredGameRecord } from '@/database/db';
import { listGames } from '@/database/gameRepository';

interface OpeningStat {
  eco: string;
  name: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
}

export function OpeningExplorerPage() {
  const [games, setGames] = useState<StoredGameRecord[]>([]);
  const navigate = useNavigate();

  useEffect(() => {
    void listGames(500).then(setGames);
  }, []);

  const personalStats = useMemo(() => {
    const map = new Map<string, OpeningStat>();
    for (const g of games) {
      if (!g.eco && !g.openingName) continue;
      const key = g.eco ?? g.openingName ?? 'Unknown';
      const current = map.get(key) ?? {
        eco: g.eco ?? '—',
        name: g.openingName ?? `ECO ${g.eco}`,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
      };
      current.games += 1;
      if (g.result === '1/2-1/2') {
        current.draws += 1;
      } else if (
        (g.userSide === 'w' && g.result === '1-0') ||
        (g.userSide === 'b' && g.result === '0-1')
      ) {
        current.wins += 1;
      } else if (g.userSide) {
        current.losses += 1;
      }
      map.set(key, current);
    }
    return Array.from(map.values()).sort((a, b) => b.games - a.games);
  }, [games]);

  const openLineInAnalysis = (moves: string[]) => {
    const chess = new Chess();
    for (const m of moves) {
      chess.move(m);
    }
    navigate(`/analysis?fen=${encodeURIComponent(chess.fen())}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <BookOpen className="h-5 w-5 text-accentPrimary" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Opening Explorer</h1>
          <p className="text-sm text-textSecondary">
            Personal opening statistics from your local library alongside ECO theory lines.
          </p>
        </div>
      </div>

      {personalStats.length > 0 && (
        <Card className="space-y-3">
          <h2 className="text-base font-medium">Your Library Openings</h2>
          <div className="space-y-2">
            {personalStats.map((stat) => (
              <div
                key={`${stat.eco}-${stat.name}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-borderSubtle bg-elevated/60 px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <Badge className="font-mono">{stat.eco}</Badge>
                  <span className="font-medium text-textPrimary">{stat.name}</span>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums text-textSecondary">
                  <span>{stat.games} games</span>
                  <span className="text-classification-best">{stat.wins}W</span>
                  <span>{stat.draws}D</span>
                  <span className="text-classification-blunder">{stat.losses}L</span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card className="space-y-3">
        <h2 className="text-base font-medium">ECO Opening Reference</h2>
        <div className="grid gap-2 md:grid-cols-2">
          {OPENING_BOOK.map((entry) => (
            <div
              key={`${entry.eco}-${entry.name}`}
              className="flex items-center justify-between gap-3 rounded-control border border-borderSubtle bg-elevated/50 px-3 py-2 text-xs"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <Badge className="font-mono">{entry.eco}</Badge>
                  <span className="truncate font-medium text-textPrimary">{entry.name}</span>
                </div>
                <div className="truncate font-mono text-[11px] text-textSecondary">
                  {entry.moves.join(' ')}
                </div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => openLineInAnalysis(entry.moves)}>
                Explore
              </Button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
