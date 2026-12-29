import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createTelemetry } from '../../tools/benchmark-monitor/adapters/telemetry.mjs';
import { withChrome } from './chrome-session.mjs';

const [chrome, origin = 'http://127.0.0.1:5196'] = process.argv.slice(2);
if (!chrome) throw new Error('Supply a Chrome executable path and optional Vite origin.');

const corpus = JSON.parse(
  await readFile(new URL('../fixtures/accuracy-audit-corpus.json', import.meta.url), 'utf8')
);
const shortFixture = corpus.find((entry) => entry.id === 'endgame_promotion_checkmate');
const operaPgn = await readFile(
  new URL('./phase6b/fixtures/morphy-opera-1858.pgn', import.meta.url),
  'utf8'
);

const telemetry = createTelemetry({
  benchmark: 'Phase 6C Real-Browser Integration Verification',
  benchmarkType: 'review',
  phase: 'Phase 6C',
  total: 6,
  agent: process.env.CHESSLENS_BENCHMARK_AGENT || 'AGY',
});

function installObservers() {
  window.reviewNativeFinished = 0;
  window.reviewNativeSearches = 0;
  window.reviewFallbackInjected = false;
  window.reviewWasmWorkers = 0;

  const emit = (event) => window.reviewBenchmarkEvent?.(JSON.stringify(event));
  const standardFetch = window.fetch.bind(window);
  window.fetch = async (resource, init) => {
    const url = typeof resource === 'string' ? resource : resource.url;
    const isSlot = /\/engine\/review\/[a-f0-9-]+\/\d+$/.test(url) && init?.method === 'POST';
    if (isSlot && window.reviewFailNative && window.reviewNativeFinished > 0) {
      window.reviewFallbackInjected = true;
      throw new Error('Phase 6C injected native transport failure');
    }
    const response = await standardFetch(resource, init);
    if (isSlot && response.ok && response.body) {
      const key = url.split('/').at(-1);
      const reader = response.clone().body.getReader();
      const decoder = new TextDecoder();
      void (async () => {
        let buffer = '';
        while (true) {
          const item = await reader.read();
          if (item.done) return;
          buffer += decoder.decode(item.value, { stream: true });
          const events = buffer.split('\n\n');
          buffer = events.pop() ?? '';
          for (const event of events) {
            const [name, data] = event.split('\n');
            if (name === 'event: search' && data) {
              window.reviewNativeSearches++;
              const info = JSON.parse(data.slice(6));
              emit({
                event: 'component_start',
                component: 'stockfish',
                status: 'active',
                from: 'fastapi',
                to: 'stockfish',
                pid: info.pid,
                config: info.config,
                message: `Native slot ${key} searching`,
              });
            }
            if (name === 'event: result') {
              window.reviewNativeFinished++;
              emit({
                event: 'component_done',
                component: 'stockfish',
                status: 'idle',
                message: `Native slot ${key} finished`,
              });
            }
          }
        }
      })().catch(() => {});
    }
    return response;
  };

  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      window.reviewWasmWorkers++;
    }
  };
}

