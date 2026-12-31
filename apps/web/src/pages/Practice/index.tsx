import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chessboard } from 'react-chessboard';
import type { Square } from 'chess.js';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  Lightbulb,
  Play,
  RotateCcw,
  Swords,
  Trash2,
} from 'lucide-react';
import { executeMove, isPromotionMove } from '@chesslens/chess-core';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type {
  MistakePuzzleRecord,
  PuzzleDifficulty,
  StoredGameRecord,
} from '@/database/db';
import {
  deletePuzzle,
  deletePuzzlesForGame,
  inferPuzzleDifficulty,
  listPuzzlesWithGames,
  markPuzzleAttempt,
} from '@/database/puzzleRepository';
import { NEO_PIECES, useResponsiveBoardSize } from '@/features/chessboard';
import { cn } from '@/utils/cn';
import { formatGameDate } from '@/utils/gameMetadata';

type DifficultyFilter = 'all' | PuzzleDifficulty;
type GameSelection = number | 'all' | null;

const DIFFICULTY_STYLES: Record<PuzzleDifficulty, string> = {
  easy: 'bg-[#81b64c]/20 text-[#81b64c]',
  medium: 'bg-[#f5c242]/20 text-[#f5c242]',
  hard: 'bg-[#e04f4c]/20 text-[#e04f4c]',
};

