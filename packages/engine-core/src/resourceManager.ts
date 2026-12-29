import type { EngineVariant } from '@chesslens/shared-types';

export type EnginePowerMode = 'eco' | 'balanced' | 'performance' | 'maximum';

export type EngineTaskType = 'review' | 'live' | 'play-bot';

export interface EnginePowerModeInfo {
  id: EnginePowerMode;
  label: string;
  description: string;
}

export const ENGINE_POWER_MODES: ReadonlyArray<EnginePowerModeInfo> = [
  { id: 'eco', label: 'Eco', description: 'Low CPU & battery usage (1-2 workers)' },
  { id: 'balanced', label: 'Balanced', description: 'Optimal speed-to-CPU efficiency' },
  { id: 'performance', label: 'Performance', description: 'High throughput for faster reviews' },
  { id: 'maximum', label: 'Maximum', description: 'Peak batch throughput (up to 12 workers)' },
];

export interface ResourcePlanInput {
  mode: EnginePowerMode;
  taskType: EngineTaskType;
  hardwareConcurrency: number;
  deviceMemoryGB: number | null;
  crossOriginIsolated: boolean;
  engineVariant: EngineVariant;
  positionCount?: number;
}

export interface EngineResourcePlan {
  mode: EnginePowerMode;
  taskType: EngineTaskType;
  workerCount: number;
  threadsPerWorker: number;
  totalThreads: number;
  hashMbPerWorker: number;
  totalEstimatedMemoryMb: number;
  scheduling: 'forward-chunks' | 'single';
}

/**
 * Computes hardware-aware worker, thread, and hash allocations grounded in
 * Ryzen 9 9955HX WASM throughput benchmarks:
 * - Batch `review` maximizes throughput using N x 1-thread workers (up to 12 on lite).
 * - Interactive `live` and `play-bot` use 1 worker with multi-threading when COOP/COEP allows.
 */
export function computeEngineResourcePlan(input: ResourcePlanInput): EngineResourcePlan {
  const cores = Math.max(1, Math.floor(input.hardwareConcurrency || 2));
  const memGb = input.deviceMemoryGB && input.deviceMemoryGB > 0 ? input.deviceMemoryGB : 8;
  const isFull = input.engineVariant === 'full';
  const wasmFootprintMb = isFull ? 110 : 12;

  if (input.taskType === 'review') {
    let targetWorkers: number;
    let hashMbPerWorker: number;

    switch (input.mode) {
      case 'eco':
        targetWorkers = Math.min(2, Math.max(1, Math.floor(cores / 8)));
        hashMbPerWorker = 16;
        break;
      case 'balanced':
        targetWorkers = Math.min(8, Math.max(2, Math.floor(cores / 4)));
        hashMbPerWorker = 32;
        break;
      case 'performance':
        targetWorkers = Math.min(10, Math.max(3, Math.floor(cores / 3)));
        hashMbPerWorker = 32;
        break;
      case 'maximum':
        targetWorkers = Math.min(12, Math.max(4, Math.floor(cores * 0.4)));
        hashMbPerWorker = 48;
        break;
    }

    // Never oversubscribe available logical threads or browser WASM memory budget
    targetWorkers = Math.min(targetWorkers, Math.max(1, cores - 1 || 1));
    if (isFull) {
      const maxFullByMem = Math.max(1, Math.min(4, Math.floor(memGb / 2)));
      targetWorkers = Math.min(targetWorkers, maxFullByMem);
    } else {
      // Keep total Lite pool footprint + hash under ~1.2 GB even on low-RAM devices
      const maxBudgetMb = Math.min(1200, Math.max(128, memGb * 1024 * 0.12));
      const perWorkerMb = wasmFootprintMb + hashMbPerWorker;
      const maxByMem = Math.max(1, Math.floor(maxBudgetMb / perWorkerMb));
      targetWorkers = Math.min(targetWorkers, maxByMem);
    }

    if (input.positionCount !== undefined && input.positionCount > 0) {
      targetWorkers = Math.min(targetWorkers, input.positionCount);
    }

    const workerCount = Math.max(1, targetWorkers);
    return {
      mode: input.mode,
      taskType: input.taskType,
      workerCount,
      threadsPerWorker: 1,
      totalThreads: workerCount,
      hashMbPerWorker,
      totalEstimatedMemoryMb: workerCount * (wasmFootprintMb + hashMbPerWorker),
      scheduling: 'forward-chunks',
    };
  }

  // Interactive single-position tasks (`live` or `play-bot`)
  const canMt = input.crossOriginIsolated;
  let threads = 1;
  if (canMt) {
    switch (input.mode) {
      case 'eco':
        threads = 1;
        break;
      case 'balanced':
        threads = Math.min(2, Math.max(1, Math.floor(cores / 4)));
        break;
      case 'performance':
        threads = Math.min(4, Math.max(2, Math.floor(cores / 3)));
        break;
      case 'maximum':
        threads = Math.min(6, Math.max(2, Math.floor(cores / 4)));
        break;
    }
  }

  const hashMbPerWorker =
    input.taskType === 'play-bot'
      ? input.mode === 'eco'
        ? 16
        : 32
      : input.mode === 'eco'
        ? 32
        : input.mode === 'balanced'
          ? 64
          : 128;

  return {
    mode: input.mode,
    taskType: input.taskType,
    workerCount: 1,
    threadsPerWorker: threads,
    totalThreads: threads,
    hashMbPerWorker,
    totalEstimatedMemoryMb: wasmFootprintMb + hashMbPerWorker,
    scheduling: 'single',
  };
}

