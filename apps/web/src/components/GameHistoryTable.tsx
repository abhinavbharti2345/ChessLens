import { Link } from 'react-router-dom';
import {
  Bot,
  Calendar,
  ChevronRight,
  Clock,
  Flame,
  Heart,
  Timer,
  Trash2,
  Zap,
} from 'lucide-react';
import type { StoredGameRecord } from '@/database/db';
import type { AccuracyPair } from '@/database/gameRepository';
import { cn } from '@/utils/cn';
import {
  countMovesFromPgn,
  formatGameDate,
  getStackedResultParts,
  getUserOutcome,
  parseTimeControlDisplay,
  type TimeControlCategory,
} from '@/utils/gameMetadata';

export type GameTableRow = Omit<StoredGameRecord, 'id'> & { id?: number };

interface GameHistoryTableProps {
  games: GameTableRow[];
  accuraciesByGameId?: Record<number, AccuracyPair>;
  accuraciesByExternalId?: Record<string, AccuracyPair>;
  onSelectGame: (game: GameTableRow) => void;
  onToggleFavorite?: (game: GameTableRow) => void;
  onDeleteGame?: (game: GameTableRow) => void;
  maxHeightClassName?: string;
  footerLink?: { label: string; to: string };
}

function TimeControlIcon({ category }: { category: TimeControlCategory }) {
  switch (category) {
    case 'bullet':
      return <Flame className="h-5 w-5 text-[#e6912c]" />;
    case 'blitz':
      return <Zap className="h-5 w-5 text-[#f5c242]" />;
    case 'rapid':
      return <Timer className="h-5 w-5 text-[#81b64c]" />;
    case 'daily':
      return <Calendar className="h-5 w-5 text-[#62a0ea]" />;
    case 'bot':
      return <Bot className="h-5 w-5 text-[#38bdf8]" />;
    default:
      return <Clock className="h-5 w-5 text-textSecondary" />;
  }
}

