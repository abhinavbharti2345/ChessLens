import { parsePgnGame } from '@chesslens/chess-core';
import type { StoredGameRecord } from '@/database/db';

interface ChessComArchiveResponse {
  archives: string[];
}

interface ChessComGame {
  url: string;
  pgn?: string;
  time_control?: string;
  end_time?: number;
  time_class?: string;
  white?: { username?: string; rating?: number; result?: string };
  black?: { username?: string; rating?: number; result?: string };
}

interface ChessComMonthlyResponse {
  games: ChessComGame[];
}

function mapChessComResult(g: ChessComGame): StoredGameRecord['result'] {
  if (g.white?.result === 'win') return '1-0';
  if (g.black?.result === 'win') return '0-1';
  if (
    g.white?.result === 'agreed' ||
    g.white?.result === 'stalemate' ||
    g.white?.result === 'repetition' ||
    g.white?.result === 'insufficient' ||
    g.white?.result === '50move'
  ) {
    return '1/2-1/2';
  }
  return '*';
}

export async function fetchChessComArchives(
  username: string,
  signal?: AbortSignal
): Promise<string[]> {
  const clean = encodeURIComponent(username.trim().toLowerCase());
  const res = await fetch(`https://api.chess.com/pub/player/${clean}/games/archives`, { signal });
  if (res.status === 404) {
    throw new Error(`Chess.com user "${username}" was not found.`);
  }
  if (res.status === 429) {
    throw new Error('Chess.com rate limit reached. Please wait a moment and try again.');
  }
  if (!res.ok) {
    throw new Error(`Chess.com API error (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as ChessComArchiveResponse;
  return data.archives ?? [];
}

export async function fetchChessComMonthlyGames(
  archiveUrl: string,
  username: string,
  signal?: AbortSignal
): Promise<Array<Omit<StoredGameRecord, 'id'>>> {
  const res = await fetch(archiveUrl, { signal });
  if (res.status === 429) {
    throw new Error('Chess.com rate limit reached. Please wait a moment and try again.');
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch archive (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as ChessComMonthlyResponse;
  const targetUser = username.trim().toLowerCase();
  const now = Date.now();
  const records: Array<Omit<StoredGameRecord, 'id'>> = [];

  for (const g of data.games ?? []) {
    if (!g.pgn) continue;
    try {
      const parsed = parsePgnGame(g.pgn);
      const whiteName = g.white?.username ?? parsed.whiteName;
      const blackName = g.black?.username ?? parsed.blackName;
      const userSide =
        whiteName.toLowerCase() === targetUser
          ? 'w'
          : blackName.toLowerCase() === targetUser
            ? 'b'
            : undefined;

      records.push({
        source: 'chesscom',
        externalId: g.url,
        pgn: g.pgn,
        initialFen: parsed.initialFen,
        whiteName,
        blackName,
        whiteElo: g.white?.rating ?? parsed.whiteElo,
        blackElo: g.black?.rating ?? parsed.blackElo,
        result: mapChessComResult(g),
        playedAt: g.end_time ? g.end_time * 1000 : now,
        importedAt: now,
        eco: parsed.eco,
        userSide,
        tags: g.time_class ? [g.time_class] : [],
      });
    } catch {
      // Skip malformed individual PGNs without aborting the archive
    }
  }

  return records.reverse();
}
