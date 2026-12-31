import { useEffect } from 'react';
import {
  BookOpen,
  Bot,
  Compass,
  Cpu,
  GraduationCap,
  Layers,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { Card } from '@/components/ui/Card';
import {
  ADAPTIVE_ANALYSIS_DEFAULTS,
  AI_DEFAULTS,
  ANALYSIS_THRESHOLDS,
  ENGINE_PRESETS,
} from '@chesslens/shared-config';
import type { MoveClassification } from '@chesslens/shared-types';
import {
  CLASSIFICATION_META,
  ClassificationBadge,
} from '@/features/game-review/components/ClassificationBadge';

const GUIDE_SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'classifications', label: 'Classifications' },
  { id: 'metrics-engine', label: 'Metrics & Engine' },
  { id: 'strategy-fixed', label: 'Fixed Depth' },
  { id: 'strategy-adaptive', label: 'Adaptive Two-Pass' },
  { id: 'coach-hints', label: 'AI Coach & Hints' },
  { id: 'play-practice', label: 'Play Bot & Practice' },
  { id: 'privacy-limits', label: 'Privacy & Troubleshooting' },
] as const;

const CLASSIFICATION_ROWS: Array<{
  key: MoveClassification;
  criterion: string;
  explanation: string;
}> = [
  {
    key: 'brilliant',
    criterion: `WPL ≤ ${ANALYSIS_THRESHOLDS.BRILLIANT_MAX_WPL}%, sound material sacrifice`,
    explanation:
      'A best or near-best move that sacrifices material while keeping the position viable (not already trivially won above 92% win probability).',
  },
  {
    key: 'great',
    criterion: `Best move, next best lags ≥ ${ANALYSIS_THRESHOLDS.GREAT_MIN_PV_GAP_WPL}% WPL`,
    explanation:
      'Finds the only strong move in a critical position where the second-best engine line loses significant winning chances.',
  },
  {
    key: 'best',
    criterion: `Best move, WPL ≤ ${ANALYSIS_THRESHOLDS.BEST_MAX_WPL}% / CPL ≤ ${ANALYSIS_THRESHOLDS.BEST_MAX_CPL}, or alternate M1`,
    explanation:
      'Matches the engine top choice, stays virtually tied in evaluation, or delivers checkmate immediately in one move.',
  },
  {
    key: 'excellent',
    criterion: `WPL ≤ ${ANALYSIS_THRESHOLDS.EXCELLENT_MAX_WPL}%`,
    explanation:
      'A very strong practical choice that preserves nearly all of the position’s winning chances.',
  },
  {
    key: 'good',
    criterion: `WPL ≤ ${ANALYSIS_THRESHOLDS.GOOD_MAX_WPL}%`,
    explanation:
      'A solid move with only a minor concession compared to the top engine line.',
  },
  {
    key: 'book',
    criterion: `Known opening line (≤ ply ${ANALYSIS_THRESHOLDS.BOOK_MAX_PLY})`,
    explanation:
      'Matches established opening theory within ChessLens’s local opening database.',
  },
  {
    key: 'inaccuracy',
    criterion: `WPL ≤ ${ANALYSIS_THRESHOLDS.INACCURACY_MAX_WPL}%`,
    explanation:
      'A noticeable slip that gives up some advantage or delays a forced mate without losing the game outright.',
  },
  {
    key: 'mistake',
    criterion: `WPL ≤ ${ANALYSIS_THRESHOLDS.MISTAKE_MAX_WPL}%`,
    explanation:
      'A serious error that significantly worsens the position or hands the opponent clear counterplay.',
  },
  {
    key: 'blunder',
    criterion: `WPL > ${ANALYSIS_THRESHOLDS.MISTAKE_MAX_WPL}% (or allows mate)`,
    explanation:
      'A decisive oversight such as hanging material, missing a tactical shot, or walking into a forced mate.',
  },
  {
    key: 'forced',
    criterion: 'Only 1 legal move',
    explanation:
      'No decision existed in the position, so the move is excluded from decision-quality penalties.',
  },
];

