import {
  computeRecommendedCapabilities,
  type EngineCapabilities,
} from '@chesslens/engine-core';

export function detectEngineCapabilities(): EngineCapabilities {
  const crossOriginIsolated =
    typeof window !== 'undefined' ? Boolean(window.crossOriginIsolated) : false;
  const sharedArrayBufferAvailable = typeof SharedArrayBuffer !== 'undefined';
  const hardwareConcurrency =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 1;
  const navWithMem =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number })
      : undefined;
  const deviceMemoryGB =
    navWithMem && typeof navWithMem.deviceMemory === 'number' ? navWithMem.deviceMemory : null;

  return computeRecommendedCapabilities({
    crossOriginIsolated,
    sharedArrayBufferAvailable,
    hardwareConcurrency,
    deviceMemoryGB,
  });
}
