export interface TelemetryConfig {
  depth?: number;
  multipv?: number;
  workers?: number;
  threads?: number;
  [key: string]: unknown;
}

export interface TelemetryMetrics {
  latency_ms?: number;
  ttft_ms?: number;
  nps?: number;
  nodes?: number;
  tps?: number;
  prompt_tokens?: number;
  output_tokens?: number;
  elapsed_ms?: number;
  [key: string]: unknown;
}

export interface TelemetryOptions {
  benchmark: string;
  benchmarkType?: string;
  runId?: string | null;
  phase?: string | null;
  total?: number;
  outputFile?: string | null;
  enabled?: boolean;
  agent?: string | null;
  agentSessionId?: string | null;
  scriptName?: string | null;
}

export declare class BenchmarkTelemetry {
  readonly benchmark: string;
  readonly benchmarkType: string;
  readonly runId: string;
  readonly path: string;
  readonly enabled: boolean;

  constructor(options: TelemetryOptions);
  runStart(opts?: { total?: number; config?: TelemetryConfig; message?: string }): void;
  stageStart(stage: string, opts?: { message?: string; config?: TelemetryConfig }): void;
  stageDone(stage: string, opts?: { message?: string; metrics?: TelemetryMetrics }): void;
  caseStart(opts: {
    caseId: string | number;
    variant?: string;
    stage?: string;
    caseLabel?: string;
    repeat?: number;
    totalRepeats?: number;
    fen?: string;
    moveNumber?: number;
    sideToMove?: string;
    san?: string;
    uci?: string;
    config?: TelemetryConfig;
    message?: string;
  }): void;
  caseDone(opts: {
    caseId: string | number;
    outcome?: 'passed' | 'failed' | 'skipped';
    variant?: string;
    stage?: string;
    caseLabel?: string;
    repeat?: number;
    fen?: string;
    moveNumber?: number;
    sideToMove?: string;
    san?: string;
    uci?: string;
    config?: TelemetryConfig;
    metrics?: TelemetryMetrics;
    message?: string;
    error?: { code?: string | null; message: string };
  }): void;
  caseSkipped(opts: { caseId: string | number; variant?: string; stage?: string; message?: string }): void;
  componentStart(component: string, opts?: { from?: string; variant?: string; message?: string }): void;
  componentDone(component: string, opts?: { to?: string; variant?: string; metrics?: TelemetryMetrics; message?: string }): void;
  warning(message: string, opts?: { caseId?: string | number; variant?: string }): void;
  error(message: string, opts?: { code?: string | null; caseId?: string | number; variant?: string }): void;
  runDone(opts?: { metrics?: TelemetryMetrics; message?: string }): void;
  runCancelled(opts?: { message?: string }): void;
  runFailed(opts?: { message?: string }): void;
}

export declare function createTelemetry(options: TelemetryOptions): BenchmarkTelemetry;
