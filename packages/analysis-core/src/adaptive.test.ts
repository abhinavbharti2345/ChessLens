import { describe, expect, it } from 'vitest';
import { parsePgnGame } from '@chesslens/chess-core';
import type { EvalResult } from '@chesslens/shared-types';
import { resolvePlyEvalWithOrigin, selectAdaptivePass2Plies } from './adaptive';

function makeEval(params: {
  fen: string;
  depth?: number;
  cp?: number;
  mate?: number;
  bestMoveUci: string;
  bestMoveSan: string;
  pv2Cp?: number;
  unstable?: boolean;
}): EvalResult {
  const lines: EvalResult['lines'] = [
    {
      multipv: 1,
      depth: params.depth ?? 12,
      score:
        params.mate !== undefined
          ? { type: 'mate', value: params.mate }
          : { type: 'cp', value: params.cp ?? 0 },
      pvUci: [params.bestMoveUci],
      pvSan: [params.bestMoveSan],
      nodes: 1000,
      nps: 50000,
    },
  ];
  if (params.pv2Cp !== undefined) {
    lines.push({
      multipv: 2,
      depth: params.depth ?? 12,
      score: { type: 'cp', value: params.pv2Cp },
      pvUci: ['a2a3'],
      pvSan: ['a3'],
      nodes: 1000,
      nps: 50000,
    });
  }
  return {
    fen: params.fen,
    normalizedFen: params.fen,
    depth: params.depth ?? 12,
    lines,
    bestMoveUci: params.bestMoveUci,
    bestMoveSan: params.bestMoveSan,
    timestamp: 0,
    source: 'wasm-st',
    ...(params.unstable
      ? { stability: { bestMoveChanges: 2, maxScoreDriftCp: 45, unstable: true } }
      : { stability: { bestMoveChanges: 0, maxScoreDriftCp: 5, unstable: false } }),
  };
}

