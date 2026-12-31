import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createTelemetry } from '../../tools/benchmark-monitor/adapters/telemetry.mjs';
import { withChrome } from './chrome-session.mjs';

const [chrome, origin = 'http://127.0.0.1:5196'] = process.argv.slice(2);
if (!chrome) throw new Error('Supply a Chrome executable and the localhost Vite origin.');
const corpus = JSON.parse(await readFile(new URL('../fixtures/accuracy-audit-corpus.json', import.meta.url), 'utf8'));
const fixture = corpus.find((entry) => entry.id === 'endgame_promotion_checkmate');
const telemetry = createTelemetry({
  benchmark: 'Unified Game Review correctness smoke', benchmarkType: 'review',
  phase: 'Phase 6C', total: 7, agent: 'Codex',
});

function installObservers() {
  window.reviewNativeFinished = 0;
  window.reviewNativeSearches = 0;
  const emit = (event) => window.reviewBenchmarkEvent(JSON.stringify(event));
  const standardFetch = window.fetch.bind(window);
  window.fetch = async (resource, init) => {
    const url = typeof resource === 'string' ? resource : resource.url;
    const isSlot = /\/engine\/review\/[a-f0-9-]+\/\d+$/.test(url) && init?.method === 'POST';
    if (isSlot && window.reviewFailNative && window.reviewNativeFinished > 0) {
      window.reviewFallbackInjected = true;
      throw new Error('Smoke test interrupted a native review transport');
    }
    const response = await standardFetch(resource, init);
    if (isSlot && response.ok) {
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
          buffer = events.pop();
          for (const event of events) {
            const [name, data] = event.split('\n');
            if (name === 'event: search') {
              window.reviewNativeSearches++;
              const info = JSON.parse(data.slice(6));
              emit({ event: 'component_start', component: 'stockfish', status: 'active',
                from: 'fastapi', to: 'stockfish', pid: info.pid, config: info.config,
                message: `UCI review slot ${key} accepted search` });
            }
            if (name === 'event: result') {
              window.reviewNativeFinished++;
              emit({ event: 'component_done', component: 'stockfish', status: 'idle',
                message: `Native review slot ${key} produced an evaluation` });
            }
          }
        }
      })().catch((error) => {
        if (error.name !== 'AbortError') console.debug('Smoke observer stopped', error);
      });
    }
    return response;
  };
  const Worker = window.Worker;
  window.Worker = class extends Worker {
    constructor(url, options) {
      super(url, options);
      let observed = false;
      this.addEventListener('message', (event) => {
        const line = String(event.data);
        if (!observed && line.startsWith('info ') && line.includes(' pv ')) {
          observed = true;
          emit({ event: 'component_start', component: 'stockfish', status: 'active',
            from: 'orchestrator', to: 'stockfish', message: 'WASM worker emitted a principal variation' });
        }
        if (line.startsWith('bestmove ')) {
          observed = false;
          emit({ event: 'component_done', component: 'stockfish', status: 'idle',
            message: 'WASM worker completed a search' });
        }
      });
    }
  };
}

