import type { EngineIdentity, IEngineAdapter } from '@chesslens/engine-core';
import type { EngineVariant } from '@chesslens/shared-types';
import { APP_ENV } from '@/config/env';
import { NativeStockfishAdapter, type NativeSearchStart } from './NativeStockfishAdapter';
import { StockfishWasmAdapter } from './StockfishWasmAdapter';

type WasmSource = 'wasm-st' | 'wasm-mt';

// Fingerprints of the shipped loader and module. The module fingerprint also pins
// the exact embedded Lite network, even when two networks use the same filename.
const WASM_ASSETS = {
  lite: {
    'wasm-st': ['273b210e97cb93ac83f41938dc0919187701ef5c01aae3127e2895bbdf7a49dd', 'ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de'],
    'wasm-mt': ['35a021fefabdb586670dd8cf87f3349dc34a2618ad9e55fe44606db70e4731f0', 'ddf06cdaf0b8e35c11b40530e44db96c2a99c9029c8d621dd9fca97e4872770c'],
  },
  full: {
    'wasm-st': ['2ce6095db56ede432813f9e84eedbc0ef4f7eac2ba68e9fa3dc155723223674a', '991bede2f253ebb08ff01fcc48270f4b9c8e66b12d5bd5f8d6f52eb3e3b3a740'],
    'wasm-mt': ['13177a532875fc6490c942611688a471211c1ccf0f7b534731ec9ac719458af4', 'a599d78d72e0722d8895be84aca8b492d12e8bba3cdfcbcbc4a64017888c6667'],
  },
} as const;

export function wasmIdentity(source: WasmSource, variant: EngineVariant): EngineIdentity {
  const [loader, module] = WASM_ASSETS[variant][source];
  const file = variant === 'full' ? 'nn-1a298aa575a0.nnue' : 'nn-61e7af4bb97d.nnue';
  return {
    source,
    build: `sha256:${loader}:${module}`,
    network: `${file}@sha256:${module}`,
    label: `Stockfish 19 WASM ${variant === 'full' ? 'Full' : 'Lite'} (${source === 'wasm-mt' ? 'MT' : 'ST'})`,
  };
}

type AdapterOptions =
  | { backend: 'wasm'; source: WasmSource; variant: EngineVariant }
  | { backend: 'native'; review?: { id: string; slot: number }; bot?: { id: string; bot: true };
      onSearchStart?: (start: NativeSearchStart) => void };

export function createEngineAdapter(options: AdapterOptions): IEngineAdapter {
  return options.backend === 'native'
    ? new NativeStockfishAdapter(options.onSearchStart, options.bot ?? options.review)
    : new StockfishWasmAdapter(options.source, options.variant);
}

type NativeIdentity = { identity: EngineIdentity; hashMb: number; threads: number };
type NativePlan = NativeIdentity & { workers: number };

export class NativeReviewBusyError extends Error {}
export class NativeReviewReleaseError extends Error {}

function nativeLeaseUrl(purpose: 'review' | 'bot' = 'review'): string {
  const base = new URL(APP_ENV.apiBaseUrl, window.location.href);
  if (!APP_ENV.enableNativeEngine || !['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) {
    throw new Error('Native Stockfish is available through the opt-in localhost API.');
  }
  return `${base.href.replace(/\/$/, '')}/engine/${purpose}`;
}

export async function nativeReviewAvailable(signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`${nativeLeaseUrl()}/available`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(3_000)]),
    });
    return response.ok && (await response.json() as { available: boolean }).available;
  } catch {
    return false;
  }
}

async function requestNativeInfo<T extends NativeIdentity>(
  url: string, method: 'GET' | 'POST', signal: AbortSignal,
): Promise<T> {
  const response = await fetch(url, {
    method, signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]),
  });
  if (!response.ok) {
    const message = (await response.json().catch(() => ({})) as { detail?: string }).detail;
    if (response.status === 409) throw new NativeReviewBusyError(message ?? 'The local engine is busy.');
    throw new Error(message ?? 'Native review is unavailable.');
  }
  return response.json() as Promise<T>;
}

export async function describeNativeReview(signal: AbortSignal): Promise<NativeIdentity> {
  return requestNativeInfo(`${nativeLeaseUrl()}/identity`, 'GET', signal);
}

async function openLease(purpose: 'bot' | 'review', workers: number, signal: AbortSignal) {
  const id = crypto.randomUUID();
  const url = `${nativeLeaseUrl(purpose)}/${id}`;
  const close = async (requireRelease = false) => {
    try {
      const response = await fetch(url, { method: 'DELETE', keepalive: true, signal: AbortSignal.timeout(7_000) });
      if (!response.ok) throw new Error(`Native engine release returned HTTP ${response.status}.`);
    } catch (error) {
      // The lease is also reclaimed on the backend if the tab or connection is lost.
      console.warn('Native engine release request did not complete.', error);
      if (requireRelease) {
        throw new NativeReviewReleaseError('Could not confirm native engine release. Retry the review after the local engine is available.');
      }
    }
  };
  try {
    const plan = await requestNativeInfo<NativePlan>(purpose === 'bot' ? url : `${url}?workers=${workers}`, 'POST', signal);
    signal.throwIfAborted();
    return { ...plan, close, id, url };
  } catch (error) {
    await close();
    throw error;
  }
}

export async function openNativeReview(workers: number, signal: AbortSignal) {
  const { id, close, identity, threads, hashMb, workers: count } = await openLease('review', workers, signal);
  return {
    close: () => close(true), identity, threads, hashMb, workers: count,
    create: (slot: number, onSearchStart?: (start: NativeSearchStart) => void): IEngineAdapter =>
      createEngineAdapter({ backend: 'native', review: { id, slot }, onSearchStart }),
  };
}

export async function openNativeBot(signal: AbortSignal, onSearchStart?: (start: NativeSearchStart) => void) {
  const lease = await openLease('bot', 1, signal);
  if (lease.workers !== 1 || lease.threads !== 1 || lease.hashMb !== 32) {
    await lease.close();
    throw new Error('The native bot requires one worker, one thread and 32 MiB hash.');
  }
  const adapter = createEngineAdapter({ backend: 'native', bot: { id: lease.id, bot: true }, onSearchStart });
  const heartbeat = setInterval(() => {
    void fetch(`${lease.url}/renew`, { method: 'POST', signal: AbortSignal.timeout(5000) })
      .then(response => {
        if (!response.ok) console.warn('Native bot session renewal failed.', response.status);
      }).catch(error => console.warn('Native bot session renewal failed.', error));
  }, 15000);
  return { adapter, identity: lease.identity, close: () => {
    clearInterval(heartbeat);
    adapter.dispose();
    return lease.close();
  } };
}