interface ActiveTaskEntry {
  token: number;
  taskType: EngineTaskType;
  totalThreads: number;
  abort?: () => void;
}

/**
 * Coordinates active engine tasks across Live Analysis, Game Review, and Play Bot
 * to prevent CPU/memory oversubscription and background worker interference.
 */
export class EngineResourceCoordinator {
  private nextToken = 1;
  private active = new Map<EngineTaskType, ActiveTaskEntry>();
  private coachRequests = 0;

  beginCoachRequest(): () => void {
    this.coachRequests++;
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.coachRequests--;
    };
  }

  hasCoachRequest(): boolean {
    return this.coachRequests > 0;
  }

  acquire(
    taskType: EngineTaskType,
    plan: EngineResourcePlan,
    onYield?: () => void
  ): number {
    // High-priority foreground tasks abort background live analysis so they don't compete
    if (taskType === 'review' || taskType === 'play-bot') {
      const liveEntry = this.active.get('live');
      if (liveEntry) {
        liveEntry.abort?.();
        this.active.delete('live');
      }
      const otherHeavy: EngineTaskType = taskType === 'review' ? 'play-bot' : 'review';
      const otherEntry = this.active.get(otherHeavy);
      if (otherEntry) {
        otherEntry.abort?.();
        this.active.delete(otherHeavy);
      }
    }

    const existing = this.active.get(taskType);
    if (existing) {
      existing.abort?.();
    }

    const token = this.nextToken++;
    this.active.set(taskType, {
      token,
      taskType,
      totalThreads: plan.totalThreads,
      abort: onYield,
    });
    return token;
  }

  release(taskType: EngineTaskType, token: number): void {
    const entry = this.active.get(taskType);
    if (entry && entry.token === token) {
      this.active.delete(taskType);
    }
  }

  getActiveThreadUsage(): number {
    let sum = 0;
    for (const entry of this.active.values()) {
      sum += entry.totalThreads;
    }
    return sum;
  }

  getActiveTasks(): ReadonlyArray<EngineTaskType> {
    return Array.from(this.active.keys());
  }
}

export const engineResourceCoordinator = new EngineResourceCoordinator();
