import { useState } from 'react';
import { STANDARD_START_FEN, isValidFen } from '@chesslens/chess-core';
import { Button } from '@/components/ui/Button';

interface FenImportTabProps {
  onLoadFen: (fen: string) => void;
}

export function FenImportTab({ onLoadFen }: FenImportTabProps) {
  const [fen, setFen] = useState(STANDARD_START_FEN);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidFen(fen.trim())) {
      setError('Invalid FEN string. Please verify piece placement, turn, and castling fields.');
      return;
    }
    setError(null);
    onLoadFen(fen.trim());
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor="fen-input" className="text-xs font-medium text-textSecondary">
          FEN String
        </label>
        <input
          id="fen-input"
          type="text"
          value={fen}
          onChange={(e) => setFen(e.target.value)}
          className="w-full rounded-control border border-borderSubtle bg-canvas px-3 py-2 font-mono text-xs text-textPrimary focus:border-accentPrimary focus:outline-none"
        />
      </div>

      {error && <p className="text-xs text-classification-blunder">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <Button type="submit">Open in Analysis Board</Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setFen(STANDARD_START_FEN);
            setError(null);
          }}
        >
          Reset to Starting Position
        </Button>
      </div>
    </form>
  );
}
