import { createSeededRng } from './rng';
import type { PositionComplexity } from './complexity';
import type { BotPersonality } from './candidateSelection';

export type BotTimeControlId =
  | 'untimed'
  | 'bullet_1_0'
  | 'bullet_2_1'
  | 'blitz_3_0'
  | 'blitz_3_2'
  | 'blitz_5_0'
  | 'rapid_10_0'
  | 'rapid_10_5'
  | 'rapid_15_10';

export interface BotTimeControl {
  id: BotTimeControlId;
  label: string;
  category: 'untimed' | 'bullet' | 'blitz' | 'rapid';
  initialMs: number;
  incrementMs: number;
  pgnTimeControl: string;
}

export const BOT_TIME_CONTROLS: BotTimeControl[] = [
  { id: 'untimed', label: 'No Clock', category: 'untimed', initialMs: 0, incrementMs: 0, pgnTimeControl: '-' },
  { id: 'bullet_1_0', label: '1 min', category: 'bullet', initialMs: 60_000, incrementMs: 0, pgnTimeControl: '60' },
  { id: 'bullet_2_1', label: '2 + 1', category: 'bullet', initialMs: 120_000, incrementMs: 1_000, pgnTimeControl: '120+1' },
  { id: 'blitz_3_0', label: '3 min', category: 'blitz', initialMs: 180_000, incrementMs: 0, pgnTimeControl: '180' },
  { id: 'blitz_3_2', label: '3 + 2', category: 'blitz', initialMs: 180_000, incrementMs: 2_000, pgnTimeControl: '180+2' },
  { id: 'blitz_5_0', label: '5 min', category: 'blitz', initialMs: 300_000, incrementMs: 0, pgnTimeControl: '300' },
  { id: 'rapid_10_0', label: '10 min', category: 'rapid', initialMs: 600_000, incrementMs: 0, pgnTimeControl: '600' },
  { id: 'rapid_10_5', label: '10 + 5', category: 'rapid', initialMs: 600_000, incrementMs: 5_000, pgnTimeControl: '600+5' },
  { id: 'rapid_15_10', label: '15 + 10', category: 'rapid', initialMs: 900_000, incrementMs: 10_000, pgnTimeControl: '900+10' },
];

export function getTimeControlById(id: BotTimeControlId): BotTimeControl {
  return BOT_TIME_CONTROLS.find((t) => t.id === id) ?? BOT_TIME_CONTROLS[0]!;
}

