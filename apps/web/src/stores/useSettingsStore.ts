import { create } from 'zustand';
import { DEFAULT_BOARD_THEME, ENGINE_PRESETS } from '@chesslens/shared-config';
import type { EnginePowerMode } from '@chesslens/engine-core';
import type { EngineVariant, PerformancePreset, SkillLevel } from '@chesslens/shared-types';
import { APP_ENV } from '@/config/env';

interface SettingsState {
  preset: PerformancePreset;
  powerMode: EnginePowerMode;
  engineVariant: EngineVariant;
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
  setSkillLevel: (level: SkillLevel) => void;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  preset: 'standard',
  powerMode: 'balanced',
  engineVariant: 'lite',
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
  setPowerMode: (powerMode) => set({ powerMode }),
  setEngineVariant: (engineVariant) => set({ engineVariant }),
  setSkillLevel: (skillLevel) => set({ skillLevel }),
}));