const FEATURE_WALKTHROUGHS = [
  {
    title: 'Dashboard',
    path: '/',
    summary:
      'Start reviews quickly from Chess.com, Lichess, or pasted PGNs, track local library stats, and jump straight into recent games or due puzzles.',
  },
  {
    title: 'Import',
    path: '/import',
    summary:
      'Paste PGNs or upload game files to store them locally in your browser library for offline review and puzzle generation.',
  },
  {
    title: 'Game Review',
    path: '/library',
    summary:
      'Choose engine variant, depth preset, and review strategy. Inspect move classifications, evaluation graph, engine lines, and automatically extracted puzzles.',
  },
  {
    title: 'Analysis Board',
    path: '/analysis',
    summary:
      'Explore any position freely with live MultiPV Stockfish lines, colored move arrows, terminal detection, progressive Hint Mode, and on-demand AI Coach explanations.',
  },
  {
    title: 'Opening Explorer',
    path: '/openings',
    summary:
      'Browse recognized opening lines and check how far your games stayed in book before leaving theory.',
  },
];

const POWER_MODE_ROWS = [
  {
    mode: 'Eco',
    detail: 'Conservative worker budget for quiet laptops, battery use, or multitasking.',
  },
  {
    mode: 'Balanced (Default)',
    detail: 'Balances review throughput with system responsiveness for everyday reviews.',
  },
  {
    mode: 'Performance',
    detail: 'Allocates more concurrent workers/budget when analyzing longer games.',
  },
  {
    mode: 'Maximum',
    detail: 'Uses the highest configured browser worker budget for fast desktop workstations.',
  },
];

