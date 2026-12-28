import { AI_DEFAULTS } from '@chesslens/shared-config';

export const APP_ENV = {
  apiBaseUrl: import.meta.env.VITE_API_BASE_URL ?? '/api/v1',
  ollamaBaseUrl: import.meta.env.VITE_OLLAMA_BASE_URL ?? AI_DEFAULTS.OLLAMA_BASE_URL,
  defaultAiModel: import.meta.env.VITE_DEFAULT_AI_MODEL ?? AI_DEFAULTS.DEFAULT_MODEL,
  enableNativeEngine: import.meta.env.VITE_ENABLE_NATIVE_ENGINE === 'true',
} as const;
