---
type: specification
project: ChessLens
domain: Design
status: specification
updated: 2026-12-28
---

# ChessLens — UI/UX Guidelines & Design System

> [!info] Design Reference
> **Design System & Layout Specification** — Last Updated: `2026-12-28`  
> Inspired by Chess.com Game Review's ergonomics and clarity, with an original dark visual identity, typography, tokens, and iconography.

---

## 1. Visual Identity & Design Tokens

ChessLens uses a **calm, high-contrast obsidian dark theme** optimized for long analysis sessions without eye strain.

### 1.1 Color Palette (CSS Custom Properties)

| Token | Hex | Usage |
|---|---|---|
| `--bg-canvas` | `#0B0E14` | Main app background |
| `--bg-surface` | `#131822` | Cards, sidebars, panels |
| `--bg-elevated` | `#1B2230` | Hover states, popovers, active move rows |
| `--border-subtle` | `#252E3F` | Card borders, dividers |
| `--text-primary` | `#F1F5F9` | Primary headings, SAN moves, body text |
| `--text-secondary` | `#94A3B8` | Metadata, timestamps, secondary labels |
| `--accent-primary` | `#38BDF8` | Primary CTAs, active tabs, best-move arrow |
| `--accent-secondary` | `#818CF8` | AI Coach highlights, secondary variation arrows |
| `--eval-white` | `#F8FAFC` | Evaluation bar White fill |
| `--eval-black` | `#1E293B` | Evaluation bar Black fill |

### 1.2 Move Classification Badge Colors

| Classification | Color Hex | Icon (Lucide / Custom) |
|---|---|---|
| **Brilliant** | `#22D3EE` (Cyan) | `Sparkles` / `!!` |
| **Great** | `#60A5FA` (Blue) | `Zap` / `!` |
| **Best** | `#34D399` (Emerald) | `Star` |
| **Excellent** | `#6EE7B7` (Mint) | `CheckCircle2` |
| **Good** | `#94A3B8` (Slate) | `ThumbsUp` |
| **Book** | `#D4A373` (Warm Sand) | `BookOpen` |
| **Inaccuracy** | `#FBBF24` (Amber) | `AlertCircle` / `?!` |
| **Mistake** | `#FB923C` (Orange) | `XCircle` / `?` |
| **Blunder** | `#F87171` (Rose Red) | `Flame` / `??` |
| **Forced** | `#A78BFA` (Violet) | `Lock` |

### 1.3 Typography
- **UI Sans:** `Inter`, system-ui, sans-serif.
- **Chess Moves & Coordinates (Monospace/Tabular):** `JetBrains Mono`, monospace (`font-variant-numeric: tabular-nums` so move numbers, eval scores `+1.45`, and depths align cleanly).

---

## 2. Game Review Workspace Wireframe (Desktop ≥ 1280px)

All core review elements are accessible in a single, zero-scroll-page-jump workspace:

```text
+-----------------------------------------------------------------------------------+
| [ChessLens]  Dashboard | Review | Analysis | Import | Library | Trainer | Settings|
+-----------------------------------------------------------------------------------+
|  +-----+ +----------------------------------+  +-------------------------------+  |
|  |     | | [Black Player] (1640)    [10:00] |  | [AI Coach]   [Engine]  [Info] |  |
|  |  E  | +----------------------------------+  |-------------------------------|  |
|  |  V  | |                                  |  | [+] Analyze: Standard (d=18)  |  |
|  |  A  | |                                  |  | [====== 100% ======]   [Stop] |  |
|  |  L  | |                                  |  |-------------------------------|  |
|  |     | |         INTERACTIVE              |  | White: 86.4%  | Black: 78.2%  |  |
|  |  B  | |         CHESSBOARD               |  | EPR: 1780     | EPR: 1590     |  |
|  |  A  | |         (with arrows &           |  |-------------------------------|  |
|  |  R  | |          classification badge)   |  | [Eval Graph (Recharts Area)]  |  |
|  |     | |                                  |  |-------------------------------|  |
|  |     | +----------------------------------+  | Move List (2-col tabular)     |  |
|  |     | | [White Player] (1655)    [10:00] |  |  1. e4       e5               |  |
|  +-----+ +----------------------------------+  |  2. Nf3      Nc6              |  |
|          | |<<   <   [Play]   >   >>|  Flip |  |  ...                          |  |
|          +----------------------------------+  | 14. Nxd5 !!  exd5 ??          |  |
|          | B90 Sicilian Najdorf              |  |-------------------------------|  |
|          +----------------------------------+  | [AI Coach Card / Chat]        |  |
|                                                | "Nxd5 sacrifices the knight..."|  |
|                                                | [Explain] [Ask follow-up...]  |  |
+------------------------------------------------+-------------------------------+
```

---

## 3. Responsive Layout Specifications

| Breakpoint | Layout Behavior |
|---|---|
| **Desktop (`≥ 1280px`)** | 2-column split: Left column = Eval Bar + Square Board (max `min(76vh, 680px)`) + Controls; Right column = Fixed-width (`420px–480px`) tabbed/stacked Review Panel. |
| **Tablet (`768px – 1279px`)** | Board + Eval Bar on top/left; Review Panel stacks below or beside with collapsible Coach drawer. |
| **Mobile (`< 768px`)** | Compact top bar; Eval Bar (`12px` wide) + Full-width Board; horizontal scrollable move strip + compact bottom tabs (`Review`, `Moves`, `Coach`, `Engine`). |

---

## 4. Component Hierarchy (Game Review)

```text
GameReviewPage
├── TopNavBar
├── ReviewWorkspaceLayout
│   ├── BoardColumn
│   │   ├── EvaluationBar (smooth CSS height transition, mate/cp label)
│   │   ├── PlayerBanner (top: opponent / flipped)
│   │   ├── ChessBoardContainer (react-chessboard + SVG arrow overlay + badge overlay)
│   │   ├── PlayerBanner (bottom: player)
│   │   ├── BoardControlsBar (|<<, <, Play/Pause, >, >>|, Flip, Share/Export)
│   │   └── OpeningPill (ECO + Opening Name)
│   └── AnalysisColumn
│       ├── AnalysisHeaderBar (Preset selector, Depth badge, Progress bar, Stop/Re-run)
│       ├── ReviewSummaryTabs
│       │   ├── SummaryTab (AccuracyCards, ClassificationCountsGrid, EvalGraph)
│       │   ├── CoachTab (MoveExplanationCard, StreamingMarkdown, SuggestedMovePills, ChatInput)
│       │   └── EngineTab (MultiPVLines, ClickableVariationChips, EngineHealthBadge)
│       └── MoveHistoryPanel (Virtualized 2-column move table + variation branches)
```

---

## 5. Interaction States & Accessibility

- **Engine Analyzing:** Board remains 100% interactive; progress bar streams depth/ply completion; Stop button immediately cancels.
- **AI Coach Streaming:** Pulsing cursor + Stop button; if Ollama is offline, displays a subtle *"Offline Mode — Engine Summary"* badge and renders the deterministic fallback without an error modal.
- **Keyboard Navigation:** `←`/`→` step moves, `↑`/`↓` jump to start/end, `f` flips board, `Space` toggles auto-play (when not typing in chat/inputs).
- **Accessibility:** WCAG AA contrast on all text/badges, `aria-label` on all icon-only navigation buttons, and screen-reader-friendly move announcements (`"Move 14, White plays Knight takes d5, Brilliant"`).