export function GuidePage() {
  const { hash } = useLocation();

  useEffect(() => {
    if (!hash) return;
    const id = hash.slice(1);
    const target = document.getElementById(id);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [hash]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 pb-12 text-textPrimary sm:p-6">
      {/* Header */}
      <header className="space-y-2 border-b border-borderSubtle pb-5">
        <div className="flex items-center gap-2.5">
          <BookOpen className="h-6 w-6 text-accentPrimary" />
          <h1 className="text-2xl font-bold tracking-tight text-white">ChessLens Guide</h1>
        </div>
        <p className="max-w-3xl text-sm leading-relaxed text-textSecondary">
          Reference documentation for post-game analysis, move classifications, engine strategies,
          AI coaching, bot play, mistake puzzles, and local-first privacy. ChessLens is strictly
          for post-game review and standalone practice.
        </p>

        {/* Jump Links */}
        <nav aria-label="Guide sections" className="flex flex-wrap gap-2 pt-2">
          {GUIDE_SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className="rounded-control border border-borderSubtle bg-[#21201d] px-3 py-1.5 text-xs font-medium text-textSecondary transition-colors hover:border-accentPrimary/60 hover:text-white"
            >
              {section.label}
            </a>
          ))}
        </nav>
      </header>

      {/* Feature Walkthroughs */}
      <section id="overview" className="scroll-mt-4 space-y-3">
        <div className="flex items-center gap-2">
          <Compass className="h-5 w-5 text-accentPrimary" />
          <h2 className="text-lg font-bold text-white">Feature Walkthroughs</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURE_WALKTHROUGHS.map((item) => (
            <Card key={item.title} className="space-y-1.5 bg-[#21201d] p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">{item.title}</h3>
                <span className="font-mono text-[11px] text-textSecondary">{item.path}</span>
              </div>
              <p className="text-xs leading-relaxed text-textSecondary">{item.summary}</p>
            </Card>
          ))}
        </div>
      </section>

      {/* Move Classifications */}
      <section id="classifications" className="scroll-mt-4 space-y-3">
        <div className="flex items-center gap-2">
          <Layers className="h-5 w-5 text-accentPrimary" />
          <h2 className="text-lg font-bold text-white">Move Classifications</h2>
        </div>
        <p className="text-xs leading-relaxed text-textSecondary">
          ChessLens classifies every played move using transparent Win-Probability Loss (WPL),
          centipawn loss (CPL), legal move counts, opening-book checks, mate-distance rules, and
          material-sacrifice verification.
        </p>
        <Card className="overflow-hidden bg-[#21201d] p-0">
          <div className="divide-y divide-borderSubtle">
            {CLASSIFICATION_ROWS.map((row) => {
              const meta = CLASSIFICATION_META[row.key];
              return (
                <div
                  key={row.key}
                  className="grid gap-2 px-4 py-3 sm:grid-cols-[150px_220px_minmax(0,1fr)] sm:items-center sm:gap-4"
                >
                  <div className="flex items-center gap-2.5">
                    <ClassificationBadge classification={row.key} size={22} />
                    <span className={`text-sm font-semibold ${meta.textClass}`}>{meta.label}</span>
                  </div>
                  <div className="font-mono text-[11px] text-textPrimary">{row.criterion}</div>
                  <p className="text-xs leading-relaxed text-textSecondary">{row.explanation}</p>
                </div>
              );
            })}
          </div>
        </Card>
      </section>

      {/* Metrics & Engine Settings */}
      <section id="metrics-engine" className="scroll-mt-4 space-y-3">
        <div className="flex items-center gap-2">
          <Cpu className="h-5 w-5 text-accentPrimary" />
          <h2 className="text-lg font-bold text-white">Analysis Metrics &amp; Engine Settings</h2>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <Card className="space-y-2 bg-[#21201d] p-4">
            <h3 className="text-sm font-semibold text-white">Accuracy, WPL &amp; CPL</h3>
            <p className="text-xs leading-relaxed text-textSecondary">
              Stockfish scores (clamped at ±{ANALYSIS_THRESHOLDS.CP_CLAMP} cp for non-mate lines) are
              converted into White win probability with a logistic curve. Move accuracy penalizes
              Win-Probability Loss (WPL) for the moving side so losing 100 cp in an equal position
              hurts far more than losing 100 cp when already completely winning.
            </p>
            <p className="text-xs leading-relaxed text-textSecondary">
              The evaluation graph always plots scores from White&apos;s perspective. Terminal
              checkmate and stalemate positions resolve immediately without waiting for Stockfish.
            </p>
          </Card>

          <Card className="space-y-2 bg-[#21201d] p-4">
            <h3 className="text-sm font-semibold text-white">Single-Game EPR (Withheld)</h3>
            <p className="text-xs leading-relaxed text-textSecondary">
              ChessLens intentionally does not display numerical single-game Estimated Performance
              Ratings (EPR). Calibration audits showed that accuracy alone does not yield a
              reliable human Elo estimate across time controls, rating bands, and engine builds.
              Known player ratings from imported PGNs are still shown as recorded.
            </p>
          </Card>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <Card className="space-y-2.5 bg-[#21201d] p-4">
            <h3 className="text-sm font-semibold text-white">Depth Presets</h3>
            <div className="divide-y divide-borderSubtle text-xs">
              {(['quick', 'standard', 'deep', 'maximum'] as const).map((presetKey) => {
                const cfg = ENGINE_PRESETS[presetKey];
                return (
                  <div key={presetKey} className="flex items-center justify-between gap-2 py-2">
                    <div>
                      <span className="font-semibold text-white">{cfg.label}</span>
                      <span className="ml-2 text-textSecondary">{cfg.description}</span>
                    </div>
                    <span className="shrink-0 font-mono text-textPrimary">d={cfg.depth}</span>
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] text-textSecondary">
              Full-game reviews cap MultiPV at 2 lines (sufficient for Best vs second-best gaps);
              live Analysis can request more lines per preset.
            </p>
          </Card>

          <Card className="space-y-2.5 bg-[#21201d] p-4">
            <h3 className="text-sm font-semibold text-white">Models, Backends &amp; Power Modes</h3>
            <p className="text-xs leading-relaxed text-textSecondary">
              <strong className="text-white">SF 19 Lite (1.6 MB)</strong> is the fast default
              browser WASM model. <strong className="text-white">SF 19 Full (94.5 MB)</strong> uses
              the full NNUE network for heavier desktop analysis. When available locally, the
              optional <strong className="text-white">Native Stockfish</strong> backend runs via
              FastAPI and automatically falls back to WASM if unavailable or interrupted.
            </p>
            <div className="divide-y divide-borderSubtle text-xs">
              {POWER_MODE_ROWS.map((row) => (
                <div key={row.mode} className="py-1.5">
                  <span className="font-semibold text-white">{row.mode}:</span>{' '}
                  <span className="text-textSecondary">{row.detail}</span>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-textSecondary">
              Power mode is stored locally in your browser so your preference persists across
              reloads.
            </p>
          </Card>
        </div>
      </section>

      {/* Review Strategies */}
      <div className="grid gap-4 md:grid-cols-2">
        <section id="strategy-fixed" className="scroll-mt-4">
          <Card className="h-full space-y-3 bg-[#21201d] p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-white">Fixed Depth (Default)</h2>
              <span className="rounded bg-[#262522] px-2 py-0.5 font-mono text-[11px] text-textSecondary">
                1 pass
              </span>
            </div>
            <div className="space-y-2 text-xs leading-relaxed text-textSecondary">
              <p>
                <strong className="text-white">How it works:</strong> Evaluates every required
                non-book, non-forced position once at your chosen target depth (for example{' '}
                <span className="font-mono text-textPrimary">d={ENGINE_PRESETS.standard.depth}</span>{' '}
                on Standard) with up to 2 MultiPV lines per game review.
              </p>
              <p>
                <strong className="text-white">Trade-offs:</strong> Gives uniform evaluation depth
                across the entire game, making move-to-move comparisons and repeated runs
                predictable. On Deep or Maximum presets, quiet positions take as much search depth
                as sharp tactics.
              </p>
              <p>
                <strong className="text-white">When to use it:</strong> Best default choice for
                consistent, repeatable reviews and comparing evaluations across games or settings.
              </p>
            </div>
          </Card>
        </section>

        <section id="strategy-adaptive" className="scroll-mt-4">
          <Card className="h-full space-y-3 bg-[#21201d] p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <h2 className="text-base font-bold text-white">Adaptive Two-Pass</h2>
                <Sparkles className="h-4 w-4 text-accentPrimary" />
              </div>
              <span className="rounded bg-accentPrimary/15 px-2 py-0.5 font-mono text-[11px] text-accentSecondary">
                Opt-in
              </span>
            </div>
            <div className="space-y-2 text-xs leading-relaxed text-textSecondary">
              <p>
                <strong className="text-white">How it works:</strong> Pass 1 scans required
                positions at{' '}
                <span className="font-mono text-textPrimary">
                  d={ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_DEPTH}, MultiPV{' '}
                  {ADAPTIVE_ANALYSIS_DEFAULTS.PASS1_MULTIPV}
                </span>
                . Pass 2 re-evaluates flagged critical positions (such as potential blunders,
                missed mates, sacrifices, sharp eval swings, and close classification boundaries) at
                your full selected preset depth.
              </p>
              <p>
                <strong className="text-white">Configured depth note:</strong> The Quick preset (
                <span className="font-mono text-textPrimary">d={ENGINE_PRESETS.quick.depth}</span>)
                is below{' '}
                <span className="font-mono text-textPrimary">
                  d={ADAPTIVE_ANALYSIS_DEFAULTS.MIN_TARGET_DEPTH_FOR_TWO_PASS}
                </span>
                , so Pass 2 is skipped on Quick and only Pass 1 runs.
              </p>
              <p>
                <strong className="text-white">Trade-offs:</strong> Can reduce total search work on
                quiet games, while sharp or tactical games trigger more Pass 2 verification. Actual
                runtime depends on game complexity, engine build, and CPU budget. Unflagged quiet
                positions remain at Pass 1 depth.
              </p>
              <p>
                <strong className="text-white">When to use it:</strong> Try it on Standard, Deep, or
                Maximum reviews when you want deeper verification focused on critical moments.
              </p>
            </div>
          </Card>
        </section>
      </div>

      {/* AI Coach & Hint Mode */}
      <section id="coach-hints" className="scroll-mt-4 space-y-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-accentPrimary" />
          <h2 className="text-lg font-bold text-white">AI Coach &amp; Progressive Hint Mode</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Card className="space-y-2 bg-[#21201d] p-4">
            <h3 className="text-sm font-semibold text-white">On-Demand AI Coach</h3>
            <p className="text-xs leading-relaxed text-textSecondary">
              The AI Coach runs locally through Ollama using{' '}
              <span className="font-mono text-textPrimary">{AI_DEFAULTS.DEFAULT_MODEL}</span> by
              default (with thinking disabled for faster replies). It runs only when you request an
              explanation, ask a follow-up question, or test an alternative move in{' '}
              <strong className="text-white">What If</strong> mode.
            </p>
            <p className="text-xs leading-relaxed text-textSecondary">
              Stockfish is always the factual authority. Always read the engine evaluation, best
              move, and PV line alongside the coach&apos;s commentary.
            </p>
          </Card>

          <Card className="space-y-2 bg-[#21201d] p-4">
            <h3 className="text-sm font-semibold text-white">Progressive Hint Mode</h3>
            <ol className="list-inside list-decimal space-y-1 text-xs leading-relaxed text-textSecondary">
              <li>
                <strong className="text-white">Theme:</strong> Strategic or tactical direction
                without naming the move.
              </li>
              <li>
                <strong className="text-white">Piece:</strong> Highlights the piece to move without
                revealing its destination.
              </li>
              <li>
                <strong className="text-white">Idea:</strong> Explains the tactical motif without
                spoiling the exact line.
              </li>
              <li>
                <strong className="text-white">Reveal:</strong> Shows the best move arrow, engine
                continuation, and AI explanation.
              </li>
            </ol>
            <p className="text-[11px] text-textSecondary">
              Arrows and answer-revealing engine lines stay hidden until Level 4 and reset whenever
              you navigate to another position.
            </p>
          </Card>
        </div>
      </section>

      {/* Play Bot & Practice */}
      <section id="play-practice" className="scroll-mt-4 space-y-3">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-accentPrimary" />
          <h2 className="text-lg font-bold text-white">Play Bot &amp; Practice</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Card className="space-y-2 bg-[#21201d] p-4">
            <h3 className="text-sm font-semibold text-white">Play vs Bot (Humanized Bot V2)</h3>
            <p className="text-xs leading-relaxed text-textSecondary">
              Play offline against Stockfish across untimed, bullet, blitz, and rapid time controls.
              Choose thinking speeds (Instant, Fast, or Human-like) and optional playing styles
              (Balanced, Aggressive, Defensive, Tactical, Positional). Elo labels are approximate
              difficulty levels rather than calibrated human ratings.
            </p>
          </Card>

          <Card className="space-y-2 bg-[#21201d] p-4">
            <div className="flex items-center gap-1.5">
              <GraduationCap className="h-4 w-4 text-accentPrimary" />
              <h3 className="text-sm font-semibold text-white">Practice &amp; Mistake Trainer</h3>
            </div>
            <p className="text-xs leading-relaxed text-textSecondary">
              Completed Game Reviews automatically generate puzzles from your mistakes and blunders,
              grouped by source game and difficulty tier (Easy, Medium, Hard). Solve due puzzles with
              spaced repetition, inspect the original game, or delete unwanted puzzles at any time.
            </p>
          </Card>
        </div>
      </section>

      {/* Privacy, Limitations & Troubleshooting */}
      <section id="privacy-limits" className="scroll-mt-4 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-accentPrimary" />
          <h2 className="text-lg font-bold text-white">Privacy, Limitations &amp; Troubleshooting</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Card className="space-y-2 bg-[#21201d] p-4">
            <h3 className="text-sm font-semibold text-white">Local-First Privacy &amp; Limitations</h3>
            <ul className="list-inside list-disc space-y-1.5 text-xs leading-relaxed text-textSecondary">
              <li>
                Imported games, reviews, cached positions, AI replies, and puzzles are stored
                locally in your browser&apos;s IndexedDB. Manage or wipe them under Settings.
              </li>
              <li>
                Single-game EPR is withheld because accuracy alone does not reliably measure human
                Elo.
              </li>
              <li>
                Local 8B language models can occasionally misstate square details or reasons—trust
                Stockfish evaluations and lines first.
              </li>
              <li>
                Evaluations can vary slightly between Stockfish Lite, Full NNUE, and Native builds,
                or across different search depths.
              </li>
            </ul>
          </Card>

          <Card className="space-y-2 bg-[#21201d] p-4">
            <div className="flex items-center gap-1.5">
              <Wrench className="h-4 w-4 text-accentPrimary" />
              <h3 className="text-sm font-semibold text-white">Troubleshooting</h3>
            </div>
            <ul className="list-inside list-disc space-y-1.5 text-xs leading-relaxed text-textSecondary">
              <li>
                <strong className="text-white">AI Coach offline:</strong> Ensure Ollama is running
                at <span className="font-mono text-textPrimary">{AI_DEFAULTS.OLLAMA_BASE_URL}</span>{' '}
                and pull <span className="font-mono text-textPrimary">{AI_DEFAULTS.DEFAULT_MODEL}</span>
                . Check status in Settings.
              </li>
              <li>
                <strong className="text-white">Slow Deep or Maximum review:</strong> Switch Power
                Mode or use Standard depth, or opt into Adaptive Two-Pass on longer games.
              </li>
              <li>
                <strong className="text-white">Single-threaded WASM warning:</strong> Confirm the
                app is served with COOP/COEP cross-origin isolation headers so SharedArrayBuffer is
                enabled.
              </li>
              <li>
                <strong className="text-white">Stale or changed engine review:</strong> ChessLens
                keys cached reviews by engine build, NNUE identity, depth, mode, and classification
                version. Start a new review or clear position cache in Settings if needed.
              </li>
            </ul>
          </Card>
        </div>
      </section>
    </div>
  );
}
