import Dexie, { type Table } from 'dexie';
import type { EngineIdentity } from '@chesslens/engine-core';
import type {
  AnalysisMode,
  AnalyzedPly,
  EngineVariant,
  GameResult,
  GameSource,
  PerformancePreset,
  Side,
} from '@chesslens/shared-types';

export interface StoredGameRecord {
  id?: number;
  source: GameSource;
  externalId?: string;
  pgn: string;
  initialFen: string;
  whiteName: string;
  blackName: string;
  whiteElo?: number;
  blackElo?: number;
  result: GameResult;
  playedAt: number;
  importedAt: number;
  eco?: string;
  openingName?: string;
  userSide?: Side;
  tags: string[];
}

export interface StoredAnalysisRecord {
  gameId: number;
  analyzedAt: number;
  classificationVersion?: number;
  analysisMode?: AnalysisMode;
  engineVariant?: EngineVariant;
  provenance?: ReviewProvenance;
  preset: PerformancePreset;
  depth: number;
  pass1Depth?: number;
  multipv: number;
  whiteAccuracy: number;
  blackAccuracy: number;
  /** Legacy fields on reviews saved before Phase 8C. */
  whiteEPR?: number;
  blackEPR?: number;
  eco?: string;
  openingName?: string;
  plies: AnalyzedPly[];
}

export interface ReviewProvenance {
  engine: EngineIdentity;
  requestedMode: AnalysisMode;
  mode: AnalysisMode;
  depth: number;
  multipv: number;
  pass1Depth: number;
  pass1Multipv: number;
  requestedWorkers: number;
  workers: number;
  threads: number;
  hashMb: number;
  positionAndSettings: string;
}

export interface PositionCacheRecord {
  cacheKey: string;
  normalizedFen: string;
  depth: number;
  lastAccessedAt: number;
  payloadJson: string;
}

export interface AiCacheRecord {
  cacheKey: string;
  gameId: number;
  ply: number;
  skillLevel: string;
  createdAt: number;
  responseText: string;
  isFallback: boolean;
}

export type PuzzleDifficulty = 'easy' | 'medium' | 'hard';

export interface MistakePuzzleRecord {
  id?: number;
  gameId: number;
  ply: number;
  fen: string;
  playedMoveSan: string;
  bestMoveSan: string;
  bestMoveUci: string;
  wpl: number;
  difficulty?: PuzzleDifficulty;
  theme: string[];
  status: 'new' | 'learning' | 'solved';
  attempts: number;
  nextReviewAt: number;
}

export interface SettingsRecord {
  key: string;
  value: unknown;
}

export class ChessLensDatabase extends Dexie {
  games!: Table<StoredGameRecord, number>;
  analyses!: Table<StoredAnalysisRecord, number>;
  positionCache!: Table<PositionCacheRecord, string>;
  aiCache!: Table<AiCacheRecord, string>;
  puzzles!: Table<MistakePuzzleRecord, number>;
  settings!: Table<SettingsRecord, string>;

  constructor() {
    super('chesslens_db');
    this.version(1).stores({
      games: '++id, source, externalId, playedAt, whiteName, blackName, result, eco, *tags',
      positionCache: 'cacheKey, normalizedFen, depth, lastAccessedAt',
      settings: 'key',
    });
    this.version(2).stores({
      games: '++id, source, externalId, playedAt, whiteName, blackName, result, eco, *tags',
      analyses: 'gameId, analyzedAt, preset, depth',
      positionCache: 'cacheKey, normalizedFen, depth, lastAccessedAt',
      settings: 'key',
    });
    this.version(3).stores({
      games: '++id, source, externalId, playedAt, whiteName, blackName, result, eco, *tags',
      analyses: 'gameId, analyzedAt, preset, depth',
      positionCache: 'cacheKey, normalizedFen, depth, lastAccessedAt',
      aiCache: 'cacheKey, gameId, ply, skillLevel, createdAt',
      settings: 'key',
    });
    this.version(4).stores({
      games: '++id, source, externalId, playedAt, whiteName, blackName, result, eco, *tags',
      analyses: 'gameId, analyzedAt, preset, depth',
      positionCache: 'cacheKey, normalizedFen, depth, lastAccessedAt',
      aiCache: 'cacheKey, gameId, ply, skillLevel, createdAt',
      puzzles: '++id, gameId, ply, status, nextReviewAt',
      settings: 'key',
    });
  }
}

export const db = new ChessLensDatabase();

export type DefaultEnginePreset = PerformancePreset;
