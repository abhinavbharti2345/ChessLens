import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bookmark, FileText, Search, Swords, Upload, X } from 'lucide-react';
import { ENGINE_PRESETS } from '@chesslens/shared-config';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { listAllAnalyses } from '@/database/analysisRepository';
import type { StoredGameRecord } from '@/database/db';
import { countGames, listGames, saveGame, saveGamesBulk } from '@/database/gameRepository';
import { countDuePuzzles } from '@/database/puzzleRepository';
import {
  fetchChessComArchives,
  fetchChessComMonthlyGames,
  fetchLichessGames,
  parsePgnTextToRecords,
} from '@/features/game-import';
import { useSavedUsernamesStore } from '@/stores/useSavedUsernamesStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { cn } from '@/utils/cn';

type SourceTab = 'chesscom' | 'lichess' | 'pgn';

const LAST_USER_STORAGE_KEY = 'chesslens_last_username';

const QUICK_PLAYERS = [
  { label: 'Magnus Carlsen', source: 'lichess' as const, username: 'DrNykterstein' },
  { label: 'GothamChess', source: 'chesscom' as const, username: 'GothamChess' },
  { label: 'Hikaru', source: 'chesscom' as const, username: 'Hikaru' },
] as const;

export function DashboardPage() {
  const { preset, depth } = useSettingsStore();
  const { savedUsernames, saveUsername, removeUsername, isSaved } = useSavedUsernamesStore();
  const [source, setSource] = useState<SourceTab>('chesscom');
  const [username, setUsername] = useState<string>(
    () => (typeof localStorage !== 'undefined' ? localStorage.getItem(LAST_USER_STORAGE_KEY) ?? '' : '')
  );
  const [pgnInput, setPgnInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetchedGames, setFetchedGames] = useState<Array<Omit<StoredGameRecord, 'id'>>>([]);

  const [gameCount, setGameCount] = useState(0);
  const [duePuzzles, setDuePuzzles] = useState(0);
  const [avgAccuracy, setAvgAccuracy] = useState<number | null>(null);
  const [recentGames, setRecentGames] = useState<StoredGameRecord[]>([]);
  const navigate = useNavigate();

  const crossOriginReady = typeof window !== 'undefined' ? window.crossOriginIsolated : false;

  useEffect(() => {
    const load = async () => {
      const [gCount, pCount, recent, analyses] = await Promise.all([
        countGames(),
        countDuePuzzles(),
        listGames(6),
        listAllAnalyses(),
      ]);
      setGameCount(gCount);
      setDuePuzzles(pCount);
      setRecentGames(recent);
      if (analyses.length > 0) {
        const total = analyses.reduce(
          (acc, a) => acc + (a.whiteAccuracy + a.blackAccuracy) / 2,
          0
        );
        setAvgAccuracy(Number((total / analyses.length).toFixed(1)));
      }
    };
    void load();
  }, []);

  const runFetch = async (targetSource: SourceTab, targetUser: string) => {
    setError(null);
    setFetchedGames([]);

    if (targetSource === 'pgn') {
      try {
        const records = parsePgnTextToRecords(pgnInput);
        const ids = await saveGamesBulk(records);
        if (ids[0] !== undefined) {
          navigate(`/review/${ids[0]}`);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Invalid PGN input.');
      }
      return;
    }

    const cleanUser = targetUser.trim();
    if (!cleanUser) {
      setError('Please enter a username.');
      return;
    }

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LAST_USER_STORAGE_KEY, cleanUser);
    }

    setLoading(true);
    try {
      if (targetSource === 'chesscom') {
        const archives = await fetchChessComArchives(cleanUser);
        if (archives.length === 0) {
          setError('No public Chess.com archives found for this user.');
          return;
        }
        const latest = archives[archives.length - 1]!;
        const games = await fetchChessComMonthlyGames(latest, cleanUser);
        setFetchedGames(games.slice(0, 20));
        if (games.length === 0) setError('No completed games found in the latest month.');
      } else {
        const games = await fetchLichessGames(cleanUser, 20);
        setFetchedGames(games);
        if (games.length === 0) setError('No public Lichess games found for this user.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch games.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runFetch(source, username);
  };

  const handleReviewFetched = async (game: Omit<StoredGameRecord, 'id'>) => {
    const id = await saveGame(game);
    navigate(`/review/${id}`);
  };

  const handlePgnFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPgnInput(await file.text());
  };

  return (
    <div className="mx-auto max-w-[1120px] space-y-7 py-3">
      {/* Subtle Top Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight text-white">ChessLens Dashboard</h1>
        <div className="flex items-center gap-2">
          <Badge className="font-mono text-xs px-3 py-1">
            {ENGINE_PRESETS[preset === 'custom' ? 'standard' : preset].label} (d={depth})
          </Badge>
          <Badge className="text-xs px-3 py-1">
            {crossOriginReady ? 'WASM Multi-Thread' : 'WASM Single-Thread'}
          </Badge>
        </div>
      </div>

      {/* Hero Game Review Launcher Card */}
      <div className="relative mx-auto mt-4 rounded-xl border border-[#eab308]/80 bg-[#121212] px-6 pb-7 pt-9 shadow-2xl sm:px-10">
        {/* Floating Top Pill */}
        <div className="absolute -top-4 left-1/2 -translate-x-1/2 rounded-md bg-[#f5c242] px-5 py-1.5 text-sm font-bold text-[#0a0a0a] shadow">
          Game Review
        </div>

        {/* 3 Source Selector Tiles */}
        <div className="grid grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => {
              setSource('chesscom');
              setError(null);
            }}
            className={cn(
              'flex flex-col items-center justify-center gap-2.5 rounded-lg border bg-[#0c0c0c] py-5 transition-all',
              source === 'chesscom'
                ? 'border-[#eab308] shadow-[0_3px_0_0_#eab308]'
                : 'border-borderSubtle hover:border-[#404040]'
            )}
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-md bg-[#1f1f1f] text-2xl text-[#81b64c]">
              ♟
            </span>
            <span className="text-sm font-semibold text-white">Chess.com</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSource('lichess');
              setError(null);
            }}
            className={cn(
              'flex flex-col items-center justify-center gap-2.5 rounded-lg border bg-[#181818] py-5 transition-all',
              source === 'lichess'
                ? 'border-[#eab308] bg-[#0c0c0c] shadow-[0_3px_0_0_#eab308]'
                : 'border-borderSubtle hover:border-[#404040]'
            )}
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-md bg-white text-2xl text-[#0a0a0a]">
              ♞
            </span>
            <span className="text-sm font-semibold text-white">Lichess.org</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSource('pgn');
              setError(null);
            }}
            className={cn(
              'flex flex-col items-center justify-center gap-2.5 rounded-lg border bg-[#181818] py-5 transition-all',
              source === 'pgn'
                ? 'border-[#eab308] bg-[#0c0c0c] shadow-[0_3px_0_0_#eab308]'
                : 'border-borderSubtle hover:border-[#404040]'
            )}
          >
            <span className="inline-flex h-11 w-11 items-center justify-center rounded-md bg-[#1f1f1f] text-[#f5c242]">
              <FileText className="h-6 w-6" />
            </span>
            <span className="text-sm font-semibold text-white">PGN</span>
          </button>
        </div>

        {/* Input Form */}
        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {source !== 'pgn' ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <label htmlFor="dash-username" className="font-medium text-textSecondary">
                  {source === 'chesscom' ? 'Chess.com username' : 'Lichess.org username'}
                </label>
                <div className="flex items-center gap-2">
                  {username.trim() && (
                    <button
                      type="button"
                      onClick={() =>
                        isSaved(source, username)
                          ? removeUsername(source, username)
                          : saveUsername(source, username)
                      }
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                        isSaved(source, username)
                          ? 'border-[#eab308]/60 bg-[#eab308]/15 text-[#eab308]'
                          : 'border-borderSubtle bg-[#1f1f1f] text-textSecondary hover:text-white'
                      )}
                    >
                      <Bookmark
                        className={cn(
                          'h-3 w-3',
                          isSaved(source, username) && 'fill-current'
                        )}
                      />
                      <span>{isSaved(source, username) ? 'Saved' : 'Save'}</span>
                    </button>
                  )}
                  {username && (
                    <button
                      type="button"
                      onClick={() => setUsername('')}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#1f1f1f] px-3 py-1 text-xs text-textSecondary hover:text-white"
                    >
                      <span>Clear</span>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <input
                id="dash-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={
                  source === 'chesscom'
                    ? 'Enter Chess.com username (e.g. zer1x_04)'
                    : 'Enter Lichess username (e.g. DrNykterstein)'
                }
                className="w-full rounded-lg border border-borderSubtle bg-[#0a0a0a] px-4 py-3.5 text-base text-white placeholder:text-[#666666] focus:border-[#eab308] focus:outline-none"
              />
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-textSecondary">Paste PGN or upload file</span>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#1f1f1f] px-3.5 py-1 text-xs text-white hover:bg-[#2a2a2a]">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload .pgn</span>
                  <input type="file" accept=".pgn,text/plain" onChange={handlePgnFile} className="hidden" />
                </label>
              </div>
              <textarea
                rows={4}
                value={pgnInput}
                onChange={(e) => setPgnInput(e.target.value)}
                placeholder="1. e4 e5 2. Nf3 Nc6 ..."
                className="w-full rounded-lg border border-borderSubtle bg-[#0a0a0a] p-3.5 font-mono text-sm text-white placeholder:text-[#666666] focus:border-[#eab308] focus:outline-none"
              />
            </div>
          )}

          {error && <p className="text-sm text-classification-blunder">{error}</p>}

          <button
            type="submit"
            disabled={loading || (source === 'pgn' ? !pgnInput.trim() : !username.trim())}
            className="flex w-full items-center justify-center gap-2.5 rounded-lg bg-[#f5c242] py-3.5 text-base font-bold text-[#0a0a0a] shadow-[0_4px_0_0_#c9971c] transition-all hover:bg-[#ffd059] active:translate-y-0.5 disabled:opacity-50"
          >
            <Search className="h-5 w-5" />
            <span>{loading ? 'Fetching Games...' : 'Review Games'}</span>
          </button>
        </form>

        {/* Saved Usernames */}
        {savedUsernames.length > 0 && (
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <span className="text-xs font-medium text-textSecondary">Saved:</span>
            {savedUsernames.map((item) => (
              <div
                key={`${item.platform}-${item.username}`}
                className="inline-flex items-center overflow-hidden rounded-full border border-[#eab308]/40 bg-[#1a1a1a]"
              >
                <button
                  type="button"
                  onClick={() => {
                    setSource(item.platform);
                    setUsername(item.username);
                    void runFetch(item.platform, item.username);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#222222]"
                >
                  <span className="text-[10px] uppercase text-[#eab308]">
                    {item.platform === 'chesscom' ? 'CC' : 'LI'}
                  </span>
                  <span>{item.username}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${item.username}`}
                  onClick={() => removeUsername(item.platform, item.username)}
                  className="px-2 py-1.5 text-textSecondary hover:bg-[#2a2a2a] hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Quick Example Player Chips */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {QUICK_PLAYERS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setSource(p.source);
                setUsername(p.username);
                void runFetch(p.source, p.username);
              }}
              className="inline-flex items-center gap-2 rounded-full border border-borderSubtle bg-[#1a1a1a] px-4 py-2 text-sm font-medium text-textPrimary hover:border-[#eab308]/60 hover:bg-[#222222]"
            >
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#2a2a2a] text-xs font-bold">
                {p.label.slice(0, 1)}
              </span>
              <span>{p.label}</span>
            </button>
          ))}
        </div>

        {/* Inline Fetched Games Results */}
        {fetchedGames.length > 0 && (
          <div className="mt-6 space-y-2.5 border-t border-borderSubtle pt-5">
            <div className="text-sm font-semibold text-textSecondary">
              Select a game to review ({fetchedGames.length} found)
            </div>
            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {fetchedGames.map((g, idx) => (
                <div
                  key={g.externalId ?? idx}
                  className="flex items-center justify-between gap-3 rounded-control border border-borderSubtle bg-[#0a0a0a] px-4 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-white">
                      {g.whiteName} {g.whiteElo ? `(${g.whiteElo})` : ''} vs {g.blackName}{' '}
                      {g.blackElo ? `(${g.blackElo})` : ''}
                    </div>
                    <div className="text-xs text-textSecondary">
                      {g.result} {g.tags.length > 0 ? `• ${g.tags.join(', ')}` : ''}
                    </div>
                  </div>
                  <Button size="sm" onClick={() => void handleReviewFetched(g)}>
                    Review
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Compact Local Summary & Recent Games Below */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="flex items-center justify-between p-5">
          <div>
            <div className="text-sm text-textSecondary">Local Library</div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums">{gameCount} Games</div>
          </div>
          <Link to="/library">
            <Button size="md" variant="secondary">
              Open
            </Button>
          </Link>
        </Card>

        <Card className="flex items-center justify-between p-5">
          <div>
            <div className="text-sm text-textSecondary">Avg. Accuracy</div>
            <div className="mt-1 font-mono text-2xl font-bold text-accentSecondary tabular-nums">
              {avgAccuracy !== null ? `${avgAccuracy}%` : '—'}
            </div>
          </div>
          <Link to="/analysis">
            <Button size="md" variant="secondary">
              Analysis
            </Button>
          </Link>
        </Card>

        <Card className="flex items-center justify-between p-5">
          <div>
            <div className="text-sm text-textSecondary">Mistake Trainer</div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
              {duePuzzles} Due
            </div>
          </div>
          <Link to="/trainer">
            <Button size="md" variant="secondary">
              <Swords className="h-4 w-4" />
              <span>Practice</span>
            </Button>
          </Link>
        </Card>
      </div>

      {recentGames.length > 0 && (
        <Card className="space-y-3 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Recent Games</h2>
            <Link to="/library" className="text-sm text-accentPrimary hover:underline">
              View all
            </Link>
          </div>
          <div className="grid gap-2.5 md:grid-cols-2">
            {recentGames.map((g) => (
              <div
                key={g.id}
                className="flex items-center justify-between gap-3 rounded-control border border-borderSubtle bg-[#0e0e0e] px-4 py-2.5 text-sm"
              >
                <div className="truncate font-medium">
                  {g.whiteName} vs {g.blackName}{' '}
                  <span className="font-mono text-textSecondary">({g.result})</span>
                </div>
                <Button size="sm" variant="secondary" onClick={() => navigate(`/review/${g.id}`)}>
                  Review
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
