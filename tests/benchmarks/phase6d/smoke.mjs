import assert from 'node:assert/strict';
import { withChrome } from '../chrome-session.mjs';
import { createTelemetry } from '../../../tools/benchmark-monitor/adapters/telemetry.mjs';

const [chrome, origin] = process.argv.slice(2);
assert(chrome && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const log = createTelemetry({ benchmark: 'Play Bot Chrome lifecycle', benchmarkType: 'bot_calibration',
  agent: 'Codex', phase: 'Phase 6D', total: 8 });
let active;
const start = (caseId, variant) => {
  active = { caseId, variant };
  log.caseStart(active);
};
const done = (metrics = {}) => {
  console.log(active.variant, metrics);
  log.caseDone({ ...active, metrics });
};

async function setup() {
  const { usePlayBotStore } = await import('/src/features/play-bot/store/usePlayBotStore.ts');
  const { useBoardStore } = await import('/src/features/chessboard/store/useBoardStore.ts');
  window.bot = usePlayBotStore.getState;
  window.board = useBoardStore.getState;
  window.wait = async (fn, label) => {
    const deadline = performance.now() + 12000;
    while (!fn()) {
      if (performance.now() >= deadline) throw new Error(label + ': ' + document.body.innerText.slice(-500));
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  window.clickButton = async text => {
    [...document.querySelectorAll('button')].find(b => b.innerText.trim() === text).click();
    await new Promise(resolve => requestAnimationFrame(resolve));
  };
  window.select = (selector, value) => {
    const elem = document.querySelector(selector);
    elem.value = value;
    elem.dispatchEvent(new Event('change', { bubbles: true }));
  };
  await window.wait(() => document.querySelector('[aria-label="Bot engine"]'), 'native availability');
  window.native = () => window.select('[aria-label="Bot engine"]', 'native');
  window.select('#bot-speed-select', 'instant');
  window.searches = [];
  const send = data => window.botSignal(JSON.stringify(data));
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    const botSearch = String(url).endsWith('/search') && String(url).includes('/engine/bot/');
    if (botSearch && window.injectFailure) throw new Error('Injected transport failure');
    const response = await fetchOriginal(url, init);
    if (botSearch && response.ok) {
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
          send({ event: 'component_start', component: 'stockfish', status: 'active', pid: ack.pid,
            fen: request.fen, from: 'fastapi', to: 'stockfish', config: ack.config });
        }
        void reader.cancel().catch(error => console.debug('Observer closed', error));
        break;
      }
    }
    if (init?.method === 'DELETE' && String(url).includes('/engine/bot/')) {
      window.released = (window.released ?? 0) + 1;
      send({ event: 'component_done', component: 'stockfish', status: 'idle', message: 'Bot lease released' });
    }
    return response;
  };
}

