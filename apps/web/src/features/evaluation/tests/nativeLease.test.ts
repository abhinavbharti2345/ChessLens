// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { NativeReviewReleaseError, openNativeBot, openNativeReview } from '../services/engineAdapterFactory';

vi.mock('@/config/env', () => ({
  APP_ENV: { enableNativeEngine: true, apiBaseUrl: 'http://127.0.0.1:8027/api/v1' },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('surfaces a failed review release instead of reporting a successful cleanup', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('window', { location: { href: 'http://127.0.0.1:5197/review/1' } });
  const fetch = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ workers: 1, threads: 1, hashMb: 32 }) })
    .mockResolvedValueOnce({ ok: false, status: 503 });
  vi.stubGlobal('fetch', fetch);
  const review = await openNativeReview(1, new AbortController().signal);
  await expect(review.close()).rejects.toBeInstanceOf(NativeReviewReleaseError);
  expect(fetch.mock.calls[1]![1]).toMatchObject({ method: 'DELETE' });
});

it('reports a failed native DELETE and stops session renewal', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const clear = vi.spyOn(globalThis, 'clearInterval');
  const fetch = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ workers: 1, threads: 1, hashMb: 32 }) })
    .mockResolvedValueOnce({ ok: false, status: 503 });
  vi.stubGlobal('window', { location: { href: 'http://127.0.0.1:5197/play' } });
  vi.stubGlobal('fetch', fetch);
  const lease = await openNativeBot(new AbortController().signal);
  await lease.close();
  expect(clear).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1]![0]).toEqual(fetch.mock.calls[0]![0]);
  expect(fetch.mock.calls[1]![1]).toMatchObject({ method: 'DELETE', keepalive: true });
  expect(warn).toHaveBeenCalledWith('Native engine release request did not complete.',
    expect.objectContaining({ message: 'Native engine release returned HTTP 503.' }));
});
