export interface BotEloPreset {
  id: string;
  label: string;
  elo: number;
  description: string;
}

export const BOT_ELO_PRESETS: BotEloPreset[] = [
  { id: 'novice', label: 'Novice', elo: 400, description: 'Just learning the rules' },
  { id: 'beginner', label: 'Beginner', elo: 800, description: 'Occasional missed tactics' },
  { id: 'casual', label: 'Casual', elo: 1100, description: 'Plays solid basics' },
  { id: 'intermediate', label: 'Intermediate', elo: 1400, description: 'Punishes obvious blunders' },
  { id: 'club', label: 'Club Player', elo: 1700, description: 'Strong tactical awareness' },
  { id: 'expert', label: 'Expert', elo: 2000, description: 'Sharp positional play' },
  { id: 'master', label: 'Master', elo: 2400, description: 'Candidate / FIDE Master strength' },
  { id: 'maximum', label: 'Max Stockfish', elo: 3200, description: 'Full Stockfish 19 Lite strength' },
];

export interface BotEngineConfig {
  depth: number;
  multipv: number;
  skillLevel: number;
  limitStrength: boolean;
  uciElo?: number;
  humanizeTopN: number;
}

/**
 * Maps a target Elo (400..3200) to Stockfish 19 UCI parameters.
 * Uses native UCI_LimitStrength for 1320-3190 and Skill Level + MultiPV sampling below 1320.
 */
export function getBotConfigForElo(elo: number): BotEngineConfig {
  if (elo >= 3190) {
    return {
      depth: 18,
      multipv: 1,
      skillLevel: 20,
      limitStrength: false,
      humanizeTopN: 1,
    };
  }
  if (elo >= 1320) {
    const depth = elo < 1600 ? 10 : elo < 2100 ? 14 : 17;
    return {
      depth,
      multipv: 1,
      skillLevel: 20,
      limitStrength: true,
      uciElo: Math.round(elo),
      humanizeTopN: 1,
    };
  }
  if (elo >= 1000) {
    return {
      depth: 5,
      multipv: 3,
      skillLevel: 6,
      limitStrength: false,
      humanizeTopN: 2,
    };
  }
  if (elo >= 700) {
    return {
      depth: 3,
      multipv: 3,
      skillLevel: 3,
      limitStrength: false,
      humanizeTopN: 3,
    };
  }
  return {
    depth: 2,
    multipv: 3,
    skillLevel: 0,
    limitStrength: false,
    humanizeTopN: 3,
  };
}
