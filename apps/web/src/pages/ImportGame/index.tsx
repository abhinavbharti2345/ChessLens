import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import type { StoredGameRecord } from '@/database/db';
import { saveGame, saveGamesBulk } from '@/database/gameRepository';
import {
  ChessComImportTab,
  FenImportTab,
  LichessImportTab,
  PgnImportTab,
} from '@/features/game-import';

type ImportTab = 'chesscom' | 'lichess' | 'pgn' | 'fen';

export function ImportGamePage() {
  const [activeTab, setActiveTab] = useState<ImportTab>('chesscom');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const navigate = useNavigate();

  const handleSaveAndReview = async (game: Omit<StoredGameRecord, 'id'>) => {
    const id = await saveGame(game);
    navigate(`/review/${id}`);
  };

  const handleSaveMany = async (games: Array<Omit<StoredGameRecord, 'id'>>) => {
    const ids = await saveGamesBulk(games);
    if (ids.length === 1 && ids[0] !== undefined) {
      navigate(`/review/${ids[0]}`);
    } else if (ids.length > 1) {
      setStatusMessage(`Saved ${ids.length} games to your local Game Library.`);
    }
  };

  const handleLoadFen = (fen: string) => {
    navigate(`/analysis?fen=${encodeURIComponent(fen)}`);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Import Game</h1>
        <p className="text-sm text-textSecondary">
          Import completed games from Chess.com, Lichess, PGN files, or load a custom FEN.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'chesscom', label: 'Chess.com' },
            { id: 'lichess', label: 'Lichess' },
            { id: 'pgn', label: 'PGN File / Paste' },
            { id: 'fen', label: 'FEN Position' },
          ] as const
        ).map((tab) => (
          <Button
            key={tab.id}
            size="sm"
            variant={activeTab === tab.id ? 'primary' : 'secondary'}
            onClick={() => {
              setActiveTab(tab.id);
              setStatusMessage(null);
            }}
          >
            {tab.label}
          </Button>
        ))}
      </div>

      <Card>
        {activeTab === 'chesscom' && (
          <ChessComImportTab
            onSelectGame={handleSaveAndReview}
            onImportAll={handleSaveMany}
          />
        )}
        {activeTab === 'lichess' && (
          <LichessImportTab
            onSelectGame={handleSaveAndReview}
            onImportAll={handleSaveMany}
          />
        )}
        {activeTab === 'pgn' && <PgnImportTab onImportGames={handleSaveMany} />}
        {activeTab === 'fen' && <FenImportTab onLoadFen={handleLoadFen} />}
      </Card>

      {statusMessage && (
        <div className="flex items-center justify-between rounded-control border border-accentPrimary/30 bg-accentPrimary/10 px-4 py-2.5 text-sm text-accentPrimary">
          <span>{statusMessage}</span>
          <Button size="sm" variant="secondary" onClick={() => navigate('/library')}>
            Open Library
          </Button>
        </div>
      )}
    </div>
  );
}