export function PracticePage() {
  const { boardAreaRef, boardSize } = useResponsiveBoardSize({
    reservedWidth: 24,
    reservedHeight: 40,
  });
  const [puzzles, setPuzzles] = useState<MistakePuzzleRecord[]>([]);
  const [gamesById, setGamesById] = useState<Record<number, StoredGameRecord>>({});
  const [selectedGame, setSelectedGame] = useState<GameSelection>(null);
  const [dueOnly, setDueOnly] = useState(false);
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyFilter>('all');
  const [index, setIndex] = useState(0);
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [feedback, setFeedback] = useState<'idle' | 'solved' | 'wrong'>('idle');
  const [loading, setLoading] = useState(true);
  const [confirmDeleteGameId, setConfirmDeleteGameId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadPuzzles = async (onlyDue = dueOnly) => {
    setLoading(true);
    const { puzzles: loaded, gamesById: loadedGames } = await listPuzzlesWithGames({
      dueOnly: onlyDue,
      limit: 200,
    });
    setPuzzles(loaded);
    setConfirmDeleteGameId(null);
    setConfirmDeleteId(null);
    setGamesById(loadedGames);
    setIndex(0);
    setHintLevel(0);
    setFeedback('idle');
    setLoading(false);
  };

  useEffect(() => {
    void loadPuzzles(dueOnly);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dueOnly]);

  // Group puzzles by game for the Hub view
  const gameGroups = useMemo(() => {
    const map = new Map<
      number,
      {
        gameId: number;
        game?: StoredGameRecord;
        total: number;
        easy: number;
        medium: number;
        hard: number;
        solved: number;
      }
    >();
    for (const p of puzzles) {
      let entry = map.get(p.gameId);
      if (!entry) {
        entry = {
          gameId: p.gameId,
          game: gamesById[p.gameId],
          total: 0,
          easy: 0,
          medium: 0,
          hard: 0,
          solved: 0,
        };
        map.set(p.gameId, entry);
      }
      entry.total += 1;
      entry[inferPuzzleDifficulty(p)] += 1;
      if (p.status === 'solved') entry.solved += 1;
    }
    return Array.from(map.values()).sort(
      (a, b) => (b.game?.playedAt ?? 0) - (a.game?.playedAt ?? 0)
    );
  }, [puzzles, gamesById]);

  const counts = useMemo(() => {
    const c = { all: 0, easy: 0, medium: 0, hard: 0 };
    for (const p of puzzles) {
      if (selectedGame !== null && selectedGame !== 'all' && p.gameId !== selectedGame) continue;
      c.all += 1;
      c[inferPuzzleDifficulty(p)] += 1;
    }
    return c;
  }, [puzzles, selectedGame]);

  const filteredPuzzles = useMemo(() => {
    if (selectedGame === null) return [];
    return puzzles.filter((p) => {
      if (selectedGame !== 'all' && p.gameId !== selectedGame) return false;
      if (difficultyFilter !== 'all' && inferPuzzleDifficulty(p) !== difficultyFilter) {
        return false;
      }
      return true;
    });
  }, [puzzles, selectedGame, difficultyFilter]);

  const openGamePuzzles = (gameId: number | 'all', diff: DifficultyFilter = 'all') => {
    setSelectedGame(gameId);
    setDifficultyFilter(diff);
    setIndex(0);
    setHintLevel(0);
    setFeedback('idle');
    setConfirmDeleteGameId(null);
    setConfirmDeleteId(null);
    setDeleteError(null);
  };

  const handleDeleteGamePuzzles = async (gameId: number) => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deletePuzzlesForGame(gameId);
      setPuzzles((prev) => prev.filter((p) => p.gameId !== gameId));
      setConfirmDeleteGameId(null);
    } catch {
      setDeleteError('Unable to delete these puzzles. Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteCurrentPuzzle = async (puzzleId: number) => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deletePuzzle(puzzleId);
    } catch {
      setDeleteError('Unable to delete this puzzle. Please try again.');
      return;
    } finally {
      setDeleting(false);
    }
    const nextAll = puzzles.filter((p) => p.id !== puzzleId);
    setPuzzles(nextAll);
    setConfirmDeleteId(null);
    setHintLevel(0);
    setFeedback('idle');

    const remainingInSelection = nextAll.filter((p) => {
      if (selectedGame !== null && selectedGame !== 'all' && p.gameId !== selectedGame) return false;
      if (difficultyFilter !== 'all' && inferPuzzleDifficulty(p) !== difficultyFilter) return false;
      return true;
    });

    if (remainingInSelection.length === 0) {
      const remainingForGame =
        selectedGame !== null && selectedGame !== 'all'
          ? nextAll.filter((p) => p.gameId === selectedGame)
          : nextAll;
      if (remainingForGame.length === 0) {
        setSelectedGame(null);
      } else {
        setDifficultyFilter('all');
        setIndex(0);
      }
    } else if (index >= remainingInSelection.length) {
      setIndex(remainingInSelection.length - 1);
    }
  };

  if (loading) {
    return <p className="text-sm text-textSecondary">Loading mistake puzzles...</p>;
  }

  if (puzzles.length === 0) {
    return (
      <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center p-4">
        <Card className="max-w-lg space-y-4 p-6">
          <div className="flex items-center gap-2.5">
            <Swords className="h-5 w-5 text-[#81b64c]" />
            <h1 className="text-lg font-bold text-white">Mistake Puzzles</h1>
          </div>
          <p className="text-sm text-textSecondary">
            {dueOnly
              ? 'No due puzzles right now. Switch to All Puzzles or analyze a game in Game Review.'
              : 'No puzzles yet. Analyze a game in Game Review to automatically generate Easy, Medium, and Hard puzzles from your moves.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {dueOnly && (
              <Button size="sm" onClick={() => setDueOnly(false)}>
                Show All Puzzles
              </Button>
            )}
            <Link to="/review">
              <Button size="sm" variant={dueOnly ? 'secondary' : 'primary'}>
                Open Game Review
              </Button>
            </Link>
            <Button size="sm" variant="secondary" onClick={() => void loadPuzzles(dueOnly)}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  // Step 1: Game Selection Hub (no board shown until user clicks a game)
  if (selectedGame === null) {
    return (
      <div className="mx-auto max-w-4xl space-y-5 py-2">
        {deleteError && <p role="alert" className="text-classification-blunder">{deleteError}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <Swords className="h-5 w-5 text-[#81b64c]" />
              <h1 className="text-2xl font-bold tracking-tight text-white">Puzzles</h1>
            </div>
            <p className="mt-1 text-sm text-textSecondary">
              Select a reviewed game to practice puzzles generated from your mistakes and key moves.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-control bg-[#181715] p-0.5 text-xs border border-borderSubtle">
              <button
                type="button"
                onClick={() => setDueOnly(false)}
                className={cn(
                  'rounded px-3 py-1.5 font-semibold transition-colors',
                  !dueOnly ? 'bg-[#302e2b] text-white' : 'text-textSecondary hover:text-white'
                )}
              >
                All ({puzzles.length})
              </button>
              <button
                type="button"
                onClick={() => setDueOnly(true)}
                className={cn(
                  'rounded px-3 py-1.5 font-semibold transition-colors',
                  dueOnly ? 'bg-[#302e2b] text-white' : 'text-textSecondary hover:text-white'
                )}
              >
                Due
              </button>
            </div>

            <button
              type="button"
              onClick={() => openGamePuzzles('all', 'all')}
              className="inline-flex items-center gap-1.5 rounded-control bg-[#81b64c] px-4 py-2 text-xs font-bold text-white shadow-[0_3px_0_0_#5d8734] transition-all hover:bg-[#95c95e] active:translate-y-0.5"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Practice All</span>
            </button>
          </div>
        </div>

        {/* Game List Table */}
        <div className="overflow-hidden rounded-card border border-borderSubtle bg-[#181715]">
          <div className="divide-y divide-borderSubtle/60">
            {gameGroups.map((grp) => {
              const g = grp.game;
              return (
                <div
                  key={grp.gameId}
                  onClick={() => openGamePuzzles(grp.gameId, 'all')}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 cursor-pointer transition-colors hover:bg-[#22201d]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                      <span>
                        {g ? `${g.whiteName}${g.whiteElo ? ` (${g.whiteElo})` : ''}` : `Game #${grp.gameId}`}
                      </span>
                      {g && (
                        <>
                          <span className="text-textSecondary font-normal">vs</span>
                          <span>
                            {g.blackName}
                            {g.blackElo ? ` (${g.blackElo})` : ''}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-textSecondary">
                      {g && <span>{g.result}</span>}
                      {g && <span>• {formatGameDate(g.playedAt)}</span>}
                      {g?.openingName && <span>• {g.openingName}</span>}
                      <span>
                        • {grp.solved}/{grp.total} solved
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {grp.easy > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openGamePuzzles(grp.gameId, 'easy');
                        }}
                        className="rounded-full bg-[#81b64c]/15 px-2.5 py-1 text-[11px] font-semibold text-[#81b64c] hover:bg-[#81b64c]/25"
                      >
                        {grp.easy} Easy
                      </button>
                    )}
                    {grp.medium > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openGamePuzzles(grp.gameId, 'medium');
                        }}
                        className="rounded-full bg-[#f5c242]/15 px-2.5 py-1 text-[11px] font-semibold text-[#f5c242] hover:bg-[#f5c242]/25"
                      >
                        {grp.medium} Medium
                      </button>
                    )}
                    {grp.hard > 0 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openGamePuzzles(grp.gameId, 'hard');
                        }}
                        className="rounded-full bg-[#e04f4c]/15 px-2.5 py-1 text-[11px] font-semibold text-[#e04f4c] hover:bg-[#e04f4c]/25"
                      >
                        {grp.hard} Hard
                      </button>
                    )}

                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={(e) => {
                        e.stopPropagation();
                        openGamePuzzles(grp.gameId, 'all');
                      }}
                    >
                      <span>Open ({grp.total})</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Button>

                    {confirmDeleteGameId === grp.gameId ? (
                      <div
                        className="flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() => void handleDeleteGamePuzzles(grp.gameId)}
                          className="rounded-control border border-classification-blunder bg-classification-blunder/15 px-2.5 py-1 text-[11px] font-semibold text-classification-blunder hover:bg-classification-blunder/25"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() => setConfirmDeleteGameId(null)}
                          className="rounded-control px-2 py-1 text-[11px] text-textSecondary hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Delete puzzles for game ${grp.gameId}`}
                        title="Delete puzzles for this game"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteError(null);
                          setConfirmDeleteGameId(grp.gameId);
                        }}
                        className="rounded-control p-1.5 text-textSecondary transition-colors hover:bg-classification-blunder/15 hover:text-classification-blunder"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Step 2: Active Puzzle Board
  const current = filteredPuzzles[index];
  const sourceGame = current ? gamesById[current.gameId] : undefined;
  const sideToMove = current?.fen.split(' ')[1] === 'b' ? 'black' : 'white';
  const currentDiff = current ? inferPuzzleDifficulty(current) : 'medium';
  const moveNumber = current ? Math.ceil(current.ply / 2) : 1;

  const customSquareStyles: Record<string, React.CSSProperties> = {};
  if (current && hintLevel >= 1 && current.bestMoveUci.length >= 2) {
    const origin = current.bestMoveUci.slice(0, 2);
    customSquareStyles[origin] = {
      backgroundColor: 'rgba(251, 191, 36, 0.3)',
      boxShadow: 'inset 0 0 0 3px rgba(251, 191, 36, 0.95)',
    };
  }

  const handleDrop = (from: Square, to: Square): boolean => {
    if (!current || feedback === 'solved') return false;
    const promo = isPromotionMove(current.fen, from, to) ? 'q' : undefined;
    const executed = executeMove(current.fen, { from, to, promotion: promo });
    if (!executed) return false;

    if (executed.uci === current.bestMoveUci) {
      setFeedback('solved');
      if (current.id !== undefined) {
        void markPuzzleAttempt(current.id, true);
      }
      return true;
    }

    setFeedback('wrong');
    if (current.id !== undefined) {
      void markPuzzleAttempt(current.id, false);
    }
    return false;
  };

  const handleNext = () => {
    setConfirmDeleteId(null);
    setDeleteError(null);
    if (index + 1 < filteredPuzzles.length) {
      setIndex(index + 1);
    } else {
      setIndex(0);
    }
    setHintLevel(0);
    setFeedback('idle');
  };

  return (
    <div className="grid gap-3 lg:h-[calc(100vh-1rem)] lg:grid-cols-[minmax(0,1fr)_420px]">
      {/* Center-Left Full-Height Board */}
      <div ref={boardAreaRef} className="flex min-w-0 items-center justify-center">
        {current ? (
          <div className="overflow-hidden rounded-[4px] shadow-2xl" style={{ width: boardSize }}>
            <Chessboard
              id="chesslens-trainer-board"
              position={current.fen}
              boardOrientation={sideToMove}
              boardWidth={boardSize}
              onPieceDrop={handleDrop}
              customPieces={NEO_PIECES}
              customSquareStyles={customSquareStyles}
              customDarkSquareStyle={{ backgroundColor: '#769656' }}
              customLightSquareStyle={{ backgroundColor: '#eeeed2' }}
            />
          </div>
        ) : (
          <Card className="max-w-sm space-y-3 text-center">
            <p className="text-sm text-textSecondary">
              No puzzles match the selected difficulty filter.
            </p>
            <Button size="sm" variant="secondary" onClick={() => setDifficultyFilter('all')}>
              Show All Difficulties
            </Button>
          </Card>
        )}
      </div>

      {/* Right Docked Panel */}
      <div className="flex min-h-0 flex-col justify-between overflow-hidden rounded-card border border-borderSubtle bg-surface">
        {/* Header with Back to Games */}
        <div className="shrink-0 border-b border-borderSubtle bg-[#21201d] px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedGame(null)}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-textSecondary hover:bg-[#302e2b] hover:text-white"
              title="Back to puzzle games"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Games</span>
            </button>
            {current && (
              <span
                className={cn(
                  'rounded px-2 py-0.5 text-[11px] font-semibold capitalize',
                  DIFFICULTY_STYLES[currentDiff]
                )}
              >
                {currentDiff}
              </span>
            )}
          </div>
          {current && (
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-textSecondary tabular-nums">
                {index + 1} / {filteredPuzzles.length}
              </span>
              {current.id !== undefined &&
                (confirmDeleteId === current.id ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleDeleteCurrentPuzzle(current.id!)}
                      className="rounded border border-classification-blunder bg-classification-blunder/15 px-2 py-0.5 text-[11px] font-semibold text-classification-blunder hover:bg-classification-blunder/25"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded px-1.5 py-0.5 text-[11px] text-textSecondary hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label="Delete current puzzle"
                    title="Delete this puzzle"
                    onClick={() => {
                      setDeleteError(null);
                      setConfirmDeleteId(current.id!);
                    }}
                    className="rounded p-1 text-textSecondary transition-colors hover:bg-classification-blunder/15 hover:text-classification-blunder"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                ))}
            </div>
          )}
        </div>

        {/* Filter & Puzzle Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4">
          {deleteError && <p role="alert" className="text-classification-blunder">{deleteError}</p>}
          {/* Difficulty Segmented Bar */}
          <div className="grid grid-cols-4 rounded-lg bg-[#181715] p-1">
            {(['all', 'easy', 'medium', 'hard'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => {
                  setConfirmDeleteId(null);
                  setDeleteError(null);
                  setDifficultyFilter(lvl);
                  setIndex(0);
                  setHintLevel(0);
                  setFeedback('idle');
                }}
                className={cn(
                  'rounded-md py-1.5 text-[11px] font-semibold capitalize transition-colors',
                  difficultyFilter === lvl
                    ? 'bg-[#302e2b] text-white shadow-sm'
                    : 'text-textSecondary hover:text-white'
                )}
              >
                {lvl} ({counts[lvl]})
              </button>
            ))}
          </div>

          {current && (
            <>
              {/* Turn Banner */}
              <div className="flex items-center gap-2.5 border-t border-borderSubtle/60 pt-4">
                <span
                  className={cn(
                    'h-4 w-4 shrink-0 rounded-[3px]',
                    sideToMove === 'white'
                      ? 'bg-[#f4f3ef]'
                      : 'border border-[#57544f] bg-[#403d39]'
                  )}
                />
                <span className="text-base font-bold capitalize text-white">
                  {sideToMove} to Move
                </span>
              </div>

              {/* Source Game Attribution */}
              {sourceGame && (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-[#181715] px-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">
                      {sourceGame.whiteName}
                      {sourceGame.whiteElo ? ` (${sourceGame.whiteElo})` : ''} vs{' '}
                      {sourceGame.blackName}
                      {sourceGame.blackElo ? ` (${sourceGame.blackElo})` : ''}
                    </div>
                    <div className="text-[11px] text-textSecondary">
                      Move {moveNumber} • {formatGameDate(sourceGame.playedAt)}
                    </div>
                  </div>
                  <Link
                    to={`/review/${current.gameId}`}
                    className="inline-flex shrink-0 items-center gap-1 rounded bg-[#2a2926] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#34322e]"
                  >
                    <span>Review</span>
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                </div>
              )}

              {/* Context & Motifs */}
              <div className="space-y-2 text-xs text-textSecondary">
                <p>
                  In the game you played{' '}
                  <span className="font-mono font-semibold text-[#e04f4c]">
                    {current.playedMoveSan}
                  </span>{' '}
                  ({current.wpl}% win chance drop). Find the stronger move.
                </p>
                {current.theme.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {current.theme.map((t) => (
                      <span
                        key={t}
                        className="rounded bg-[#181715] px-2 py-0.5 text-[11px] capitalize text-textSecondary"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Hints & Feedback */}
              {hintLevel >= 1 && (
                <div className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-textPrimary">
                  Look at moving the piece on{' '}
                  <span className="font-mono font-bold text-amber-300">
                    {current.bestMoveUci.slice(0, 2)}
                  </span>
                  .
                </div>
              )}

              {hintLevel >= 2 && (
                <div className="rounded-lg bg-[#81b64c]/15 px-3 py-2 text-xs text-textPrimary">
                  Best move:{' '}
                  <span className="font-mono font-bold text-[#81b64c]">
                    {current.bestMoveSan}
                  </span>
                </div>
              )}

              {feedback === 'solved' && (
                <div className="flex items-center gap-2 rounded-lg bg-[#81b64c]/20 px-3 py-2.5 text-sm font-semibold text-[#81b64c]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>Correct! {current.bestMoveSan}</span>
                </div>
              )}

              {feedback === 'wrong' && (
                <div className="rounded-lg bg-[#e04f4c]/15 px-3 py-2 text-xs font-medium text-[#e04f4c]">
                  Not quite — try another move or use a hint.
                </div>
              )}
            </>
          )}
        </div>

        {/* Bottom Docked Controls */}
        {current && (
          <div className="shrink-0 border-t border-borderSubtle bg-[#21201d] p-3 flex items-center gap-2">
            {feedback !== 'solved' && (
              <Button
                size="sm"
                variant="secondary"
                className="flex-1"
                onClick={() => setHintLevel((h) => (h < 2 ? ((h + 1) as 1 | 2) : 2))}
                disabled={hintLevel >= 2}
              >
                <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
                <span>{hintLevel === 0 ? 'Piece Hint' : 'Reveal'}</span>
              </Button>
            )}
            <button
              type="button"
              onClick={handleNext}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-control bg-[#81b64c] py-2 text-xs font-bold text-white shadow-[0_3px_0_0_#5d8734] transition-all hover:bg-[#95c95e] active:translate-y-0.5"
            >
              <span>{feedback === 'solved' ? 'Next Puzzle' : 'Skip'}</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
