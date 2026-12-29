import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { analyzePly } from '../../packages/analysis-core/src/index';
import {
  getLegalMoveCount,
  identifyOpening,
  parsePgnGame,
  uciListToSan,
} from '../../packages/chess-core/src/index';
import { parseBestMoveLine, parseUciInfoLine } from '../../packages/engine-core/src/index';
import type { EvalResult, PrincipalVariation, Side, SkillLevel } from '../../packages/shared-types/src/index';
import {
  buildCoachMoveContext,
  serializeMoveContextForLlm,
} from '../../apps/web/src/features/ai-coach/services/coachContextLabels';

const ENGINE_PATH = path.resolve('apps/web/node_modules/stockfish/bin/stockfish-19-lite-single.js');

interface SeedSpec {
  id: number;
  category:
    | 'opening_mistake'
    | 'middlegame_tactic'
    | 'quiet_positional'
    | 'defensive'
    | 'endgame'
    | 'missed_or_delayed_mate'
    | 'sacrifice_brilliant'
    | 'equal_moves'
    | 'hint_level4'
    | 'what_if'
    | 'chat_followup';
  label: string;
  pgn: string;
  /** 1-indexed ply to inspect (defaults to last ply of `pgn`). */
  targetPly?: number;
  skillLevel: SkillLevel;
  mode: 'explain_move' | 'what_if' | 'chat';
  userMessage?: string;
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

const SEEDS: SeedSpec[] = [
  // 1. Opening mistakes (6)
  {
    id: 1,
    category: 'opening_mistake',
    label: 'Damiano Defense 2...f6 blunder',
    pgn: '1. e4 e5 2. Nf3 f6',
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 2,
    category: 'opening_mistake',
    label: 'White early Qh5? in French after 1.e4 e6 2.d4 d5 3.Qh5',
    pgn: '1. e4 e6 2. d4 d5 3. Qh5',
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 3,
    category: 'opening_mistake',
    label: 'Ruy Lopez 7...d5 blunder losing pawn/piece control',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 d5',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 4,
    category: 'opening_mistake',
    label: 'Sicilian 2.Bc4? Nc6 3.Qh5 g6',
    pgn: '1. e4 c5 2. Bc4 Nc6 3. Qh5 e6 4. Qxc5',
    targetPly: 5,
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 5,
    category: 'opening_mistake',
    label: 'Queen Gambit 3...cxd4? without e6/c6 support? wait 1.d4 d5 2.c4 e5 3.dxe5 d4 4.a3',
    pgn: '1. d4 d5 2. c4 e5 3. dxe5 d4 4. a3 Nc6 5. b4',
    targetPly: 7,
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 6,
    category: 'opening_mistake',
    label: 'Italian 3...Nd4 allowing traps 1.e4 e5 2.Nf3 Nc6 3.Bc4 Nd4 4.Nxd4 exd4 5.O-O',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxd4 exd4',
    targetPly: 6,
    skillLevel: 'advanced',
    mode: 'explain_move',
  },

  // 2. Middlegame tactics (6)
  {
    id: 7,
    category: 'middlegame_tactic',
    label: 'Blackburne Shilling 4.Nxe5 Qg5 blunder',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3#',
    targetPly: 9,
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 8,
    category: 'middlegame_tactic',
    label: 'Najdorf b5 push 11...b5 tactic',
    pgn: '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7 9. Qd2 O-O 10. O-O-O Nbd7 11. g4 b5',
    skillLevel: 'advanced',
    mode: 'explain_move',
  },
  {
    id: 9,
    category: 'middlegame_tactic',
    label: 'Najdorf 17...Bxa2 blunder',
    pgn: '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 7. Nb3 Be6 8. f3 Be7 9. Qd2 O-O 10. O-O-O Nbd7 11. g4 b5 12. g5 b4 13. Ne2 Ne8 14. f4 a5 15. f5 a4 16. Nbd4 exd4 17. Nxd4 Bxa2',
    skillLevel: 'advanced',
    mode: 'explain_move',
  },
  {
    id: 10,
    category: 'middlegame_tactic',
    label: 'Scotch 5.Nxc6 Qf6 hitting f2 and c6',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bc5 5. Nxc6 Qf6 6. Qf3 Qxc6',
    targetPly: 10,
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 11,
    category: 'middlegame_tactic',
    label: 'Fork/pin in Two Knights 5...Na5',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Na5 6. Bb5+ c6 7. dxc6 bxc6 8. Be2 h6',
    targetPly: 11,
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 12,
    category: 'middlegame_tactic',
    label: 'Back-rank / discovery in Open Game',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Nc3 Nxe4 8. O-O Bxc3 9. d5',
    skillLevel: 'advanced',
    mode: 'explain_move',
  },

  // 3. Quiet positional improvements (5)
  {
    id: 13,
    category: 'quiet_positional',
    label: 'QGD 6...h6 bishop question',
    pgn: '1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6',
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 14,
    category: 'quiet_positional',
    label: 'QGD 7...b6 fianchetto prep',
    pgn: '1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6 7. Bh4 b6',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 15,
    category: 'quiet_positional',
    label: 'Ruy Lopez 9.h3 prophylaxis',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3',
    skillLevel: 'advanced',
    mode: 'explain_move',
  },
  {
    id: 16,
    category: 'quiet_positional',
    label: 'Ruy Lopez 9...Na5 bishop chase',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Na5',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 17,
    category: 'quiet_positional',
    label: 'Queen Gambit Carlsbad 7.Rc1',
    pgn: '1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7 7. Rc1',
    skillLevel: 'advanced',
    mode: 'explain_move',
  },

  // 4. Defensive moves (4)
  {
    id: 18,
    category: 'defensive',
    label: 'Scholar defense 3...g6 stopping Qxf7#',
    pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 g6',
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 19,
    category: 'defensive',
    label: 'Scholar followup 4.Qf3 Nf6',
    pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 g6 4. Qf3 Nf6',
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 20,
    category: 'defensive',
    label: 'Defending f7 in Two Knights 4...d5',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 21,
    category: 'defensive',
    label: 'Sicilian King safety 9...Kh8 prophylaxis',
    pgn: '1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 d6 6. Be2 e6 7. O-O Be7 8. f4 O-O 9. Be3 a6',
    skillLevel: 'advanced',
    mode: 'explain_move',
  },

  // 5. Endgame technique (5)
  {
    id: 22,
    category: 'endgame',
    label: 'Rook endgame simplifying / activating',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Nf6 5. Nxc6 bxc6 6. e5 Qe7 7. Qe2 Nd5 8. c4 Ba6 9. b3 g6 10. Bb2 Bg7 11. Nd2 O-O 12. O-O-O Nb6 13. f4 Rfe8 14. Qf2 d5 15. cxd5 cxd5 16. Bxa6',
    targetPly: 29,
    skillLevel: 'advanced',
    mode: 'explain_move',
  },
  {
    id: 23,
    category: 'endgame',
    label: 'Queen trade into simplified endgame 1.e4 e5 2.d4 exd4 3.Qxd4 Nc6 4.Qe3 Nf6 5.Nc3 Bb4 6.Bd2 O-O 7.O-O-O Re8 8.Qg3 Rxe4 9.a3 Rg4',
    pgn: '1. e4 e5 2. d4 exd4 3. Qxd4 Nc6 4. Qe3 Nf6 5. Nc3 Bb4 6. Bd2 O-O 7. O-O-O Re8 8. Bc4 Nxe4 9. Nxe4 Bxd2+ 10. Rxd2',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 24,
    category: 'endgame',
    label: 'Centralizing king after early queen trade',
    pgn: '1. e4 e5 2. d4 d6 3. dxe5 dxe5 4. Qxd8+ Kxd8 5. Nf3 f6 6. Bc4 Bc5 7. Nc3 c6 8. Ke2',
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 25,
    category: 'endgame',
    label: 'Minor piece endgame bishop pair control',
    pgn: '1. d4 Nf6 2. c4 e6 3. Nf3 d5 4. Nc3 dxc4 5. e4 Bb4 6. Bg5 c5 7. Bxc4 cxd4 8. Nxd4 Bxc3+ 9. bxc3 Qa5 10. Bxf6 Qxc3+ 11. Qd2 Qxd2+ 12. Kxd2 gxf6',
    skillLevel: 'advanced',
    mode: 'explain_move',
  },
  {
    id: 26,
    category: 'endgame',
    label: 'Endgame King activity Ke7 vs Kc6',
    pgn: '1. e4 e5 2. Nf3 Nf6 3. Nxe5 d6 4. Nf3 Nxe4 5. Qe2 Qe7 6. d3 Nf6 7. Bg5 Qxe2+ 8. Bxe2 Be7 9. Nc3 h6 10. Bh4 Nc6 11. O-O-O Be6 12. Rhe1 O-O-O',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },

  // 6. Missed mates and delayed forced mates (5)
  {
    id: 27,
    category: 'missed_or_delayed_mate',
    label: 'Fools mate 2...Qh4# (Black delivers mate)',
    pgn: '1. f3 e5 2. g4 Qh4#',
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 28,
    category: 'missed_or_delayed_mate',
    label: 'Black 3...Nf6 allowing Qxf7# mate in 1',
    pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6',
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 29,
    category: 'missed_or_delayed_mate',
    label: 'White 4.Qe2 missing mate in 1 Qxf7#',
    pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qe2',
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 30,
    category: 'missed_or_delayed_mate',
    label: 'Legals mate 6...Ke7 forced mate allowed',
    pgn: '1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 31,
    category: 'missed_or_delayed_mate',
    label: 'Legals mate 7.Nd5# delivered',
    pgn: '1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5#',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },

  // 7. Sacrifices and brilliant moves (4)
  {
    id: 32,
    category: 'sacrifice_brilliant',
    label: 'Legals Mate 5.Nxe5! queen sacrifice',
    pgn: '1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5',
    skillLevel: 'advanced',
    mode: 'explain_move',
  },
  {
    id: 33,
    category: 'sacrifice_brilliant',
    label: 'Greedy 5...Bxd1 blunder accepting Legal sac',
    pgn: '1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 34,
    category: 'sacrifice_brilliant',
    label: 'Fried Liver 6.Nxf7 sacrifice',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 35,
    category: 'sacrifice_brilliant',
    label: 'Fried Liver 6...Kxf7 forced recapture',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7 Kxf7',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },

  // 8. Multiple equally strong moves (4)
  {
    id: 36,
    category: 'equal_moves',
    label: 'Opening 1.e4 equal alternatives (d4, Nf3, c4)',
    pgn: '1. e4',
    skillLevel: 'beginner',
    mode: 'explain_move',
  },
  {
    id: 37,
    category: 'equal_moves',
    label: 'Symmetrical 1.e4 e5 2.Nf3 Nc6 equal developing choices',
    pgn: '1. e4 e5 2. Nf3 Nc6',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 38,
    category: 'equal_moves',
    label: 'QGD 5.e3 equal setups (Bf4, Nf3)',
    pgn: '1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3',
    skillLevel: 'intermediate',
    mode: 'explain_move',
  },
  {
    id: 39,
    category: 'equal_moves',
    label: 'French Advance 3...c5 equal positional choices',
    pgn: '1. e4 e6 2. d4 d5 3. e5 c5 4. c3 Nc6 5. Nf3',
    skillLevel: 'advanced',
    mode: 'explain_move',
  },

  // 9. Hint Mode Level 4 explanations (4)
  {
    id: 40,
    category: 'hint_level4',
    label: 'Hint L4: White mate in 1 (4.Qxf7#)',
    pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#',
    skillLevel: 'beginner',
    mode: 'explain_move',
    userMessage: 'Explain why this best move works and its main continuation.',
  },
  {
    id: 41,
    category: 'hint_level4',
    label: 'Hint L4: Fried Liver 7.Qf3+ followup',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7 Kxf7 7. Qf3+',
    skillLevel: 'intermediate',
    mode: 'explain_move',
    userMessage: 'Explain why this best move works and its main continuation.',
  },
  {
    id: 42,
    category: 'hint_level4',
    label: 'Hint L4: Black tactic 3...Nxe4 Center Fork Trick',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Nc3 Nf6 4. Bc4 Nxe4',
    skillLevel: 'intermediate',
    mode: 'explain_move',
    userMessage: 'Explain why this best move works and its main continuation.',
  },
  {
    id: 43,
    category: 'hint_level4',
    label: 'Hint L4: QGD structural break 10.cxd5',
    pgn: '1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7 7. Rc1 c6 8. Bd3 dxc4 9. Bxc4 Nd5',
    skillLevel: 'advanced',
    mode: 'explain_move',
    userMessage: 'Explain why this best move works and its main continuation.',
  },

  // 10. What-If Analysis (5)
  {
    id: 44,
    category: 'what_if',
    label: 'What-If: 1.e4 e5 2.Nf3 Nc6 3.Bb5 f5?! (Schliemann)',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bb5 f5',
    skillLevel: 'intermediate',
    mode: 'what_if',
    userMessage: 'Explain whether this alternative move works using the Stockfish evaluation and refutation.',
  },
  {
    id: 45,
    category: 'what_if',
    label: 'What-If: 1.e4 e5 2.Nf3 Nf6 3.Nxe5 Nxe4? blunder',
    pgn: '1. e4 e5 2. Nf3 Nf6 3. Nxe5 Nxe4',
    skillLevel: 'beginner',
    mode: 'what_if',
    userMessage: 'Explain whether this alternative move works using the Stockfish evaluation and refutation.',
  },
  {
    id: 46,
    category: 'what_if',
    label: 'What-If: 1.d4 d5 2.c4 e6 3.Nc3 Bb4 (Ragozin-like)',
    pgn: '1. d4 d5 2. c4 e6 3. Nc3 Bb4',
    skillLevel: 'advanced',
    mode: 'what_if',
    userMessage: 'Explain whether this alternative move works using the Stockfish evaluation and refutation.',
  },
  {
    id: 47,
    category: 'what_if',
    label: 'What-If: 1.e4 c5 2.Nf3 d6 3.d4 cxd4 4.Qxd4 (Chekhover)',
    pgn: '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Qxd4',
    skillLevel: 'intermediate',
    mode: 'what_if',
    userMessage: 'Explain whether this alternative move works using the Stockfish evaluation and refutation.',
  },
  {
    id: 48,
    category: 'what_if',
    label: 'What-If: Najdorf 6.h3 e5 solid alternative',
    pgn: '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. h3 e5',
    skillLevel: 'advanced',
    mode: 'what_if',
    userMessage: 'Explain whether this alternative move works using the Stockfish evaluation and refutation.',
  },

  // 11. Follow-up Chat Questions (4)
  {
    id: 49,
    category: 'chat_followup',
    label: 'Chat follow-up: Why not play e4 instead of f3?',
    pgn: '1. f3 e5',
    targetPly: 1,
    skillLevel: 'beginner',
    mode: 'chat',
    userMessage: 'Why was f3 worse than moving my central pawn on the first move?',
    conversationHistory: [
      { role: 'user', content: 'Was 1. f3 good?' },
      { role: 'assistant', content: 'No, 1. f3 is classified as a mistake because it weakens your kingside.' },
    ],
  },
  {
    id: 50,
    category: 'chat_followup',
    label: 'Chat follow-up: Black asking how to defend after 5...Nxd5',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5',
    skillLevel: 'intermediate',
    mode: 'chat',
    userMessage: 'What is White threatening next, and what does Stockfish suggest?',
    conversationHistory: [
      { role: 'user', content: 'Is capturing on d5 safe?' },
      { role: 'assistant', content: '5... Nxd5 allows White tactical chances against f7.' },
    ],
  },
  {
    id: 51,
    category: 'chat_followup',
    label: 'Chat follow-up: Comparing candidate lines in QGD',
    pgn: '1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7',
    skillLevel: 'advanced',
    mode: 'chat',
    userMessage: 'How does the top Stockfish continuation differ from other natural moves here?',
    conversationHistory: [
      { role: 'user', content: 'Explain 6... Nbd7.' },
      { role: 'assistant', content: '6... Nbd7 develops harmoniously and prepares c6 or c5.' },
    ],
  },
  {
    id: 52,
    category: 'chat_followup',
    label: 'Chat follow-up: Endgame pawn push question',
    pgn: '1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bc5 5. Be3 Qf6 6. c3 Nge7',
    skillLevel: 'intermediate',
    mode: 'chat',
    userMessage: 'Why does Black develop Nge7 instead of Nf6?',
    conversationHistory: [
      { role: 'user', content: 'Why not Nf6?' },
      { role: 'assistant', content: 'Let us look at the piece coordination and knight squares.' },
    ],
  },
];

function createCliEngine() {
  const proc = spawn('node', [ENGINE_PATH], { stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  const listeners = new Set<(line: string) => void>();

  proc.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) for (const fn of listeners) fn(line);
  });

  const send = (cmd: string) => proc.stdin.write(`${cmd}\n`);
  const waitFor = (prefix: string) =>
    new Promise<string>((resolve) => {
      const fn = (line: string) => {
        if (line.startsWith(prefix)) {
          listeners.delete(fn);
          resolve(line);
        }
      };
      listeners.add(fn);
    });

  return {
    async init() {
      send('uci');
      await waitFor('uciok');
      send('setoption name Hash value 32');
      send('setoption name MultiPV value 3');
      send('isready');
      await waitFor('readyok');
    },
    async newGame() {
      send('ucinewgame');
      send('isready');
      await waitFor('readyok');
    },
    async analyzePosition(fen: string, depth = 18): Promise<EvalResult> {
      const sideToMove: Side = fen.split(' ')[1] === 'b' ? 'b' : 'w';
      const pvMap = new Map<number, PrincipalVariation>();
      return new Promise<EvalResult>((resolve) => {
        const fn = (line: string) => {
          if (line.startsWith('info ')) {
            const parsed = parseUciInfoLine(line, sideToMove);
            if (parsed && parsed.score && parsed.pvUci && parsed.pvUci.length > 0) {
              const mpv = parsed.multipv ?? 1;
              pvMap.set(mpv, {
                multipv: mpv,
                depth: parsed.depth ?? 0,
                score: parsed.score,
                pvUci: parsed.pvUci,
                pvSan: uciListToSan(fen, parsed.pvUci.slice(0, 8)),
                nodes: parsed.nodes ?? 0,
                nps: parsed.nps ?? 0,
              });
            }
          } else if (line.startsWith('bestmove')) {
            listeners.delete(fn);
            const bm = parseBestMoveLine(line) ?? '';
            const lines = Array.from(pvMap.values()).sort((a, b) => a.multipv - b.multipv);
            const bestMoveUci = bm || lines[0]?.pvUci[0] || '';
            const bestMoveSan =
              lines[0]?.pvSan[0] ?? (bestMoveUci ? uciListToSan(fen, [bestMoveUci])[0] ?? '' : '');
            resolve({
              fen,
              normalizedFen: fen,
              depth: lines[0]?.depth ?? depth,
              lines,
              bestMoveUci,
              bestMoveSan,
              timestamp: Date.now(),
              source: 'wasm-st',
            });
          }
        };
        listeners.add(fn);
        send(`position fen ${fen}`);
        send(`go depth ${depth}`);
      });
    },
    close() {
      proc.kill();
    },
  };
}

async function main() {
  const poolSize = 8;
  const engines = await Promise.all(
    Array.from({ length: poolSize }, async () => {
      const e = createCliEngine();
      await e.init();
      return e;
    })
  );

  // Deduplicate unique FENs so Stockfish evaluates each position once cleanly at d=18 MultiPV=3
  const parsedSeeds = SEEDS.map((seed) => {
    const parsed = parsePgnGame(seed.pgn);
    if (parsed.moves.length === 0) {
      throw new Error(`Illegal or empty PGN for seed ${seed.id}: ${seed.pgn}`);
    }
    const idx = (seed.targetPly ?? parsed.moves.length) - 1;
    const targetMove = parsed.moves[idx];
    if (!targetMove) {
      throw new Error(`Target ply ${seed.targetPly} missing for seed ${seed.id}`);
    }
    const opening = identifyOpening(parsed.moves.map((m) => m.san));
    const recentHistorySan = parsed.moves.slice(Math.max(0, idx - 5), idx + 1).map((m) => m.san);
    return { seed, parsed, targetMove, opening, recentHistorySan };
  });

  const uniqueFens = Array.from(
    new Set(parsedSeeds.flatMap((p) => [p.targetMove.fenBefore, p.targetMove.fenAfter]))
  );
  console.error(`[dataset] Evaluating ${uniqueFens.length} unique FENs across ${SEEDS.length} positions (d=18, MultiPV=3)...`);

  const evalByFen = new Map<string, EvalResult>();
  let cursor = 0;
  await Promise.all(
    engines.map(async (eng) => {
      while (cursor < uniqueFens.length) {
        const fen = uniqueFens[cursor++]!;
        await eng.newGame();
        evalByFen.set(fen, await eng.analyzePosition(fen, 18));
      }
    })
  );
  engines.forEach((e) => e.close());

  const dataset = parsedSeeds.map(({ seed, targetMove, opening, recentHistorySan }) => {
    const evalBefore = evalByFen.get(targetMove.fenBefore)!;
    const evalAfter = evalByFen.get(targetMove.fenAfter)!;
    const legalMoveCount = getLegalMoveCount(targetMove.fenBefore);
    const isBook = opening ? targetMove.ply <= opening.bookPlies : false;

    const analyzed = analyzePly({
      move: targetMove,
      evalBefore,
      evalAfter,
      isBook,
      legalMoveCount,
    });

    const bestLine = evalBefore.lines[0]?.pvSan.slice(0, 6);
    const rawCtx = buildCoachMoveContext({
      ply: analyzed,
      recentHistorySan,
      principalVariations: evalAfter.lines,
      bestLine,
      opening: opening ? { eco: opening.eco, name: opening.name } : null,
    });
    const llmCtx = serializeMoveContextForLlm(rawCtx)!;

    return {
      id: seed.id,
      category: seed.category,
      label: seed.label,
      skill_level: seed.skillLevel,
      mode: seed.mode,
      user_message: seed.userMessage ?? null,
      conversation_history: seed.conversationHistory ?? [],
      fenBefore: analyzed.fenBefore,
      fenAfter: analyzed.fenAfter,
      sideToMove: analyzed.side,
      classification: analyzed.classification,
      bestMoveSan: analyzed.bestMoveSan,
      evalBefore: analyzed.evalBefore,
      evalAfter: analyzed.evalAfter,
      winProbBefore: analyzed.winProbBefore,
      winProbAfter: analyzed.winProbAfter,
      move_context_raw: rawCtx,
      move_context_llm: llmCtx,
    };
  });

  const outPath = path.resolve('tests/benchmarks/coach_benchmark_dataset.json');
  writeFileSync(outPath, JSON.stringify(dataset, null, 2), 'utf-8');
  console.log(`Frozen ${dataset.length} Stockfish-verified coach cases -> ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
