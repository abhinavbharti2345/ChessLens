import { Chess } from 'chess.js';
import { normalizeFen, uciListToSan } from '@chesslens/chess-core';
import {
  buildGoCommand,
  buildPositionFenCommand,
  buildSetOptionCommand,
  parseBestMoveLine,
  parseUciInfoLine,
  summarizeSearchStability,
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
  private cancelReady: ((error: Error) => void) | null = null;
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
    await this.init();
    await this.waitReady(this.worker!, 'ucinewgame');
  }

  async init(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new DOMException('Analysis aborted', 'AbortError');
    if (this.isInitialized && this.worker) return;
    const scriptUrl = WORKER_PATHS[this.engineVariant][this.variant];
    const worker = new Worker(scriptUrl);
    this.worker = worker;
    const onAbort = () => this.cancelReady?.(new DOMException('Analysis aborted', 'AbortError'));
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await this.waitReady(worker, 'uci');
      if (signal?.aborted || this.worker !== worker) {
        throw new DOMException('Analysis aborted', 'AbortError');
      }
      this.isInitialized = true;
    } catch (error) {
      worker.terminate();
      if (this.worker === worker) this.worker = null;
      throw error;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private waitReady(worker: Worker, start: 'uci' | 'ucinewgame'): Promise<void> {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        worker.removeEventListener('message', message);
        worker.removeEventListener('error', failure);
        worker.removeEventListener('messageerror', failure);
        if (this.cancelReady === cancel) this.cancelReady = null;
      };
      const cancel = (error: Error) => { cleanup(); reject(error); };
      const failure = (error: ErrorEvent | MessageEvent) => cancel(new Error(
        error instanceof ErrorEvent && error.message ? error.message : 'Stockfish WASM initialization failed.'
      ));
      const message = (event: MessageEvent<string>) => {
        if (event.data === 'uciok') worker.postMessage('isready');
        if (event.data === 'readyok') {
          cleanup();
          resolve();
        }
      };
      const timeout = setTimeout(() => cancel(new Error('Stockfish WASM initialization timed out')), 30_000);
      this.cancelReady = cancel;
      worker.addEventListener('message', message);
      worker.addEventListener('error', failure);
      worker.addEventListener('messageerror', failure);
      worker.postMessage(start);
      if (start === 'ucinewgame') worker.postMessage('isready');
    });
  }

  async analyzePosition(
    fen: string,
    options: EngineAnalysisOptions,
    onProgress?: (partial: PrincipalVariation[]) => void,
    signal?: AbortSignal
  ): Promise<EvalResult> {
    this.stop();
    if (signal?.aborted) throw new DOMException('Analysis aborted', 'AbortError');
    if (!this.worker || !this.isInitialized) {
      await this.init(signal);
    }
    const worker = this.worker!;

    const positionCommand = buildPositionFenCommand(fen, options.history);

    const sideToMove: Side = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    const pvMap = new Map<number, PrincipalVariation>();
    const pv1History: Array<{ depth: number; bestMove: string; cpEquiv: number }> = [];
    let lastEmit = 0;

    return new Promise<EvalResult>((resolve, reject) => {
      let settled = false;

      const cleanup = () => {
        worker.removeEventListener('message', onMessage);
        worker.removeEventListener('error', onError);
        worker.removeEventListener('messageerror', onError);
        clearTimeout(timeout);
        signal?.removeEventListener('abort', onAbort);
        this.activeAbort = null;
      };

      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        worker.terminate();
        if (this.worker === worker) {
          this.worker = null;
          this.isInitialized = false;
          this.appliedOptions = null;
        }
        reject(error);
      };

      const onAbort = () => fail(new DOMException('Analysis aborted', 'AbortError'));
      const onError = () => fail(new Error('Stockfish WASM worker failed during search.'));
      const timeout = setTimeout(() => fail(new Error(
        'Stockfish WASM timed out waiting for bestmove. Retry the review or reduce the depth.'
      )), 300_000);

      this.activeAbort = onAbort;

      const buildSortedLines = (): PrincipalVariation[] =>
        Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);

      const onMessage = (ev: MessageEvent<string>) => {
        if (settled) return;
        const line = typeof ev.data === 'string' ? ev.data : String(ev.data);

        if (line.startsWith('info ')) {
          const parsed = parseUciInfoLine(line, sideToMove);
          if (parsed && parsed.score && parsed.pvUci && parsed.pvUci.length > 0) {
            const multipv = parsed.multipv ?? 1;
            const pvDepth = parsed.depth ?? 0;
            const pvUci = parsed.pvUci;
            const prevLine = pvMap.get(multipv);
            if (!prevLine || pvDepth >= prevLine.depth) {
              pvMap.set(multipv, {
                multipv,
                depth: pvDepth,
                score: parsed.score,
                pvUci,
                pvSan: uciListToSan(fen, pvUci.slice(0, 8)),
                nodes: parsed.nodes ?? 0,
                nps: parsed.nps ?? 0,
              });
            }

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

        if (/^bestmove(?:\s|$)/.test(line)) {
          const token = line.split(/\s+/)[1];
          const parsedBest = parseBestMoveLine(line);
          const lines = buildSortedLines();
          if (parsedBest && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(parsedBest)) {
            const bestMoveSan = uciListToSan(fen, [parsedBest])[0];
            if (!bestMoveSan) {
              fail(new Error('Stockfish WASM returned an illegal bestmove for this position.'));
              return;
            }
            if (lines.length === 0) {
              fail(new Error('Stockfish WASM returned no evaluation line for bestmove.'));
              return;
            }
            settled = true;
            cleanup();

            resolve({
              fen,
              normalizedFen: normalizeFen(fen),
              depth: lines[0]!.depth,
              lines,
              bestMoveUci: parsedBest,
              bestMoveSan,
              timestamp: Date.now(),
              source: this.variant,
              stability: summarizeSearchStability(pv1History),
            });
          } else {
            // A no-move reply is a completed search only when the rules prove it.
            if (token !== '(none)' && token !== '0000') {
              fail(new Error('Stockfish WASM returned a malformed bestmove.'));
              return;
            }
            let chess: Chess;
            try {
              chess = new Chess(fen);
            } catch {
              fail(new Error('Cannot verify the Stockfish terminal result for an invalid position.'));
              return;
            }
            const mate = chess.isCheckmate();
            if (!mate && !chess.isStalemate()) {
              fail(new Error('Stockfish WASM returned no move for a position with legal moves.'));
              return;
            }
            settled = true;
            cleanup();
            resolve({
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
              source: this.variant,
            });
          }
        }
      };

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError, { once: true });
      worker.addEventListener('messageerror', onError, { once: true });
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });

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

      worker.postMessage(positionCommand);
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
    this.cancelReady?.(new DOMException('Analysis aborted', 'AbortError'));
    this.worker?.terminate();
    this.worker = null;
    this.isInitialized = false;
    this.appliedOptions = null;
  }
}
