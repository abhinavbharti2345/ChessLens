import { Chess } from 'chess.js';
import { normalizeFen, uciListToSan } from '@chesslens/chess-core';
import {
  buildGoCommand,
  buildPositionFenCommand,
  buildSetOptionCommand,
  parseBestMoveLine,
  parseUciInfoLine,
  type EngineAnalysisOptions,
  type IEngineAdapter,
} from '@chesslens/engine-core';
import type { EngineVariant, EvalResult, PrincipalVariation, Side } from '@chesslens/shared-types';

const WORKER_PATHS: Record<EngineVariant, Record<'wasm-mt' | 'wasm-st', string>> = {
  lite: {
    'wasm-mt': '/engines/stockfish-19-lite.js',
    'wasm-st': '/engines/stockfish-19-lite-single.js',
  },
  full: {
    'wasm-mt': '/engines/stockfish-19.js',
    'wasm-st': '/engines/stockfish-19-single.js',
  },
};

export class StockfishWasmAdapter implements IEngineAdapter {
  private worker: Worker | null = null;
  private isInitialized = false;
  private activeAbort: (() => void) | null = null;
  private appliedOptions: {
    threads?: number;
    hashMb?: number;
    limitStrength: boolean;
    uciElo?: number;
    skillLevel: number;
    multipv?: number;
  } | null = null;

  constructor(
    public readonly variant: 'wasm-mt' | 'wasm-st',
    public readonly engineVariant: EngineVariant = 'lite'
  ) {}

  async newGame(): Promise<void> {
    if (!this.worker || !this.isInitialized) {
      await this.init();
    }
    const worker = this.worker!;
    await new Promise<void>((resolve) => {
      const onReady = (ev: MessageEvent<string>) => {
        const line = typeof ev.data === 'string' ? ev.data : String(ev.data);
        if (line === 'readyok') {
          worker.removeEventListener('message', onReady);
          resolve();
        }
      };
      worker.addEventListener('message', onReady);
      worker.postMessage('ucinewgame');
      worker.postMessage('isready');
    });
  }

  async init(): Promise<void> {
    if (this.isInitialized && this.worker) return;

    const scriptUrl = WORKER_PATHS[this.engineVariant][this.variant];
    this.worker = new Worker(scriptUrl);

    await new Promise<void>((resolve, reject) => {
      if (!this.worker) {
        reject(new Error('Worker failed to instantiate'));
        return;
      }

      const timeout = window.setTimeout(() => {
        reject(new Error('Stockfish WASM initialization timed out'));
      }, 30_000);

      const onMessage = (ev: MessageEvent<string>) => {
        const line = typeof ev.data === 'string' ? ev.data : String(ev.data);
        if (line === 'uciok') {
          this.worker?.postMessage('isready');
        } else if (line === 'readyok') {
          window.clearTimeout(timeout);
          this.worker?.removeEventListener('message', onMessage);
          this.isInitialized = true;
          resolve();
        }
      };

      const onError = (err: ErrorEvent) => {
        window.clearTimeout(timeout);
        this.worker?.removeEventListener('message', onMessage);
        reject(new Error(err.message || 'Stockfish Worker error'));
      };

      this.worker.addEventListener('message', onMessage);
      this.worker.addEventListener('error', onError, { once: true });
      this.worker.postMessage('uci');
    });
  }

  async analyzePosition(
    fen: string,
    options: EngineAnalysisOptions,
    onProgress?: (partial: PrincipalVariation[]) => void,
    signal?: AbortSignal
  ): Promise<EvalResult> {
    if (!this.worker || !this.isInitialized) {
      await this.init();
    }
    const worker = this.worker!;

    // Cancel any previous in-flight search
    this.stop();

    const sideToMove: Side = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    const pvMap = new Map<number, PrincipalVariation>();
    const pv1History: Array<{ depth: number; bestMove: string; cpEquiv: number }> = [];
    let lastEmit = 0;

    return new Promise<EvalResult>((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        worker.removeEventListener('message', onMessage);
        signal?.removeEventListener('abort', onAbort);
        this.activeAbort = null;
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        worker.postMessage('stop');
        cleanup();
        reject(new DOMException('Analysis aborted', 'AbortError'));
      };

      this.activeAbort = onAbort;

      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });

