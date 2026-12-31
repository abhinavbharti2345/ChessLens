import assert from 'node:assert/strict';
import { withChrome } from '../chrome-session.mjs';
import { createTelemetry } from '../../../tools/benchmark-monitor/adapters/telemetry.mjs';

const [chrome, origin = 'http://127.0.0.1:5198'] = process.argv.slice(2);
assert(chrome && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin), 'Provide Chrome path and localhost origin.');

const log = createTelemetry({
  benchmark: 'Phase 6D AGY Real-Chrome Verification',
  benchmarkType: 'bot_calibration',
  agent: process.env.CHESSLENS_BENCHMARK_AGENT || 'AGY',
  phase: 'Phase 6D',
  total: 9,
});

let active;
const startCase = (caseId, variant) => {
  active = { caseId, variant };
  log.caseStart(active);
};
const doneCase = (metrics = {}) => {
  console.log(`${active.caseId}) ${active.variant}`, metrics);
  log.caseDone({ ...active, metrics });
};

async function installHarness() {
  const { usePlayBotStore } = await import('/src/features/play-bot/store/usePlayBotStore.ts');
  const { useBoardStore } = await import('/src/features/chessboard/store/useBoardStore.ts');
  window.bot = usePlayBotStore.getState;
  window.board = useBoardStore.getState;
  window.wait = async (fn, label) => {
    const deadline = performance.now() + 15_000;
    while (!fn()) {
      if (performance.now() >= deadline) {
        throw new Error(`${label}: ${document.body.innerText.slice(-400)}`);
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  window.clickButton = async (text) => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === text);
    if (!btn) throw new Error(`Button not found: ${text}`);
    btn.click();
    await new Promise((r) => requestAnimationFrame(r));
  };
  window.select = (selector, value) => {
    const elem = document.querySelector(selector);
    if (!elem) throw new Error(`Select not found: ${selector}`);
    elem.value = value;
    elem.dispatchEvent(new Event('change', { bubbles: true }));
  };

  await window.wait(() => document.querySelector('[aria-label="Bot engine"]'), 'native selector');
  window.native = () => window.select('[aria-label="Bot engine"]', 'native');
  window.select('#bot-speed-select', 'instant');

  window.searches = [];
  window.released = 0;
  const emit = (data) => window.botSignal(JSON.stringify(data));
  const origFetch = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    const s = String(url);
    const botSearch = s.endsWith('/search') && s.includes('/engine/bot/');
    if (botSearch && window.injectFailure) throw new Error('Injected native transport failure');
    const response = await origFetch(url, init);
    if (botSearch && response.ok && response.body) {
      const request = JSON.parse(init.body);
      const reader = response.clone().body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        if (!buffer.includes('\n\n')) continue;
        const [event, data] = buffer.split('\n');
        if (event === 'event: search') {
          const ack = JSON.parse(data.slice(6));
          window.searches.push({ request, ack });
          emit({
            event: 'component_start',
            component: 'stockfish',
            status: 'active',
            pid: ack.pid,
            fen: request.fen,
            from: 'fastapi',
            to: 'stockfish',
            config: ack.config,
          });
        }
        void reader.cancel().catch(() => {});
        break;
      }
    }
    if (init?.method === 'DELETE' && s.includes('/engine/bot/')) {
      window.released += 1;
      emit({ event: 'component_done', component: 'stockfish', status: 'idle', message: 'Bot lease released' });
    }
    return response;
  };
}

