import type { CoachPromptRequest, PerformancePreset, SkillLevel } from '@chesslens/shared-types';
import coachPromptsData from './coachPrompts.json';

export const COACH_PROMPTS = coachPromptsData;

export function buildCoachSystemPrompt(
  skillLevel: SkillLevel,
  mode?: CoachPromptRequest['mode']
): string {
  const guidance =
    coachPromptsData.skillGuidance[skillLevel] ?? coachPromptsData.skillGuidance.intermediate;
  const modeRule = mode ? coachPromptsData.modeGuidance[mode] : undefined;
  const parts = [coachPromptsData.baseSystemPrompt];
  if (modeRule) {
    parts.push(`Mode (${mode}): ${modeRule}`);
  }
  parts.push(`Target player level (${skillLevel}): ${guidance}`);
  return parts.join('\n\n');
}

export interface EnginePresetConfig {
  id: Exclude<PerformancePreset, 'custom'>;
  label: string;
  depth: number;
  multipv: number;
  hashMb: number;
  description: string;
}

export const ENGINE_PRESETS: Record<Exclude<PerformancePreset, 'custom'>, EnginePresetConfig> = {
  quick: {
    id: 'quick',
    label: 'Quick',
    depth: 12,
    multipv: 3,
    hashMb: 32,
    description: 'Rapid triage and instant blunder detection',
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    depth: 18,
    multipv: 3,
    hashMb: 64,
    description: 'Default full-game review & move classification',
  },
  deep: {
    id: 'deep',
    label: 'Deep',
    depth: 22,
    multipv: 3,
    hashMb: 128,
    description: 'Detailed tournament review & positional accuracy',
  },
  maximum: {
    id: 'maximum',
    label: 'Maximum',
    depth: 26,
    multipv: 5,
    hashMb: 256,
    description: 'Deepest analysis (26-30); ideal for critical positions or native backend',
  },
};

export const ANALYSIS_THRESHOLDS = {
  WIN_PROB_K: 0.00368208,
  CP_CLAMP: 1500,
  BEST_MAX_WPL: 0.5,
  BEST_MAX_CPL: 10,
  EXCELLENT_MAX_WPL: 2.0,
  GOOD_MAX_WPL: 5.0,
  INACCURACY_MAX_WPL: 10.0,
  MISTAKE_MAX_WPL: 20.0,
  GREAT_MIN_PV_GAP_WPL: 10.0,
  BRILLIANT_MAX_WPL: 1.5,
  BRILLIANT_MAX_WIN_BEFORE: 92.0,
  BRILLIANT_MIN_WIN_AFTER: 25.0,
  BOOK_MAX_PLY: 24,
} as const;

export const AI_DEFAULTS = {
  OLLAMA_BASE_URL: 'http://localhost:11434',
  DEFAULT_MODEL: 'qwen3:8b',
  REQUEST_TIMEOUT_MS: 60_000,
  PROMPT_VERSION: 1,
} as const;

export const CACHE_LIMITS = {
  MAX_POSITION_CACHE_ENTRIES: 50_000,
  MAX_AI_CACHE_ENTRIES: 2_000,
} as const;

export const CACHE_VERSIONS = {
  ENGINE_ID: 'sf19',
  POSITION_CACHE_VERSION: 2,
  ANALYSIS_CLASSIFICATION_VERSION: 2,
} as const;

export const ADAPTIVE_ANALYSIS_DEFAULTS = {
  PASS1_DEPTH: 12,
  PASS1_MULTIPV: 2,
  MIN_TARGET_DEPTH_FOR_TWO_PASS: 15,
  WPL_VERIFY_MIN: 3.5,
  CPL_VERIFY_MIN: 45,
  GREAT_GAP_VERIFY_MIN: 6.5,
  INSTABILITY_DRIFT_CP: 25,
  HIGH_EVAL_CP: 700,
} as const;

export const DEFAULT_BOARD_THEME = 'obsidian-slate';