      const buildSortedLines = (): PrincipalVariation[] =>
        Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);

      const onMessage = (ev: MessageEvent<string>) => {
        if (settled) return;
        const line = typeof ev.data === 'string' ? ev.data : String(ev.data);

        if (line.startsWith('info ')) {
          const parsed = parseUciInfoLine(line, sideToMove);
          if (parsed && parsed.score && parsed.pvUci && parsed.pvUci.length > 0) {
            const multipv = parsed.multipv ?? 1;
            const pvUci = parsed.pvUci;
            pvMap.set(multipv, {
              multipv,
              depth: parsed.depth ?? 0,
              score: parsed.score,
              pvUci,
              pvSan: uciListToSan(fen, pvUci.slice(0, 8)),
              nodes: parsed.nodes ?? 0,
              nps: parsed.nps ?? 0,
            });

            if (multipv === 1 && (parsed.depth ?? 0) >= 6 && pvUci[0]) {
              const cpEquiv =
                parsed.score.type === 'cp'
                  ? Math.max(-1500, Math.min(1500, parsed.score.value))
                  : parsed.score.value > 0
                    ? 1500
                    : -1500;
              pv1History.push({
                depth: parsed.depth ?? 0,
                bestMove: pvUci[0],
                cpEquiv,
              });
            }

            const now = performance.now();
            if (onProgress && now - lastEmit >= 100) {
              lastEmit = now;
              onProgress(buildSortedLines());
            }
          }
          return;
        }

        if (line.startsWith('bestmove ')) {
          const parsedBest = parseBestMoveLine(line);
          settled = true;
          cleanup();
          const lines = buildSortedLines();
          if (parsedBest) {
            const bestMoveSan =
              lines[0]?.pvSan[0] ?? uciListToSan(fen, [parsedBest])[0] ?? parsedBest;

            const recent = pv1History.slice(-4);
            let bestMoveChanges = 0;
            let maxScoreDriftCp = 0;
            for (let i = 1; i < recent.length; i++) {
              if (recent[i]!.bestMove !== recent[i - 1]!.bestMove) {
                bestMoveChanges += 1;
              }
              maxScoreDriftCp = Math.max(
                maxScoreDriftCp,
                Math.abs(recent[i]!.cpEquiv - recent[i - 1]!.cpEquiv)
              );
            }

            resolve({
              fen,
              normalizedFen: normalizeFen(fen),
              depth: lines[0]?.depth ?? options.depth,
              lines,
              bestMoveUci: parsedBest,
              bestMoveSan,
              timestamp: Date.now(),
              source: this.variant,
              stability: {
                bestMoveChanges,
                maxScoreDriftCp,
                unstable:
                  maxScoreDriftCp >= 65 || (bestMoveChanges >= 2 && maxScoreDriftCp >= 35),
              },
            });
          } else {
            // Terminal checkmate or stalemate emits `bestmove (none)` with no PV
            let terminalScore: PrincipalVariation['score'] = { type: 'cp', value: 0 };
            try {
              const chess = new Chess(fen);
              if (chess.isCheckmate()) {
                terminalScore = {
                  type: 'mate',
                  value: sideToMove === 'w' ? -1 : 1,
                  isCheckmate: true,
                };
              }
            } catch {
              // Keep neutral draw fallback if FEN is malformed
            }
            const terminalLines: PrincipalVariation[] =
              lines.length > 0
                ? lines
                : [
                    {
                      multipv: 1,
                      depth: 0,
                      score: terminalScore,
                      pvUci: [],
                      pvSan: [],
                      nodes: 0,
                      nps: 0,
                    },
                  ];

            resolve({
              fen,
              normalizedFen: normalizeFen(fen),
              depth: 0,
              lines: terminalLines,
              bestMoveUci: '',
              bestMoveSan: '',
              timestamp: Date.now(),
              source: this.variant,
            });
          }
        }
      };

      worker.addEventListener('message', onMessage);

      const nextLimitStrength = Boolean(options.limitStrength);
      const nextSkill = options.skillLevel ?? 20;
      const prev = this.appliedOptions;

      if (this.variant === 'wasm-mt' && options.threads && prev?.threads !== options.threads) {
        worker.postMessage(buildSetOptionCommand('Threads', options.threads));
      }
      if (options.hashMb && prev?.hashMb !== options.hashMb) {
        worker.postMessage(buildSetOptionCommand('Hash', options.hashMb));
      }
      if (!prev || prev.limitStrength !== nextLimitStrength) {
        worker.postMessage(
          buildSetOptionCommand('UCI_LimitStrength', nextLimitStrength ? 'true' : 'false')
        );
      }
      if (nextLimitStrength && options.uciElo !== undefined && prev?.uciElo !== options.uciElo) {
        worker.postMessage(buildSetOptionCommand('UCI_Elo', options.uciElo));
      }
      if (!prev || prev.skillLevel !== nextSkill) {
        worker.postMessage(buildSetOptionCommand('Skill Level', nextSkill));
      }
      if (!prev || prev.multipv !== options.multipv) {
        worker.postMessage(buildSetOptionCommand('MultiPV', options.multipv));
      }

      this.appliedOptions = {
        threads: options.threads,
        hashMb: options.hashMb,
        limitStrength: nextLimitStrength,
        uciElo: options.uciElo,
        skillLevel: nextSkill,
        multipv: options.multipv,
      };

      worker.postMessage(buildPositionFenCommand(fen));
      worker.postMessage(buildGoCommand(options));
    });
  }

  stop(): void {
    if (this.activeAbort) {
      this.activeAbort();
    } else {
      this.worker?.postMessage('stop');
    }
  }

  dispose(): void {
    this.stop();
    this.worker?.terminate();
    this.worker = null;
    this.isInitialized = false;
  }
}