export function GameHistoryTable({
  games,
  accuraciesByGameId,
  accuraciesByExternalId,
  onSelectGame,
  onToggleFavorite,
  onDeleteGame,
  maxHeightClassName,
  footerLink,
}: GameHistoryTableProps) {
  if (games.length === 0) return null;

  return (
    <div className="overflow-hidden rounded-card border border-borderSubtle bg-[#181715]">
      <div className={cn('overflow-x-auto', maxHeightClassName && 'overflow-y-auto', maxHeightClassName)}>
        <table className="w-full min-w-[640px] border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-borderSubtle bg-[#21201d] text-[11px] font-semibold text-textSecondary">
            <tr>
              <th className="w-20 px-3 py-2.5 text-center">Time</th>
              <th className="px-3 py-2.5">Players</th>
              <th className="w-20 px-3 py-2.5 text-center">Result</th>
              <th className="w-28 px-3 py-2.5 text-center">Accuracy</th>
              <th className="w-16 px-3 py-2.5 text-center">Moves</th>
              <th className="w-28 px-3 py-2.5 text-right">Date</th>
              {(onToggleFavorite || onDeleteGame) && (
                <th className="w-16 px-2 py-2.5 text-right" aria-label="Actions" />
              )}
            </tr>
          </thead>

          <tbody className="divide-y divide-borderSubtle/60">
            {games.map((g, idx) => {
              const tc = parseTimeControlDisplay(g.pgn, g.tags);
              const moves = countMovesFromPgn(g.pgn);
              const dateStr = formatGameDate(g.playedAt);
              const outcome = getUserOutcome(g.result, g.userSide);
              const stacked = getStackedResultParts(g.result);
              const acc =
                (g.id !== undefined ? accuraciesByGameId?.[g.id] : undefined) ??
                (g.externalId ? accuraciesByExternalId?.[g.externalId] : undefined);
              const isFav = g.tags.includes('favorite');

              return (
                <tr
                  key={g.id ?? g.externalId ?? idx}
                  onClick={() => onSelectGame(g)}
                  className="cursor-pointer transition-colors hover:bg-[#24231f]"
                >
                  {/* Time Control */}
                  <td className="px-3 py-2.5 text-center">
                    <div className="flex flex-col items-center justify-center gap-0.5">
                      <TimeControlIcon category={tc.category} />
                      <span className="font-mono text-[11px] text-textSecondary tabular-nums">
                        {tc.label}
                      </span>
                    </div>
                  </td>

                  {/* Players (2-row stacked) */}
                  <td className="px-3 py-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-[2px] bg-[#f4f3ef]" />
                        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] bg-[#302e2b] text-[10px] font-bold text-white">
                          {g.whiteName.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="truncate font-semibold text-white">{g.whiteName}</span>
                        {g.whiteElo && (
                          <span className="font-mono text-[11px] text-textSecondary">
                            ({g.whiteElo})
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-[2px] border border-[#57544f] bg-[#403d39]" />
                        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] bg-[#302e2b] text-[10px] font-bold text-white">
                          {g.blackName.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="truncate font-semibold text-white">{g.blackName}</span>
                        {g.blackElo && (
                          <span className="font-mono text-[11px] text-textSecondary">
                            ({g.blackElo})
                          </span>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* Result */}
                  <td className="px-3 py-2.5">
                    <div className="flex items-center justify-center gap-2">
                      <div className="flex flex-col items-center font-mono text-xs font-semibold leading-tight text-white tabular-nums">
                        <span>{stacked.top}</span>
                        <span>{stacked.bottom}</span>
                      </div>
                      {outcome && (
                        <span
                          className={cn(
                            'inline-flex h-4 w-4 items-center justify-center rounded-[3px] text-[11px] font-bold leading-none',
                            outcome === 'win' && 'bg-[#81b64c] text-[#0f140a]',
                            outcome === 'loss' && 'bg-[#ca3431] text-white',
                            outcome === 'draw' && 'bg-[#57544f] text-white'
                          )}
                          title={
                            outcome === 'win' ? 'Win' : outcome === 'loss' ? 'Loss' : 'Draw'
                          }
                        >
                          {outcome === 'win' ? '+' : outcome === 'loss' ? '−' : '='}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Accuracy or Review button */}
                  <td className="px-3 py-2.5 text-center">
                    {acc ? (
                      <div className="flex flex-col items-center font-mono text-xs font-semibold leading-tight text-textPrimary tabular-nums">
                        <span>{acc.white}</span>
                        <span>{acc.black}</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectGame(g);
                        }}
                        className="rounded-control border border-[#45423d] bg-[#2a2926] px-3 py-1 text-xs font-semibold text-white transition-colors hover:border-accentPrimary hover:bg-[#34322e]"
                      >
                        Review
                      </button>
                    )}
                  </td>

                  {/* Moves */}
                  <td className="px-3 py-2.5 text-center font-mono text-xs text-textSecondary tabular-nums">
                    {moves}
                  </td>

                  {/* Date */}
                  <td className="px-3 py-2.5 text-right text-xs text-textSecondary whitespace-nowrap">
                    {dateStr}
                  </td>

                  {/* Favorite / Delete */}
                  {(onToggleFavorite || onDeleteGame) && (
                    <td className="px-2 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        {onToggleFavorite && g.id !== undefined && (
                          <button
                            type="button"
                            aria-label={isFav ? 'Unfavorite game' : 'Favorite game'}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(g);
                            }}
                            className="rounded p-1 text-textSecondary hover:bg-[#302e2b] hover:text-white"
                          >
                            <Heart
                              className={cn(
                                'h-4 w-4',
                                isFav && 'fill-[#e04f4c] text-[#e04f4c]'
                              )}
                            />
                          </button>
                        )}
                        {onDeleteGame && g.id !== undefined && (
                          <button
                            type="button"
                            aria-label="Delete game"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteGame(g);
                            }}
                            className="rounded p-1 text-textSecondary hover:bg-[#302e2b] hover:text-[#e04f4c]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {footerLink && (
        <Link
          to={footerLink.to}
          className="flex items-center justify-center gap-1 border-t border-borderSubtle bg-[#1e1d1a] py-2.5 text-xs font-semibold text-textSecondary transition-colors hover:bg-[#24231f] hover:text-white"
        >
          <span>{footerLink.label}</span>
          <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      )}
    </div>
  );
}
