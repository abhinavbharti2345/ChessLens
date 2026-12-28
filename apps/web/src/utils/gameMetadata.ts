import { parsePgnGame } from '@chesslens/chess-core';
import type { GameResult, Side } from '@chesslens/shared-types';

export type TimeControlCategory = 'bullet' | 'blitz' | 'rapid' | 'daily' | 'bot' | 'unknown';

export interface ParsedTimeControl {
  label: string;
  category: TimeControlCategory;
}

export function parseTimeControlDisplay(pgn: string, tags: string[] = []): ParsedTimeControl {
  const match = pgn.match(/\[TimeControl\s+"([^"]+)"\]/i);
  const raw = match?.[1]?.trim();

  if (raw && raw !== '-' && raw !== '?') {
    if (raw.includes('/')) {
      return { label: 'Daily', category: 'daily' };
    }
    const [baseStr, incStr] = raw.split('+');
    const baseSec = Number(baseStr);
    const incSec = incStr !== undefined ? Number(incStr) : 0;
    if (Number.isFinite(baseSec) && baseSec > 0) {
      const mins = Math.round(baseSec / 60);
      const label =
        baseSec < 60
          ? `${baseSec}s${incSec ? ` + ${incSec}` : ''}`
          : incSec > 0
            ? `${mins} + ${incSec}`
            : `${mins} min`;
      const estTotalSec = baseSec + incSec * 40;
      const category: TimeControlCategory =
        estTotalSec < 180 ? 'bullet' : estTotalSec < 600 ? 'blitz' : 'rapid';
      return { label, category };
    }
  }

  const lowerTags = tags.map((t) => t.toLowerCase());
  if (lowerTags.includes('bot')) return { label: 'Bot', category: 'bot' };
  if (lowerTags.includes('bullet')) return { label: 'Bullet', category: 'bullet' };
  if (lowerTags.includes('blitz')) return { label: 'Blitz', category: 'blitz' };
  if (lowerTags.includes('rapid')) return { label: 'Rapid', category: 'rapid' };
  if (lowerTags.includes('daily') || lowerTags.includes('correspondence')) {
    return { label: 'Daily', category: 'daily' };
  }
  return { label: '—', category: 'unknown' };
}

export function countMovesFromPgn(pgn: string): number {
  const parsed = parsePgnGame(pgn);
  return Math.ceil(parsed.moves.length / 2);
}

export function formatGameDate(playedAt: number): string {
  if (!Number.isFinite(playedAt) || playedAt <= 0) return '—';
  return new Date(playedAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function getUserOutcome(
  result: GameResult,
  userSide?: Side
): 'win' | 'loss' | 'draw' | null {
  if (result === '1/2-1/2') return 'draw';
  if (!userSide || result === '*') return null;
  if (result === '1-0') return userSide === 'w' ? 'win' : 'loss';
  if (result === '0-1') return userSide === 'b' ? 'win' : 'loss';
  return null;
}

export function getStackedResultParts(result: GameResult): { top: string; bottom: string } {
  if (result === '1-0') return { top: '1', bottom: '0' };
  if (result === '0-1') return { top: '0', bottom: '1' };
  if (result === '1/2-1/2') return { top: '½', bottom: '½' };
  return { top: '*', bottom: '*' };
}