try {
  telemetry.runStart({
    config: {
      origin,
      shortFixture: shortFixture.id,
      longFixture: 'morphy-opera-1858',
      conservativePowerMode: 'eco',
    },
  });

  // Block 1: Native Fixed, Restore, Cancel mid-Opera, Recover on 33-ply Opera, and Native -> WASM fallback
  await withChrome(chrome, async (page) => {
    await page.call('Runtime.addBinding', { name: 'reviewBenchmarkEvent' });
    await page.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installObservers})()` });

    let currentVariant = '';
    page.on('Runtime.bindingCalled', ({ name, payload }) => {
      if (name === 'reviewBenchmarkEvent' && currentVariant) {
        const { event, ...fields } = JSON.parse(payload);
        telemetry.emit(event, { ...fields, variant: currentVariant });
      }
    });

    await page.navigate(origin);

    const gameIds = await page.evaluate(
      async (shortPgn, longPgn) => {
        const { db } = await import('/src/database/db.ts');
        await db.positionCache.clear();
        await db.analyses.clear();
        const shortNative = await db.games.add({
          pgn: shortPgn,
          source: 'pgn',
          initialFen: '',
          whiteName: 'P6C Short W',
          blackName: 'P6C Short B',
          result: '1-0',
          playedAt: Date.now(),
          importedAt: Date.now(),
          tags: [],
        });
        const operaGame = await db.games.add({
          pgn: longPgn,
          source: 'pgn',
          initialFen: '',
          whiteName: 'Paul Morphy',
          blackName: 'Duke / Isouard',
          result: '1-0',
          playedAt: Date.now(),
          importedAt: Date.now(),
          tags: [],
        });
        const fallbackGame = await db.games.add({
          pgn: shortPgn,
          source: 'pgn',
          initialFen: '',
          whiteName: 'Fallback W',
          blackName: 'Fallback B',
          result: '1-0',
          playedAt: Date.now(),
          importedAt: Date.now(),
          tags: [],
        });
        return { shortNative, operaGame, fallbackGame };
      },
      [shortFixture.pgn, operaPgn]
    );

    const startReview = (backend, mode, { variant = 'lite', restore = false } = {}) =>
      page.evaluate(
        async (selectedBackend, selectedMode, selectedVariant, shouldRestore) => {
          const findBtn = (text) =>
            [...document.querySelectorAll('button')].find((b) => b.innerText.includes(text));
          const deadline = performance.now() + 12_000;
          let backendSelect;
          while (performance.now() < deadline) {
            backendSelect = [...document.querySelectorAll('select')].find((s) =>
              [...s.options].some(
                (o) => o.value === 'native' && (selectedBackend === 'wasm' || !o.disabled)
              )
            );
            if (backendSelect && findBtn('Start Game Review')) break;
            await new Promise((r) => setTimeout(r, 30));
          }
          if (!backendSelect) throw new Error('Setup controls did not become ready');
          backendSelect.value = selectedBackend;
          backendSelect.dispatchEvent(new Event('change', { bubbles: true }));

          await new Promise((r) => setTimeout(r, 50));
          // Always pick conservative Eco budget when native or CPU settings visible
          const budgetSelect = [...document.querySelectorAll('select')].find((s) =>
            [...s.options].some((o) => o.value === 'eco')
          );
          if (budgetSelect) {
            budgetSelect.value = 'eco';
            budgetSelect.dispatchEvent(new Event('change', { bubbles: true }));
          }

          const modelBtn = findBtn(selectedVariant === 'full' ? 'SF 19 Full' : 'SF 19 Lite');
          if (modelBtn) modelBtn.click();

          findBtn(selectedMode === 'adaptive' ? 'Adaptive Two-Pass' : 'Fixed Depth')?.click();
          const actionBtn = findBtn(
            shouldRestore ? 'Restore saved review' : 'Start Game Review'
          );
          if (!actionBtn) throw new Error(`Missing start/restore button: ${document.body.innerText}`);
          actionBtn.click();
        },
        [backend, mode, variant, restore],
        15_000
      );

    const waitCompletion = (gameId, expectRestore = false, timeoutMs = 120_000) =>
      page.evaluate(
        async (id, restoring, limit) => {
          const { db } = await import('/src/database/db.ts');
          const deadline = performance.now() + limit;
          while (performance.now() < deadline) {
            const text = document.body.innerText;
            const err = document.querySelector('p[role="alert"]')?.textContent;
            if (err && !text.includes('Analyzing Game')) throw new Error(`UI alert: ${err}`);
            const isRestored = text.includes('Restored');
            if (text.includes('Re-Analyze') && (!restoring || isRestored)) {
              const saved = await db.analyses.get(id);
              if (!saved?.provenance) throw new Error('Finished without provenance');
              return {
                plies: saved.plies,
                provenance: saved.provenance,
                whiteAccuracy: saved.whiteAccuracy,
                blackAccuracy: saved.blackAccuracy,
                restored: isRestored,
                notice: document.querySelector('[role="status"]')?.textContent ?? null,
                nativeSearches: window.reviewNativeSearches,
                failureInjected: window.reviewFallbackInjected,
                hasEngineLabel: text.includes(saved.provenance.engine.label),
              };
            }
            await new Promise((r) => setTimeout(r, 40));
          }
          throw new Error(`Timed out waiting for review completion: ${document.body.innerText.slice(0, 400)}`);
        },
        [gameId, expectRestore, timeoutMs],
        timeoutMs + 5_000
      );

    // 1. Native Fixed + 2. Restore Saved Review
    currentVariant = 'native-fixed';
    telemetry.caseStart({ caseId: 1, variant: currentVariant });
    await page.navigate(`${origin}/review/${gameIds.shortNative}`);
    await page.evaluate(() => { window.reviewNativeSearches = 0; window.reviewNativeFinished = 0; });
    await startReview('native', 'fixed');
    const nativeFixed = await waitCompletion(gameIds.shortNative);
    assert.equal(nativeFixed.plies.length, 13);
    assert.equal(nativeFixed.provenance.engine.source, 'native');
    assert.equal(nativeFixed.provenance.workers, 2);
    assert(nativeFixed.nativeSearches > 0 && nativeFixed.hasEngineLabel);
    telemetry.caseDone({ caseId: 1, variant: currentVariant });
    console.log('1) native-fixed passed:', nativeFixed.provenance.workers, 'workers,', nativeFixed.plies.length, 'plies');

    currentVariant = 'native-restore';
    telemetry.caseStart({ caseId: 2, variant: currentVariant });
    await page.navigate(`${origin}/review/${gameIds.shortNative}`);
    await page.evaluate(() => { window.reviewNativeSearches = 0; });
    await startReview('native', 'fixed', { restore: true });
    const restored = await waitCompletion(gameIds.shortNative, true);
    assert.equal(restored.restored, true);
    assert.equal(restored.nativeSearches, 0);
    telemetry.caseDone({ caseId: 2, variant: currentVariant });
    console.log('2) native-restore passed (0 engine calls)');

    // 3. Cancel mid-review on 33-ply Opera Game & 4. Recover after cancellation to full completion
    currentVariant = 'opera-cancel-midrun';
    telemetry.caseStart({ caseId: 3, variant: currentVariant });
    await page.navigate(`${origin}/review/${gameIds.operaGame}`);
    await page.evaluate(async () => {
      const { db } = await import('/src/database/db.ts');
      await db.positionCache.clear();
      window.reviewNativeSearches = 0;
      window.reviewNativeFinished = 0;
    });
    await startReview('native', 'adaptive');
    const cancelledCleanly = await page.evaluate(async (id) => {
      const { db } = await import('/src/database/db.ts');
      const deadline = performance.now() + 15_000;
      while (performance.now() < deadline) {
        if (window.reviewNativeSearches > 0) {
          const cancelBtn = [...document.querySelectorAll('button')].find((b) =>
            /cancel|stop/i.test(b.innerText)
          );
          if (cancelBtn) {
            cancelBtn.click();
            await new Promise((r) => setTimeout(r, 600));
            return (
              !document.body.innerText.includes('Analyzing Game') &&
              Boolean([...document.querySelectorAll('button')].find((b) => b.innerText.includes('Start Game Review'))) &&
              !(await db.analyses.get(id))
            );
          }
        }
        await new Promise((r) => setTimeout(r, 15));
      }
      return false;
    }, [gameIds.operaGame]);
    assert.equal(cancelledCleanly, true, 'Mid-review cancellation failed or left partial state');
    telemetry.caseDone({ caseId: 3, variant: currentVariant });
    console.log('3) opera-cancel-midrun passed (returned to setup, no partial analysis saved)');

    currentVariant = 'opera-recover-after-cancel';
    telemetry.caseStart({ caseId: 4, variant: currentVariant });
    await page.evaluate(() => { window.reviewNativeSearches = 0; window.reviewNativeFinished = 0; });
    await startReview('native', 'adaptive');
    const operaFull = await waitCompletion(gameIds.operaGame, false, 120_000);
    assert.equal(operaFull.plies.length, 33);
    assert.equal(operaFull.provenance.mode, 'adaptive');
    assert.equal(operaFull.provenance.engine.source, 'native');
    assert.equal(operaFull.plies.at(-1).evalAfter.isCheckmate, true);
    assert(operaFull.plies.some((p) => p.passUsed === 2), 'Expected adaptive Pass 2 on 33-ply Opera Game');
    telemetry.caseDone({ caseId: 4, variant: currentVariant });
    console.log('4) opera-recover-after-cancel passed (33 plies, adaptive Pass 2 + Rd8# checkmate)');

    // 5. Native failure mid-review -> full WASM fallback
    currentVariant = 'native-to-wasm-fallback';
    telemetry.caseStart({ caseId: 5, variant: currentVariant });
    await page.navigate(`${origin}/review/${gameIds.fallbackGame}`);
    await page.evaluate(async () => {
      const { db } = await import('/src/database/db.ts');
      await db.positionCache.clear();
      window.reviewNativeSearches = 0;
      window.reviewNativeFinished = 0;
      window.reviewFailNative = true;
    });
    await startReview('native', 'adaptive', { variant: 'lite' });
    const fallback = await waitCompletion(gameIds.fallbackGame);
    assert.equal(fallback.failureInjected, true);
    assert.match(fallback.notice ?? '', /Restarted the entire review with WASM/);
    assert.match(fallback.provenance.engine.source, /^wasm/);
    assert.equal(fallback.plies.length, 13);
    telemetry.caseDone({ caseId: 5, variant: currentVariant });
    console.log('5) native-to-wasm-fallback passed:', fallback.provenance.engine.source);
  });

  // Block 2: Fresh Chrome profile to verify WASM Engine Switching (Lite vs Full) & Mode Switching (Fixed vs Adaptive)
  await withChrome(chrome, async (page) => {
    await page.navigate(origin);
    const switchGameId = await page.evaluate(async (pgn) => {
      const { db } = await import('/src/database/db.ts');
      return db.games.add({
        pgn,
        source: 'pgn',
        initialFen: '',
        whiteName: 'WASM Switch W',
        blackName: 'WASM Switch B',
        result: '1-0',
        playedAt: Date.now(),
        importedAt: Date.now(),
        tags: [],
      });
    }, [shortFixture.pgn]);

    telemetry.caseStart({ caseId: 6, variant: 'wasm-full-switching' });
    await page.navigate(`${origin}/review/${switchGameId}`);
    await page.evaluate(async () => {
      // Conservative WASM worker budget so Full NNUE runs comfortably within free RAM
      const { useSettingsStore } = await import('/src/stores/useSettingsStore.ts');
      useSettingsStore.getState().setPowerMode('eco');
      const findBtn = (text) =>
        [...document.querySelectorAll('button')].find((b) => b.innerText.includes(text));
      const deadline = performance.now() + 10_000;
      while (performance.now() < deadline && !findBtn('SF 19 Full')) {
        await new Promise((r) => setTimeout(r, 25));
      }
      const backendSelect = [...document.querySelectorAll('select')].find((s) =>
        [...s.options].some((o) => o.value === 'wasm')
      );
      if (backendSelect) {
        backendSelect.value = 'wasm';
        backendSelect.dispatchEvent(new Event('change', { bubbles: true }));
      }
      findBtn('SF 19 Full').click();
      findBtn('Fixed Depth').click();
      findBtn('Start Game Review').click();
    });

    const fullResult = await page.evaluate(async (id) => {
      const { db } = await import('/src/database/db.ts');
      const deadline = performance.now() + 120_000;
      while (performance.now() < deadline) {
        if (document.body.innerText.includes('Re-Analyze')) {
          return await db.analyses.get(id);
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('WASM Full review timed out');
    }, [switchGameId], 125_000);

    assert.equal(fullResult.engineVariant, 'full');
    assert.match(fullResult.provenance.engine.network, /^nn-1a298aa575a0\.nnue@sha256:/);
    assert.equal(fullResult.provenance.mode, 'fixed');
    assert.equal(fullResult.plies.length, 13);

    // Reload to reset store to Lite, then click 'Restore saved review' -> must reject Full review and keep setup open with notice
    await page.navigate(`${origin}/review/${switchGameId}`);
    const switchNotice = await page.evaluate(async () => {
      const findBtn = (text) =>
        [...document.querySelectorAll('button')].find((b) => b.innerText.includes(text));
      const deadline = performance.now() + 10_000;
      while (performance.now() < deadline && !findBtn('Restore saved review')) {
        await new Promise((r) => setTimeout(r, 25));
      }
      findBtn('Restore saved review').click();
      await new Promise((r) => setTimeout(r, 150));
      return {
        notice: document.querySelector('[role="status"]')?.textContent ?? null,
        stillInSetup: Boolean(findBtn('Start Game Review')),
      };
    });
    assert.equal(switchNotice.stillInSetup, true, 'Lite mode must stay in setup when rejecting saved Full review');
    assert.match(switchNotice.notice ?? '', /different engine or search configuration/);
    telemetry.caseDone({ caseId: 6, variant: 'wasm-full-switching' });
    console.log('6) wasm-full & engine-variant switching passed');
  });

  telemetry.runDone();
  console.log('ALL 6 REAL-BROWSER PHASE 6C VERIFICATION SCENARIOS PASSED.');
} catch (error) {
  telemetry.runFailed({ message: error instanceof Error ? error.message : String(error) });
  throw error;
}
