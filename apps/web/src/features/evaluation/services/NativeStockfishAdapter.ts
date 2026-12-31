import { Chess } from 'chess.js';
import { normalizeFen, uciListToSan } from '@chesslens/chess-core';
import type { EngineAnalysisOptions, IEngineAdapter } from '@chesslens/engine-core';
import { summarizeSearchStability } from '@chesslens/engine-core';
import type { EvalResult, PrincipalVariation, Side } from '@chesslens/shared-types';
import { APP_ENV } from '@/config/env';

type NativeLine = Omit<PrincipalVariation, 'pvSan'> & {
  pvUci: string[];
  wdl?: { win: number; draw: number; loss: number };
};
type NativeEvent = {
  lines?: NativeLine[]; fen?: string; depth?: number; bestMoveUci?: string; message?: string;
  pv1History?: Array<{ bestMove: string; cpEquiv: number }>;
};
type NativeAnalysisOptions = EngineAnalysisOptions & { nodes?: number };
export interface NativeSearchStart {
  pid: number;
  init_ms?: number;
  config: { threads: number; hash_mb: number; multipv: number; skill_level?: number;
    limit_strength?: boolean; uci_elo?: number | null };
}

/** Browser adapter for the localhost FastAPI persistent UCI service. */
export class NativeStockfishAdapter implements IEngineAdapter {
  readonly variant = 'native' as const;
  private activeController: AbortController | null = null;
  private initialized = false;

  constructor(
    private readonly onSearchStart?: (start: NativeSearchStart) => void,
    private readonly lease?: { id: string; slot: number } | { id: string; bot: true },
  ) {}

  async init(signal?: AbortSignal): Promise<void> {
    if (this.lease) {
      this.initialized = true;
    } else {
      await this.probe(signal);
    }
  }

  async probe(signal?: AbortSignal) {
    if (!APP_ENV.enableNativeEngine) throw new Error('Native Stockfish is disabled.');
    const timeout = AbortSignal.timeout(12_000);
    const response = await fetch(`${APP_ENV.apiBaseUrl}/engine/status`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) throw new Error('ChessLens API is unavailable.');
    const health = (await response.json()) as {
      available?: boolean;
      reused?: boolean;
      version?: string;
      networks?: Record<string, string>;
    };
    if (!health.available) throw new Error('Native Stockfish is not configured.');
    this.initialized = true;
    return health;
  }

