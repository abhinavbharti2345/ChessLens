export type Side = 'w' | 'b';

export type GameSource = 'chesscom' | 'lichess' | 'pgn' | 'fen' | 'manual';

export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';

export type PerformancePreset = 'quick' | 'standard' | 'deep' | 'maximum' | 'custom';

export type EngineVariant = 'lite' | 'full';

export type AnalysisMode = 'fixed' | 'adaptive';

export type EvalOrigin = 'searched' | 'cached' | 'carried_forward' | 'neutral_fallback';

export type SkillLevel = 'beginner' | 'intermediate' | 'advanced' | 'master';

export type MoveClassification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'forced';

export type EngineScore =
  | { type: 'cp'; value: number }
  | { type: 'mate'; value: number; isCheckmate?: boolean };

export interface PrincipalVariation {
  multipv: number;
  depth: number;
  score: EngineScore;
  pvUci: string[];
  pvSan: string[];
  nodes: number;
  nps: number;
}

export interface SearchStability {
  bestMoveChanges: number;
  maxScoreDriftCp: number;
  unstable: boolean;
}

export interface EvalResult {
  fen: string;
  normalizedFen: string;
  depth: number;
  lines: PrincipalVariation[];
  bestMoveUci: string;
  bestMoveSan: string;
  timestamp: number;
  source: 'wasm-mt' | 'wasm-st' | 'native';
  stability?: SearchStability;
}

export interface AnalyzedPly {
  ply: number;
  moveNumber: number;
  side: Side;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  evalBefore: EngineScore;
  evalAfter: EngineScore;
  winProbBefore: number;
  winProbAfter: number;
  winProbLoss: number;
  centipawnLoss: number;
  accuracy: number;
  classification: MoveClassification;
  bestMoveUci: string;
  bestMoveSan: string;
  bestLineSan?: string[];
  tacticalPatterns: string[];
  evalOrigin?: EvalOrigin;
  analysisDepth?: number;
  passUsed?: 1 | 2;
}

export interface CoachMoveContext {
  fenBefore: string;
  fenAfter: string;
  ply: number;
  moveNumber: number;
  sideToMove: Side;
  movingSide: 'White' | 'Black';
  opponentSide: 'White' | 'Black';
  playerMoveSan: string;
  playerMoveUci: string;
  playedMoveSummary?: string;
  movedPiece?: string;
  capturedPiece?: string;
  isCapture?: boolean;
  isCheck?: boolean;
  bestMoveSan: string;
  bestMoveUci: string;
  bestLine?: string[];
  bestLineNumbered?: string;
  alternativeLinesBefore?: Array<{
    multipv: number;
    score?: EngineScore;
    scoreText?: string;
    continuationType?: 'forced mate' | 'one possible continuation, not forced';
    pvSan: string[];
    pvNumbered?: string;
  }>;
  classification: MoveClassification;
  evalBefore?: EngineScore;
  evalAfter?: EngineScore;
  evalBeforeText: string;
  evalAfterText: string;
  winProbBefore: number;
  winProbAfter: number;
  winChanceSummary: string;
  centipawnLoss: number;
  winProbLoss: number;
  principalVariations: Array<{
    multipv: number;
    score?: EngineScore;
    scoreText?: string;
    continuationType?: 'forced mate' | 'one possible continuation, not forced';
    pvSan: string[];
    pvNumbered?: string;
  }>;
  tacticalPatterns: string[];
  openingName?: string;
  ecoCode?: string;
  recentMoveHistorySan: string[];
}

export interface CoachPromptRequest {
  mode: 'explain_move' | 'what_if' | 'game_summary' | 'chat' | 'puzzle_hint' | 'training_plan';
  skillLevel: SkillLevel;
  moveContext?: CoachMoveContext;
  userMessage?: string;
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface AIHealthStatus {
  reachable: boolean;
  providerId: string;
  model: string;
  modelAvailable: boolean;
  message?: string;
}

export interface AIStreamChunk {
  text: string;
  isThinking?: boolean;
}

export interface AIStreamResult {
  fullText: string;
  model: string;
  durationMs: number;
  isFallback: boolean;
}

export interface AIProvider {
  readonly id: string;
  readonly name: string;
  checkHealth(signal?: AbortSignal): Promise<AIHealthStatus>;
  streamCompletion(
    request: CoachPromptRequest,
    onChunk: (chunk: AIStreamChunk) => void,
    signal?: AbortSignal
  ): Promise<AIStreamResult>;
}