describe('adaptive two-pass planner', () => {
  it('skips quiet stable moves and escalates both adjacent plies for blunders, great candidates, and unstable positions', () => {
    const game = parsePgnGame('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5');
    const moves = game.moves;
    const pass1Evals = new Map<number, EvalResult>();
    const pass1Origins = new Map<number, 'searched' | 'cached'>();

    // Plies 0..2: steady ~+20 cp best moves (skip in Pass 2)
    pass1Evals.set(0, makeEval({ fen: game.initialFen, cp: 20, bestMoveUci: 'e2e4', bestMoveSan: 'e4', pv2Cp: 15 }));
    pass1Evals.set(1, makeEval({ fen: moves[0]!.fenAfter, cp: 20, bestMoveUci: 'e7e5', bestMoveSan: 'e5', pv2Cp: 25 }));
    pass1Evals.set(2, makeEval({ fen: moves[1]!.fenAfter, cp: 20, bestMoveUci: 'g1f3', bestMoveSan: 'Nf3', pv2Cp: 10 }));
    // Ply 3 (`2...Nc6`): blunder jump +20 -> +260 for White on ply 4 after!Wait: move 3 is 2.Nf3 (ply 3), let's make ply 4 (`2...Nc6`) have eval swing +20 -> +260
    pass1Evals.set(3, makeEval({ fen: moves[2]!.fenAfter, cp: 20, bestMoveUci: 'b8c6', bestMoveSan: 'Nc6', pv2Cp: 25 }));
    pass1Evals.set(4, makeEval({ fen: moves[3]!.fenAfter, cp: 260, bestMoveUci: 'f1c4', bestMoveSan: 'Bc4', pv2Cp: 30, unstable: true }));
    // Ply 5 (`3. Bc4`): great candidate (pv2Cp = +30 vs +260) AND unstable!
    // Ply 6 (`3... Bc5`): steady +260 -> +260 (only flagged via ply 5 instability sharing ply 5's evalBefore? Note ply 6 move itself evaluates pos 5 -> pos 6; if pos 5 is unstable, both ply 5 and ply 6 escalate)
    pass1Evals.set(5, makeEval({ fen: moves[4]!.fenAfter, cp: 260, bestMoveUci: 'f8c5', bestMoveSan: 'Bc5', pv2Cp: 265 }));
    pass1Evals.set(6, makeEval({ fen: moves[5]!.fenAfter, cp: 260, bestMoveUci: 'd2d3', bestMoveSan: 'd3', pv2Cp: 255 }));

    for (let p = 0; p <= 6; p++) pass1Origins.set(p, 'searched');

    const plan = selectAdaptivePass2Plies({
      initialFen: game.initialFen,
      moves,
      bookPlies: 0,
      legalCounts: moves.map(() => 25),
      pass1Evals,
      pass1Origins,
      requiredBasePositionsCount: 7,
      targetDepth: 18,
      targetMultipv: 2,
    });

    // Ply 1 (e4) and Ply 2 (e5) were completely stable quiet best moves -> positions 0, 1, 2 skipped!
    const scheduledPlies = plan.pass2Targets.map((t) => t.ply);
    expect(scheduledPlies).not.toContain(0);
    expect(scheduledPlies).not.toContain(1);
    expect(scheduledPlies).not.toContain(2);

    // Move 4 (2...Nc6 -> ply 4) swung +240 cp and hit unstable pos 4 -> BOTH pos 3 & 4 scheduled
    expect(scheduledPlies).toContain(3);
    expect(scheduledPlies).toContain(4);
    // Move 5 (3. Bc4 -> ply 5) had great candidate + unstable -> requires MultiPV >= 2
    const pos4Target = plan.pass2Targets.find((t) => t.ply === 4);
    expect(pos4Target?.requiredMultiPV).toBeGreaterThanOrEqual(2);
    expect(plan.summary.savedPositions).toBeGreaterThan(0);
  });

  it('skips duplicate Pass 2 search when cache already provided target depth and skips carrying fake origin', () => {
    const game = parsePgnGame('1. e4');
    const move = game.moves[0]!;
    const evals = new Map<number, EvalResult>([
      [0, makeEval({ fen: game.initialFen, depth: 18, cp: 25, bestMoveUci: 'e2e4', bestMoveSan: 'e4', pv2Cp: -300 })],
      [1, makeEval({ fen: move.fenAfter, depth: 18, cp: 25, bestMoveUci: 'e7e5', bestMoveSan: 'e5' })],
    ]);
    const origins = new Map<number, 'searched' | 'cached'>([
      [0, 'cached'],
      [1, 'cached'],
    ]);

    const resolved = resolvePlyEvalWithOrigin({
      evalsByPly: evals,
      searchOriginsByPly: origins,
      move,
      legalMoveCount: 20,
    });
    expect(resolved.evalOrigin).toBe('cached');

    evals.get(0)!.lines.push({ ...evals.get(0)!.lines[0]!, multipv: 3, score: { type: 'cp', value: -350 } });
    const plan = selectAdaptivePass2Plies({
      initialFen: game.initialFen,
      moves: game.moves,
      bookPlies: 0,
      legalCounts: [20],
      pass1Evals: evals,
      pass1Origins: origins,
      requiredBasePositionsCount: 2,
      targetDepth: 18,
      targetMultipv: 2,
    });
    expect(plan.pass2Targets.map((t) => t.ply)).not.toContain(0);
  });

  it('escalates potential sacrifices to MultiPV >= 3', () => {
    const morphy = parsePgnGame(
      '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5'
    );
    const sacMove = morphy.moves[morphy.moves.length - 1]!;
    const evals = new Map<number, EvalResult>([
      [sacMove.ply - 1, makeEval({ fen: sacMove.fenBefore, depth: 12, cp: 420, bestMoveUci: 'c3b5', bestMoveSan: 'Nxb5', pv2Cp: 260 })],
      [sacMove.ply, { ...makeEval({ fen: sacMove.fenAfter, depth: 12, cp: 450, bestMoveUci: 'c6b5', bestMoveSan: 'cxb5' }), lines: [{ multipv: 1, depth: 12, score: { type: 'cp', value: 450 }, pvUci: ['c6b5', 'c4b5'], pvSan: ['cxb5', 'Bxb5+'], nodes: 100, nps: 1000 }] }],
    ]);
    const plan = selectAdaptivePass2Plies({
      initialFen: morphy.initialFen,
      moves: [sacMove],
      bookPlies: 0,
      legalCounts: [35],
      pass1Evals: evals,
      requiredBasePositionsCount: 2,
      targetDepth: 18,
      targetMultipv: 2,
    });
    expect(plan.pass2Targets[0]?.requiredMultiPV).toBe(3);
  });

  it('marks carried-forward evaluations explicitly for skipped forced moves', () => {
    const game = parsePgnGame('1. e4');
    const move = game.moves[0]!;
    const evals = new Map<number, EvalResult>([
      [0, makeEval({ fen: game.initialFen, depth: 18, cp: -420, bestMoveUci: 'e2e4', bestMoveSan: 'e4' })],
    ]);
    const resolved = resolvePlyEvalWithOrigin({
      evalsByPly: evals,
      searchOriginsByPly: new Map([[0, 'searched']]),
      move,
      legalMoveCount: 1,
      isDrawAfter: false,
    });
    expect(resolved.evalOrigin).toBe('carried_forward');
    expect(resolved.evalAfter.lines[0]?.score).toEqual({ type: 'cp', value: -420 });
  });
});
