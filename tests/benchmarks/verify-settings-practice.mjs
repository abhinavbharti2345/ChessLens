import assert from 'node:assert/strict';
import { withChrome } from './chrome-session.mjs';

const [executable, address] = process.argv.slice(2);
if (!executable || !address) throw new Error('Supply Chrome executable and local preview URL.');
const base = new URL(address);
if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1') {
  throw new Error('Use an isolated loopback preview.');
}

await withChrome(executable, async ({ navigate, evaluate, call }) => {
  const open = (path) => navigate(new URL(path, base).href);
  const wait = (text) => evaluate(async (expected) => {
    const deadline = Date.now() + 10000;
    while (!document.body.innerText.includes(expected)) {
      if (Date.now() > deadline) throw new Error('Missing text: ' + expected);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }, [text]);
  const click = (name) => evaluate((label) => {
    const button = [...document.querySelectorAll('button')].find(b =>
      b.getAttribute('aria-label') === label || b.innerText.trim() === label);
    if (!button || button.disabled) throw new Error('Missing button: ' + label);
    button.click();
  }, [name]);
  const pressed = (name) => evaluate((label) => [...document.querySelectorAll('button')]
    .some(b => b.innerText.includes(label) && b.getAttribute('aria-pressed') === 'true'), [name]);
  const database = (seed) => evaluate(async (insert) => {
    const request = indexedDB.open('chesslens_db');
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction('puzzles', insert ? 'readwrite' : 'readonly');
    const store = transaction.objectStore('puzzles');
    if (insert) {
      for (const [id, gameId] of [[1, 10], [2, 10], [3, 20]]) {
        store.add({
          id, gameId, ply: id, status: 'new', attempts: 0, nextReviewAt: 0, theme: ['mistake'],
          difficulty: 'medium', wpl: 10, fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
          playedMoveSan: 'a3', bestMoveSan: 'e4', bestMoveUci: 'e2e4',
        });
      }
    }
    const keys = store.getAllKeys();
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
    return keys.result;
  }, [seed]);

  await open('/settings');
  await wait('Local Storage & Privacy');
  await wait('WASM Lite · Fixed');
  await wait('qwen3:8b');
  assert.ok(await pressed('Standard'));
  assert.ok(await pressed('Balanced'));
  await click('Quick\nDepth 12');
  await wait('Target Depth: d=12');
  await click('Eco\nLow load');
  assert.ok(await pressed('Eco'));
  await click('Delete All Data');
  await wait('Confirm Delete');
  await click('Cancel');
  await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.ok(await evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await call('Emulation.clearDeviceMetricsOverride');
  console.log('Settings: defaults, preset, power mode, cancel and narrow layout passed.');

  assert.deepEqual(await database(true), [1, 2, 3]);
  await open('/trainer');
  await wait('Game #10');
  await click('Delete puzzles for game 10');
  await click('Cancel');
  assert.deepEqual(await database(false), [1, 2, 3]);
  await click('Open (2)');
  await wait('1 / 2');
  await click('Delete current puzzle');
  await wait('Cancel');
  await click('Skip');
  await wait('2 / 2');
  assert.equal(await evaluate(() => !!document.querySelector('[aria-label="Delete current puzzle"]')), true);
  await click('Delete current puzzle');
  await click('Delete');
  await wait('1 / 1');
  assert.deepEqual(await database(false), [1, 3]);
  await open('/trainer');
  await wait('Game #10');
  await click('Delete puzzles for game 10');
  await click('Confirm');
  await wait('All (1)');
  assert.deepEqual(await database(false), [3]);
  await open('/trainer');
  await wait('Game #20');
  assert.equal(await evaluate(() => document.body.innerText.includes('Game #10')), false);
  console.log('Practice: scoped deletion, cancellation, stale confirmation and persistence passed.');
});
