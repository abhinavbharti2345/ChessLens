import { afterEach, describe, expect, it, vi } from 'vitest';

const POWER_MODE_KEY = 'chesslens.powerMode.v1';

describe('useSettingsStore powerMode persistence', () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.resetModules();
  });

  it('defaults to balanced when nothing is stored', async () => {
    const { useSettingsStore } = await import('./useSettingsStore');
    expect(useSettingsStore.getState().powerMode).toBe('balanced');
  });

  it('persists powerMode across store reloads', async () => {
    const { useSettingsStore } = await import('./useSettingsStore');
    useSettingsStore.getState().setPowerMode('eco');
    expect(window.localStorage.getItem(POWER_MODE_KEY)).toBe('eco');

    vi.resetModules();
    const { useSettingsStore: reloaded } = await import('./useSettingsStore');
    expect(reloaded.getState().powerMode).toBe('eco');
  });

  it('falls back to balanced when stored value is invalid', async () => {
    window.localStorage.setItem(POWER_MODE_KEY, 'turbo-invalid');
    const { useSettingsStore } = await import('./useSettingsStore');
    expect(useSettingsStore.getState().powerMode).toBe('balanced');
  });
});
