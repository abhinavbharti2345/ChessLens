import { create } from 'zustand';
import { DEFAULT_BOARD_THEME, ENGINE_PRESETS } from '@chesslens/shared-config';
import type { EngineBackend, EnginePowerMode } from '@chesslens/engine-core';
import type {
  AnalysisMode,
  EngineVariant,
  PerformancePreset,
  SkillLevel,
} from '@chesslens/shared-types';
import { APP_ENV } from '@/config/env';

interface SettingsState {
  preset: PerformancePreset;
  powerMode: EnginePowerMode;
  engineVariant: EngineVariant;
  analysisMode: AnalysisMode;
  reviewBackend: EngineBackend;
  depth: number;
  multipv: number;
  threads: number;
  hashMb: number;
  skillLevel: SkillLevel;
  ollamaBaseUrl: string;
  aiModel: string;
  boardTheme: string;
  setPreset: (preset: Exclude<PerformancePreset, 'custom'>) => void;
  setPowerMode: (mode: EnginePowerMode) => void;
  setEngineVariant: (variant: EngineVariant) => void;
  setAnalysisMode: (mode: AnalysisMode) => void;
  setReviewBackend: (backend: EngineBackend) => void;
  setSkillLevel: (level: SkillLevel) => void;
}

const POWER_MODE_KEY = 'chesslens.powerMode.v1';
const VALID_POWER_MODES = new Set<EnginePowerMode>(['eco', 'balanced', 'performance', 'maximum']);

function readPersistedPowerMode(): EnginePowerMode {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(POWER_MODE_KEY) : null;
    if (raw && VALID_POWER_MODES.has(raw as EnginePowerMode)) {
      return raw as EnginePowerMode;
    }
  } catch {
    // Ignore storage access errors (private browsing / restricted environments)
  }
  return 'balanced';
}

function writePersistedPowerMode(mode: EnginePowerMode): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(POWER_MODE_KEY, mode);
    }
  } catch {
    // Ignore storage access errors
  }
}

export const useSettingsStore = create<SettingsState>((set) => ({
  preset: 'standard',
  powerMode: readPersistedPowerMode(),
  engineVariant: 'lite',
  analysisMode: 'fixed',
  reviewBackend: 'wasm',
  depth: ENGINE_PRESETS.standard.depth,
  multipv: ENGINE_PRESETS.standard.multipv,
  threads: 1,
  hashMb: ENGINE_PRESETS.standard.hashMb,
  skillLevel: 'intermediate',
  ollamaBaseUrl: APP_ENV.ollamaBaseUrl,
  aiModel: APP_ENV.defaultAiModel,
  boardTheme: DEFAULT_BOARD_THEME,
  setPreset: (preset) =>
    set({
      preset,
      depth: ENGINE_PRESETS[preset].depth,
      multipv: ENGINE_PRESETS[preset].multipv,
      hashMb: ENGINE_PRESETS[preset].hashMb,
    }),
  setPowerMode: (powerMode) => {
    writePersistedPowerMode(powerMode);
    set({ powerMode });
  },
  setEngineVariant: (engineVariant) => set({ engineVariant }),
  setAnalysisMode: (analysisMode) => set({ analysisMode }),
  setReviewBackend: (reviewBackend) => set({ reviewBackend }),
  setSkillLevel: (skillLevel) => set({ skillLevel }),
}));