try {
  telemetry.runStart({ config: { fixture: fixture.id, depth: 18, purpose: 'correctness' } });
  let wasmAdaptiveLabels;
  let fallbackLabels;
  const runBlock = (block) => withChrome(chrome, async (page) => {
    await page.call('Runtime.addBinding', { name: 'reviewBenchmarkEvent' });
    await page.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installObservers})()` });
    let scenario;
    page.on('Runtime.bindingCalled', ({ name, payload }) => {
      if (name === 'reviewBenchmarkEvent' && scenario) {
        const { event, ...fields } = JSON.parse(payload);
        telemetry.emit(event, { ...fields, variant: scenario });
      }
    });
    await page.navigate(origin);
    const wasmFingerprints = await page.evaluate(async () => {
      const { wasmIdentity } = await import('/src/features/evaluation/services/engineAdapterFactory.ts');
      return ['lite', 'full'].flatMap((variant) => ['wasm-st', 'wasm-mt'].map((source) => ({
        variant, source, ...wasmIdentity(source, variant),
      })));
    });
    for (const entry of wasmFingerprints) {
      const name = `stockfish-19${entry.variant === 'lite' ? '-lite' : ''}${entry.source === 'wasm-st' ? '-single' : ''}`;
      const digests = [];
      for (const extension of ['js', 'wasm']) {
        const asset = new URL(`../../apps/web/public/engines/${name}.${extension}`, import.meta.url);
        const hash = createHash('sha256');
        for await (const chunk of createReadStream(asset)) hash.update(chunk);
        digests.push(hash.digest('hex'));
      }
      assert.equal(entry.build, `sha256:${digests.join(':')}`);
      assert(entry.network.includes(digests[1]));
    }
    const fixtures = await page.evaluate(async (pgn) => {
      const { db } = await import('/src/database/db.ts');
      return Promise.all(Array.from({ length: 6 }, () => db.games.add({
        pgn, source: 'pgn', initialFen: '', whiteName: 'Phase 6C White', blackName: 'Phase 6C Black',
        result: '1-0', playedAt: Date.now(), importedAt: Date.now(), tags: [],
      })));
    }, [fixture.pgn]);

    const choose = (backend, mode, restore = false) => page.evaluate(async (engine, strategy, useCache) => {
      const click = (text) => [...document.querySelectorAll('button')].find((button) => button.innerText.includes(text));
      const deadline = performance.now() + 12_000;
      let control;
      while (performance.now() < deadline) {
        control = [...document.querySelectorAll('select')].find((select) =>
          [...select.options].some((option) => option.value === 'native' && (engine === 'wasm' || !option.disabled)));
        if (control && click('Start Game Review')) break;
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      if (!control || !click('Start Game Review')) throw new Error(document.body.innerText);
      control.value = engine;
      control.dispatchEvent(new Event('change', { bubbles: true }));
      click(strategy === 'adaptive' ? 'Adaptive Two-Pass' : 'Fixed Depth').click();
      click(useCache ? 'Restore saved review' : 'Start Game Review').click();
    }, [backend, mode, restore], 15_000);

    const readResult = (gameId, expectRestore = false) => page.evaluate(async (id, restoring) => {
      const { db } = await import('/src/database/db.ts');
      const deadline = performance.now() + 75_000;
      while (performance.now() < deadline) {
        const visible = document.body.innerText;
        const error = document.querySelector('p[role="alert"]')?.textContent;
        if (error && !visible.includes('Analyzing Game')) throw new Error(error);
        const restored = visible.includes('Restored ·');
        if (visible.includes('Re-Analyze') && (!restoring || restored)) {
          const saved = await db.analyses.get(id);
          if (!saved?.provenance) throw new Error('Review UI finished without a saved provenance record');
          return {
            plies: saved.plies, provenance: saved.provenance, restored,
            notice: document.querySelector('[role="status"]')?.textContent,
            engineLabel: visible.includes(saved.provenance.engine.label),
            nativeSearches: window.reviewNativeSearches, failureInjected: window.reviewFallbackInjected,
          };
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(document.body.innerText);
    }, [gameId, expectRestore], 78_000);

    const modes = [['wasm', 'fixed'], ['wasm', 'adaptive'], ['native', 'fixed'], ['native', 'adaptive']];
    for (const [index, [backend, strategy]] of modes.entries()) {
      if (backend !== block) continue;
      scenario = `${backend}-${strategy}`;
      telemetry.caseStart({ caseId: index + 1, variant: scenario });
      await page.navigate(`${origin}/review/${fixtures[index]}`);
      await choose(backend, strategy);
      const result = await readResult(fixtures[index]);
      assert.equal(result.plies.length, 13);
      assert.equal(result.plies.at(-1).evalAfter.type, 'mate');
      assert.equal(result.plies.at(-1).evalAfter.isCheckmate, true);
      assert.equal(result.provenance.mode, strategy);
      assert.equal(result.provenance.engine.source === 'native', backend === 'native');
      assert(result.engineLabel);
      if (backend === 'wasm' && strategy === 'adaptive') {
        wasmAdaptiveLabels = result.plies.map((ply) => ply.classification);
      }
      if (strategy === 'adaptive') assert(result.plies.some((ply) => ply.passUsed === 2));
      if (backend === 'native') assert(result.nativeSearches > 0);
      telemetry.caseDone({ caseId: index + 1, variant: scenario });
      console.log(scenario, result.provenance.workers, 'workers,', result.plies.length, 'classified plies');
    }

    if (block === 'wasm') return;

    scenario = 'native-cache-restore';
    telemetry.caseStart({ caseId: 5, variant: scenario });
    await page.navigate(`${origin}/review/${fixtures[3]}`);
    await choose('native', 'adaptive', true);
    const restored = await readResult(fixtures[3], true);
    assert(restored.restored);
    assert.equal(restored.nativeSearches, 0);
    assert(await page.evaluate(() => document.body.innerText.includes('Restored')));
    telemetry.caseDone({ caseId: 5, variant: scenario });

    scenario = 'native-cancel';
    telemetry.caseStart({ caseId: 6, variant: scenario });
    await page.navigate(`${origin}/review/${fixtures[4]}`);
    await page.evaluate(async () => {
      const { db } = await import('/src/database/db.ts');
      await db.positionCache.clear();
    });
    await choose('native', 'fixed');
    const cancelled = await page.evaluate(async (gameId) => {
      const { db } = await import('/src/database/db.ts');
      const deadline = performance.now() + 12_000;
      while (performance.now() < deadline) {
        if (window.reviewNativeSearches > 0) {
          const stop = [...document.querySelectorAll('button')].find((button) =>
            /^(Cancel|Stop \(\d+%\))$/.test(button.innerText.trim()));
          if (stop) {
            stop.click();
            await new Promise((resolve) => setTimeout(resolve, 400));
            return document.body.innerText.includes('Start Game Review') && !(await db.analyses.get(gameId));
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      return false;
    }, [fixtures[4]]);
    assert(cancelled);
    telemetry.caseDone({ caseId: 6, variant: scenario });

    scenario = 'native-to-wasm-fallback';
    telemetry.caseStart({ caseId: 7, variant: scenario });
    await page.navigate(`${origin}/review/${fixtures[5]}`);
    await page.evaluate(async () => {
      const { db } = await import('/src/database/db.ts');
      await db.positionCache.clear();
      window.reviewFailNative = true;
    });
    await choose('native', 'adaptive');
    const fallback = await readResult(fixtures[5]);
    assert(fallback.failureInjected && fallback.nativeSearches > 0);
    assert.match(fallback.notice, /entire review with WASM/);
    assert.match(fallback.provenance.engine.source, /^wasm/);
    fallbackLabels = fallback.plies.map((ply) => ply.classification);
    telemetry.caseDone({ caseId: 7, variant: scenario });
  });
  // Keep warmed WASM workers in a different browser profile so they do not consume
  // part of the native budget on a desktop already running other applications.
  await runBlock('native');
  await runBlock('wasm');
  assert.deepEqual(fallbackLabels, wasmAdaptiveLabels);
  telemetry.runDone();
  console.log('All seven real-browser checks passed.');
} catch (error) {
  telemetry.runFailed({ message: error.message });
  throw error;
}
