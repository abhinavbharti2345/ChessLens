import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ENGINE_POWER_MODES, computeEngineResourcePlan } from '@chesslens/engine-core';
import { ENGINE_PRESETS } from '@chesslens/shared-config';
import {
  clearAllLocalData,
  clearPositionCache,
  getStorageStats,
  requestPersistentStorage,
  type LocalStorageStats,
} from '@/database/storageMaintenance';
import { useCoachStore } from '@/features/ai-coach';
import { useEngineStore } from '@/features/evaluation';
import { useSettingsStore } from '@/stores/useSettingsStore';

export function SettingsPage() {
  const { preset, setPreset, powerMode, setPowerMode, engineVariant, ollamaBaseUrl, aiModel } =
    useSettingsStore();
  const { capabilities } = useEngineStore();
  const reviewPlan = computeEngineResourcePlan({
    mode: powerMode,
    taskType: 'review',
    hardwareConcurrency: capabilities.hardwareConcurrency,
    deviceMemoryGB: capabilities.deviceMemoryGB,
    crossOriginIsolated: capabilities.crossOriginIsolated,
    engineVariant,
  });
  const { healthStatus, checkHealth } = useCoachStore();
  const [stats, setStats] = useState<LocalStorageStats | null>(null);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);

  const refreshStats = async () => {
    setStats(await getStorageStats().catch(() => null));
  };

  useEffect(() => {
    void refreshStats();
  }, []);

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-medium">Stockfish Analysis Preset</h2>
          <Badge>
            {capabilities.activeVariant === 'wasm-mt'
              ? `Multi-Threaded (${capabilities.recommendedThreads} threads)`
              : 'Single-Threaded Fallback'}
          </Badge>
        </div>

        <div className="flex flex-wrap gap-2">
          {Object.values(ENGINE_PRESETS).map((p) => (
            <Button
              key={p.id}
              size="sm"
              variant={preset === p.id ? 'primary' : 'secondary'}
              onClick={() => setPreset(p.id)}
            >
              {p.label} (d={p.depth})
            </Button>
          ))}
        </div>

        <div className="space-y-2 border-t border-borderSubtle pt-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-textSecondary">CPU Power Mode</span>
            <span className="font-mono text-[11px] text-textSecondary">
              Review: {reviewPlan.workerCount}w × {reviewPlan.threadsPerWorker}t ({reviewPlan.hashMbPerWorker}MB/w)
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {ENGINE_POWER_MODES.map((m) => (
              <Button
                key={m.id}
                size="sm"
                variant={powerMode === m.id ? 'primary' : 'secondary'}
                onClick={() => setPowerMode(m.id)}
                title={m.description}
              >
                {m.label}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid gap-2 text-xs text-textSecondary sm:grid-cols-2">
          <p>Cross-Origin Isolated: {capabilities.crossOriginIsolated ? 'Yes' : 'No'}</p>
          <p>Logical CPU Cores: {capabilities.hardwareConcurrency}</p>
          <p>Recommended Hash: {capabilities.recommendedHashMB} MB</p>
          <p>Engine Build: Stockfish 19 Lite WASM</p>
        </div>
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-medium">AI Coach (Ollama)</h2>
          <Button size="sm" variant="secondary" onClick={() => void checkHealth()}>
            Test Connection
          </Button>
        </div>
        <p className="text-sm text-textSecondary">Endpoint: {ollamaBaseUrl}</p>
        <p className="text-sm text-textSecondary">Model: {aiModel}</p>
        {healthStatus && (
          <p className="text-xs text-textSecondary">
            Status:{' '}
            {healthStatus.reachable
              ? healthStatus.modelAvailable
                ? `Connected (${healthStatus.model} ready)`
                : `Connected, but ${healthStatus.model} not found`
              : `Offline (${healthStatus.message ?? 'unreachable'}) — using deterministic fallback`}
          </p>
        )}
      </Card>

      <Card className="space-y-3">
        <h2 className="text-base font-medium">Local Storage &amp; Privacy</h2>
        {stats && (
          <div className="grid gap-2 text-xs text-textSecondary sm:grid-cols-3 tabular-nums">
            <p>Games: {stats.games}</p>
            <p>Analyses: {stats.analyses}</p>
            <p>Cached Positions: {stats.positionCache}</p>
            <p>Cached AI Replies: {stats.aiCache}</p>
            <p>Mistake Puzzles: {stats.puzzles}</p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              const ok = await requestPersistentStorage();
              setStorageNotice(
                ok ? 'Browser persistent storage granted.' : 'Persistent storage not granted.'
              );
            }}
          >
            Request Persistent Storage
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              await clearPositionCache();
              await refreshStats();
              setStorageNotice('Position evaluation cache cleared.');
            }}
          >
            Clear Position Cache
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-classification-blunder"
            onClick={async () => {
              await clearAllLocalData();
              await refreshStats();
              setStorageNotice('All local IndexedDB data deleted.');
            }}
          >
            Delete All Local Data
          </Button>
        </div>

        {storageNotice && <p className="text-xs text-accentPrimary">{storageNotice}</p>}
      </Card>
    </div>
  );
}
