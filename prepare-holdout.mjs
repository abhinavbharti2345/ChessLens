// Independent holdout generator. Requires the workspace chess.js and Stockfish WASM.
// Usage: node prepare-holdout.mjs <original-dataset.json> <stockfish-cli.js>
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Chess } from '../../apps/web/node_modules/chess.js/dist/cjs/chess.js';

async function loadTelemetry() {
  const noop = { runStart() {}, stageStart() {}, stageDone() {}, caseStart() {}, caseDone() {}, componentStart() {}, componentDone() {}, error() {}, runDone() {}, runCancelled() {} };
  try {
    const adapterPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../tools/benchmark-monitor/adapters/telemetry.mjs');
    if (!existsSync(adapterPath)) return noop;
    const mod = await import(pathToFileURL(adapterPath).href);
    return mod.createTelemetry({
      benchmark: 'Independent Holdout Position Generation',
      benchmarkType: 'holdout',
      phase: 'Phase 4',
    });
  } catch {
    return noop;
  }
}

const [originalPath, enginePath] = process.argv.slice(2);
if (!originalPath || !enginePath) throw new Error('Pass original dataset and Stockfish CLI paths');
const original = JSON.parse(readFileSync(originalPath, 'utf8'));
const canonical = (fen) => fen.split(' ').slice(0, 4).join(' ');
const forbidden = new Set(original.flatMap(c => [c.fenBefore, c.fenAfter].filter(Boolean).map(canonical)));
const rng = (() => { let s = 0x5eedf00d; return () => ((s = (1664525*s + 1013904223) >>> 0) / 2**32); })();
const seeds = [
 ['opening','1. c4 e5 2. Nc3 Nf6 3. g3 d5 4. cxd5 Nxd5'],
 ['opening','1. Nf3 d5 2. g3 c5 3. Bg2 Nc6 4. O-O e5'],
 ['opening','1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Bf5'],
 ['opening','1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. e3 O-O'],
 ['opening','1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6'],
 ['opening','1. d4 d5 2. Nf3 Nf6 3. c4 e6 4. Nc3 Be7'],
 ['middlegame','1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+'],
 ['middlegame','1. d4 Nf6 2. c4 g6 3. Nc3 d5 4. Nf3 Bg7 5. e3 O-O 6. Be2'],
 ['middlegame','1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3'],
 ['middlegame','1. c4 e5 2. Nc3 Nf6 3. Nf3 Nc6 4. g3 d5 5. cxd5 Nxd5 6. Bg2'],
 ['middlegame','1. d4 d5 2. c4 c6 3. Nf3 Nf6 4. Nc3 e6 5. Bg5 h6 6. Bh4'],
 ['middlegame','1. e4 e6 2. d4 d5 3. Nc3 Bb4 4. e5 c5 5. a3 Bxc3+ 6. bxc3'],
 ['endgame','1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 11. c4'],
 ['endgame','1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. cxd5 exd5 5. Bg5 Be7 6. e3 O-O 7. Bd3 c5 8. dxc5 Bxc5 9. Nf3 Nc6 10. O-O'],
 ['endgame','1. e4 c5 2. Nf3 e6 3. d4 cxd4 4. Nxd4 a6 5. Nc3 Qc7 6. Be2 Nf6 7. O-O Bb4 8. Qd3'],
 ['endgame','1. d4 Nf6 2. c4 e6 3. Nf3 b6 4. g3 Ba6 5. b3 Bb4+ 6. Bd2 Be7 7. Bg2 c6 8. O-O d5 9. Qc2'],
 ['endgame','1. c4 e5 2. Nc3 Nf6 3. Nf3 Nc6 4. d4 exd4 5. Nxd4 Bb4 6. Nxc6 bxc6 7. Qc2 d5'],
 ['tactical','1. e4 e5 2. f4 exf4 3. Nf3 g5 4. h4 g4 5. Ne5 Nf6'],
 ['tactical','1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6 7. Bh4 b6 8. cxd5 Nxd5 9. Bxe7 Qxe7'],
 ['tactical','1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 Qb6'],
 ['tactical','1. d4 d5 2. c4 e6 3. Nc3 c5 4. cxd5 exd5'],
 ['tactical','1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. d4 Nf6 5. Nf3 c6'],
 ['tactical','1. Nf3 d5 2. g3 c5 3. Bg2 Nc6 4. O-O e5 5. d3'],
 ['defense','1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 e6 6. Be2'],
 ['defense','1. d4 Nf6 2. c4 g6 3. Nc3 Bg7 4. e4 d6 5. Nf3 O-O 6. Be2'],
 ['defense','1. b3 e5 2. Bb2 Nc6 3. e3 d5 4. Bb5 Bd6 5. f4 Qe7 6. Nf3 e4'],
 ['defense','1. d4 d5 2. c4 c6 3. Nc3 Nf6 4. Nf3 e6 5. e3 Nbd7'],
 ['positional','1. c4 e5 2. Nc3 Nc6 3. g3 g6 4. Bg2 Bg7 5. d3 d6 6. e4'],
 ['positional','1. d4 Nf6 2. Nf3 g6 3. Bf4 Bg7 4. e3 O-O 5. Be2 d6'],
 ['positional','1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. d3 Nf6 5. c3 d6'],
];

