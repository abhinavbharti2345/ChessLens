import { useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { StoredGameRecord } from '@/database/db';
import { parsePgnTextToRecords } from '../services/pgnImportService';

interface PgnImportTabProps {
  onImportGames: (games: Array<Omit<StoredGameRecord, 'id'>>) => void;
}

export function PgnImportTab({ onImportGames }: PgnImportTabProps) {
  const [pgnText, setPgnText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const content = await file.text();
      setPgnText(content);
    } catch {
      setError('Could not read the selected PGN file.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const records = parsePgnTextToRecords(pgnText);
      onImportGames(records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid PGN input.');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-control border border-borderSubtle bg-elevated px-3 py-1.5 text-xs font-medium text-textPrimary hover:bg-slate-700">
          <Upload className="h-3.5 w-3.5" />
          <span>Upload .pgn file</span>
          <input type="file" accept=".pgn,text/plain" onChange={handleFile} className="hidden" />
        </label>
        <span className="text-xs text-textSecondary">Supports single or multi-game PGN (max 2 MB)</span>
      </div>

      <textarea
        rows={8}
        value={pgnText}
        onChange={(e) => setPgnText(e.target.value)}
        placeholder="Paste PGN text here (e.g. 1. e4 e5 2. Nf3 Nc6 ...)"
        className="w-full rounded-control border border-borderSubtle bg-canvas p-3 font-mono text-xs text-textPrimary placeholder:text-textSecondary focus:border-accentPrimary focus:outline-none"
      />

      {error && <p className="text-xs text-classification-blunder">{error}</p>}

      <Button type="submit" disabled={!pgnText.trim()}>
        Import &amp; Review PGN
      </Button>
    </form>
  );
}
