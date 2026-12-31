import { createHash } from 'node:crypto';

// Keep the research cache separate from browser review records and pre-fix UCI output.
export function extractionKey(provenance) {
  const { engineSource, buildSha256, networkAdvertised, depth, multipv, threads, hashMb,
    analysisMode, classificationVersion, positionCacheVersion } = provenance;
  const signature = [
    'phase8b2-white-score-bestmove-v1', engineSource, buildSha256, networkAdvertised,
    depth, multipv, threads, hashMb, analysisMode, classificationVersion, positionCacheVersion,
  ];
  return createHash('sha256').update(JSON.stringify(signature)).digest('hex');
}

export function positionKey(provenanceKey, initialFen, history) {
  return createHash('sha256').update(JSON.stringify([provenanceKey, initialFen, history])).digest('hex');
}

export function gameKey(game) {
  const fields = [
    game.id, game.initialFen, game.uciMoves, game.result, game.whitePlayerId, game.blackPlayerId,
    game.whiteElo, game.blackElo, game.split, game.utcDate, game.timeControlPool,
    game.origin, game.provisionalKnown, game.apiSource, game.utcHour, game.dayOfWeek,
    game.sourceRatingPool, game.whiteBand, game.blackBand, game.isRated,
  ];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

export function captureSearch({ fen, targetDepth, targetMultipv, parseUciInfoLine, parseBestMoveLine,
  normalizeFen, uciListToSan, Chess, sourceKind }) {
  const side = fen.split(' ')[1];
  const linesByPv = new Map();
  let maxNodes = 0;

  function onLine(line) {
    if (!line.startsWith('info ')) return;
    const pv = parseUciInfoLine(line, side);
    if (!pv || pv.depth > targetDepth) return;
    maxNodes = Math.max(maxNodes, pv.nodes ?? 0);
    const previous = linesByPv.get(pv.multipv);
    if (pv.multipv <= targetMultipv && pv.score && pv.pvUci?.length &&
        (!previous || pv.depth >= previous.depth)) {
      linesByPv.set(pv.multipv, pv);
    }
  }

  function finish(bestLine) {
    const move = parseBestMoveLine(bestLine);
    const bestMoveUci = move === '0000' ? '' : (move ?? '');
    const lines = [...linesByPv.values()].sort((a, b) => a.multipv - b.multipv)
      .map((pv) => ({ ...pv, pvSan: uciListToSan(fen, pv.pvUci.slice(0, 8)) }));
    if (!bestMoveUci) {
      const board = new Chess(fen);
      if (board.moves().length) throw new Error('Missing bestmove for a playable position.');
      const score = board.isCheckmate()
        ? { type: 'mate', value: side === 'w' ? -1 : 1, isCheckmate: true }
        : { type: 'cp', value: 0 };
      lines.splice(0, lines.length, { multipv: 1, depth: 0, score, pvUci: [], pvSan: [], nodes: 0, nps: 0 });
    } else if (!lines.length) {
      throw new Error('Missing scored PV for bestmove.');
    }
    return {
      result: {
        fen, normalizedFen: normalizeFen(fen), depth: lines[0].depth, lines, bestMoveUci,
        bestMoveSan: bestMoveUci ? (uciListToSan(fen, [bestMoveUci])[0] ?? bestMoveUci) : '',
        timestamp: Date.now(), source: sourceKind,
      },
      nodes: maxNodes,
    };
  }

  return { onLine, finish };
}