  async analyzePosition(
    fen: string,
    options: NativeAnalysisOptions,
    onProgress?: (partial: PrincipalVariation[]) => void,
    signal?: AbortSignal,
  ): Promise<EvalResult> {
    this.stop();
    const controller = new AbortController();
    this.activeController = controller;
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    // A stalled review or live-analysis SSE connection may never send its result or close.
    const timeout = !(this.lease && 'bot' in this.lease)
      ? setTimeout(() => controller.abort(new Error('Native Stockfish timed out waiting for a result.')), 300_000)
      : undefined;
    try {
      controller.signal.throwIfAborted();
      if (!this.initialized) await this.init(controller.signal);
      const bot = this.lease && 'bot' in this.lease;
      const route = !this.lease ? 'stream' : 'bot' in this.lease
        ? `bot/${this.lease.id}/search` : `review/${this.lease.id}/${this.lease.slot}`;
      const response = await fetch(`${APP_ENV.apiBaseUrl}/engine/${route}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          fen,
          depth: options.depth,
          multipv: options.multipv,
          threads: options.threads ?? 1,
          hash_mb: options.hashMb ?? 64,
          movetime_ms: options.movetimeMs,
          nodes: options.nodes,
          initial_fen: options.history?.initialFen,
          moves: options.history?.moves,
          ...(bot && { skill_level: options.skillLevel, limit_strength: options.limitStrength,
            uci_elo: options.uciElo }),
        }),
      });
      if (!response.ok || !response.body) {
        const detail = await response.text();
        throw new Error(detail || `Native Stockfish request failed (${response.status}).`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let result: NativeEvent | null = null;
      const convert = (lines: NativeLine[] = []): PrincipalVariation[] => lines.map((line) => ({
        ...line,
        pvSan: uciListToSan(fen, line.pvUci.slice(0, 8)),
      }));
      const consume = (frame: string) => {
        const event = frame.match(/^event:\s*(\w+)/m)?.[1];
        const data = frame.match(/^data:\s*(.+)$/m)?.[1];
        if (!event || !data) return;
        controller.signal.throwIfAborted();
        if (event === 'search') {
          let start: NativeSearchStart;
          try {
            start = JSON.parse(data) as NativeSearchStart;
          } catch {
            throw new Error('Native Stockfish returned a malformed search header.');
          }
          const cfg = start.config;
          if (bot && (cfg.threads !== 1 || cfg.hash_mb !== 32 || cfg.multipv !== options.multipv ||
              cfg.skill_level !== options.skillLevel || cfg.limit_strength !== options.limitStrength ||
              cfg.uci_elo !== (options.uciElo ?? null))) {
            throw new Error('Native bot options differ from the requested settings.');
          }
          this.onSearchStart?.(start);
          return;
        }
        let payload: NativeEvent;
        try {
          payload = JSON.parse(data) as NativeEvent;
        } catch {
          throw new Error('Native Stockfish returned a malformed event payload.');
        }
        if (event === 'progress') onProgress?.(convert(payload.lines));
        if (event === 'error') throw new Error(payload.message ?? 'Native Stockfish failed.');
        if (event === 'result') result = payload;
      };
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? '';
        for (const frame of frames) consume(frame);
        if (done) {
          if (buffer.trim()) consume(buffer);
          break;
        }
      }
      if (!result) throw new Error('Native Stockfish stream ended without a result.');
      const final = result as NativeEvent;
      if (final.fen !== fen) throw new Error('Native Stockfish returned a different position.');
      const rawBest = final.bestMoveUci;
      const isNoMove = !rawBest || rawBest === '(none)' || rawBest === '0000';
      const lines = convert(final.lines);
      if (isNoMove) {
        if (bot) throw new Error('Native bot returned no bestmove.');
        let chess: Chess;
        try {
          chess = new Chess(fen);
        } catch {
          throw new Error('Cannot verify the native Stockfish terminal result for an invalid position.');
        }
        const mate = chess.isCheckmate();
        if (!mate && !chess.isStalemate()) {
          throw new Error('Native Stockfish returned no move for a position with legal moves.');
        }
        const sideToMove: Side = fen.split(' ')[1] === 'b' ? 'b' : 'w';
        return {
          fen,
          normalizedFen: normalizeFen(fen),
          depth: 0,
          lines: [{
            multipv: 1,
            depth: 0,
            score: mate
              ? { type: 'mate', value: sideToMove === 'w' ? -1 : 1, isCheckmate: true }
              : { type: 'cp', value: 0 },
            pvUci: [], pvSan: [], nodes: 0, nps: 0,
          }],
          bestMoveUci: '',
          bestMoveSan: '',
          timestamp: Date.now(),
          source: 'native',
        };
      }
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(rawBest)) {
        throw new Error('Native Stockfish returned a malformed bestmove.');
      }
      const bestMoveSan = uciListToSan(fen, [rawBest])[0];
      if (!bestMoveSan) {
        throw new Error('Native Stockfish returned an illegal bestmove for this position.');
      }
      if (lines.length === 0) {
        throw new Error('Native Stockfish returned no evaluation line for bestmove.');
      }
      return {
        fen,
        normalizedFen: normalizeFen(fen),
        depth: lines[0]!.depth,
        lines,
        bestMoveUci: rawBest,
        bestMoveSan,
        timestamp: Date.now(),
        source: 'native',
        stability: final.pv1History ? summarizeSearchStability(final.pv1History) : undefined,
      };
    } finally {
      clearTimeout(timeout);
      controller.abort();
      signal?.removeEventListener('abort', abort);
      if (this.activeController === controller) this.activeController = null;
    }
  }

  stop(): void {
    this.activeController?.abort();
    this.activeController = null;
  }

  dispose(): void {
    this.stop();
    this.initialized = false;
  }
}
