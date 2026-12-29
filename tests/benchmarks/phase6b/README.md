# Phase 6B benchmark inputs and tools

This directory contains the two frozen PGNs and the companion measurement tools. The paired workload runs the browser adapters from commit `2554a5b`. The separate native sweep uses the same Stockfish binary and the same depth and MultiPV.

Start a dedicated, fresh localhost API and native opt-in Vite frontend as described in [Native Stockfish](../../../docs/NATIVE_STOCKFISH.md). Use an API virtual environment with python-chess and make the benchmark monitor's psutil dependency available to the sampler. The sampler used psutil 7.2.2 installed in an ignored directory. Replace `$python` and `$binary` below with absolute paths.

```powershell
$chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$root = 'tests/benchmarks/phase6b'
$output = 'test-results/phase6b'
$env:CHESSLENS_BENCHMARK_AGENT = 'Codex'
foreach ($game in @('lasker-capablanca-1914', 'morphy-opera-1858')) {
  & $python "$root/sample_processes.py" "$output/$game.events.jsonl" "$output/$game.processes.jsonl" -- node tests/benchmarks/benchmark-native-vs-wasm.mjs --chrome $chrome --origin http://127.0.0.1:5187 --execute --pgn "$root/fixtures/$game.pgn" --native-binary $binary --depth 18 --multipv 3 --hash 32 --repeats 3 --output "$output/$game.json"
  if ($LASTEXITCODE) { throw "Comparison failed for $game" }
}
& $python "$root/native_resource_sweep.py" $binary "$output/sweep.json" "$output/sweep.events.jsonl"
& $python "$root/verify_networks.py" $binary
& $python "$root/summarize.py" $output
```

Run the two browser comparisons and the sweep sequentially. The first browser comparison starts a native process. The second uses a fresh Chrome profile and reuses that API's engine. The browser sampler reads append-only benchmark events and samples registered Windows processes every 500 ms. The native sweep runs six allocations in forward and reverse order, using 48 sampled positions, 128 MiB of aggregate Hash, and contiguous work chunks. It reports search wall time and sums RSS and CPU time from its own engine processes.

The fixtures contain game scores only. Lasker–Capablanca spans the opening, middlegame and simplified endgame. The Opera Game adds tactical and forced-mate cases. The terminal checkmate in the Opera Game is excluded from the search count and still participates in the existing classifier. The fixture files use LF line endings for stable hashes.