try {
  log.runStart();
  await withChrome(chrome, async page => {
    await page.call('Runtime.addBinding', { name: 'botSignal' });
    page.on('Runtime.bindingCalled', ({ name, payload }) => {
      if (name === 'botSignal') {
        const { event, ...fields } = JSON.parse(payload);
        log.emit(event, { ...active, ...fields });
      }
    });
    await page.navigate(origin + '/play');
    await page.evaluate(setup);
    start(1, 'default-wasm');
    const initial = await page.evaluate(async () => {
      const initial = window.bot().backend;
      await window.clickButton('Black');
      await window.clickButton('Play');
      await window.wait(() => window.board().mainlineMoves.length === 1, 'first move');
      const result = { initial, backend: window.bot().activeBackend, requests: window.searches.length };
      await window.clickButton('Quit');
      return result;
    });
    assert.deepEqual(initial, { initial: 'wasm', backend: 'wasm', requests: 0 });
    done();

    start(2, 'native-history');
    const native = await page.evaluate(async () => {
      window.native();
      await window.clickButton('Play');
      await window.wait(() => window.board().mainlineMoves.length === 1, 'native opening');
      const move = window.board().mainlineMoves[0].uci;
      const response = window.bot().handlePlayerMove('e7', 'e5');
      if (!response) throw new Error('Illegal reply to white opening');
      await window.wait(() => window.board().mainlineMoves.length === 3, 'native reply');
      return { move, requests: window.searches, text: document.body.innerText.includes('Stockfish 19 Native') };
    });
    assert(native.text);
    assert.equal(native.requests.length, 2);
    assert.equal(native.requests[0].ack.pid, native.requests[1].ack.pid);
    assert.deepEqual(native.requests[1].request.moves, [native.move, 'e7e5']);
    assert.equal(native.requests[1].ack.config.uci_elo, 1400);
    done({ pid: native.requests[0].ack.pid, plies: 3 });

    start(3, 'resign-rematch');
    await page.evaluate(async () => {
      await window.clickButton('Resign');
      await window.wait(() => window.bot().savedGameId && window.released === 1, 'save and release');
      await window.clickButton('Rematch');
      await window.wait(() => window.board().mainlineMoves.length === 1, 'rematch');
      await window.clickButton('Quit');
      await window.wait(() => window.released === 2, 'quit');
    });
    assert.notEqual(await page.evaluate(() => window.searches.at(-1).ack.pid), native.requests[0].ack.pid);
    done();

    start(4, 'takeback-delay');
    await page.evaluate(async () => {
      await window.clickButton('White');
      window.select('#bot-speed-select', 'human');
      await window.clickButton('Play');
      window.bot().handlePlayerMove('e2', 'e4');
      await window.wait(() => window.searches.length === 4, 'native search');
      await window.clickButton('Takeback');
      await window.wait(() => window.released === 3, 'takeback release');
      if (window.board().mainlineMoves.length || window.bot().isBotThinking) throw new Error('Stale reply');
      await window.clickButton('Quit');
    });
    done();

    start(5, 'transport-fallback');
    await page.evaluate(async () => {
      window.injectFailure = true;
      window.select('#bot-speed-select', 'instant');
      await window.clickButton('Play');
      window.bot().handlePlayerMove('e2', 'e4');
      await window.wait(() => window.board().mainlineMoves.length === 2, 'fallback move');
      if (window.bot().activeBackend !== 'wasm' || !document.body.innerText.includes('Playing with WASM Lite')) {
        throw new Error('Missing fallback notice');
      }
      window.injectFailure = false;
      await window.clickButton('Quit');
      await window.wait(() => window.released === 4, 'fallback release');
    });
    done();

    start(6, 'navigation');
    await page.evaluate(async () => {
      await window.clickButton('Play');
      window.bot().handlePlayerMove('e2', 'e4');
      await window.wait(() => window.searches.length === 5, 'native search');
      document.querySelector('a[href="/"]').click();
      await window.wait(() => window.bot().status === 'setup' && window.released === 5, 'navigation release');
    });
    done();
    for (const [index, backend] of ['native', 'wasm'].entries()) {
      start(7 + index, backend + '-flag');
      await page.navigate(origin + '/play');
      await page.evaluate(setup);
      const flag = await page.evaluate(async backend => {
        const { useEngineStore } = await import('/src/features/evaluation/store/useEngineStore.ts');
        const state = window.bot();
        state.setBackend(backend);
        state.startMatch('b', 3200, 'bullet_1_0', { thinkingSpeed: 'instant' });
        const live = useEngineStore.getState();
        await live.analyzeFen(window.board().getCurrentFen());
        if (useEngineStore.getState().status !== 'idle') throw new Error('Live analysis competed with Play Bot');
        state.tickClock(59999);
        await window.wait(() => window.bot().status === 'finished', 'flag');
        await new Promise(resolve => setTimeout(resolve, 500));
        const { whiteTimeMs, result, resultReason, isBotThinking } = window.bot();
        return { whiteTimeMs, result, resultReason, isBotThinking, plies: window.board().mainlineMoves.length };
      }, [backend]);
      assert.deepEqual(flag, { whiteTimeMs: 0, result: '0-1', resultReason: 'White ran out of time',
        isBotThinking: false, plies: 0 });
      done({ completed_plies: 0, remaining_ms: 0 });
    }
  });
  log.runDone();
} catch (error) {
  log.runFailed({ message: error.message });
  throw error;
}
