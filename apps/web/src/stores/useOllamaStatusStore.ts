import { create } from 'zustand';
import { APP_ENV } from '@/config/env';

export type OllamaStatus = 'unknown' | 'online' | 'offline' | 'starting';

interface OllamaStatusState {
  status: OllamaStatus;
  error: string | null;
  checkStatus: () => Promise<void>;
  startOllama: () => Promise<boolean>;
}

export const useOllamaStatusStore = create<OllamaStatusState>((set) => ({
  status: 'unknown',
  error: null,

  checkStatus: async () => {
    try {
      const res = await fetch(`${APP_ENV.apiBaseUrl}/health`);
      if (!res.ok) {
        set({ status: 'offline' });
        return;
      }
      const data = (await res.json()) as {
        ollama?: { reachable?: boolean };
        ollama_reachable?: boolean;
      };
      set({
        status: (data.ollama?.reachable ?? data.ollama_reachable) ? 'online' : 'offline',
        error: null,
      });
    } catch {
      set({ status: 'offline' });
    }
  },

  startOllama: async () => {
    set({ status: 'starting', error: null });
    try {
      const res = await fetch(`${APP_ENV.apiBaseUrl}/system/ollama/start`, {
        method: 'POST',
      });
      if (!res.ok) {
        const msg =
          res.status === 404
            ? 'Restart ChessLens.exe so the backend loads the new Start Ollama route.'
            : `Backend error (${res.status}) starting Ollama.`;
        set({ status: 'offline', error: msg });
        return false;
      }
      const data = (await res.json()) as { status?: string; detail?: string };
      if (data.status === 'running') {
        set({ status: 'online', error: null });
        return true;
      }
      set({
        status: 'offline',
        error: data.detail ?? 'Ollama did not respond yet.',
      });
      return false;
    } catch {
      set({ status: 'offline', error: 'Backend is unreachable.' });
      return false;
    }
  },
}));