try {
  log.runStart();
  await withChrome(chrome, async (page) => {
    await page.call('Runtime.addBinding', { name: 'botSignal' });
    page.on('Runtime.bindingCalled', ({ name, payload }) => {
      if (name === 'botSignal' && active) {
        const { event, ...fields } = JSON.parse(payload);
        log.emit(event, { ...active, ...fields });
      }
    });

    // Profile A: Native lifecycle checks BEFORE WASM workers warm memory
    await page.navigate(`${origin}/play`);
    await page.evaluate(installHarness);

    // 1. Native PID reuse, history, Elo config
    startCase(1, 'native-history-and-elo');
    const nat = await page.evaluate(async () => {
      window.native();
      await window.clickButton('Black');
      await window.clickButton('Play');
      await window.wait(() => window.board().mainlineMoves.length === 1, 'native opening move');
      const opening = window.board().mainlineMoves[0].uci;
      if (!window.bot().handlePlayerMove('e7', 'e5')) throw new Error('Illegal player reply e7e5');
      await window.wait(() => window.board().mainlineMoves.length === 3, 'native reply');
      return {
        opening,
        searches: window.searches,
        activeBackend: window.bot().activeBackend,
        fallbackReason: window.bot().fallbackReason,
        uiHasNative: document.body.innerText.includes('Stockfish 19 Native'),
      };
    });
    assert(nat.uiHasNative, `Expected Stockfish 19 Native in UI, got activeBackend=${nat.activeBackend}, fallback=${nat.fallbackReason}, searches=${nat.searches.length}`);
    assert.equal(nat.searches.length, 2);
    assert.equal(nat.searches[0].ack.pid, nat.searches[1].ack.pid);
    assert.deepEqual(nat.searches[1].request.moves, [nat.opening, 'e7e5']);
    assert.equal(nat.searches[1].ack.config.uci_elo, 1400);
    assert.equal(nat.searches[1].ack.config.limit_strength, true);
    doneCase({ pid: nat.searches[0].ack.pid });

    // 2. Rapid Resign -> Immediate Rematch (no manual wait for DELETE before clicking Rematch!)
    startCase(2, 'rapid-resign-rematch');
    const rematch = await page.evaluate(async () => {
      await window.clickButton('Resign');
      await window.clickButton('Rematch');
      await window.wait(() => window.board().mainlineMoves.length === 1, 'immediate rematch opening');
      const out = {
        activeBackend: window.bot().activeBackend,
        fallbackReason: window.bot().fallbackReason,
        newPid: window.searches.at(-1).ack.pid,
        searchesCount: window.searches.length,
      };
      await window.clickButton('Quit');
      await window.wait(() => window.released >= 2, 'rematch quit release');
      return out;
    });
    assert.equal(rematch.activeBackend, 'native');
    assert.equal(rematch.fallbackReason, null);
    assert.notEqual(rematch.newPid, nat.searches[0].ack.pid);
    doneCase({ newPid: rematch.newPid });

    // 3. Takeback during humanized delay cancels cleanly and removes turn
    startCase(3, 'takeback-delay');
    await page.evaluate(async () => {
      const beforeCount = window.searches.length;
      const beforeRel = window.released;
      await window.clickButton('White');
      window.select('#bot-speed-select', 'human');
      await window.clickButton('Play');
      window.bot().handlePlayerMove('e2', 'e4');
      await window.wait(() => window.searches.length === beforeCount + 1, 'native search before takeback');
      await window.clickButton('Takeback');
      await window.wait(() => window.released >= beforeRel + 1, 'takeback lease release');
      if (window.board().mainlineMoves.length !== 0 || window.bot().isBotThinking) {
        throw new Error('Takeback left stale moves or thinking flag');
      }
      await window.clickButton('Quit');
    });
    doneCase();

    // 4. Navigation away from /play aborts & releases native session
    startCase(4, 'navigation-release');
    await page.evaluate(async () => {
      const beforeCount = window.searches.length;
      const beforeRel = window.released;
      window.select('#bot-speed-select', 'instant');
      await window.clickButton('Play');
      window.bot().handlePlayerMove('e2', 'e4');
      await window.wait(() => window.searches.length === beforeCount + 1, 'native search before nav');
      document.querySelector('a[href="/"]').click();
      await window.wait(() => window.bot().status === 'setup' && window.released >= beforeRel + 1, 'nav release');
    });
    doneCase();

    // 5. Resource coordination & clock flag (Native)
    startCase(5, 'native-flag');
    await page.navigate(`${origin}/play`);
    await page.evaluate(installHarness);
    const nativeFlag = await page.evaluate(async () => {
      const { useEngineStore } = await import('/src/features/evaluation/store/useEngineStore.ts');
      const state = window.bot();
      state.setBackend('native');
      state.startMatch('b', 3200, 'bullet_1_0', { thinkingSpeed: 'instant' });
      await useEngineStore.getState().analyzeFen(window.board().getCurrentFen());
      if (useEngineStore.getState().status !== 'idle') throw new Error('Live analysis competed with Play Bot');
      state.tickClock(59999);
      await window.wait(() => window.bot().status === 'finished', 'flag finish');
      await new Promise((r) => setTimeout(r, 350));
      return {
        whiteTimeMs: window.bot().whiteTimeMs,
        result: window.bot().result,
        reason: window.bot().resultReason,
        isBotThinking: window.bot().isBotThinking,
        plies: window.board().mainlineMoves.length,
      };
    });
    assert.deepEqual(nativeFlag, {
      whiteTimeMs: 0,
      result: '0-1',
      reason: 'White ran out of time',
      isBotThinking: false,
      plies: 0,
    });
    doneCase({ plies: 0, remaining_ms: 0 });

    // 6. Native transport failure falls back to WASM Lite once cleanly
    startCase(6, 'native-failure-wasm-fallback');
    await page.navigate(`${origin}/play`);
    await page.evaluate(installHarness);
    await page.evaluate(async () => {
      window.native();
      const beforeRel = window.released;
      window.injectFailure = true;
      window.select('#bot-speed-select', 'instant');
      await window.clickButton('Play');
      window.bot().handlePlayerMove('e2', 'e4');
      await window.wait(() => window.board().mainlineMoves.length === 2, 'fallback move');
      if (window.bot().activeBackend !== 'wasm' || !document.body.innerText.includes('Playing with WASM Lite.')) {
        throw new Error('Expected WASM Lite fallback state and banner');
      }
      window.injectFailure = false;
      await window.clickButton('Quit');
      await window.wait(() => window.released >= beforeRel + 1, 'fallback release');
    });
    doneCase();

    // 7. Verify live analysis UCI isolation after native Play Bot exits
    startCase(7, 'live-uci-isolation');
    const apiBase = await page.evaluate(async () => {
      const { APP_ENV } = await import('/src/config/env.ts');
      return APP_ENV.apiBaseUrl;
    });
    const statusRes = await page.evaluate(async (base) => {
      const res = await fetch(`${base}/engine/status`);
      return { ok: res.ok, body: await res.json() };
    }, [apiBase]);
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.body.available, true);
    assert.notEqual(statusRes.body.pid, nat.searches[0].ack.pid);
    doneCase({ livePid: statusRes.body.pid });
  });

  // Profile B: Default WASM Lite & WASM flag checks in fresh Chrome profile
  await withChrome(chrome, async (page) => {
    await page.call('Runtime.addBinding', { name: 'botSignal' });
    page.on('Runtime.bindingCalled', ({ name, payload }) => {
      if (name === 'botSignal' && active) {
        const { event, ...fields } = JSON.parse(payload);
        log.emit(event, { ...active, ...fields });
      }
    });

    await page.navigate(`${origin}/play`);
    await page.evaluate(installHarness);

    // 8. Default WASM Lite
    startCase(8, 'default-wasm');
    const def = await page.evaluate(async () => {
      const initialBackend = window.bot().backend;
      await window.clickButton('Black');
      await window.clickButton('Play');
      await window.wait(() => window.board().mainlineMoves.length === 1, 'wasm opening move');
      const activeBackend = window.bot().activeBackend;
      await window.clickButton('Quit');
      return { initialBackend, activeBackend, nativeSearches: window.searches.length };
    });
    assert.deepEqual(def, { initialBackend: 'wasm', activeBackend: 'wasm', nativeSearches: 0 });
    doneCase();

    // 9. WASM flag
    startCase(9, 'wasm-flag');
    const wasmFlag = await page.evaluate(async () => {
      const { useEngineStore } = await import('/src/features/evaluation/store/useEngineStore.ts');
      const state = window.bot();
      state.setBackend('wasm');
      state.startMatch('b', 3200, 'bullet_1_0', { thinkingSpeed: 'instant' });
      await useEngineStore.getState().analyzeFen(window.board().getCurrentFen());
      if (useEngineStore.getState().status !== 'idle') throw new Error('Live analysis competed with Play Bot');
      state.tickClock(59999);
      await window.wait(() => window.bot().status === 'finished', 'flag finish');
      await new Promise((r) => setTimeout(r, 350));
      return {
        whiteTimeMs: window.bot().whiteTimeMs,
        result: window.bot().result,
        reason: window.bot().resultReason,
        isBotThinking: window.bot().isBotThinking,
        plies: window.board().mainlineMoves.length,
      };
    });
    assert.deepEqual(wasmFlag, {
      whiteTimeMs: 0,
      result: '0-1',
      reason: 'White ran out of time',
      isBotThinking: false,
      plies: 0,
    });
    doneCase({ plies: 0, remaining_ms: 0 });
  });

  log.runDone();
  console.log('ALL 9 AGY PHASE 6D REAL-CHROME CHECKS PASSED.');
} catch (err) {
  log.runFailed({ message: err instanceof Error ? err.message : String(err) });
  throw err;
}
