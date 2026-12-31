import { useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Cpu,
  Database,
  HardDrive,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ENGINE_POWER_MODES, computeEngineResourcePlan } from '@chesslens/engine-core';
import { ENGINE_PRESETS } from '@chesslens/shared-config';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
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
import { cn } from '@/utils/cn';

export function SettingsPage() {
  const { preset, setPreset, powerMode, setPowerMode, engineVariant, reviewBackend,
    analysisMode, ollamaBaseUrl, aiModel } = useSettingsStore();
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
  const [testingOllama, setTestingOllama] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const refreshStats = async () => {
    try {
      setStats(await getStorageStats());
    } catch {
      setStats(null);
      setStorageNotice('Unable to read local storage statistics.');
    }
  };

  useEffect(() => {
    void refreshStats();
  }, []);

  const handleTestConnection = async () => {
    setTestingOllama(true);
    try {
      await checkHealth();
    } finally {
      setTestingOllama(false);
    }
  };

  const activePreset =
    Object.values(ENGINE_PRESETS).find((p) => p.id === preset) ?? ENGINE_PRESETS.standard;

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-6 px-2 sm:px-4">
      <div className="flex flex-col gap-3 border-b border-borderSubtle pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-textPrimary">Settings</h1>
          <p className="mt-1.5 text-base text-textSecondary">
            Configure Stockfish analysis depth, CPU worker allocation, local Ollama coaching, and IndexedDB storage.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="border-accentPrimary/30 bg-accentPrimary/10 text-accentPrimary">
            {activePreset.label} (d={activePreset.depth})
          </Badge>
          <Badge>
            {reviewBackend === 'native' ? 'Native Stockfish' : `WASM ${engineVariant === 'full' ? 'Full' : 'Lite'}`}
            {' · '}{analysisMode === 'adaptive' ? 'Adaptive' : 'Fixed'}
          </Badge>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column: Engine & Hardware */}
        <Card className="space-y-6 p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control border border-borderSubtle bg-elevated text-accentPrimary">
                <Cpu className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-textPrimary">
                  Stockfish Engine &amp; Hardware
                </h2>
                <p className="text-sm text-textSecondary">
                  Controls Game Review depth and multi-worker CPU budgeting.
                </p>
              </div>
            </div>
            <Badge>
              {reviewBackend === 'native' ? 'Local engine' : capabilities.activeVariant === 'wasm-mt'
                ? `Multi-Threaded (${capabilities.recommendedThreads} threads)`
                : 'Single-Threaded Fallback'}
            </Badge>
          </div>

          {/* Analysis Preset */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium uppercase tracking-wider text-textSecondary">
                Analysis Preset
              </span>
              <span className="font-mono text-xs text-textSecondary">
                Target Depth: d={activePreset.depth}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {Object.values(ENGINE_PRESETS).map((p) => {
                const selected = preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPreset(p.id)}
                    aria-pressed={selected}
                    className={cn(
                      'flex flex-col items-start rounded-control border p-4 text-left transition-colors',
                      selected
                        ? 'border-accentPrimary bg-accentPrimary/15 text-textPrimary'
                        : 'border-borderSubtle bg-canvas/60 text-textSecondary hover:border-[#4b4844] hover:text-textPrimary'
                    )}
                  >
                    <span className="text-sm font-semibold text-textPrimary">{p.label}</span>
                    <span className="mt-1 font-mono text-xs text-textSecondary">
                      Depth {p.depth}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* CPU Power Mode */}
          <div className="space-y-2.5 border-t border-borderSubtle pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium uppercase tracking-wider text-textSecondary">
                CPU Power Mode
              </span>
              <span className="rounded-control border border-borderSubtle bg-canvas px-2 py-0.5 font-mono text-[11px] text-textSecondary">
                {reviewBackend === 'native'
                  ? 'Native workers depend on available memory'
                  : `Review: ${reviewPlan.workerCount}w × ${reviewPlan.threadsPerWorker}t (${reviewPlan.hashMbPerWorker}MB/w)`}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {ENGINE_POWER_MODES.map((m) => {
                const selected = powerMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPowerMode(m.id)}
                    aria-pressed={selected}
                    title={m.description}
                    className={cn(
                      'flex flex-col items-start rounded-control border p-3 text-left transition-colors',
                      selected
                        ? 'border-accentPrimary bg-accentPrimary/15 text-textPrimary'
                        : 'border-borderSubtle bg-canvas/60 text-textSecondary hover:border-[#4b4844] hover:text-textPrimary'
                    )}
                  >
                    <span className="text-xs font-semibold text-textPrimary">{m.label}</span>
                    <span className="mt-1 line-clamp-1 text-[11px] text-textSecondary">
                      {m.id === 'eco'
                        ? 'Low load'
                        : m.id === 'balanced'
                          ? 'Default'
                          : m.id === 'performance'
                            ? 'Fast review'
                            : 'Max throughput'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Hardware Telemetry */}
          <div className="grid grid-cols-2 gap-2.5 border-t border-borderSubtle pt-4 sm:grid-cols-4">
            <div className="rounded-control border border-borderSubtle bg-canvas/60 p-2.5">
              <p className="text-[11px] text-textSecondary">Cross-Origin</p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-textPrimary">
                {capabilities.crossOriginIsolated ? 'Isolated (COOP/COEP)' : 'Standard'}
              </p>
            </div>
            <div className="rounded-control border border-borderSubtle bg-canvas/60 p-2.5">
              <p className="text-[11px] text-textSecondary">Logical Cores</p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-textPrimary">
                {capabilities.hardwareConcurrency} threads
              </p>
            </div>
            <div className="rounded-control border border-borderSubtle bg-canvas/60 p-2.5">
              <p className="text-[11px] text-textSecondary">Hash Budget</p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-textPrimary">
                {reviewBackend === 'native' ? '32 MiB / worker' : `${reviewPlan.hashMbPerWorker} MiB / worker`}
              </p>
            </div>
            <div className="rounded-control border border-borderSubtle bg-canvas/60 p-2.5">
              <p className="text-[11px] text-textSecondary">Engine Build</p>
              <p className="mt-0.5 font-mono text-xs font-semibold text-textPrimary">
                {reviewBackend === 'native' ? 'Native Stockfish' : `SF 19 ${engineVariant === 'full' ? 'Full' : 'Lite'} WASM`}
              </p>
            </div>
          </div>
        </Card>

        {/* Right Column: AI Coach + Storage */}
        <div className="space-y-6 lg:col-span-5">
          {/* AI Coach Card */}
          <Card className="space-y-4 p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-borderSubtle bg-elevated text-accentPrimary">
                  <Bot className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-textPrimary">AI Coach (Ollama)</h2>
                  <p className="text-xs text-textSecondary">
                    Local LLM runtime for natural-language explanations.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={testingOllama}
                onClick={() => void handleTestConnection()}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', testingOllama && 'animate-spin')} />
                {testingOllama ? 'Testing...' : 'Test'}
              </Button>
            </div>

            <div className="divide-y divide-borderSubtle rounded-control border border-borderSubtle bg-canvas/60 text-xs">
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-textSecondary">Endpoint</span>
                <span className="font-mono text-textPrimary">{ollamaBaseUrl}</span>
              </div>
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-textSecondary">Model</span>
                <span className="inline-flex items-center gap-1.5 font-mono font-medium text-textPrimary">
                  <Sparkles className="h-3 w-3 text-accentPrimary" />
                  {aiModel}
                </span>
              </div>
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-textSecondary">Thinking Mode</span>
                <span className="font-mono text-textSecondary">Disabled (default)</span>
              </div>
            </div>

            {healthStatus && (
              <div
                className={cn(
                  'flex items-center gap-2 rounded-control border px-3 py-2 text-xs',
                  healthStatus.reachable && healthStatus.modelAvailable
                    ? 'border-accentPrimary/35 bg-accentPrimary/10 text-accentPrimary'
                    : healthStatus.reachable
                      ? 'border-classification-inaccuracy/40 bg-classification-inaccuracy/10 text-classification-inaccuracy'
                      : 'border-borderSubtle bg-canvas text-textSecondary'
                )}
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {healthStatus.reachable
                    ? healthStatus.modelAvailable
                      ? `Connected — ${healthStatus.model} ready`
                      : `Connected, but ${healthStatus.model} not found`
                    : `Offline (${healthStatus.message ?? 'unreachable'}) — deterministic fallback active`}
                </span>
              </div>
            )}
          </Card>

          {/* Local Storage & Privacy Card */}
          <Card className="space-y-4 p-5">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control border border-borderSubtle bg-elevated text-textPrimary">
                <Database className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-textPrimary">
                  Local Storage &amp; Privacy
                </h2>
                <p className="text-xs text-textSecondary">
                  All games, evaluations, and AI replies stay in browser IndexedDB.
                </p>
              </div>
            </div>

            {stats && (
              <div className="grid grid-cols-3 gap-2 tabular-nums sm:grid-cols-5 lg:grid-cols-3">
                {[
                  { label: 'Games', value: stats.games },
                  { label: 'Analyses', value: stats.analyses },
                  { label: 'Positions', value: stats.positionCache },
                  { label: 'AI Replies', value: stats.aiCache },
                  { label: 'Puzzles', value: stats.puzzles },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-control border border-borderSubtle bg-canvas/60 px-2.5 py-2"
                  >
                    <p className="text-[11px] text-textSecondary">{item.label}</p>
                    <p className="mt-0.5 text-base font-semibold text-textPrimary">{item.value}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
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
                <HardDrive className="h-3.5 w-3.5" />
                Persistent Storage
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
                Clear Cache
              </Button>

              {!confirmClearAll ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="border border-classification-blunder/30 text-classification-blunder hover:bg-classification-blunder/10 hover:text-classification-blunder"
                  onClick={() => setConfirmClearAll(true)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete All Data
                </Button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="border border-classification-blunder bg-classification-blunder/15 text-classification-blunder hover:bg-classification-blunder/25"
                    onClick={async () => {
                      await clearAllLocalData();
                      await refreshStats();
                      setConfirmClearAll(false);
                      setStorageNotice('All local IndexedDB data deleted.');
                    }}
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    Confirm Delete
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmClearAll(false)}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </div>

            {storageNotice && (
              <p className="rounded-control border border-accentPrimary/30 bg-accentPrimary/10 px-3 py-2 text-xs text-accentPrimary">
                {storageNotice}
              </p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
