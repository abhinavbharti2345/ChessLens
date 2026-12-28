import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chessboard } from 'react-chessboard';
import type { Square } from 'chess.js';
import { CheckCircle2, HelpCircle, RotateCcw, Swords } from 'lucide-react';
import { executeMove, isPromotionMove } from '@chesslens/chess-core';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import type { MistakePuzzleRecord } from '@/database/db';
import { listDuePuzzles, markPuzzleAttempt } from '@/database/puzzleRepository';
import { NEO_PIECES } from '@/features/chessboard';

export function PracticePage() {
  const [puzzles, setPuzzles] = useState<MistakePuzzleRecord[]>([]);
  const [index, setIndex] = useState(0);
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [feedback, setFeedback] = useState<'idle' | 'solved' | 'wrong'>('idle');
  const [loading, setLoading] = useState(true);

  const loadDue = async () => {
    setLoading(true);
    const due = await listDuePuzzles(50);
    setPuzzles(due);
    setIndex(0);
    setHintLevel(0);
    setFeedback('idle');
    setLoading(false);
  };

  useEffect(() => {
    void loadDue();
  }, []);

  const current = puzzles[index];

  if (loading) {
    return <p className="text-sm text-textSecondary">Loading due mistake puzzles...</p>;
  }

  if (!current) {
    return (
      <Card className="max-w-xl space-y-4">
        <div className="flex items-center gap-2">
          <Swords className="h-5 w-5 text-accentPrimary" />
          <h1 className="text-xl font-semibold">Mistake Trainer</h1>
        </div>
        <p className="text-sm text-textSecondary">
          No due puzzles right now. Analyze a game in Game Review to automatically turn your
          mistakes and blunders into practice puzzles.
        </p>
        <div className="flex gap-2">
          <Link to="/review">
            <Button size="sm">Open Game Review</Button>
          </Link>
          <Button size="sm" variant="secondary" onClick={() => void loadDue()}>
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </Button>
        </div>
      </Card>
    );
  }

  const sideToMove = current.fen.split(' ')[1] === 'b' ? 'black' : 'white';

  const handleDrop = (from: Square, to: Square): boolean => {
    if (feedback === 'solved') return false;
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
    if (index + 1 < puzzles.length) {
      setIndex(index + 1);
      setHintLevel(0);
      setFeedback('idle');
    } else {
      void loadDue();
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,600px)_1fr]">
      <div className="overflow-hidden rounded-card border border-borderSubtle shadow-lg">
        <Chessboard
          id="chesslens-trainer-board"
          position={current.fen}
          boardOrientation={sideToMove}
          boardWidth={520}
          onPieceDrop={handleDrop}
          customPieces={NEO_PIECES}
          customDarkSquareStyle={{ backgroundColor: '#769656' }}
          customLightSquareStyle={{ backgroundColor: '#eeeed2' }}
        />
      </div>

      <Card className="h-fit space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">Mistake Trainer</h1>
          <Badge>
            Puzzle {index + 1} / {puzzles.length}
          </Badge>
        </div>

        <p className="text-sm text-textSecondary">
          Find the best move for <strong className="text-textPrimary">{sideToMove}</strong>. In the
          game you played{' '}
          <span className="font-mono text-classification-blunder">{current.playedMoveSan}</span> (
          {current.wpl}% Win% loss).
        </p>

        <div className="flex flex-wrap gap-1.5">
          {current.theme.map((t) => (
            <Badge key={t}>{t}</Badge>
          ))}
        </div>

        {hintLevel >= 1 && (
          <div className="rounded-control border border-borderSubtle bg-elevated px-3 py-2 text-xs">
            Hint 1: Look at moving from square{' '}
            <span className="font-mono font-semibold text-accentPrimary">
              {current.bestMoveUci.slice(0, 2)}
            </span>
            .
          </div>
        )}

        {hintLevel >= 2 && (
          <div className="rounded-control border border-borderSubtle bg-elevated px-3 py-2 text-xs">
            Hint 2: Best move is{' '}
            <span className="font-mono font-semibold text-classification-best">
              {current.bestMoveSan}
            </span>
            .
          </div>
        )}

        {feedback === 'solved' && (
          <div className="flex items-center gap-2 rounded-control border border-classification-best/40 bg-classification-best/15 px-3 py-2 text-sm text-classification-best">
            <CheckCircle2 className="h-4 w-4" />
            <span>Correct! {current.bestMoveSan} was the best move.</span>
          </div>
        )}

        {feedback === 'wrong' && (
          <div className="rounded-control border border-classification-blunder/40 bg-classification-blunder/15 px-3 py-2 text-xs text-classification-blunder">
            Not quite — try another move or use a hint.
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {feedback !== 'solved' && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setHintLevel((h) => (h < 2 ? ((h + 1) as 1 | 2) : 2))}
              disabled={hintLevel >= 2}
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>{hintLevel === 0 ? 'Show Hint' : 'Show Solution'}</span>
            </Button>
          )}
          <Button size="sm" onClick={handleNext}>
            {feedback === 'solved' ? 'Next Puzzle' : 'Skip'}
          </Button>
        </div>
      </Card>
    </div>
  );
}