class Uci {
 constructor(path) { this.p = spawn(process.execPath,[path],{stdio:['pipe','pipe','inherit']}); this.buf=''; this.listeners=[]; this.p.stdout.on('data',b=>{this.buf+=b;let a=this.buf.split(/\r?\n/);this.buf=a.pop();for(const l of a)for(const fn of [...this.listeners])fn(l)}); }
 send(s){this.p.stdin.write(s+'\n')} wait(prefix){return new Promise(r=>{const fn=l=>{if(l.startsWith(prefix)){this.listeners.splice(this.listeners.indexOf(fn),1);r(l)}};this.listeners.push(fn)})}
 async init(){this.send('uci'); await this.wait('uciok');this.send('setoption name MultiPV value 3');this.send('isready');await this.wait('readyok')}
 async go(fen,depth=18){const out=[];const done=this.wait('bestmove');const collect=l=>{if(l.startsWith('info '))out.push(l)};this.listeners.push(collect);this.send('position fen '+fen);this.send('go depth '+depth);await done;this.listeners.splice(this.listeners.indexOf(collect),1);return out}
 async close(){this.send('quit');this.p.stdin.end()}
}

if(seeds.length!==30)throw new Error('Expected exactly 30 seeds');
const telemetry = await loadTelemetry();
telemetry.runStart({ total: seeds.length, config: { depth: 18, multipv: 3, workers: 1, threads: 1 } });
telemetry.stageStart('stockfish_holdout_generation', { config: { depth: 18, multipv: 3 } });
const engine=new Uci(enginePath); await engine.init();
const rows=[]; const seen=new Set(forbidden);
try {
for(let i=0;i<seeds.length;i++){
 const [category,pgn]=seeds[i]; const game=new Chess();
 try{game.loadPgn(pgn)}catch(e){throw new Error(`Seed ${i+1} invalid PGN: ${e}`)}
 const history=game.history({verbose:true}); const played=history.at(-1); if(!played)throw new Error(`Seed ${i+1} has no move`);
 const after=game.fen(); game.undo(); const before=game.fen();
 const key=canonical(before); if(seen.has(key))throw new Error(`Seed ${i+1} overlaps or transposes to prior position: ${key}`); seen.add(key);
 const uciMove = played.from+played.to+(played.promotion??'');
 telemetry.caseStart({ caseId: i+1, caseLabel: category, variant: 'Stockfish 19 Lite', fen: before, san: played.san, uci: uciMove, config: { depth: 18, multipv: 3 } });
 telemetry.componentStart('stockfish', { from: 'contexts', variant: 'Stockfish 19 Lite', message: `Evaluating holdout seed ${i+1} (${category})` });
 const t0 = performance.now();
 const beforeLines=await engine.go(before); const afterLines=await engine.go(after);
 const latencyMs = Number((performance.now() - t0).toFixed(1));
 const npsMatch = [...beforeLines, ...afterLines].reverse().find(l => /\bnps \d+/.test(l))?.match(/\bnps (\d+)/);
 const nps = npsMatch ? Number(npsMatch[1]) : undefined;
 const parse=lines=>lines.filter(l=>/\bmultipv [123]\b/.test(l)).map(l=>({multipv:Number(l.match(/\bmultipv (\d+)/)?.[1]),scoreCp:Number(l.match(/\bscore cp (-?\d+)/)?.[1]??0),scoreMate:l.match(/\bscore mate (-?\d+)/)?.[1]??null,pvUci:l.match(/\bpv (.+)$/)?.[1]?.trim().split(/\s+/)??[],depth:Number(l.match(/\bdepth (\d+)/)?.[1]??0)})).filter(x=>x.pvUci.length).sort((a,b)=>a.multipv-b.multipv);
 rows.push({id:i+1,category,fenBefore:before,fenAfter:after,playedMove:{san:played.san,uci:uciMove},sideToMove:before.split(' ')[1]==='w'?'White':'Black',engine:{name:'Stockfish 19 Lite',depth:18,multiPV:3,before:parse(beforeLines),after:parse(afterLines)}});
 telemetry.componentDone('stockfish', { to: 'results', variant: 'Stockfish 19 Lite', metrics: { latency_ms: latencyMs, nps } });
 telemetry.caseDone({ caseId: i+1, caseLabel: category, variant: 'Stockfish 19 Lite', outcome: 'passed', fen: before, san: played.san, uci: uciMove, metrics: { latency_ms: latencyMs, nps } });
}
telemetry.stageDone('stockfish_holdout_generation');
telemetry.runDone({ message: `Generated ${rows.length} holdout positions` });
} catch (err) {
 telemetry.error(String(err), { code: 'HOLDOUT_FAILED' });
 telemetry.runCancelled({ message: String(err) });
 throw err;
} finally {
 await engine.close();
}
const payload={schema:'chesslens-independent-holdout-v1',seed:0x5eedf00d,positionCanonicalization:'first four FEN fields (piece placement, side, castling, en-passant)',sourceOriginalDatasetPositions:original.length,stockfishDepth:18,multiPV:3,positions:rows};
const out='holdout-positions.json'; writeFileSync(out,JSON.stringify(payload,null,2)+'\n');
console.log(`Wrote ${rows.length} positions to ${out}`);
