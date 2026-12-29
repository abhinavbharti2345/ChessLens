import { describe, expect, it, vi } from 'vitest';
import {
  EngineResourceCoordinator,
  computeEngineResourcePlan,
} from './resourceManager';

describe('EngineResourceManager', () => {
  it('keeps the coach budget reserved until all active requests release it', () => {
    const coordinator = new EngineResourceCoordinator();
    const first = coordinator.beginCoachRequest();
    const second = coordinator.beginCoachRequest();
    first();
    first();
    expect(coordinator.hasCoachRequest()).toBe(true);
    second();
    expect(coordinator.hasCoachRequest()).toBe(false);
  });

  it('allocates N x 1t dynamic queue for batch review without oversubscribing hardware or full-WASM memory', () => {
    const balanced32 = computeEngineResourcePlan({
      mode: 'balanced',
      taskType: 'review',
      hardwareConcurrency: 32,
      deviceMemoryGB: 16,
      crossOriginIsolated: true,
      engineVariant: 'lite',
    });
    expect(balanced32.threadsPerWorker).toBe(1);
    expect(balanced32.workerCount).toBe(8);
    expect(balanced32.scheduling).toBe('forward-chunks');

    const max32 = computeEngineResourcePlan({
      mode: 'maximum',
      taskType: 'review',
      hardwareConcurrency: 32,
      deviceMemoryGB: 16,
      crossOriginIsolated: true,
      engineVariant: 'lite',
    });
    expect(max32.workerCount).toBe(12);
    expect(max32.threadsPerWorker).toBe(1);

    const full8gb = computeEngineResourcePlan({
      mode: 'maximum',
      taskType: 'review',
      hardwareConcurrency: 32,
      deviceMemoryGB: 8,
      crossOriginIsolated: true,
      engineVariant: 'full',
    });
    expect(full8gb.workerCount).toBeLessThanOrEqual(4);
    expect(full8gb.totalEstimatedMemoryMb).toBeLessThanOrEqual(700);
  });

  it('allocates multi-threaded single worker for interactive tasks when crossOriginIsolated', () => {
    const livePerf = computeEngineResourcePlan({
      mode: 'performance',
      taskType: 'live',
      hardwareConcurrency: 16,
      deviceMemoryGB: 16,
      crossOriginIsolated: true,
      engineVariant: 'lite',
    });
    expect(livePerf.workerCount).toBe(1);
    expect(livePerf.threadsPerWorker).toBe(4);
    expect(livePerf.scheduling).toBe('single');

    const liveNoSab = computeEngineResourcePlan({
      mode: 'maximum',
      taskType: 'live',
      hardwareConcurrency: 16,
      deviceMemoryGB: 16,
      crossOriginIsolated: false,
      engineVariant: 'lite',
    });
    expect(liveNoSab.threadsPerWorker).toBe(1);
  });

  it('prevents live analysis from competing with high-priority review or play-bot tasks', () => {
    const coord = new EngineResourceCoordinator();
    const stopLive = vi.fn();
    const stopReview = vi.fn();

    const livePlan = computeEngineResourcePlan({
      mode: 'balanced',
      taskType: 'live',
      hardwareConcurrency: 16,
      deviceMemoryGB: 16,
      crossOriginIsolated: true,
      engineVariant: 'lite',
    });
    const reviewPlan = computeEngineResourcePlan({
      mode: 'balanced',
      taskType: 'review',
      hardwareConcurrency: 16,
      deviceMemoryGB: 16,
      crossOriginIsolated: true,
      engineVariant: 'lite',
    });
    const botPlan = computeEngineResourcePlan({
      mode: 'balanced',
      taskType: 'play-bot',
      hardwareConcurrency: 16,
      deviceMemoryGB: 16,
      crossOriginIsolated: true,
      engineVariant: 'lite',
    });

    coord.acquire('live', livePlan, stopLive);
    expect(coord.getActiveTasks()).toEqual(['live']);

    const revToken = coord.acquire('review', reviewPlan, stopReview);
    expect(stopLive).toHaveBeenCalledTimes(1);
    expect(coord.getActiveTasks()).toEqual(['review']);

    coord.acquire('play-bot', botPlan);
    expect(stopReview).toHaveBeenCalledTimes(1);
    expect(coord.getActiveTasks()).toEqual(['play-bot']);

    // Releasing an evicted token must not drop the new active task
    coord.release('review', revToken);
    expect(coord.getActiveTasks()).toEqual(['play-bot']);
  });
});