export function formatClockMs(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 20_000) {
    const tenths = Math.floor(clamped / 100);
    const secs = Math.floor(tenths / 10);
    const d = tenths % 10;
    return `0:${String(secs).padStart(2, '0')}.${d}`;
  }
  const totalSeconds = Math.ceil(clamped / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export interface BotEloPreset {
  id: string;
  label: string;
  elo: number;
  description: string;
}

export const BOT_ELO_PRESETS: BotEloPreset[] = [
  { id: 'novice', label: 'Novice', elo: 400, description: 'Just learning the rules' },
  { id: 'beginner', label: 'Beginner', elo: 800, description: 'Occasional missed tactics' },
  { id: 'casual', label: 'Casual', elo: 1100, description: 'Plays solid basics' },
  { id: 'intermediate', label: 'Intermediate', elo: 1400, description: 'Punishes obvious blunders' },
  { id: 'club', label: 'Club Player', elo: 1700, description: 'Strong tactical awareness' },
  { id: 'expert', label: 'Expert', elo: 2000, description: 'Sharp positional play' },
  { id: 'master', label: 'Master', elo: 2400, description: 'Candidate / FIDE Master strength' },
  { id: 'maximum', label: 'Max Stockfish', elo: 3200, description: 'Full Stockfish 19 Lite strength' },
];

export interface BotEngineConfig {
  depth: number;
  multipv: number;
  skillLevel: number;
  limitStrength: boolean;
  uciElo?: number;
  humanizeTopN: number;
  maxDropCp?: number;
  candidateWeights?: ReadonlyArray<number>;
}

export type BotThinkingSpeed = 'instant' | 'fast' | 'human';

export const BOT_THINKING_SPEEDS: ReadonlyArray<{
  id: BotThinkingSpeed;
  label: string;
  description: string;
}> = [
  { id: 'human', label: 'Human-like', description: 'Natural pacing by position complexity' },
  { id: 'fast', label: 'Fast', description: 'Snappy ~0.4x thinking rhythm' },
  { id: 'instant', label: 'Instant', description: 'Play immediately after search' },
];

export const BOT_PERSONALITIES: ReadonlyArray<{
  id: BotPersonality;
  label: string;
  description: string;
}> = [
  { id: 'balanced', label: 'Balanced', description: 'All-round natural play' },
  { id: 'aggressive', label: 'Aggressive', description: 'Prefers attacks, checks & king pressure' },
  { id: 'defensive', label: 'Defensive', description: 'Prioritizes king safety & solidity' },
  { id: 'tactical', label: 'Tactical', description: 'Seeks sharp combinations & captures' },
  { id: 'positional', label: 'Positional', description: 'Favors center control & structure' },
];

/**
 * Maps a target Elo (400..3200) to Stockfish 19 UCI parameters.
 * Uses native UCI_LimitStrength for 1320-3190 (multipv=3 for complexity/personality without double-weakening)
 * and Skill Level + calibrated MultiPV sampling below 1320.
 */
export function getBotConfigForElo(elo: number): BotEngineConfig {
  if (elo >= 3190) {
    return {
      depth: 18,
      multipv: 3,
      skillLevel: 20,
      limitStrength: false,
      humanizeTopN: 1,
    };
  }
  if (elo >= 1320) {
    const depth = elo < 1600 ? 10 : elo < 2100 ? 14 : 17;
    return {
      depth,
      multipv: 3,
      skillLevel: 20,
      limitStrength: true,
      uciElo: Math.round(elo),
      humanizeTopN: 1,
    };
  }
  if (elo >= 1000) {
    return {
      depth: 1,
      multipv: 5,
      skillLevel: 0,
      limitStrength: false,
      humanizeTopN: 5,
      maxDropCp: 220,
      candidateWeights: [0.3, 0.25, 0.2, 0.15, 0.1],
    };
  }
  if (elo >= 700) {
    return {
      depth: 1,
      multipv: 6,
      skillLevel: 0,
      limitStrength: false,
      humanizeTopN: 6,
      maxDropCp: 320,
      candidateWeights: [0.22, 0.2, 0.18, 0.16, 0.14, 0.1],
    };
  }
  return {
    depth: 1,
    multipv: 10,
    skillLevel: 0,
    limitStrength: false,
    humanizeTopN: 10,
    maxDropCp: 650,
    candidateWeights: [0.11, 0.11, 0.11, 0.1, 0.1, 0.1, 0.1, 0.09, 0.09, 0.09],
  };
}

export interface BotThinkDelayInput {
  elo: number;
  ply: number;
  legalMoveCount: number;
  inCheck: boolean;
  isCaptureOrCheck: boolean;
  timeControlId: BotTimeControlId;
  botRemainingMs: number | null;
  randomValue?: number;
  deepThinkRoll?: number;
  complexity?: PositionComplexity;
  personality?: BotPersonality;
  thinkingSpeed?: BotThinkingSpeed;
  clockBudgetMs?: number;
  seed?: number;
}

const ELO_THINK_ANCHORS: ReadonlyArray<{ elo: number; minMs: number; maxMs: number }> = [
  { elo: 400, minMs: 350, maxMs: 950 },
  { elo: 800, minMs: 500, maxMs: 1300 },
  { elo: 1100, minMs: 700, maxMs: 1800 },
  { elo: 1400, minMs: 900, maxMs: 2300 },
  { elo: 1700, minMs: 1100, maxMs: 2800 },
  { elo: 2000, minMs: 1300, maxMs: 3300 },
  { elo: 2400, minMs: 1450, maxMs: 3800 },
  { elo: 3200, minMs: 1500, maxMs: 4000 },
];

function interpolateThinkRange(elo: number): { minMs: number; maxMs: number } {
  const clamped = Math.max(400, Math.min(3200, elo));
  for (let i = 0; i < ELO_THINK_ANCHORS.length - 1; i++) {
    const a = ELO_THINK_ANCHORS[i]!;
    const b = ELO_THINK_ANCHORS[i + 1]!;
    if (clamped <= b.elo) {
      const t = (clamped - a.elo) / (b.elo - a.elo);
      return {
        minMs: a.minMs + t * (b.minMs - a.minMs),
        maxMs: a.maxMs + t * (b.maxMs - a.maxMs),
      };
    }
  }
  const last = ELO_THINK_ANCHORS[ELO_THINK_ANCHORS.length - 1]!;
  return { minMs: last.minMs, maxMs: last.maxMs };
}

/**
 * Computes a human-like thinking delay (in ms) based on Elo, position complexity,
 * personality, thinking speed, time control, and clock budget.
 */
export function computeBotThinkDelayMs(input: BotThinkDelayInput): number {
  const speed = input.thinkingSpeed ?? 'human';
  if (speed === 'instant') return 0;

  const seededRng = input.seed !== undefined ? createSeededRng(input.seed) : null;
  const r = input.randomValue ?? (seededRng ? seededRng() : Math.random());
  const deepRoll = input.deepThinkRoll ?? (seededRng ? seededRng() : Math.random());

  if (input.legalMoveCount <= 1 || input.complexity?.situation === 'forced') {
    const forced = 240 + r * 240;
    return Math.round(speed === 'fast' ? forced * 0.5 : forced);
  }

  const { minMs, maxMs } = interpolateThinkRange(input.elo);
  let delay = minMs + r * (maxMs - minMs);

  // Situation & complexity-driven pacing (avoids Elo being the sole determinant)
  const situation = input.complexity?.situation;
  if (situation === 'obvious_recapture') {
    delay *= 0.42;
  } else if (situation === 'familiar_opening') {
    delay *= 0.55;
  } else if (situation === 'critical') {
    delay *= 1.65;
  } else if (situation === 'tactical') {
    delay *= 1.32;
  } else if (situation === 'quiet') {
    delay *= 0.88;
  } else {
    // Fallback when complexity object is omitted
    if (input.ply <= 1) {
      delay *= 0.55;
    } else if (input.ply < 6) {
      delay *= 0.72;
    }
    if (input.inCheck || input.isCaptureOrCheck) {
      delay *= 1.25;
    }
  }

  // Personality pacing nuance
  if (input.personality === 'aggressive' || input.personality === 'tactical') {
    delay *= situation === 'quiet' ? 0.88 : 1.05;
  } else if (input.personality === 'positional' || input.personality === 'defensive') {
    delay *= situation === 'critical' || situation === 'quiet' ? 1.12 : 0.96;
  }

  // Occasional deeper think in middlegame/endgame
  if (input.ply >= 6 && deepRoll < 0.14) {
    delay *= 1.35;
  }

  // Expand thinking-time ranges for Rapid and Untimed; keep Bullet/Blitz crisp
  const tc = getTimeControlById(input.timeControlId);
  if (tc.category === 'bullet') {
    delay *= 0.45;
  } else if (tc.category === 'blitz') {
    delay *= 0.75;
  } else if (tc.category === 'rapid') {
    delay *= 1.25;
  } else if (tc.category === 'untimed') {
    delay *= 1.35;
  }

  if (speed === 'fast') {
    delay *= 0.42;
  }

  // Respect dynamic clock budget if provided
  if (input.clockBudgetMs !== undefined && input.clockBudgetMs > 0) {
    delay = Math.min(delay, input.clockBudgetMs);
  }

  // Avoid flagging in time trouble
  if (input.botRemainingMs !== null) {
    if (input.botRemainingMs < 10_000) {
      delay = Math.min(delay, 200 + r * 250);
    } else if (input.botRemainingMs < 30_000) {
      delay = Math.min(delay, Math.max(300, input.botRemainingMs * 0.04));
    } else if (input.botRemainingMs < 60_000) {
      delay = Math.min(delay, Math.max(400, input.botRemainingMs * 0.05));
    }
    delay = Math.min(delay, Math.max(180, input.botRemainingMs * 0.15));
  }

  return Math.max(speed === 'fast' ? 120 : 200, Math.round(delay));
}
