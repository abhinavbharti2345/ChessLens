import { parsePgnGame } from '@chesslens/chess-core';
import type { StoredGameRecord } from '@/database/db';

interface LichessNdjsonGame {
  id: string;
  rated?: boolean;
  speed?: string;
  createdAt?: number;
  winner?: 'white' | 'black';
  status?: string;
  pgn?: string;
  opening?: { eco?: string; name?: string };
  players?: {
    white?: { user?: { name?: string }; rating?: number };
    black?: { user?: { name?: string }; rating?: number };
  };
}

let lichessCooldownUntil = 0;

export async function fetchLichessGames(
  username: string,
  max = 25,
  signal?: AbortSignal
): Promise<Array<Omit<StoredGameRecord, 'id'>>> {
  if (Date.now() < lichessCooldownUntil) {
    const waitSec = Math.ceil((lichessCooldownUntil - Date.now()) / 1000);
    throw new Error(`Lichess rate limit cooldown active. Retry in ${waitSec}s.`);
  }

  const clean = encodeURIComponent(username.trim());
  const url = `https://lichess.org/api/games/user/${clean}?max=${max}&pgnInJson=true&evals=false&opening=true`;
  const res = await fetch(url, {
    headers: { Accept: 'application/x-ndjson' },
    signal,
  });

  if (res.status === 404) {
    throw new Error(`Lichess user "${username}" was not found.`);
  }
  if (res.status === 429) {
    lichessCooldownUntil = Date.now() + 60_000;
    throw new Error('Lichess rate limit reached (HTTP 429). Waiting 60 seconds before retry.');
  }
  if (!res.ok) {
    throw new Error(`Lichess API error (HTTP ${res.status}).`);
  }

  const text = await res.text();
  const lines = text.split('\n').filter((l) => l.trim().length > 0);
  const targetUser = username.trim().toLowerCase();
  const now = Date.now();
  const records: Array<Omit<StoredGameRecord, 'id'>> = [];

  for (const line of lines) {
    try {
      const g = JSON.parse(line) as LichessNdjsonGame;
      if (!g.pgn) continue;
      const parsed = parsePgnGame(g.pgn);
      const whiteName = g.players?.white?.user?.name ?? parsed.whiteName;
      const blackName = g.players?.black?.user?.name ?? parsed.blackName;
      const userSide =
        whiteName.toLowerCase() === targetUser
          ? 'w'
          : blackName.toLowerCase() === targetUser
            ? 'b'
            : undefined;

      const result: StoredGameRecord['result'] =
        g.winner === 'white'
          ? '1-0'
          : g.winner === 'black'
            ? '0-1'
            : g.status === 'draw' || g.status === 'stalemate'
              ? '1/2-1/2'
              : parsed.result;

      records.push({
        source: 'lichess',
        externalId: `lichess:${g.id}`,
        pgn: g.pgn,
        initialFen: parsed.initialFen,
        whiteName,
        blackName,
        whiteElo: g.players?.white?.rating ?? parsed.whiteElo,
        blackElo: g.players?.black?.rating ?? parsed.blackElo,
        result,
        playedAt: g.createdAt ?? now,
        importedAt: now,
        eco: g.opening?.eco ?? parsed.eco,
        openingName: g.opening?.name,
        userSide,
        tags: g.speed ? [g.speed] : [],
      });
    } catch {
      // Skip malformed line
    }
  }

  return records;
}
