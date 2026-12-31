---
type: specification
project: ChessLens
domain: Algorithms
status: specification
updated: 2026-12-28
---

# ChessLens — Analysis & Classification Algorithms

> [!important] Mathematical & Algorithmic Specification
> **Last Updated:** `2026-12-28`  
> **Disclaimer:** ChessLens uses independent, mathematically justified algorithms. We do **not** claim to reproduce Chess.com's proprietary CAPS or move classification formulas.

---

## 1. Score Normalization & Win Probability Model

Raw centipawn (cp) evaluations are non-linear: losing 150 cp in an equal position (`+0.00 -> -1.50`) is far more damaging than losing 150 cp when already up a queen (`+9.50 -> +8.00`). Therefore, ChessLens converts all evaluations into **Expected Win Probability (`Win%`)** from White's perspective in `[0, 100]`.

### 1.1 Mate Score Mapping
Before computing `Win%`, mate scores (`mate in M`) are mapped to bounded centipawn equivalents or directly to win probabilities:
- Mate for White (`M > 0`): `Win%_White = 100.0` (with a small ply tie-breaker `100 - 0.01 * |M|` only for ordering PVs, clamped to `[99.5, 100.0]` for classification).
- Mate for Black (`M < 0`): `Win%_White = 0.0` (clamped to `[0.0, 0.5]`).
- For centipawn equivalence in graphs: `cp_equiv(M) = sign(M) * (10000 - 10 * min(|M|, 99))`, clamped to `[-1500, +1500]` for chart rendering.

### 1.2 Centipawn-to-Win-Probability Formula
ChessLens uses a logistic sigmoid calibrated to standard grandmaster/engine calibration curves (comparable in form to Lichess's open win-probability model):

$$
\text{Win\%}_{\text{White}}(cp) = \frac{100}{1 + e^{-k \cdot cp}}
$$

Where:
- $cp$ is the centipawn score from White's perspective (clamped to $[-1500, +1500]$ for numerical stability).
- $k = 0.00368208$ (empirically, at $+100\text{ cp}$ / $+1.0$ pawn, $\text{Win\%} \approx 59.1\%$; at $+300\text{ cp}$, $\text{Win\%} \approx 75.1\%$).

For the player who just moved (side $S \in \{\text{White}, \text{Black}\}$):

$$
\text{Win\%}_{S} = \begin{cases} \text{Win\%}_{\text{White}} & \text{if } S = \text{White} \\ 100 - \text{Win\%}_{\text{White}} & \text{if } S = \text{Black} \end{cases}
$$

### 1.3 Win Probability Loss (WPL) & Centipawn Loss (CPL)
Let $E_{\text{before}}$ be the engine evaluation of the position **before** the player's move (from $S$'s perspective), and $E_{\text{after}}$ be the engine evaluation **after** the player's move (from $S$'s perspective):

$$
\text{WPL} = \max\left(0,\ \text{Win\%}_{S}(E_{\text{before}}) - \text{Win\%}_{S}(E_{\text{after}})\right)
$$

$$
\text{CPL} = \max\left(0,\ cp_{S}(E_{\text{before}}) - cp_{S}(E_{\text{after}})\right)
$$

---

## 2. Move Classification Algorithm

Each half-move (ply) is classified into one of **10 categories**, evaluated in strict priority order:

| Priority | Classification | Badge | Core Criteria |
|---:|---|---|---|
| 1 | **Book** | 📖 | Position matches the local ECO opening tree (and ply ≤ 24, or still within known theory). |
| 2 | **Forced** | 🔒 | Only **1 legal move** exists in the position (`chess.moves().length === 1`). |
| 3 | **Brilliant** | ‼️ | Best or near-best move (`WPL ≤ 1.5%`) that **sacrifices material** (see §2.1) AND is not a trivial recapture, in a non-completely-lost position (`Win%_before ≥ 20%`). |
| 4 | **Great** | ❗ | Only move that maintains/gains a decisive edge: `bestMove` played (`WPL ≤ 1.0%`) AND the **second-best move** (`MultiPV 2`) is significantly worse (`Win%(PV1) - Win%(PV2) ≥ 10%`), or turns a losing/equal position into a winning/equal one. |
| 5 | **Best** | ⭐ | Played move equals `bestMoveUci` (or `WPL ≤ 0.5%` and `CPL ≤ 10`). |
| 6 | **Excellent** | ✅ | `WPL ≤ 2.0%` |
| 7 | **Good** | 👍 | `WPL ≤ 5.0%` |
| 8 | **Inaccuracy** | ⁉️ | `5.0% < WPL ≤ 10.0%` |
| 9 | **Mistake** | ❌ | `10.0% < WPL ≤ 20.0%` |
| 10 | **Blunder** | 💥 | `WPL > 20.0%` (or misses a forced mate-in-3 or shorter / walks into a forced mate when not already lost). |

