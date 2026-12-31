import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../../apps/web/node_modules/vite/dist/node/index.js';
import { Chess } from '../../../apps/web/node_modules/chess.js/dist/esm/chess.js';
import { captureSearch, extractionKey, gameKey, positionKey } from './epr_uci.mjs';

const file = (name) => fileURLToPath(new URL('../../../' + name, import.meta.url));
const vite = await createServer({
  configFile: file('apps/web/vite.config.ts'), server: { middlewareMode: true },
  appType: 'custom', logLevel: 'silent',
});
after(() => vite.close());
const engine = await vite.ssrLoadModule(file('packages/engine-core/src/index.ts'));
const chess = await vite.ssrLoadModule(file('packages/chess-core/src/index.ts'));
const capture = (fen) => captureSearch({
  fen, targetDepth: 12, targetMultipv: 2, sourceKind: 'native', Chess,
  parseUciInfoLine: engine.parseUciInfoLine, parseBestMoveLine: engine.parseBestMoveLine,
  normalizeFen: chess.normalizeFen, uciListToSan: chess.uciListToSan,
});

test('normalizes both sides exactly once and keeps the deepest PV and bestmove', () => {
  const board = new Chess();
  const white = capture(board.fen());
  white.onLine('info depth 12 multipv 1 score cp 23 pv e2e4');
  white.onLine('info depth 11 multipv 1 score cp -10 pv d2d4');
  const result = white.finish('bestmove e2e4 ponder e7e5').result;
  assert.equal(result.bestMoveUci, 'e2e4');
  assert.equal(result.bestMoveSan, 'e4');
  assert.deepEqual(result.lines[0].score, { type: 'cp', value: 23 });
  board.move('e4');
  const black = capture(board.fen());
  black.onLine('info depth 12 multipv 2 score mate -4 pv c7c5');
  black.onLine('info depth 12 multipv 1 score cp 45 pv e7e5');
  assert.deepEqual(black.finish('bestmove e7e5').result.lines.map((pv) => pv.score),
    [{ type: 'cp', value: -45 }, { type: 'mate', value: 4 }]);
});

test('terminal mates use the winning color and stalemate is neutral', () => {
  const board = new Chess();
  board.loadPgn('1. f3 e5 2. g4 Qh4#');
  const blackWin = capture(board.fen()).finish('bestmove (none)').result;
  assert.equal(blackWin.bestMoveUci, '');
  assert.deepEqual(blackWin.lines[0].score, { type: 'mate', value: -1, isCheckmate: true });
  board.loadPgn('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#');
  const whiteWin = capture(board.fen()).finish('bestmove 0000').result;
  assert.deepEqual(whiteWin.lines[0].score, { type: 'mate', value: 1, isCheckmate: true });
  const draw = capture('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').finish('bestmove 0000');
  assert.deepEqual(draw.result.lines[0].score, { type: 'cp', value: 0 });
  assert.throws(() => capture(new Chess().fen()).finish('bestmove 0000'), /playable/);
});

test('rejects old parser caches and isolates search settings, history and game metadata', () => {
  const p = { engineSource: 'native', buildSha256: 'build', networkAdvertised: 'net',
    depth: 12, multipv: 2, threads: 1, hashMb: 32, analysisMode: 'fixed',
    classificationVersion: 2, positionCacheVersion: 2 };
  const old = createHash('sha256').update(JSON.stringify({
    e: 'native', b: 'build', n: 'net', d: 12, m: 2, t: 1, h: 32, mode: 'fixed', cv: 2, pv: 2,
  })).digest('hex');
  const key = extractionKey(p);
  assert.notEqual(key, old);
  for (const field of Object.keys(p)) assert.notEqual(key, extractionKey({ ...p, [field]: 'different' }));
  const fen = new Chess().fen();
  const history = ['g1f3', 'g8f6', 'f3g1', 'f6g8'];
  assert.notEqual(positionKey(key, fen, []), positionKey(key, fen, history));
  assert.notEqual(positionKey(key, fen, []), positionKey(old, fen, []));
  const game = { id: 'one', initialFen: fen, uciMoves: history, split: 'train', whiteElo: 1300 };
  assert.notEqual(gameKey(game), gameKey({ ...game, split: 'val' }));
  assert.notEqual(gameKey(game), gameKey({ ...game, whiteElo: 1400 }));
  assert.notEqual(gameKey(game), gameKey({ ...game, uciMoves: [] }));
});
