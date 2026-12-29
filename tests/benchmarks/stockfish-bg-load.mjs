import { Worker } from "node:worker_threads";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const workerCount = Number(process.argv[2] ?? 8);
const depth = Number(process.argv[3] ?? 18);

const fens = [
  "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 4 5",
  "r2q1rk1/pp2ppbp/2np1np1/2p5/2P1P3/2NP1NP1/PP3PBP/R1BQ1RK1 w - - 0 9",
  "2rr2k1/1p2qppp/p1n1pn2/3p4/3P4/P1N1PN2/1P2BPPP/2RQ1RK1 w - - 0 15",
  "r1b2rk1/2q1bppp/p2p1n2/npp1p3/4P3/1BP2N1P/PP1P1PP1/RNBQR1K1 w - - 0 12",
];

const sfScriptPath = path.join(rootDir, "apps/web/public/stockfish/stockfish-19-lite-single.js");
const workerCode = `
  const { parentPort, workerData } = require("node:worker_threads");
  const { createRequire } = require("node:module");
  const req = createRequire(__filename);
  const StockfishFactory = req(workerData.sfScriptPath);

  (async () => {
    const listeners = [];
    const instance = await StockfishFactory({
      locateFile: (file) => require("node:path").join(require("node:path").dirname(workerData.sfScriptPath), file),
      listener: (line) => listeners.forEach((fn) => fn(String(line))),
    });
    const send = (cmd) => instance.ccall("command", null, ["string"], [cmd]);
    let idx = workerData.startIdx;
    let ready = false;
    listeners.push((line) => {
      if (line === "uciok") {
        send("setoption name MultiPV value 2");
        send("isready");
      } else if (line === "readyok") {
        ready = true;
        send("position fen " + workerData.fens[idx % workerData.fens.length]);
        send("go depth " + workerData.depth);
      } else if (ready && line.startsWith("bestmove ")) {
        idx += 1;
        send("position fen " + workerData.fens[idx % workerData.fens.length]);
        send("go depth " + workerData.depth);
      }
    });
    send("uci");
  })();
`;

const workers = [];
for (let i = 0; i < workerCount; i++) {
  workers.push(
    new Worker(workerCode, {
      eval: true,
      workerData: { sfScriptPath, fens, depth, startIdx: i },
    }),
  );
}

console.log(`Stockfish background load started (${workerCount} workers @ depth ${depth})`);

const shutdown = async () => {
  await Promise.all(workers.map((w) => w.terminate()));
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.resume();
process.stdin.on("end", shutdown);