### 2.1 Brilliant Move Sacrifice Detection
A move is only eligible for **Brilliant** if all of the following hold:
1. It is the engine's top move (`bestMoveUci`) or within `WPL ≤ 1.5%`.
2. **Material Sacrifice:** After the move (and opponent's best engine reply in the PV, or immediate static exchange evaluation), the player has **less or equal material** than before while leaving a piece (value ≥ 3 pawns: N, B, R, Q) *en prise* to a lower-value piece or undefended capture, OR gives up ≥ 100 cp of material that is not immediately recovered on the next ply.
3. **Not Already Completely Winning:** `Win%_before < 92%` (prevents trivial queen sacs when already +15).
4. **Not Completely Lost:** `Win%_after ≥ 25%` (a desperate sac that still loses is not Brilliant).

### 2.2 Mate Handling Edge Cases
- **Missing a Mate:** If `E_before` was a forced mate for $S$ (`mate > 0`) and `E_after` is no longer mate:
  - If `Win%_after ≥ 85%` (still completely winning, e.g., missed M2 for +8.0): classify as **Mistake** (or **Inaccuracy** if `Win%_after ≥ 93%`), not Blunder.
  - If `Win%_after < 85%` (threw away a forced win into an unclear/drawn/lost game): classify as **Blunder**.
- **Walking into Mate:** If `E_before` had `Win%_before ≥ 20%` and `E_after` allows a forced mate for the opponent (`mate < 0`), always classify as **Blunder**.
- **Delaying Mate When Losing:** If `E_before` is already forced mate against $S$ (`mate < 0`) and `E_after` is still forced mate against $S$, classify as **Best** / **Good** (if it prolongs mate) or **Inaccuracy** (if it shortens mate significantly), never **Blunder**.

---

## 3. Accuracy Calculation

### 3.1 Per-Move Accuracy
For each non-Book, non-Forced move $i$ with Win Probability Loss $\text{WPL}_i$:

$$
\text{Acc}_i = \text{clamp}\left(103.1668 \cdot e^{-0.04354 \cdot \text{WPL}_i} - 3.1668,\ 0,\ 100\right)
$$

- At $\text{WPL}_i = 0$: $\text{Acc}_i = 100.0\%$.
- At $\text{WPL}_i = 5$: $\text{Acc}_i \approx 79.8\%$.
- At $\text{WPL}_i = 15$: $\text{Acc}_i \approx 50.5\%$.
- At $\text{WPL}_i = 30$: $\text{Acc}_i \approx 24.7\%$.

### 3.2 Game Accuracy (White & Black)
To reflect that both consistency (average accuracy) and avoiding catastrophic blunders (volatility) matter, ChessLens computes a **volatility-weighted harmonic/arithmetic blend**:

1. Partition moves into $N$ windows (e.g., opening/middlegame/endgame or sliding windows of 4 moves) to compute local standard deviation $\sigma_w$, or compute the **harmonic mean** $H$ and **arithmetic mean** $A$ of $\{\text{Acc}_i\}$ for side $S$:

$$
\text{GameAccuracy}_S = \frac{A_S + H_S}{2}
$$

*(Note: To prevent a single $0\%$ move from collapsing $H_S$ to $0$, each $\text{Acc}_i$ is floored at `1.0` inside the harmonic mean.)*

---

## 4. Legacy Estimated Performance Rating (EPR)

> [!note] Research formula
> Phase 8C Game Review displays **Estimated rating unavailable**. The legacy formula remains available for research. See [[EPR_FINAL_VERIFICATION]].

The inputs are opponent rating $R_{\text{opp}}$ (default `1500` if missing), game result $W \in \{1, 0.5, 0\}$ and $\text{GameAccuracy}_S$.

1. Compute an accuracy-derived performance offset:
   $$\Delta_{\text{acc}} = (\text{GameAccuracy}_S - 75) \times 12$$
2. Combine with opponent rating and game outcome, then round to the nearest integer.
   $$\text{EPR}_S = \text{clamp}\left(R_{\text{opp}} + 400 \cdot (W - 0.5) \cdot 0.5 + \Delta_{\text{acc}},\ 400,\ 3000\right)$$

---

## 5. Tactical Pattern Detection

To enrich both the UI and the AI Coach payload, a deterministic tactical analyzer inspects each ply using `chess.js` + Stockfish MultiPV:
- **Pin / Skewer:** Ray-casting from sliders (B, R, Q) to King or higher-value pieces.
- **Fork:** Single moved piece attacking ≥ 2 higher-value or undefended pieces simultaneously.
- **Hanging Piece:** Undefended piece attacked by opponent (or defended fewer times than attacked).
- **Discovered Attack / Check:** Moving a piece reveals an attack from a friendly slider behind it.
- **Back-Rank Weakness:** King on 1st/8th rank blocked by own pawns with rook/queen entry squares.
- **Mate Threat:** Engine PV indicates `mate` in ≤ 5 moves.

---

## 6. Validation Strategy

- **Golden Game Suite:** Curate 20+ annotated PGN games (spanning GM brilliancies, beginner blunders, mate-in-N edge cases, and book openings) in `tests/fixtures/golden-games/`.
- **Invariants Tested:**
  - Every legal move produces a valid classification and finite `Win% ∈ [0, 100]`.
  - Flipping board/colors is symmetric for identical relative positions.
  - Monotonicity: Higher `WPL` never yields a higher `Acc_i` or better classification tier.
  - Book moves and Forced moves are never misclassified as Blunders.
