import { normalizeFen, uciListToSan } from '@chesslens/chess-core';
import type { EngineAnalysisOptions, IEngineAdapter } from '@chesslens/engine-core';
import { summarizeSearchStability } from '@chesslens/engine-core';
import type { EvalResult, PrincipalVariation } from '@chesslens/shared-types';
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
    // A stalled review SSE connection may never send its result or close.
    const timeout = this.lease && 'slot' in this.lease
      ? setTimeout(() => controller.abort(new Error('Native Stockfish review timed out waiting for a result.')), 300_000)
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
          const start = JSON.parse(data) as NativeSearchStart;
          const cfg = start.config;
          if (bot && (cfg.threads !== 1 || cfg.hash_mb !== 32 || cfg.multipv !== options.multipv ||
              cfg.skill_level !== options.skillLevel || cfg.limit_strength !== options.limitStrength ||
              cfg.uci_elo !== (options.uciElo ?? null))) {
            throw new Error('Native bot options differ from the requested settings.');
          }
          this.onSearchStart?.(start);
          return;
        }
        const payload = JSON.parse(data) as NativeEvent;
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
        if (done) break;
      }
      if (!result) throw new Error('Native Stockfish stream ended without a result.');
      const final = result as NativeEvent;
      const lines = convert(final.lines);
      if (bot && !final.bestMoveUci) throw new Error('Native bot returned no bestmove.');
      const bestMoveUci = final.bestMoveUci ?? lines[0]?.pvUci[0] ?? '';
      if (final.fen !== fen) throw new Error('Native Stockfish returned a different position.');
      return {
        fen,
        normalizedFen: normalizeFen(fen),
        depth: final.depth ?? options.depth,
        lines,
        bestMoveUci,
        bestMoveSan: bestMoveUci ? uciListToSan(fen, [bestMoveUci])[0] ?? bestMoveUci : '',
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
